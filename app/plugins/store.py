# app/plugins/store.py
# =====================================================
# B4-1 统一插件中心：Skills / 自定义 MCP 服务 / 本机开发 CLI / 内置 Skybot 元技能
#
# 存储边界与安全红线：
#   1. 全局 Skills 位于 ~/.skybot/skills/<slug>/SKILL.md（含 4 个内置 Skybot 元技能）；
#      项目 Skills 位于 <workspace>/.skybot/skills/<slug>/SKILL.md；
#   2. 自定义 MCP 配置：全局在 ~/.skybot/mcp_servers.json，项目在 <workspace>/.skybot/mcp_servers.json；
#      敏感环境变量与 Auth Token 自动分流至仓库外 Vault（~/.skybot/secrets.json），绝不明文写入配置文件；
#   3. MCP 探活走真实 stdio 子进程 JSON-RPC（initialize + tools/list）与 HTTP 请求，严格限时清理并脱敏报错；
#   4. 全部全局路径写盘前强制 assert_outside_repo，绝不写入代码仓库内。
# =====================================================

from __future__ import annotations

import copy
import json
import logging
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

from app.core.secrets_vault import (
    DEFAULT_SKYBOT_HOME,
    SecretsVault,
    assert_outside_repo,
    display_user_path,
    sanitize_secret_text,
    secrets_vault as default_secrets_vault,
)

logger = logging.getLogger(__name__)

_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
_SECRET_KEY_RE = re.compile(r"(?:key|token|secret|password|passwd|auth|credential)", re.IGNORECASE)

BUILTIN_META_SKILLS: tuple[dict[str, str], ...] = (
    {
        "slug": "skybot-guide",
        "name": "Skybot 配置向导",
        "description": "只读读取本机配置与帮助文档，解答 Skybot 设置、通道与故障排查问题。",
        "body": (
            "# /skybot-guide · Skybot 只读配置向导\n\n"
            "触发本技能时，请以**只读诊断专家**视角回答用户问题：\n"
            "1. 仅读取安全脱敏的本机配置与状态摘要（绝不输出或索要明文 API Key / Token）。\n"
            "2. 清晰说明双通道（本机订阅账号 CLI vs API Key 按量通道）互不自动回落的规则。\n"
            "3. 给出简洁可操作的核查步骤与对应设置页面路径。\n"
        ),
    },
    {
        "slug": "skybot-operate",
        "name": "Skybot 控制台管家",
        "description": "通过自然语言对话直接协助修改设置、创建自动化调度与管理 Bot。",
        "body": (
            "# /skybot-operate · Skybot 对话式运维操作\n\n"
            "触发本技能时，协助用户完成工作台操作与编排：\n"
            "1. 清晰拆解用户想调整的设置、自动化规则（最短 10 分钟间隔、错过不补跑）或 Bot 参数。\n"
            "2. 对涉及删除、切换收费通道或高危命令的改动，先列出参数摘要并征求确认再落实。\n"
            "3. 操作完成后回报具体变更位置与验证方式。\n"
        ),
    },
    {
        "slug": "skybot-doc",
        "name": "Skybot 文档沉淀",
        "description": "将当前讨论结论、PRD、评测报告或周报正式沉淀为知识库 / 文件库文档卡片。",
        "body": (
            "# /skybot-doc · Skybot 文档沉淀\n\n"
            "触发本技能时，请把对话结论整理为结构化 Markdown 文档：\n"
            "1. 包含标题、背景与目标、关键决策（含原因）、行动项 / 验收清单、参考文件。\n"
            "2. 只引用本次会话或真实文件里出现过的事实与路径，不编造未核对信息。\n"
            "3. 提示用户可直接保存到工作区文档或知识库中归档。\n"
        ),
    },
    {
        "slug": "skybot-eval",
        "name": "Skybot 独立复验官",
        "description": "仅点名时运行，从独立审计视角复验已有代码与产物质量并给出改进建议。",
        "body": (
            "# /skybot-eval · Skybot 独立复验官\n\n"
            "仅在用户显式点名 `/skybot-eval` 时执行独立复核：\n"
            "1. 不盲从先前结论，先核对目标需求、验收标准与实际文件/测试输出。\n"
            "2. 逐项指出潜在边界漏洞、回归风险与可验证的改进项（按严重程度分级）。\n"
            "3. 所有判定均附带明确文件路径、命令或证据，未核实项如实标注未核。\n"
        ),
    },
)

BUILTIN_META_BY_SLUG: dict[str, dict[str, str]] = {item["slug"]: item for item in BUILTIN_META_SKILLS}


class PluginStoreError(Exception):
    """插件中心异常基类。"""


class PluginNotFoundError(PluginStoreError, LookupError):
    """目标 Skill 或 MCP 服务不存在。"""


class PluginValidationError(PluginStoreError, ValueError):
    """插件参数或安全校验失败。"""


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _atomic_write_text(path: Path, text: str, *, enforce_outside_repo: bool = False) -> None:
    resolved = assert_outside_repo(path) if enforce_outside_repo else path.expanduser().resolve()
    resolved.parent.mkdir(parents=True, exist_ok=True)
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
            tmp.write(text)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp_name = tmp.name
        for attempt in range(5):
            try:
                os.replace(tmp_name, resolved)
                tmp_name = None
                return
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.02 * (attempt + 1))
    finally:
        if tmp_name and os.path.exists(tmp_name):
            try:
                os.remove(tmp_name)
            except OSError:
                pass


def _render_skill_markdown(name: str, description: str, content: str) -> str:
    clean_body = str(content or "").strip()
    if clean_body.startswith("---\n"):
        # 更新已有 frontmatter 中的 name / description
        parts = clean_body.split("\n---\n", 1)
        if len(parts) == 2:
            clean_body = parts[1].strip()
    safe_name = name.replace('"', "'").strip()
    safe_desc = description.replace('"', "'").strip()
    return f'---\nname: "{safe_name}"\ndescription: "{safe_desc}"\n---\n\n{clean_body}\n'


def _parse_skill_markdown(raw_text: str, slug: str) -> tuple[str, str, str]:
    """解析 SKILL.md，返回 (name, description, content)。"""
    text = str(raw_text or "")
    name = slug
    description = ""
    body = text

    if text.startswith("---"):
        lines = text.splitlines()
        end_idx = None
        for idx in range(1, min(len(lines), 40)):
            if lines[idx].strip() == "---":
                end_idx = idx
                break
        if end_idx is not None:
            fm_lines = lines[1:end_idx]
            for ln in fm_lines:
                if ":" not in ln:
                    continue
                k, v = ln.split(":", 1)
                key = k.strip().lower()
                val = v.strip().strip('"').strip("'")
                if key == "name" and val:
                    name = val
                elif key == "description":
                    description = val
            body = "\n".join(lines[end_idx + 1 :]).strip()

    if name == slug:
        for ln in body.splitlines():
            s = ln.strip()
            if s.startswith("# "):
                name = s[2:].strip()[:80] or slug
                break

    if not description:
        for ln in body.splitlines():
            s = ln.strip()
            if s and not s.startswith("#"):
                description = s[:160]
                break

    return name, description, body or text


def _split_env_and_secrets(
    env: dict[str, str] | None,
    secret_env: dict[str, str] | None,
    auth_token: str | None = None,
) -> tuple[dict[str, str], dict[str, str]]:
    """把普通环境变量与敏感凭据自动分流；命中 key/token/secret/password 的一律进 Vault。"""
    plain: dict[str, str] = {}
    secrets: dict[str, str] = {}

    for k, v in (env or {}).items():
        key = str(k or "").strip()
        if not key:
            continue
        val = str(v or "")
        if _SECRET_KEY_RE.search(key):
            if val:
                secrets[key] = val
        else:
            plain[key] = val

    for k, v in (secret_env or {}).items():
        key = str(k or "").strip()
        if not key:
            continue
        secrets[key] = str(v or "")

    if auth_token is not None:
        tok = str(auth_token or "").strip()
        if tok:
            secrets["AUTH_TOKEN"] = tok

    return plain, secrets


def _sanitize_secrets(text: str, raw_secrets: dict[str, str], masked_secrets: dict[str, str]) -> str:
    out = str(text or "")
    for k, raw in raw_secrets.items():
        if raw:
            out = sanitize_secret_text(out, raw, masked_secrets.get(k, "••••"))
    return out


# =====================================================================
# 本机开发 CLI 探测
# =====================================================================

_CLI_CACHE_LOCK = threading.Lock()
_CLI_CACHE: list[dict[str, Any]] | None = None
_CLI_CACHE_TS: float = 0.0
_CLI_CACHE_TTL_SEC = 15.0


def _run_short_cmd(args: list[str], *, timeout: float = 2.5) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            args,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
        )
        return proc.returncode, (proc.stdout or "").strip(), (proc.stderr or "").strip()
    except subprocess.TimeoutExpired:
        return -1, "", "执行超时"
    except OSError as exc:
        return -2, "", str(exc)


def _probe_single_cli(tool_id: str, display_name: str) -> dict[str, Any]:
    exe = shutil.which(tool_id)
    if not exe and tool_id == "python":
        exe = sys.executable or shutil.which("python3")
    if not exe:
        return {
            "id": tool_id,
            "name": display_name,
            "installed": False,
            "logged_in": False,
            "version": None,
            "executable": None,
            "status_label": "未安装",
            "detail": f"PATH 上未检测到 {tool_id}",
        }

    rc, out, err = _run_short_cmd([exe, "--version"])
    ver_line = (out or err).splitlines()[0].strip() if (out or err) else "已安装"

    logged_in = True
    status_label = "已就绪"
    detail = ver_line

    if tool_id == "git":
        _, uname, _ = _run_short_cmd([exe, "config", "--get", "user.name"])
        _, uemail, _ = _run_short_cmd([exe, "config", "--get", "user.email"])
        if uname or uemail:
            detail = f"{uname} <{uemail}>".strip()
            status_label = "已配置身份"
        else:
            logged_in = False
            status_label = "已安装（未设 git user）"
            detail = "建议设置 git config user.name / user.email"
    elif tool_id == "gh":
        gh_rc, gh_out, gh_err = _run_short_cmd([exe, "auth", "status"])
        if gh_rc == 0:
            logged_in = True
            status_label = "已登录 GitHub"
            acct_line = next((ln.strip() for ln in (gh_out + "\n" + gh_err).splitlines() if "account" in ln.lower()), "")
            detail = acct_line[:120] if acct_line else ver_line
        else:
            logged_in = False
            status_label = "未登录"
            detail = "可运行 gh auth login 登录"
    elif tool_id == "docker":
        dk_rc, dk_out, _ = _run_short_cmd([exe, "info", "--format", "{{.ServerVersion}}"])
        if dk_rc == 0 and dk_out:
            logged_in = True
            status_label = "守护进程运行中"
            detail = f"Engine {dk_out.splitlines()[0]}"
        else:
            logged_in = False
            status_label = "已安装（守护未运行）"
            detail = "Docker CLI 已安装，后台守护未启动"

    return {
        "id": tool_id,
        "name": display_name,
        "installed": True,
        "logged_in": logged_in,
        "version": ver_line[:80],
        "executable": exe,
        "status_label": status_label,
        "detail": detail,
    }


def detect_cli_tools(*, force_refresh: bool = False) -> list[dict[str, Any]]:
    global _CLI_CACHE, _CLI_CACHE_TS
    now = time.monotonic()
    with _CLI_CACHE_LOCK:
        if not force_refresh and _CLI_CACHE is not None and (now - _CLI_CACHE_TS) < _CLI_CACHE_TTL_SEC:
            return copy.deepcopy(_CLI_CACHE)

    specs = (
        ("git", "Git"),
        ("gh", "GitHub CLI (gh)"),
        ("docker", "Docker"),
        ("node", "Node.js"),
        ("python", "Python"),
    )
    results = [_probe_single_cli(tid, label) for tid, label in specs]
    with _CLI_CACHE_LOCK:
        _CLI_CACHE = copy.deepcopy(results)
        _CLI_CACHE_TS = time.monotonic()
    return results


# =====================================================================
# 真实 MCP JSON-RPC 2.0 探活（stdio 子进程 + HTTP）
# =====================================================================

def _read_jsonrpc_message(
    stream_queue: queue.Queue[bytes | None],
    *,
    deadline: float,
    raw_buffer: bytearray,
) -> dict[str, Any] | None:
    """从队列读取一条 JSON-RPC 消息（同时兼容换行分隔 JSON 与 LSP Content-Length 帧）。"""
    while True:
        # 1. 检查缓冲中是否已有 Content-Length 帧
        buf_bytes = bytes(raw_buffer)
        if buf_bytes.lower().startswith(b"content-length:"):
            sep_idx = buf_bytes.find(b"\r\n\r\n")
            sep_len = 4
            if sep_idx < 0:
                sep_idx = buf_bytes.find(b"\n\n")
                sep_len = 2
            if sep_idx >= 0:
                header_text = buf_bytes[:sep_idx].decode("ascii", errors="ignore")
                m_len = re.search(r"content-length:\s*(\d+)", header_text, re.IGNORECASE)
                if m_len:
                    need = int(m_len.group(1))
                    total = sep_idx + sep_len + need
                    if len(raw_buffer) >= total:
                        payload = bytes(raw_buffer[sep_idx + sep_len : total])
                        del raw_buffer[:total]
                        return json.loads(payload.decode("utf-8"))
        elif b"\n" in buf_bytes:
            nl_idx = raw_buffer.find(b"\n")
            line = bytes(raw_buffer[:nl_idx]).strip()
            del raw_buffer[: nl_idx + 1]
            if not line:
                continue
            if line.startswith(b"{"):
                return json.loads(line.decode("utf-8"))
            # 忽略子进程非 JSON 诊断日志行
            continue

        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return None
        try:
            chunk = stream_queue.get(timeout=min(0.25, remaining))
        except queue.Empty:
            continue
        if chunk is None:
            # 流结束时尝试把剩余缓冲当作单行 JSON 解析
            leftover = bytes(raw_buffer).strip()
            raw_buffer.clear()
            if leftover.startswith(b"{"):
                return json.loads(leftover.decode("utf-8"))
            return None
        raw_buffer.extend(chunk)


def _probe_stdio_mcp(
    command: str,
    args: list[str],
    env_vars: dict[str, str],
    *,
    timeout: float = 4.0,
) -> tuple[bool, list[str], str]:
    cmd_clean = str(command or "").strip()
    if not cmd_clean:
        return False, [], "stdio 模式必须填写可执行命令"

    merged_env = os.environ.copy()
    merged_env.update(env_vars)

    resolved_exe = cmd_clean if Path(cmd_clean).is_file() else shutil.which(cmd_clean, path=merged_env.get("PATH"))
    if not resolved_exe:
        return False, [], f"未在 PATH 中找到命令：{cmd_clean}"

    proc: subprocess.Popen[bytes] | None = None
    try:
        proc = subprocess.Popen(
            [resolved_exe, *[str(a) for a in args]],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=merged_env,
        )
        out_q: queue.Queue[bytes | None] = queue.Queue()
        stderr_chunks: list[str] = []

        def _reader_stdout() -> None:
            assert proc is not None and proc.stdout is not None
            try:
                while True:
                    line = proc.stdout.readline()
                    if not line:
                        break
                    out_q.put(line)
            finally:
                out_q.put(None)

        def _reader_stderr() -> None:
            assert proc is not None and proc.stderr is not None
            try:
                data = proc.stderr.read(2048)
                if data:
                    stderr_chunks.append(data.decode("utf-8", errors="replace").strip())
            except Exception:
                pass

        t_out = threading.Thread(target=_reader_stdout, daemon=True)
        t_err = threading.Thread(target=_reader_stderr, daemon=True)
        t_out.start()
        t_err.start()

        assert proc.stdin is not None
        init_req = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "skybot", "version": "1.0"},
            },
        }
        inited_notif = {
            "jsonrpc": "2.0",
            "method": "notifications/initialized",
            "params": {},
        }
        tools_req = {
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list",
            "params": {},
        }
        proc.stdin.write((json.dumps(init_req) + "\n").encode("utf-8"))
        proc.stdin.flush()

        deadline = time.monotonic() + timeout
        buf = bytearray()
        got_init = False
        got_tools: list[str] | None = None
        rpc_error: str | None = None

        while time.monotonic() < deadline:
            msg = _read_jsonrpc_message(out_q, deadline=deadline, raw_buffer=buf)
            if msg is None:
                break
            if msg.get("id") == 1:
                if "error" in msg:
                    rpc_error = f"MCP 初始化被拒绝：{msg['error']}"
                    break
                got_init = True
                proc.stdin.write((json.dumps(inited_notif) + "\n" + json.dumps(tools_req) + "\n").encode("utf-8"))
                proc.stdin.flush()
            elif msg.get("id") == 2:
                if "error" in msg:
                    rpc_error = f"获取工具列表失败：{msg['error']}"
                    break
                tools = ((msg.get("result") or {}).get("tools")) or []
                got_tools = [str(t.get("name") or "") for t in tools if isinstance(t, dict) and t.get("name")]
                break

        if rpc_error:
            return False, [], rpc_error
        if got_tools is not None:
            return True, got_tools, f"握手成功，已发现 {len(got_tools)} 个工具"
        if got_init:
            return False, [], "已完成 initialize 握手，但 tools/list 超时未响应"
        err_hint = (stderr_chunks[0][:180] if stderr_chunks else "")
        if err_hint:
            return False, [], f"MCP 进程启动异常：{err_hint}"
        return False, [], f"MCP 握手超时（>{timeout:.1f}s 未返回 JSON-RPC initialize 响应）"
    except OSError as exc:
        return False, [], f"启动 MCP 进程失败：{exc}"
    finally:
        if proc is not None:
            try:
                if proc.poll() is None:
                    proc.terminate()
                    proc.wait(timeout=0.8)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass


def _parse_mcp_http_payload(resp: httpx.Response) -> dict[str, Any] | None:
    ctype = (resp.headers.get("content-type") or "").lower()
    if "text/event-stream" in ctype:
        for ln in resp.text.splitlines():
            if ln.startswith("data:"):
                payload_str = ln[5:].strip()
                if payload_str.startswith("{"):
                    try:
                        return json.loads(payload_str)
                    except json.JSONDecodeError:
                        continue
        return None
    try:
        data = resp.json()
        return data if isinstance(data, dict) else None
    except ValueError:
        return None


def _probe_http_mcp(
    url: str,
    secrets: dict[str, str],
    *,
    timeout: float = 5.0,
) -> tuple[bool, list[str], str]:
    clean_url = str(url or "").strip()
    parsed = urlparse(clean_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return False, [], "HTTP MCP 地址必须以 http:// 或 https:// 开头并包含有效主机名"

    headers: dict[str, str] = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    tok = secrets.get("AUTH_TOKEN") or secrets.get("BEARER_TOKEN") or ""
    if tok:
        headers["Authorization"] = f"Bearer {tok}"

    try:
        with httpx.Client(timeout=timeout) as client:
            init_resp = client.post(
                clean_url,
                headers=headers,
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {
                        "protocolVersion": "2024-11-05",
                        "capabilities": {},
                        "clientInfo": {"name": "skybot", "version": "1.0"},
                    },
                },
            )
            if init_resp.status_code >= 400:
                return False, [], f"远程 MCP 返回 HTTP {init_resp.status_code}"

            session_id = init_resp.headers.get("Mcp-Session-Id") or init_resp.headers.get("mcp-session-id")
            if session_id:
                headers["Mcp-Session-Id"] = session_id

            init_json = _parse_mcp_http_payload(init_resp)
            if init_json and "error" in init_json:
                return False, [], f"MCP 初始化失败：{init_json['error']}"

            tools_resp = client.post(
                clean_url,
                headers=headers,
                json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
            )
            if tools_resp.status_code >= 400:
                return False, [], f"握手成功但 tools/list 返回 HTTP {tools_resp.status_code}"
            tools_json = _parse_mcp_http_payload(tools_resp)
            if not tools_json:
                return False, [], "远程 MCP 返回格式非有效 JSON-RPC"
            if "error" in tools_json:
                return False, [], f"tools/list 被拒绝：{tools_json['error']}"
            tools = ((tools_json.get("result") or {}).get("tools")) or []
            tool_names = [str(t.get("name") or "") for t in tools if isinstance(t, dict) and t.get("name")]
            return True, tool_names, f"远程握手成功，已发现 {len(tool_names)} 个工具"
    except httpx.TimeoutException:
        return False, [], f"连接远程 MCP 超时（>{timeout:.0f}s）"
    except httpx.HTTPError as exc:
        return False, [], f"网络错误：{type(exc).__name__}: {exc}"


# =====================================================================
# PluginStore 统一仓库
# =====================================================================

class PluginStore:
    """统一扫描与管理全局/项目 Skills、4 个内置元技能、自定义 MCP（Vault 凭据分离）与本机 CLI。"""

    def __init__(
        self,
        *,
        global_skills_dir: Path | None = None,
        global_mcp_path: Path | None = None,
        state_path: Path | None = None,
        project_store: Any = None,
        vault: SecretsVault | None = None,
    ):
        self._explicit_skills_dir = Path(global_skills_dir) if global_skills_dir is not None else None
        self._explicit_mcp_path = Path(global_mcp_path) if global_mcp_path is not None else None
        self._explicit_state_path = Path(state_path) if state_path is not None else None
        self.project_store = project_store
        self.vault = vault if vault is not None else default_secrets_vault
        self._lock = threading.RLock()

    @property
    def global_skills_dir(self) -> Path:
        env = os.environ.get("SKYBOT_SKILLS_DIR", "").strip()
        raw = self._explicit_skills_dir or (Path(env) if env else (DEFAULT_SKYBOT_HOME / "skills"))
        return assert_outside_repo(raw)

    @property
    def global_mcp_path(self) -> Path:
        env = os.environ.get("SKYBOT_MCP_CONFIG_PATH", "").strip()
        raw = self._explicit_mcp_path or (Path(env) if env else (DEFAULT_SKYBOT_HOME / "mcp_servers.json"))
        return assert_outside_repo(raw)

    @property
    def state_path(self) -> Path:
        env = os.environ.get("SKYBOT_PLUGINS_STATE_PATH", "").strip()
        raw = self._explicit_state_path or (Path(env) if env else (DEFAULT_SKYBOT_HOME / "plugins_state.json"))
        return assert_outside_repo(raw)

    def _read_disabled_skills_locked(self) -> set[str]:
        p = self.state_path
        if not p.is_file():
            return set()
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return set()
        if isinstance(raw, dict) and isinstance(raw.get("disabled_skills"), list):
            return {str(x) for x in raw["disabled_skills"] if x}
        return set()

    def _set_skill_enabled_locked(self, skill_id: str, enabled: bool) -> None:
        disabled = self._read_disabled_skills_locked()
        if enabled:
            disabled.discard(skill_id)
        else:
            disabled.add(skill_id)
        payload = {
            "version": 1,
            "disabled_skills": sorted(disabled),
            "updated_at": _utc_now(),
        }
        _atomic_write_text(
            self.state_path,
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            enforce_outside_repo=True,
        )

    def ensure_builtin_meta_skills(self) -> None:
        """确保 4 个内置 Skybot 元技能已写入 ~/.skybot/skills/<slug>/SKILL.md。"""
        base = self.global_skills_dir
        with self._lock:
            for meta in BUILTIN_META_SKILLS:
                skill_file = base / meta["slug"] / "SKILL.md"
                if not skill_file.exists():
                    rendered = _render_skill_markdown(meta["name"], meta["description"], meta["body"])
                    _atomic_write_text(skill_file, rendered, enforce_outside_repo=True)

    def _validate_slug(self, slug: str) -> str:
        clean = str(slug or "").strip().lower()
        if not _SLUG_RE.match(clean):
            raise PluginValidationError("Skill 标识（slug）仅支持小写字母、数字、短横线或下划线（1~48位）")
        return clean

    def _resolve_project_workspace(self, project_id: str | None) -> tuple[Path, str]:
        if not project_id or self.project_store is None:
            raise PluginValidationError("项目级插件必须选择绑定了有效本地目录的工作区项目")
        proj = self.project_store.get_project(str(project_id))
        if proj is None:
            raise PluginNotFoundError(f"项目 {project_id!r} 不存在")
        ws_raw = str(proj.get("workspace_path") or "").strip()
        if not ws_raw:
            raise PluginValidationError(f"项目「{proj.get('name') or project_id}」尚未绑定本地文件夹")
        return Path(ws_raw).expanduser().resolve(), str(proj.get("name") or project_id)

    def _scan_skills_in_dir(
        self,
        root_dir: Path,
        *,
        scope: str,
        project_id: str | None,
        project_name: str | None,
        disabled_set: set[str],
    ) -> list[dict[str, Any]]:
        if not root_dir.is_dir():
            return []
        records: list[dict[str, Any]] = []
        for entry in sorted(root_dir.iterdir(), key=lambda p: p.name.lower()):
            if not entry.is_dir() or not _SLUG_RE.match(entry.name):
                continue
            skill_md = entry / "SKILL.md"
            if not skill_md.is_file():
                continue
            slug = entry.name
            is_meta = (scope != "project") and (slug in BUILTIN_META_BY_SLUG)
            eff_scope = "meta" if is_meta else scope
            sid = (
                f"meta--{slug}"
                if is_meta
                else (f"project--{project_id}--{slug}" if scope == "project" else f"global--{slug}")
            )
            try:
                raw_text = skill_md.read_text(encoding="utf-8")
                mtime = datetime.fromtimestamp(skill_md.stat().st_mtime, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            except OSError:
                continue
            name, desc, content = _parse_skill_markdown(raw_text, slug)
            path_disp = (
                display_user_path(skill_md)
                if eff_scope in ("global", "meta")
                else f"<workspace>/.skybot/skills/{slug}/SKILL.md"
            )
            records.append({
                "id": sid,
                "slug": slug,
                "command": f"/{slug}",
                "name": name,
                "description": desc,
                "content": content,
                "scope": eff_scope,
                "is_meta": is_meta,
                "project_id": project_id,
                "project_name": project_name,
                "enabled": sid not in disabled_set,
                "file_path_display": path_disp,
                "updated_at": mtime,
            })
        return records

    def list_skills(self, *, project_id: str | None = None) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        """返回 (custom_skills, meta_skills)。"""
        with self._lock:
            self.ensure_builtin_meta_skills()
            disabled = self._read_disabled_skills_locked()

            global_all = self._scan_skills_in_dir(
                self.global_skills_dir,
                scope="global",
                project_id=None,
                project_name=None,
                disabled_set=disabled,
            )
            meta_skills = [x for x in global_all if x["is_meta"]]
            custom_skills = [x for x in global_all if not x["is_meta"]]

            if self.project_store is not None:
                try:
                    projs = self.project_store.list_projects()
                except Exception:
                    projs = []
                for proj in projs:
                    pid = str(proj.get("id") or "")
                    if project_id and pid != project_id:
                        continue
                    ws_raw = str(proj.get("workspace_path") or "").strip()
                    if not ws_raw:
                        continue
                    proj_dir = Path(ws_raw).expanduser() / ".skybot" / "skills"
                    custom_skills.extend(
                        self._scan_skills_in_dir(
                            proj_dir,
                            scope="project",
                            project_id=pid,
                            project_name=str(proj.get("name") or pid),
                            disabled_set=disabled,
                        )
                    )

            return custom_skills, meta_skills

    def find_enabled_skill_by_command(self, question: str, *, project_id: str | None = None) -> dict[str, Any] | None:
        text = str(question or "").strip()
        if not text.startswith("/"):
            return None
        first_tok = text.split(None, 1)[0][1:].strip().lower()
        if not first_tok:
            return None
        custom, meta = self.list_skills(project_id=project_id)
        # 项目级 Skill 优先覆盖同名全局 Skill，其次全局与内置元技能
        candidates = [s for s in custom if s.get("project_id") == project_id and project_id] + [
            s for s in custom if not s.get("project_id")
        ] + meta
        for sk in candidates:
            if sk["slug"] == first_tok and sk.get("enabled", True):
                return sk
        return None

    def _resolve_skill_location_locked(self, skill_id: str) -> tuple[Path, str, bool]:
        if skill_id.startswith("meta--"):
            slug = self._validate_slug(skill_id[6:])
            if slug not in BUILTIN_META_BY_SLUG:
                raise PluginNotFoundError(f"元技能 {skill_id!r} 不存在")
            return self.global_skills_dir / slug / "SKILL.md", "meta", True
        if skill_id.startswith("global--"):
            slug = self._validate_slug(skill_id[8:])
            return self.global_skills_dir / slug / "SKILL.md", "global", False
        if skill_id.startswith("project--"):
            rest = skill_id[9:]
            if "--" not in rest:
                raise PluginNotFoundError(f"Skill {skill_id!r} 格式无效")
            pid, slug_raw = rest.rsplit("--", 1)
            slug = self._validate_slug(slug_raw)
            ws, _ = self._resolve_project_workspace(pid)
            return ws / ".skybot" / "skills" / slug / "SKILL.md", "project", False
        raise PluginNotFoundError(f"Skill {skill_id!r} 不存在")

    def create_skill(self, data: dict[str, Any]) -> dict[str, Any]:
        slug = self._validate_slug(str(data.get("slug") or ""))
        name = str(data.get("name") or "").strip() or slug
        desc = str(data.get("description") or "").strip()
        content = str(data.get("content") or "").strip()
        if not content:
            raise PluginValidationError("Skill 提示词正文不能为空")
        scope = str(data.get("scope") or "global")
        if scope not in ("global", "project"):
            raise PluginValidationError(f"不支持的 Skill 作用域：{scope!r}")

        with self._lock:
            self.ensure_builtin_meta_skills()
            if scope == "global":
                if slug in BUILTIN_META_BY_SLUG:
                    raise PluginValidationError(f"标识 {slug!r} 为内置 Skybot 元技能保留名，请更换其他名称")
                target = self.global_skills_dir / slug / "SKILL.md"
                if target.exists():
                    raise PluginValidationError(f"全局 Skill /{slug} 已存在")
                _atomic_write_text(
                    target,
                    _render_skill_markdown(name, desc, content),
                    enforce_outside_repo=True,
                )
                skill_id = f"global--{slug}"
                project_id = None
            else:
                project_id = str(data.get("project_id") or "").strip() or None
                ws, _ = self._resolve_project_workspace(project_id)
                target = ws / ".skybot" / "skills" / slug / "SKILL.md"
                if target.exists():
                    raise PluginValidationError(f"该项目下 Skill /{slug} 已存在")
                _atomic_write_text(
                    target,
                    _render_skill_markdown(name, desc, content),
                    enforce_outside_repo=False,
                )
                skill_id = f"project--{project_id}--{slug}"

            self._set_skill_enabled_locked(skill_id, bool(data.get("enabled", True)))
            custom, meta = self.list_skills(project_id=project_id)
            found = next((s for s in (custom + meta) if s["id"] == skill_id), None)
            if found is None:
                raise PluginNotFoundError(f"Skill {skill_id!r} 创建后读取失败")
            return found

    def update_skill(self, skill_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self.ensure_builtin_meta_skills()
            target, scope, _ = self._resolve_skill_location_locked(skill_id)
            if not target.is_file():
                raise PluginNotFoundError(f"Skill {skill_id!r} 不存在")

            slug = target.parent.name
            cur_name, cur_desc, cur_body = _parse_skill_markdown(target.read_text(encoding="utf-8"), slug)
            new_name = str(patch["name"]).strip() if patch.get("name") is not None else cur_name
            new_desc = str(patch["description"]).strip() if patch.get("description") is not None else cur_desc
            new_body = str(patch["content"]).strip() if patch.get("content") is not None else cur_body
            if any(k in patch for k in ("name", "description", "content")):
                if not new_name or not new_body:
                    raise PluginValidationError("Skill 名称与正文不能为空")
                _atomic_write_text(
                    target,
                    _render_skill_markdown(new_name, new_desc, new_body),
                    enforce_outside_repo=(scope in ("global", "meta")),
                )

            if "enabled" in patch and patch["enabled"] is not None:
                self._set_skill_enabled_locked(skill_id, bool(patch["enabled"]))

            custom, meta = self.list_skills()
            found = next((s for s in (custom + meta) if s["id"] == skill_id), None)
            if found is None:
                raise PluginNotFoundError(f"Skill {skill_id!r} 不存在")
            return found

    def delete_skill(self, skill_id: str) -> bool:
        with self._lock:
            self.ensure_builtin_meta_skills()
            target, scope, is_meta = self._resolve_skill_location_locked(skill_id)
            if is_meta or scope == "meta":
                raise PluginValidationError("内置 Skybot 元技能不可删除，请改用启用/停用开关")
            if not target.exists():
                return False
            shutil.rmtree(target.parent, ignore_errors=True)
            self._set_skill_enabled_locked(skill_id, True)
            return True

    # -----------------------------------------------------------------
    # 自定义 MCP 服务 CRUD + Vault 凭据 + 实时探活
    # -----------------------------------------------------------------

    def _all_mcp_targets(self, project_id_filter: str | None = None) -> list[tuple[Path, str, str | None, str | None]]:
        targets: list[tuple[Path, str, str | None, str | None]] = [(self.global_mcp_path, "global", None, None)]
        if self.project_store is not None:
            try:
                projects = self.project_store.list_projects()
            except Exception:
                projects = []
            for proj in projects:
                pid = str(proj.get("id") or "")
                if project_id_filter and pid != project_id_filter:
                    continue
                ws_raw = str(proj.get("workspace_path") or "").strip()
                if ws_raw:
                    targets.append((
                        Path(ws_raw).expanduser().resolve() / ".skybot" / "mcp_servers.json",
                        "project",
                        pid,
                        str(proj.get("name") or pid),
                    ))
        return targets

    def _read_mcp_file(self, path: Path) -> list[dict[str, Any]]:
        if not path.is_file():
            return []
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning(f"[PluginStore] 读取 {path} 失败：{exc}")
            return []
        items = raw.get("servers") if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        return [copy.deepcopy(it) for it in items if isinstance(it, dict) and it.get("id")]

    def _write_mcp_file(self, path: Path, servers: list[dict[str, Any]], *, scope: str) -> None:
        # 写入磁盘前二次兜底剥离敏感 key，确保 mcp_servers.json 零明文密钥
        sanitized: list[dict[str, Any]] = []
        for s in servers:
            rec = copy.deepcopy(s)
            raw_env = rec.get("env") or {}
            rec["env"] = {str(k): str(v) for k, v in raw_env.items() if not _SECRET_KEY_RE.search(str(k))}
            rec.pop("secret_env", None)
            rec.pop("auth_token", None)
            sanitized.append(rec)
        _atomic_write_text(
            path,
            json.dumps({"version": 1, "servers": sanitized}, ensure_ascii=False, indent=2) + "\n",
            enforce_outside_repo=(scope == "global"),
        )

    def _hydrate_mcp(
        self,
        raw: dict[str, Any],
        *,
        path: Path,
        scope: str,
        project_id: str | None,
        project_name: str | None,
    ) -> dict[str, Any]:
        rec = copy.deepcopy(raw)
        sid = str(rec["id"])
        masked = self.vault.get_mcp_masked_secrets(sid)
        rec["scope"] = scope
        rec["project_id"] = project_id
        rec["project_name"] = project_name
        rec.setdefault("enabled", True)
        rec.setdefault("transport", "stdio")
        rec.setdefault("args", [])
        rec.setdefault("env", {})
        rec["masked_secrets"] = masked
        rec["secret_keys"] = sorted(masked.keys())
        rec.setdefault("health_status", "unknown")
        rec.setdefault("tools_count", 0)
        rec.setdefault("tool_names", [])
        rec["storage_path_display"] = (
            display_user_path(path) if scope == "global" else "<workspace>/.skybot/mcp_servers.json"
        )
        return rec

    def list_mcp_servers(self, *, project_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            out: list[dict[str, Any]] = []
            for path, scope, pid, pname in self._all_mcp_targets(project_id_filter=project_id):
                for raw in self._read_mcp_file(path):
                    out.append(self._hydrate_mcp(raw, path=path, scope=scope, project_id=pid, project_name=pname))
            return out

    def create_mcp_server(self, data: dict[str, Any]) -> dict[str, Any]:
        name = str(data.get("name") or "").strip()
        if not name:
            raise PluginValidationError("MCP 服务名称不能为空")
        transport = str(data.get("transport") or "stdio")
        if transport not in ("stdio", "http"):
            raise PluginValidationError(f"不支持的传输协议：{transport!r}")

        command = (str(data["command"]).strip() if data.get("command") else None)
        args = [str(a) for a in (data.get("args") or []) if str(a).strip()]
        url = (str(data["url"]).strip() if data.get("url") else None)
        if transport == "stdio" and not command:
            raise PluginValidationError("stdio 模式必须填写启动命令（command）")
        if transport == "http":
            parsed = urlparse(url or "")
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                raise PluginValidationError("http 模式必须提供合法的 http:// 或 https:// 地址")

        scope = str(data.get("scope") or "global")
        if scope not in ("global", "project"):
            raise PluginValidationError(f"不支持的作用域：{scope!r}")

        project_id: str | None = None
        project_name: str | None = None
        if scope == "project":
            project_id = str(data.get("project_id") or "").strip() or None
            ws, project_name = self._resolve_project_workspace(project_id)
            target_path = ws / ".skybot" / "mcp_servers.json"
        else:
            target_path = self.global_mcp_path

        plain_env, secrets = _split_env_and_secrets(
            data.get("env"),
            data.get("secret_env"),
            data.get("auth_token"),
        )
        now = _utc_now()
        server_id = f"mcp-{uuid.uuid4().hex[:8]}"
        record = {
            "id": server_id,
            "name": name,
            "transport": transport,
            "enabled": bool(data.get("enabled", True)),
            "command": command if transport == "stdio" else None,
            "args": args if transport == "stdio" else [],
            "url": url if transport == "http" else None,
            "env": plain_env,
            "health_status": "unknown",
            "health_message": None,
            "tools_count": 0,
            "tool_names": [],
            "last_checked_at": None,
            "created_at": now,
            "updated_at": now,
        }

        with self._lock:
            existing = self._read_mcp_file(target_path)
            existing.insert(0, record)
            self._write_mcp_file(target_path, existing, scope=scope)
            if secrets:
                self.vault.set_mcp_secrets(server_id, secrets)
            return self._hydrate_mcp(
                record,
                path=target_path,
                scope=scope,
                project_id=project_id,
                project_name=project_name,
            )

    def _find_mcp_location_locked(
        self, server_id: str
    ) -> tuple[Path, str, str | None, str | None, list[dict[str, Any]], int] | None:
        for path, scope, pid, pname in self._all_mcp_targets():
            items = self._read_mcp_file(path)
            for idx, it in enumerate(items):
                if it.get("id") == server_id:
                    return path, scope, pid, pname, items, idx
        return None

    def update_mcp_server(self, server_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            found = self._find_mcp_location_locked(server_id)
            if found is None:
                raise PluginNotFoundError(f"MCP 服务 {server_id!r} 不存在")
            path, scope, pid, pname, items, idx = found
            rec = copy.deepcopy(items[idx])

            if "name" in patch and patch["name"] is not None:
                n = str(patch["name"]).strip()
                if not n:
                    raise PluginValidationError("MCP 服务名称不能为空")
                rec["name"] = n
            if "enabled" in patch and patch["enabled"] is not None:
                rec["enabled"] = bool(patch["enabled"])
            if "transport" in patch and patch["transport"] in ("stdio", "http"):
                rec["transport"] = patch["transport"]
            if "command" in patch:
                rec["command"] = (str(patch["command"]).strip() if patch["command"] else None)
            if "args" in patch and patch["args"] is not None:
                rec["args"] = [str(a) for a in patch["args"] if str(a).strip()]
            if "url" in patch:
                rec["url"] = (str(patch["url"]).strip() if patch["url"] else None)

            if rec["transport"] == "stdio" and not rec.get("command"):
                raise PluginValidationError("stdio 模式必须保留可执行命令（command）")
            if rec["transport"] == "http":
                parsed = urlparse(rec.get("url") or "")
                if parsed.scheme not in ("http", "https") or not parsed.netloc:
                    raise PluginValidationError("http 模式必须提供合法的 http:// 或 https:// 地址")

            plain_env, secrets_from_patch = _split_env_and_secrets(
                patch.get("env") if "env" in patch else rec.get("env"),
                patch.get("secret_env"),
                patch.get("auth_token"),
            )
            if "env" in patch:
                rec["env"] = plain_env
            if secrets_from_patch:
                self.vault.set_mcp_secrets(server_id, secrets_from_patch)

            rec["updated_at"] = _utc_now()
            items[idx] = rec
            self._write_mcp_file(path, items, scope=scope)
            return self._hydrate_mcp(rec, path=path, scope=scope, project_id=pid, project_name=pname)

    def delete_mcp_server(self, server_id: str) -> bool:
        with self._lock:
            found = self._find_mcp_location_locked(server_id)
            if found is None:
                return False
            path, scope, _, _, items, idx = found
            items.pop(idx)
            self._write_mcp_file(path, items, scope=scope)
            self.vault.delete_mcp_secrets(server_id)
            return True

    def probe_mcp_server(self, server_id: str) -> dict[str, Any]:
        with self._lock:
            found = self._find_mcp_location_locked(server_id)
            if found is None:
                raise PluginNotFoundError(f"MCP 服务 {server_id!r} 不存在")
            _, _, _, _, items, idx = found
            target = copy.deepcopy(items[idx])

        raw_secrets = self.vault.get_mcp_secrets(server_id)
        masked_secrets = self.vault.get_mcp_masked_secrets(server_id)
        started = time.perf_counter()

        if target.get("transport") == "http":
            ok, tool_names, raw_msg = _probe_http_mcp(str(target.get("url") or ""), raw_secrets)
        else:
            env_vars = {**dict(target.get("env") or {}), **raw_secrets}
            ok, tool_names, raw_msg = _probe_stdio_mcp(
                str(target.get("command") or ""),
                list(target.get("args") or []),
                env_vars,
            )

        duration_ms = max(1, int(round((time.perf_counter() - started) * 1000)))
        clean_msg = _sanitize_secrets(raw_msg, raw_secrets, masked_secrets)
        checked_at = _utc_now()

        with self._lock:
            found_after = self._find_mcp_location_locked(server_id)
            if found_after is None:
                raise PluginNotFoundError(f"MCP 服务 {server_id!r} 在探活期间被删除")
            path, scope, pid, pname, items_after, idx_after = found_after
            rec = copy.deepcopy(items_after[idx_after])
            rec["health_status"] = "ok" if ok else "error"
            rec["health_message"] = clean_msg
            rec["tools_count"] = len(tool_names) if ok else 0
            rec["tool_names"] = tool_names[:40] if ok else []
            rec["last_checked_at"] = checked_at
            rec["updated_at"] = checked_at
            items_after[idx_after] = rec
            self._write_mcp_file(path, items_after, scope=scope)
            hydrated = self._hydrate_mcp(rec, path=path, scope=scope, project_id=pid, project_name=pname)

        return {
            "server": hydrated,
            "ok": ok,
            "tools_count": len(tool_names) if ok else 0,
            "tool_names": tool_names[:40] if ok else [],
            "message": clean_msg,
            "duration_ms": duration_ms,
        }

    def get_overview(
        self,
        *,
        project_id: str | None = None,
        refresh_cli: bool = False,
    ) -> dict[str, Any]:
        skills, meta_skills = self.list_skills(project_id=project_id)
        mcp_servers = self.list_mcp_servers(project_id=project_id)
        cli_tools = detect_cli_tools(force_refresh=refresh_cli)
        return {
            "skills": skills,
            "meta_skills": meta_skills,
            "mcp_servers": mcp_servers,
            "cli_tools": cli_tools,
            "counts": {
                "total": len(skills) + len(meta_skills) + len(mcp_servers) + len(cli_tools),
                "skills": len(skills),
                "meta_skills": len(meta_skills),
                "mcp_servers": len(mcp_servers),
                "cli_tools": len(cli_tools),
            },
        }
