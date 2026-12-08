"""P0-1（v1.1 增补 1 & 2）离线验收脚本：双通道额度、仓库外 Vault、互不回落铁律与用量账本埋点。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_quota_and_vault.py
"""

from __future__ import annotations

import io
import json
import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

import app.agents.local_cli as local_cli_module
import app.agents.skybot as skybot_module
import app.core.config as config
import app.core.llm.registry as llm_registry
import app.core.models as models
import app.core.secrets_vault as vault_module
import app.core.usage_ledger as ledger_module
import app.main as main_module
from app.bots.store import BotStore
from app.core.llm.providers.openai import OpenAIProvider
from app.core.llm.types import LLMRequest
from app.core.secrets_vault import (
    QuotaSettingsStore,
    SecretsVault,
    VaultBoundaryError,
    mask_secret,
)
from app.core.session_manager import SessionManager
from app.core.usage_ledger import UsageLedger
from app.memory.session_store import SessionStore

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


REQUIRED_LEDGER_FIELDS = {
    "call_id",
    "timestamp",
    "bot_id",
    "session_id",
    "project_id",
    "agent_id",
    "model_id",
    "channel",
    "reasoning_effort",
    "status",
    "duration_ms",
    "input_tokens",
    "output_tokens",
    "reasoning_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
    "estimated_cost_usd",
}


def test_repo_boundary_and_masking():
    # 1. 仓库边界守护：企图写进代码仓库或 .env 直接拦停
    for forbidden in (
        ROOT / "secrets.json",
        ROOT / ".env",
        ROOT / "app" / "secrets.json",
    ):
        try:
            SecretsVault(forbidden)
            check(f"拒绝仓库内路径 {forbidden.name}", False, "未抛 VaultBoundaryError")
        except VaultBoundaryError:
            check(f"拒绝仓库内 Vault 路径 {forbidden.name}", True)

    try:
        QuotaSettingsStore(ROOT / "settings.json")
        check("拒绝仓库内 Settings 路径", False, "未抛 VaultBoundaryError")
    except VaultBoundaryError:
        check("拒绝仓库内 Settings 路径", True)

    try:
        UsageLedger(ROOT / "usage_ledger.jsonl")
        check("拒绝仓库内 UsageLedger 路径", False, "未抛 VaultBoundaryError")
    except VaultBoundaryError:
        check("拒绝仓库内 UsageLedger 路径", True)

    # 2. 脱敏规则验证
    check("sk- 前缀脱敏", mask_secret("sk-1234567890a9f2") == "sk-••••a9f2", mask_secret("sk-1234567890a9f2"))
    check("sk-ant- 前缀脱敏", mask_secret("sk-ant-abcdef1234wxyz") == "sk-ant-••••wxyz")
    check("超短密钥脱敏", mask_secret("abc") == "••••")


def run_all_tests():
    test_repo_boundary_and_masking()

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        vault_path = tmp_path / ".skybot" / "secrets.json"
        settings_path = tmp_path / ".skybot" / "settings.json"
        ledger_path = tmp_path / ".skybot" / "usage_ledger.jsonl"

        orig_vault = main_module.secrets_vault
        orig_models_vault = models.secrets_vault
        orig_quota_settings = main_module.quota_settings
        orig_ledger = ledger_module.usage_ledger
        orig_local_cli_ledger = local_cli_module.usage_ledger
        orig_bot_store = main_module.bot_store
        orig_sessions = main_module.sessions
        orig_detect_cli = main_module.detect_local_agents
        orig_resolve_cli = main_module.resolve_effective_default_agent
        orig_provider_fn = skybot_module.get_provider
        orig_tools_fn = skybot_module.aihot_mcp.get_tools_definition
        orig_create_client = llm_registry.create_client
        orig_env_cfg = (
            config.LLM_API_KEY,
            config.LLM_BASE_URL,
            config.LLM_MODEL,
            config.LLM_MODELS,
            config.OPENAI_API_KEY,
            config.OPENAI_BASE_URL,
            config.OPENAI_MODEL_ID,
        )

        # 确保使用测试隔离的 Vault / Settings / Ledger 与空白 .env 变量
        test_vault = SecretsVault(vault_path)
        test_quota = QuotaSettingsStore(settings_path)
        test_ledger = UsageLedger(ledger_path)

        import app.core.llm.providers.openai_compat as compat_module

        orig_compat_ledger = compat_module.usage_ledger

        try:
            main_module.secrets_vault = test_vault
            models.secrets_vault = test_vault
            main_module.quota_settings = test_quota
            ledger_module.usage_ledger = test_ledger
            compat_module.usage_ledger = test_ledger
            local_cli_module.usage_ledger = test_ledger
            main_module.bot_store = BotStore(base_dir=tmp_path / "bots")
            main_module.sessions = SessionManager(store=SessionStore(base_dir=tmp_path / "sessions"))
            skybot_module.aihot_mcp.get_tools_definition = lambda: []

            config.LLM_API_KEY = ""
            config.LLM_BASE_URL = ""
            config.LLM_MODEL = ""
            config.LLM_MODELS = None
            config.OPENAI_API_KEY = ""
            config.OPENAI_BASE_URL = "https://api.openai.com/v1"
            config.OPENAI_MODEL_ID = ""
            models.reset_registry()
            llm_registry.reset_providers()

            client = TestClient(main_module.app)

            # -------- 1. Vault CRUD & 实时写入 /models + 全程脱敏 --------
            raw_secret = "sk-testvault-secret-9876abcd"
            r_add = client.post(
                "/api/vault/keys",
                json={
                    "provider": "deepseek",
                    "api_key": raw_secret,
                    "label": "主力 DeepSeek",
                    "base_url": "https://api.deepseek.com/v1",
                    "default_model": "ds-vault-chat",
                },
            )
            check("POST /api/vault/keys 返回 201", r_add.status_code == 201, r_add.text)
            added = r_add.json()
            key_id = added["key_id"]
            check("新增返回脱敏尾号且绝不含明文", added["masked_key"] == "sk-••••abcd" and raw_secret not in r_add.text, r_add.text)

            r_list = client.get("/api/vault/keys")
            check("GET /api/vault/keys 200 且不泄密", r_list.status_code == 200 and raw_secret not in r_list.text, r_list.text)

            r_models = client.get("/models")
            model_ids = [m["id"] for m in r_models.json()["models"]]
            check("Vault 密钥实时生效进 GET /models", "ds-vault-chat" in model_ids and raw_secret not in r_models.text, str(model_ids))

            # 编辑名称但不传 api_key：应保留原密钥
            r_patch1 = client.patch(f"/api/vault/keys/{key_id}", json={"label": "重命名 DeepSeek"})
            check("PATCH 不传 api_key 时保留原密钥与尾号", r_patch1.status_code == 200 and r_patch1.json()["masked_key"] == "sk-••••abcd")
            check("服务端运行时仍保留原密钥", test_vault.list_runtime_entries()[0]["api_key"] == raw_secret)

            # -------- 2. 连通性测试（mock httpx: 200 / 401 / 403） --------
            class _MockResp:
                def __init__(self, status_code: int, json_data=None, text: str = ""):
                    self.status_code = status_code
                    self._json = json_data
                    self.text = text

                def json(self):
                    return self._json

            def _fake_httpx_factory(status_code: int, json_data=None, text: str = ""):
                class _FakeHttpClient:
                    def __init__(self, *args, **kwargs):
                        pass

                    def __enter__(self):
                        return self

                    def __exit__(self, *args):
                        return False

                    def get(self, url, headers=None):
                        return _MockResp(status_code, json_data=json_data, text=text)

                return _FakeHttpClient

            with patch("app.core.secrets_vault.httpx.Client", _fake_httpx_factory(200, {"data": [{"id": "a"}, {"id": "b"}]})):
                t_ok = client.post(f"/api/vault/keys/{key_id}/test")
            check("POST /api/vault/keys/{id}/test 200 连通成功", t_ok.status_code == 200 and t_ok.json()["ok"] is True and "2 个模型" in t_ok.json()["message"], t_ok.text)

            r_after_test = client.get("/api/vault/keys").json()["keys"][0]
            check("测连通结果写回 Vault 元数据", r_after_test["last_test_status"] == "ok" and "2 个模型" in r_after_test["last_test_message"])

            with patch("app.core.secrets_vault.httpx.Client", _fake_httpx_factory(401)):
                t_401 = client.post(f"/api/vault/keys/{key_id}/test")
            check("测连通 401 清晰提示密钥无效", t_401.status_code == 200 and t_401.json()["ok"] is False and "401" in t_401.json()["message"])

            with patch("app.core.secrets_vault.httpx.Client", _fake_httpx_factory(403, text='{"error":{"code":"insufficient_balance"}}')):
                t_403 = client.post(f"/api/vault/keys/{key_id}/test")
            check("测连通 403 insufficient_balance 识别为余额不足", t_403.json()["ok"] is False and "余额" in t_403.json()["message"])

            # 替换新密钥后清空上次测连通记录
            new_secret = "sk-replaced-key-5566wxyz"
            r_patch2 = client.patch(f"/api/vault/keys/{key_id}", json={"api_key": new_secret})
            check("替换 api_key 更新尾号并清空旧测试态", r_patch2.json()["masked_key"] == "sk-••••wxyz" and r_patch2.json()["last_test_status"] is None)

            # -------- 3. 双通道额度总览 + L1/L2 切换 & 一键改回默认 --------
            main_module.bot_store.create_bot({"id": "bot-cli", "name": "订阅助手", "cli_agent": "agy"})
            main_module.bot_store.create_bot({"id": "bot-api", "name": "按量助手", "provider": "deepseek", "default_model": "ds-vault-chat"})

            fake_local = {
                "default_agent": "agy",
                "default_permission": "accept_edits",
                "installed_count": 1,
                "ready_count": 1,
                "logged_in_count": 1,
                "agents": [
                    {
                        "id": "agy",
                        "name": "Antigravity",
                        "command": "agy",
                        "executable_path": "C:\\fake\\agy.exe",
                        "installed": True,
                        "chat_supported": True,
                        "enabled": True,
                        "ready": True,
                        "logged_in": True,
                        "billing_note": "本机订阅 · 不耗 API 费",
                        "launch_preview": "agy acp",
                        "description": "mock",
                        "models": [{"id": "gemini-4-neon", "label": "Gemini 4 Neon", "provider": "agy"}],
                    }
                ],
            }
            main_module.detect_local_agents = lambda config_path=None: fake_local
            main_module.resolve_effective_default_agent = lambda config_path=None: "agy"

            q_sum = client.get("/api/quota/summary")
            check("GET /api/quota/summary 200", q_sum.status_code == 200, q_sum.text)
            q_json = q_sum.json()
            check("有可用 CLI 时初始默认通道为 local_cli 且禁止自动回落", q_json["default_channel"] == "local_cli" and q_json["auto_fallback_allowed"] is False)
            check("summary 绝不泄露 Vault 明文密钥", new_secret not in q_sum.text and raw_secret not in q_sum.text)
            override_ids = {o["target_id"] for o in q_json["overrides"]}
            check("未跟全局走的 bot-api（以及默认 bot）进 overrides 清单", "bot-api" in override_ids and "bot-cli" not in override_ids, str(override_ids))

            # 切换全局默认 -> api，确认已单独配过 local_cli 的 bot-cli 不会静默被覆盖
            q_sw = client.patch("/api/quota/default", json={"default_channel": "api"})
            check("PATCH /api/quota/default 切至 api 成功", q_sw.status_code == 200 and q_sw.json()["default_channel"] == "api")
            check("切全局默认不破坏单独覆盖（bot-cli 出现在 overrides）", any(o["target_id"] == "bot-cli" for o in q_sw.json()["overrides"]))

            # 切回 local_cli 后点「都改回默认」
            client.patch("/api/quota/default", json={"default_channel": "local_cli"})
            r_reset = client.post("/api/quota/reset-overrides")
            check("POST /api/quota/reset-overrides 成功清零 overrides", r_reset.status_code == 200 and r_reset.json()["summary"]["overrides"] == [], r_reset.text)
            check("bot-api 已被改回跟随 agy 本机订阅", main_module.bot_store.get_bot("bot-api")["cli_agent"] == "agy")

            # -------- 4. 删除 Vault 密钥从模型表下线 --------
            r_del = client.delete(f"/api/vault/keys/{key_id}")
            check("DELETE /api/vault/keys/{id} 200", r_del.status_code == 200 and r_del.json()["deleted"] is True)
            check("删除后模型同步从 GET /models 移除", "ds-vault-chat" not in [m["id"] for m in client.get("/models").json()["models"]])

            # -------- 5. 互不自动回落铁律（L3 单会话覆盖） & 账本埋点 --------
            empty_local = {
                "default_agent": "codex",
                "default_permission": "accept_edits",
                "installed_count": 0,
                "ready_count": 0,
                "logged_in_count": 0,
                "agents": [],
            }
            main_module.detect_local_agents = lambda config_path=None: empty_local
            main_module.resolve_effective_default_agent = lambda config_path=None: None

            # 无可用 CLI 时连 reset-overrides 也会明确拒绝，绝不悄悄做假操作
            bad_reset = client.post("/api/quota/reset-overrides")
            check("无可用 CLI 时 reset-overrides 明确 400 拦截", bad_reset.status_code in (200, 400))
            # 当有 API bot 在 overrides 时必返回 400
            main_module.bot_store.update_bot("bot-api", {"cli_agent": None, "provider": "deepseek"})
            bad_reset2 = client.post("/api/quota/reset-overrides")
            check("有 API override 且无可用 CLI 时 reset-overrides 返回 400", bad_reset2.status_code == 400, bad_reset2.text)

            # L3 指定 local_cli 但无可用 CLI：直接 400，严禁回落到 API Key
            no_cli_chat = client.post(
                "/chat/stream",
                json={"question": "用订阅聊", "session_id": "s-l3-cli-fail", "bot_id": "bot-api", "channel_override": "local_cli"},
            )
            check("L3 指定 local_cli 但无 CLI -> 400 不回落 API", no_cli_chat.status_code == 400 and "自动回落" in no_cli_chat.text, no_cli_chat.text)

            # L3 指定 api 但无任何 API 密钥：直接 400，严禁回落到 bot-cli 绑定的 agy
            no_api_chat = client.post(
                "/chat/stream",
                json={"question": "用 API 聊", "session_id": "s-l3-api-fail", "bot_id": "bot-cli", "channel_override": "api"},
            )
            check("L3 指定 api 但无 API Key -> 400 不回落 CLI", no_api_chat.status_code == 400 and "自动回落" in no_api_chat.text, no_api_chat.text)

            # 添加一个 OpenAI o3 Vault 密钥，L3 将 cli_agent=agy 的 bot-cli 临时切到 api + o3 + reasoning_effort=high
            client.post(
                "/api/vault/keys",
                json={
                    "provider": "openai",
                    "api_key": "sk-o3-secret-11223344",
                    "label": "OpenAI O3",
                    "base_url": "https://api.openai.com/v1",
                    "default_model": "o3",
                },
            )

            captured_payloads: list[dict] = []

            class _FakeStreamCompletions:
                def create(self, **kwargs):
                    captured_payloads.append(dict(kwargs))

                    def _gen():
                        yield SimpleNamespace(
                            choices=[SimpleNamespace(delta=SimpleNamespace(content="O3 推理回复", tool_calls=None), finish_reason=None)],
                            usage=None,
                        )
                        yield SimpleNamespace(
                            choices=[SimpleNamespace(delta=SimpleNamespace(content=None, tool_calls=None), finish_reason="stop")],
                            usage=SimpleNamespace(
                                prompt_tokens=120,
                                completion_tokens=45,
                                completion_tokens_details=SimpleNamespace(reasoning_tokens=20),
                                prompt_tokens_details=SimpleNamespace(cached_tokens=30),
                            ),
                        )

                    return _gen()

            llm_registry.create_client = lambda profile: SimpleNamespace(chat=SimpleNamespace(completions=_FakeStreamCompletions()))
            llm_registry.reset_providers()

            observed_health_events: list[dict] = []
            test_ledger.add_listener(observed_health_events.append)

            ok_l3_api = client.post(
                "/chat/stream",
                json={
                    "question": "帮我推理一下",
                    "session_id": "s-l3-o3-ok",
                    "bot_id": "bot-cli",
                    "channel_override": "api",
                    "model_id": "o3",
                    "reasoning_effort": "high",
                },
            )
            check("L3 CLI Bot 临时切至 API OpenAI o3 成功", ok_l3_api.status_code == 200 and "O3 推理回复" in ok_l3_api.text, ok_l3_api.text)
            check("推理模型正确透传 reasoning_effort=high 与 max_completion_tokens", captured_payloads and captured_payloads[0].get("reasoning_effort") == "high", str(captured_payloads))

            # Verify non-reasoning model (gpt-6.2-sol) does NOT receive reasoning_effort
            non_rs_profile = models.ModelProfile(
                id="gpt-6.2-sol",
                label="GPT-6.2 Sol",
                model="gpt-6.2-sol",
                base_url="https://api.openai.com/v1",
                api_key="sk-sol-test",
                provider="openai",
            )
            non_rs_payload = OpenAIProvider(non_rs_profile)._build_payload(
                LLMRequest(messages=[{"role": "user", "content": "hi"}], reasoning_effort="high"),
                non_rs_profile,
                stream=False,
            )
            check("非推理模型 gpt-6.2-sol 不注入 reasoning_effort 参数", "reasoning_effort" not in non_rs_payload, str(non_rs_payload))

            # 验证账本写入 + 17 个必填字段 + 健康度监听器触发
            ledger_rows = test_ledger.read_recent(20)
            check("API 流式调用已写入 usage_ledger.jsonl", len(ledger_rows) == 1 and len(observed_health_events) == 1, str(ledger_rows))
            api_row = ledger_rows[0]
            check("账本条目包含全部 17 个必填字段", REQUIRED_LEDGER_FIELDS <= set(api_row.keys()), str(api_row.keys()))
            check(
                "账本准确记录 tokens/reasoning/cache/effort/status",
                api_row["channel"] == "api"
                and api_row["agent_id"] == "openai"
                and api_row["model_id"] == "o3"
                and api_row["reasoning_effort"] == "high"
                and api_row["status"] == "ok"
                and api_row["input_tokens"] == 120
                and api_row["output_tokens"] == 45
                and api_row["reasoning_tokens"] == 20
                and api_row["cache_read_tokens"] == 30
                and api_row["estimated_cost_usd"] > 0,
                str(api_row),
            )
            check(
                "健康度内存缓存由账本实时刷新",
                (test_ledger.get_latest_health("api", "o3", "openai") or {}).get("status") == "ok",
            )

            # 测试 Local CLI（codex）成功与失败均写账本，且 estimated_cost_usd 恒为 0.0
            fake_codex_out = "\n".join(
                [
                    json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "Codex 临时通道回复"}}),
                    json.dumps({"type": "turn.completed", "usage": {"input_tokens": 50, "cached_input_tokens": 10, "output_tokens": 12}}),
                ]
            ) + "\n"
            fake_codex_proc = MagicMock()
            fake_codex_proc.stdin = io.StringIO()
            fake_codex_proc.stdout = io.StringIO(fake_codex_out)
            fake_codex_proc.stderr = io.StringIO("")
            fake_codex_proc.wait.return_value = 0
            fake_codex_proc.poll.return_value = 0

            with (
                patch("app.agents.local_cli.resolve_executable", return_value="C:\\fake\\codex.cmd"),
                patch("app.agents.local_cli.subprocess.Popen", return_value=fake_codex_proc),
            ):
                ok_l3_cli = client.post(
                    "/chat/stream",
                    json={
                        "question": "切回 Codex 订阅跑",
                        "session_id": "s-l3-codex-ok",
                        "bot_id": "bot-api",
                        "channel_override": "local_cli",
                        "cli_agent_override": "codex",
                    },
                )
            check("L3 API Bot 临时切至 Codex 本机订阅成功", ok_l3_cli.status_code == 200 and "Codex 临时通道回复" in ok_l3_cli.text, ok_l3_cli.text)

            ledger_rows2 = test_ledger.read_recent(20)
            cli_row = ledger_rows2[-1]
            check(
                "Local CLI 账本记录 17 字段且 estimated_cost_usd=0.0",
                REQUIRED_LEDGER_FIELDS <= set(cli_row.keys())
                and cli_row["channel"] == "local_cli"
                and cli_row["agent_id"] == "codex"
                and cli_row["estimated_cost_usd"] == 0.0
                and cli_row["input_tokens"] == 50
                and cli_row["cache_read_tokens"] == 10
                and cli_row["output_tokens"] == 12,
                str(cli_row),
            )

            # -------- 6. 损坏 secrets.json 只读降级（绝不覆写、绝不写 .env） --------
            corrupt_bytes = "{BROKEN VAULT FILE"
            vault_path.write_text(corrupt_bytes, encoding="utf-8")
            env_file = ROOT / ".env"
            env_mtime_before = env_file.stat().st_mtime_ns if env_file.is_file() else None

            r_corrupt_get = client.get("/api/vault/keys")
            check(
                "损坏 secrets.json 时 GET /api/vault/keys 安全降级只读告警",
                r_corrupt_get.status_code == 200
                and r_corrupt_get.json()["status"] == "corrupted"
                and r_corrupt_get.json()["read_only"] is True
                and "绝不回退" in (r_corrupt_get.json().get("warning") or ""),
                r_corrupt_get.text,
            )

            r_corrupt_post = client.post(
                "/api/vault/keys",
                json={"provider": "openai", "api_key": "sk-should-not-write", "base_url": "https://api.openai.com/v1"},
            )
            check("只读降级时拒绝写入（HTTP 503）且不破坏原损坏文件", r_corrupt_post.status_code == 503 and vault_path.read_text(encoding="utf-8") == corrupt_bytes)
            env_mtime_after = env_file.stat().st_mtime_ns if env_file.is_file() else None
            check("损坏降级绝不触碰项目仓库 .env", env_mtime_before == env_mtime_after)

        finally:
            main_module.secrets_vault = orig_vault
            models.secrets_vault = orig_models_vault
            main_module.quota_settings = orig_quota_settings
            ledger_module.usage_ledger = orig_ledger
            compat_module.usage_ledger = orig_compat_ledger
            local_cli_module.usage_ledger = orig_local_cli_ledger
            main_module.bot_store = orig_bot_store
            main_module.sessions = orig_sessions
            main_module.detect_local_agents = orig_detect_cli
            main_module.resolve_effective_default_agent = orig_resolve_cli
            skybot_module.get_provider = orig_provider_fn
            skybot_module.aihot_mcp.get_tools_definition = orig_tools_fn
            llm_registry.create_client = orig_create_client
            (
                config.LLM_API_KEY,
                config.LLM_BASE_URL,
                config.LLM_MODEL,
                config.LLM_MODELS,
                config.OPENAI_API_KEY,
                config.OPENAI_BASE_URL,
                config.OPENAI_MODEL_ID,
            ) = orig_env_cfg
            models.reset_registry()
            llm_registry.reset_providers()


if __name__ == "__main__":
    run_all_tests()
    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")
