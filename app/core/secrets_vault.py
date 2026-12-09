"""仓库外安全保险库（Vault）与全局默认额度通道配置。

核心安全约束（2026-12-08 P0-1）：
  1. 所有密钥与全局偏好统一保存在代码仓库之外的用户目录（~/.skybot/secrets.json、
     ~/.skybot/settings.json），代码层强校验绝不写入项目仓库或项目 .env；
  2. 对外元数据（GET /api/vault/keys、GET /api/quota/summary、GET /models）永远只返回
     脱敏后的 masked_key 与元数据，绝不回显或泄露明文 API Key；
  3. 保险库损坏或权限不足时安全降级为只读告警，绝不覆写损坏文件，绝不回退写入项目 .env。
"""

from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Literal
from urllib.parse import urlparse

import httpx

logger = logging.getLogger(__name__)

_PROJECT_ROOT = Path(__file__).resolve().parents[2]

DEFAULT_SKYBOT_HOME = Path.home() / ".skybot"
DEFAULT_VAULT_PATH = DEFAULT_SKYBOT_HOME / "secrets.json"
DEFAULT_SETTINGS_PATH = DEFAULT_SKYBOT_HOME / "settings.json"

VALID_VAULT_PROVIDERS: tuple[str, ...] = (
    "openai",
    "deepseek",
    "gemini",
    "anthropic",
    "openai_compat",
)

DEFAULT_PROVIDER_BASE_URLS: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "deepseek": "https://api.deepseek.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai/",
    "anthropic": "https://api.anthropic.com/v1",
}


class VaultError(Exception):
    """仓库外保险库异常基类。"""


class VaultBoundaryError(VaultError, ValueError):
    """试图将仓库外敏感配置写入代码仓库目录内，直接拦截。"""


class VaultKeyNotFoundError(VaultError, LookupError):
    """目标 key_id 在保险库中不存在。"""


class VaultReadOnlyError(VaultError, RuntimeError):
    """保险库损坏或权限不足，已安全降级为只读模式，拒绝写入。"""


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def assert_outside_repo(path: Path) -> Path:
    """强校验目标路径必须位于项目代码仓库目录之外，严禁写入仓库或 .env。"""
    resolved = path.expanduser().resolve()
    repo_root = _PROJECT_ROOT.resolve()

    in_repo = False
    try:
        in_repo = resolved.is_relative_to(repo_root)
    except AttributeError:
        in_repo = False

    norm_target = os.path.normcase(os.path.abspath(str(resolved)))
    norm_repo = os.path.normcase(os.path.abspath(str(repo_root)))
    if not in_repo:
        if norm_target == norm_repo or norm_target.startswith(norm_repo.rstrip("\\/") + os.sep):
            in_repo = True

    env_path = os.path.normcase(os.path.abspath(str((_PROJECT_ROOT / ".env").resolve())))
    if in_repo or norm_target == env_path:
        raise VaultBoundaryError(
            "安全红线：密钥与仓库外配置严禁写入项目代码仓库目录或 .env"
        )
    return resolved


def display_user_path(path: Path) -> str:
    """以用户易读形式展示仓库外路径（优先 ~/.skybot/...）。"""
    resolved = path.expanduser().resolve()
    home = Path.home().resolve()
    try:
        rel = resolved.relative_to(home)
        return "~/" + rel.as_posix()
    except ValueError:
        return resolved.as_posix()


def mask_secret(raw_key: str) -> str:
    """对明文密钥做不可逆显示脱敏（如 sk-••••a9f2）。"""
    raw = str(raw_key or "").strip()
    if len(raw) <= 4:
        return "••••"
    if len(raw) <= 8:
        return "••••" + raw[-2:]
    for prefix in ("sk-ant-", "sk-proj-", "sk-", "gsk_", "AIza"):
        if raw.startswith(prefix) and len(raw) > len(prefix) + 4:
            return f"{prefix}••••{raw[-4:]}"
    return f"{raw[:3]}••••{raw[-4:]}"


def sanitize_secret_text(text: str, raw_key: str, masked: str) -> str:
    """清除报错文案中可能误包含的明文密钥。"""
    clean = str(text or "")
    stripped = str(raw_key or "").strip()
    if stripped and len(stripped) >= 4:
        clean = clean.replace(stripped, masked or "••••")
    if raw_key and raw_key != stripped and len(raw_key) >= 4:
        clean = clean.replace(raw_key, masked or "••••")
    return clean


def _validate_base_url(provider: str, base_url: str | None) -> str:
    url = str(base_url or "").strip()
    if not url:
        if provider == "openai_compat":
            raise ValueError("兼容中转（openai_compat）必须填写 Base URL")
        url = DEFAULT_PROVIDER_BASE_URLS.get(provider, "")
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("服务地址（Base URL）必须以 http:// 或 https:// 开头并包含有效主机名")
    return url


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    resolved = assert_outside_repo(path)
    resolved.parent.mkdir(parents=True, exist_ok=True)
    if os.name != "nt":
        try:
            os.chmod(resolved.parent, 0o700)
        except OSError:
            pass

    content = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    tmp_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(resolved.parent),
            prefix=f".{resolved.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp.write(content)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp_name = tmp.name

        for attempt in range(5):
            try:
                os.replace(tmp_name, resolved)
                tmp_name = None
                break
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.02 * (attempt + 1))

        if os.name != "nt":
            try:
                os.chmod(resolved, 0o600)
            except OSError:
                pass
    finally:
        if tmp_name and os.path.exists(tmp_name):
            try:
                os.remove(tmp_name)
            except OSError:
                pass


def _default_probe_endpoint(
    base_url: str,
    api_key: str,
    default_model: str | None = None,
    timeout: float = 10.0,
) -> tuple[bool, str]:
    """轻量连通性探测：优先 GET /models，404/405 且填了默认模型时退回 1 token 探测。"""
    base = base_url.rstrip("/")
    headers = {"Authorization": f"Bearer {api_key}"}

    with httpx.Client(timeout=timeout) as client:
        resp = client.get(f"{base}/models", headers=headers)
        if resp.status_code == 200:
            try:
                data = resp.json().get("data")
                if isinstance(data, list):
                    return True, f"连通正常（已检测到 {len(data)} 个模型）"
            except Exception:
                pass
            return True, "连通正常"
        if resp.status_code == 401:
            return False, "认证失败（HTTP 401）：密钥无效或已过期"
        if resp.status_code == 403:
            body_lower = (resp.text or "").lower()
            if any(k in body_lower for k in ("insufficient_balance", "insufficient_quota", "balance")):
                return False, "余额或额度不足（HTTP 403）"
            return False, "拒绝访问（HTTP 403）"
        if resp.status_code == 429:
            return False, "触发限流或额度受限（HTTP 429）"

        model_name = (default_model or "").strip()
        if resp.status_code in (404, 405) and model_name:
            chat_resp = client.post(
                f"{base}/chat/completions",
                headers={**headers, "Content-Type": "application/json"},
                json={
                    "model": model_name,
                    "messages": [{"role": "user", "content": "hi"}],
                    "max_tokens": 1,
                },
            )
            if chat_resp.status_code == 200:
                return True, "连通正常（对话探活通过）"
            if chat_resp.status_code == 401:
                return False, "认证失败（HTTP 401）：密钥无效或已过期"
            if chat_resp.status_code == 403:
                body_lower = (chat_resp.text or "").lower()
                if any(k in body_lower for k in ("insufficient_balance", "insufficient_quota", "balance")):
                    return False, "余额或额度不足（HTTP 403）"
                return False, "拒绝访问（HTTP 403）"
            if chat_resp.status_code == 429:
                return False, "触发限流或额度受限（HTTP 429）"
            return False, f"服务返回异常状态（HTTP {chat_resp.status_code}）"

        return False, f"探测未通过（HTTP {resp.status_code}）"


class SecretsVault:
    """管理仓库外 ~/.skybot/secrets.json 的全部脱敏读取与安全写入。"""

    def __init__(self, storage_path: str | os.PathLike | None = None):
        self._explicit_path = Path(storage_path) if storage_path is not None else None
        self._lock = threading.Lock()
        assert_outside_repo(self.storage_path)

    @property
    def storage_path(self) -> Path:
        raw = self._explicit_path if self._explicit_path is not None else Path(
            os.getenv("SKYBOT_VAULT_PATH") or DEFAULT_VAULT_PATH
        )
        return assert_outside_repo(raw)

    @staticmethod
    def to_public_meta(entry: dict[str, Any]) -> dict[str, Any]:
        """严格白名单输出公开元数据，绝不包含明文 api_key。"""
        return {
            "key_id": str(entry.get("key_id") or ""),
            "label": str(entry.get("label") or ""),
            "provider": str(entry.get("provider") or "openai_compat"),
            "base_url": str(entry.get("base_url") or ""),
            "default_model": str(entry.get("default_model") or "") or None,
            "masked_key": str(entry.get("masked_key") or "••••"),
            "enabled": bool(entry.get("enabled", True)),
            "source": "vault",
            "created_at": str(entry.get("created_at") or ""),
            "updated_at": str(entry.get("updated_at") or ""),
            "last_test_status": entry.get("last_test_status"),
            "last_test_message": entry.get("last_test_message"),
            "last_tested_at": entry.get("last_tested_at"),
        }

    def _read_state_unlocked(
        self,
    ) -> tuple[list[dict[str, Any]], Literal["ok", "empty", "corrupted", "unreadable"], bool, str | None]:
        path = self.storage_path
        if not path.exists():
            return [], "empty", False, None
        try:
            raw_text = path.read_text(encoding="utf-8")
        except (PermissionError, OSError) as exc:
            logger.warning(f"[SecretsVault] 无法读取 {display_user_path(path)}：{type(exc).__name__}")
            return (
                [],
                "unreadable",
                True,
                "无法读取仓库外保险库（权限不足或路径不可访问），已安全降级为只读模式，绝不回退写入项目 .env。",
            )

        try:
            data = json.loads(raw_text)
        except (json.JSONDecodeError, ValueError):
            logger.warning(f"[SecretsVault] 保险库 JSON 已损坏：{display_user_path(path)}")
            return (
                [],
                "corrupted",
                True,
                "仓库外保险库文件格式已损坏，已安全降级为只读告警，请修复或备份后重建，绝不回退写入项目 .env。",
            )

        if not isinstance(data, dict) or not isinstance(data.get("keys"), list):
            return (
                [],
                "corrupted",
                True,
                "仓库外保险库结构异常，已安全降级为只读告警，绝不回退写入项目 .env。",
            )

        entries: list[dict[str, Any]] = []
        now = _utc_now()
        for item in data["keys"]:
            if not isinstance(item, dict):
                continue
            key_id = str(item.get("key_id") or "").strip()
            provider = str(item.get("provider") or "openai_compat").strip().lower()
            if provider not in VALID_VAULT_PROVIDERS:
                provider = "openai_compat"
            api_key = str(item.get("api_key") or "").strip()
            base_url = str(item.get("base_url") or DEFAULT_PROVIDER_BASE_URLS.get(provider, "")).strip()
            if not key_id:
                continue
            entries.append(
                {
                    "key_id": key_id,
                    "label": str(item.get("label") or provider),
                    "provider": provider,
                    "base_url": base_url,
                    "default_model": str(item.get("default_model") or "").strip() or None,
                    "api_key": api_key,
                    "masked_key": str(item.get("masked_key") or mask_secret(api_key)),
                    "enabled": bool(item.get("enabled", True)),
                    "created_at": str(item.get("created_at") or now),
                    "updated_at": str(item.get("updated_at") or now),
                    "last_test_status": item.get("last_test_status"),
                    "last_test_message": item.get("last_test_message"),
                    "last_tested_at": item.get("last_tested_at"),
                }
            )
        return entries, ("ok" if entries else "empty"), False, None

    def _read_mcp_secrets_map_unlocked(self) -> dict[str, dict[str, str]]:
        path = self.storage_path
        if not path.exists():
            return {}
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
        raw_map = data.get("mcp_secrets") if isinstance(data, dict) else None
        if not isinstance(raw_map, dict):
            return {}
        out: dict[str, dict[str, str]] = {}
        for sid, kv in raw_map.items():
            if not isinstance(sid, str) or not isinstance(kv, dict):
                continue
            cleaned = {str(k): str(v) for k, v in kv.items() if isinstance(k, str) and v is not None and str(v)}
            if cleaned:
                out[sid] = cleaned
        return out

    def _write_entries_unlocked(
        self,
        entries: list[dict[str, Any]],
        *,
        mcp_secrets: dict[str, dict[str, str]] | None = None,
    ) -> None:
        existing_mcp = mcp_secrets if mcp_secrets is not None else self._read_mcp_secrets_map_unlocked()
        payload: dict[str, Any] = {"version": 1, "updated_at": _utc_now(), "keys": entries}
        if existing_mcp:
            payload["mcp_secrets"] = existing_mcp
        try:
            _atomic_write_json(self.storage_path, payload)
        except (PermissionError, OSError) as exc:
            raise VaultReadOnlyError(
                f"无法写入仓库外保险库（{type(exc).__name__}），已安全中止且绝不回退写入项目 .env。"
            ) from exc

    def list_keys_with_status(self) -> dict[str, Any]:
        with self._lock:
            entries, status, read_only, warning = self._read_state_unlocked()
            path_display = display_user_path(self.storage_path)
            return {
                "keys": [self.to_public_meta(e) for e in entries],
                "status": status,
                "read_only": read_only,
                "warning": warning,
                "vault_path_display": path_display,
            }

    def list_runtime_entries(self) -> list[dict[str, Any]]:
        """仅供服务端内部模型注册读取明文配置，绝不直接暴露给前端接口。"""
        with self._lock:
            entries, _, read_only, _ = self._read_state_unlocked()
            if read_only:
                return []
            return [
                dict(e)
                for e in entries
                if e.get("enabled", True) and e.get("api_key") and e.get("base_url")
            ]

    def add_key(
        self,
        *,
        provider: str,
        api_key: str,
        label: str = "",
        base_url: str = "",
        default_model: str | None = None,
        enabled: bool = True,
    ) -> dict[str, Any]:
        clean_provider = str(provider or "").strip().lower()
        if clean_provider not in VALID_VAULT_PROVIDERS:
            raise ValueError(f"不支持的厂商类型：{provider!r}")
        clean_key = str(api_key or "").strip()
        if not clean_key:
            raise ValueError("API Key 不能为空")
        clean_url = _validate_base_url(clean_provider, base_url)
        clean_model = str(default_model or "").strip() or None
        clean_label = str(label or "").strip() or clean_provider.upper()

        with self._lock:
            entries, _, read_only, warning = self._read_state_unlocked()
            if read_only:
                raise VaultReadOnlyError(warning or "保险库处于只读降级状态")
            now = _utc_now()
            entry = {
                "key_id": f"vk_{uuid.uuid4().hex[:10]}",
                "label": clean_label,
                "provider": clean_provider,
                "base_url": clean_url,
                "default_model": clean_model,
                "api_key": clean_key,
                "masked_key": mask_secret(clean_key),
                "enabled": bool(enabled),
                "created_at": now,
                "updated_at": now,
                "last_test_status": None,
                "last_test_message": None,
                "last_tested_at": None,
            }
            entries.append(entry)
            self._write_entries_unlocked(entries)
            return self.to_public_meta(entry)

    def update_key(self, key_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            entries, _, read_only, warning = self._read_state_unlocked()
            if read_only:
                raise VaultReadOnlyError(warning or "保险库处于只读降级状态")
            target = next((e for e in entries if e["key_id"] == key_id), None)
            if target is None:
                raise VaultKeyNotFoundError(f"密钥条目 {key_id!r} 不存在")

            next_provider = target["provider"]
            if patch.get("provider") is not None:
                cand_provider = str(patch["provider"]).strip().lower()
                if cand_provider not in VALID_VAULT_PROVIDERS:
                    raise ValueError(f"不支持的厂商类型：{patch['provider']!r}")
                next_provider = cand_provider

            next_url = target["base_url"]
            if "base_url" in patch and patch["base_url"] is not None:
                raw_url = str(patch["base_url"]).strip()
                if raw_url or next_provider != "openai_compat":
                    next_url = _validate_base_url(next_provider, raw_url)
                else:
                    raise ValueError("兼容中转（openai_compat）必须填写 Base URL")
            elif patch.get("provider") is not None and not next_url:
                next_url = _validate_base_url(next_provider, "")

            if "label" in patch and patch["label"] is not None:
                target["label"] = str(patch["label"]).strip() or next_provider.upper()
            if "default_model" in patch:
                raw_model = str(patch["default_model"] or "").strip()
                target["default_model"] = raw_model or None
            if "enabled" in patch and patch["enabled"] is not None:
                target["enabled"] = bool(patch["enabled"])

            new_raw_key = str(patch.get("api_key") or "").strip() if "api_key" in patch else ""
            if new_raw_key:
                target["api_key"] = new_raw_key
                target["masked_key"] = mask_secret(new_raw_key)
                target["last_test_status"] = None
                target["last_test_message"] = None
                target["last_tested_at"] = None

            target["provider"] = next_provider
            target["base_url"] = next_url
            target["updated_at"] = _utc_now()
            self._write_entries_unlocked(entries)
            return self.to_public_meta(target)

    def delete_key(self, key_id: str) -> bool:
        with self._lock:
            entries, _, read_only, warning = self._read_state_unlocked()
            if read_only:
                raise VaultReadOnlyError(warning or "保险库处于只读降级状态")
            remaining = [e for e in entries if e["key_id"] != key_id]
            if len(remaining) == len(entries):
                raise VaultKeyNotFoundError(f"密钥条目 {key_id!r} 不存在")
            self._write_entries_unlocked(remaining)
            return True

    def test_key(
        self,
        key_id: str,
        *,
        timeout: float = 10.0,
        probe_fn: Callable[..., Any] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            entries, _, read_only, warning = self._read_state_unlocked()
            if read_only:
                raise VaultReadOnlyError(warning or "保险库处于只读降级状态")
            target = next((e for e in entries if e["key_id"] == key_id), None)
            if target is None:
                raise VaultKeyNotFoundError(f"密钥条目 {key_id!r} 不存在")
            base_url = str(target.get("base_url") or "")
            raw_key = str(target.get("api_key") or "")
            masked = str(target.get("masked_key") or mask_secret(raw_key))
            default_model = target.get("default_model")

        started = time.perf_counter()
        ok = False
        message = ""
        probe = probe_fn or _default_probe_endpoint
        try:
            res = probe(base_url, raw_key, default_model=default_model, timeout=timeout)
            if isinstance(res, dict):
                ok = bool(res.get("ok"))
                message = str(res.get("message") or ("连通正常" if ok else "连通性测试未通过"))
            elif isinstance(res, tuple) and len(res) >= 2:
                ok = bool(res[0])
                message = str(res[1])
            else:
                ok = bool(res)
                message = "连通正常" if ok else "连通性测试未通过"
        except httpx.TimeoutException:
            ok = False
            message = "连接超时，请检查服务地址或网络"
        except httpx.HTTPError as exc:
            ok = False
            message = f"网络请求失败：{type(exc).__name__}: {exc}"
        except Exception as exc:  # noqa: BLE001
            ok = False
            message = f"探测异常：{type(exc).__name__}: {exc}"

        latency_ms = int(round((time.perf_counter() - started) * 1000))
        clean_msg = sanitize_secret_text(message, raw_key, masked)
        status: Literal["ok", "error"] = "ok" if ok else "error"
        tested_at = _utc_now()

        with self._lock:
            entries, _, ro_after, _ = self._read_state_unlocked()
            if not ro_after:
                entry = next((e for e in entries if e["key_id"] == key_id), None)
                if entry is not None:
                    entry["last_test_status"] = status
                    entry["last_test_message"] = clean_msg
                    entry["last_tested_at"] = tested_at
                    entry["updated_at"] = tested_at
                    try:
                        self._write_entries_unlocked(entries)
                    except VaultReadOnlyError:
                        pass

        return {
            "key_id": key_id,
            "ok": ok,
            "status": status,
            "message": clean_msg,
            "latency_ms": latency_ms,
            "tested_at": tested_at,
        }

    def set_mcp_secrets(self, server_id: str, secrets: dict[str, str]) -> dict[str, str]:
        """写入并覆盖某个自定义 MCP 服务的敏感凭据到仓库外 ~/.skybot/secrets.json，只返回脱敏映射。"""
        clean_id = str(server_id or "").strip()
        if not clean_id:
            raise ValueError("server_id 不能为空")
        with self._lock:
            entries, _, read_only, warning = self._read_state_unlocked()
            if read_only:
                raise VaultReadOnlyError(warning or "仓库外保险库处于只读保护模式")
            mcp_map = self._read_mcp_secrets_map_unlocked()
            current = dict(mcp_map.get(clean_id) or {})
            for k, v in (secrets or {}).items():
                key_name = str(k or "").strip()
                if not key_name:
                    continue
                val_str = str(v or "")
                if val_str:
                    current[key_name] = val_str
                else:
                    current.pop(key_name, None)
            if current:
                mcp_map[clean_id] = current
            else:
                mcp_map.pop(clean_id, None)
            self._write_entries_unlocked(entries, mcp_secrets=mcp_map)
            return {k: mask_secret(val) for k, val in current.items()}

    def get_mcp_secrets(self, server_id: str) -> dict[str, str]:
        """仅供服务端内部启动或探活 MCP 时读取明文凭据，绝不直接暴露给前端响应。"""
        clean_id = str(server_id or "").strip()
        if not clean_id:
            return {}
        with self._lock:
            _, _, read_only, _ = self._read_state_unlocked()
            if read_only:
                return {}
            return dict(self._read_mcp_secrets_map_unlocked().get(clean_id) or {})

    def get_mcp_masked_secrets(self, server_id: str) -> dict[str, str]:
        """返回自定义 MCP 服务在保险库中的脱敏凭据映射（供前端展示，不含明文）。"""
        raw = self.get_mcp_secrets(server_id)
        return {k: mask_secret(v) for k, v in raw.items()}

    def delete_mcp_secrets(self, server_id: str) -> None:
        clean_id = str(server_id or "").strip()
        if not clean_id:
            return
        with self._lock:
            entries, _, read_only, _ = self._read_state_unlocked()
            if read_only:
                return
            mcp_map = self._read_mcp_secrets_map_unlocked()
            if clean_id in mcp_map:
                mcp_map.pop(clean_id, None)
                self._write_entries_unlocked(entries, mcp_secrets=mcp_map)


class QuotaSettingsStore:
    """管理仓库外 ~/.skybot/settings.json 的全局默认额度通道。"""

    def __init__(self, storage_path: str | os.PathLike | None = None):
        self._explicit_path = Path(storage_path) if storage_path is not None else None
        self._lock = threading.Lock()
        assert_outside_repo(self.storage_path)

    @property
    def storage_path(self) -> Path:
        raw = self._explicit_path if self._explicit_path is not None else Path(
            os.getenv("SKYBOT_SETTINGS_PATH") or DEFAULT_SETTINGS_PATH
        )
        return assert_outside_repo(raw)

    def _read_unlocked(self) -> dict[str, Any]:
        path = self.storage_path
        if not path.is_file():
            return {"default_channel": None}
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                ch = data.get("default_channel")
                return {
                    "default_channel": ch if ch in ("local_cli", "api") else None,
                    "updated_at": data.get("updated_at"),
                }
        except (OSError, json.JSONDecodeError):
            pass
        return {"default_channel": None}

    def get_default_channel(self, local_ready_count: int = 0) -> Literal["local_cli", "api"]:
        with self._lock:
            saved = self._read_unlocked().get("default_channel")
            if saved in ("local_cli", "api"):
                return saved  # type: ignore[return-value]
            return "local_cli" if local_ready_count > 0 else "api"

    def set_default_channel(self, channel: Literal["local_cli", "api"]) -> Literal["local_cli", "api"]:
        if channel not in ("local_cli", "api"):
            raise ValueError(f"非法的默认通道：{channel!r}")
        with self._lock:
            current = self._read_unlocked()
            current["default_channel"] = channel
            current["updated_at"] = _utc_now()
            _atomic_write_json(self.storage_path, current)
            return channel


secrets_vault = SecretsVault()
quota_settings = QuotaSettingsStore()
