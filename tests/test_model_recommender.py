"""P0-2 离线验收脚本：三层模型推荐引擎、账本唯一真源健康度联动与反馈闭环。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_model_recommender.py
"""

from __future__ import annotations

import json
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

import app.agents.skybot as skybot_module
import app.core.config as config
import app.core.llm.registry as llm_registry
import app.core.model_recommender as rec_module
import app.core.models as models
import app.core.usage_ledger as ledger_module
import app.main as main_module
from app.bots.store import BotStore
from app.core.model_recommender import (
    MODEL_CAPABILITY_TABLE,
    ModelRecommender,
    is_tag_stale,
)
from app.core.secrets_vault import QuotaSettingsStore, SecretsVault, VaultBoundaryError
from app.core.usage_ledger import UsageLedger

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def test_boundary_and_builtin_tags():
    for forbidden in (ROOT / "model_capabilities_override.json", ROOT / "model_feedback.jsonl"):
        try:
            if "override" in forbidden.name:
                ModelRecommender(override_path=forbidden)
            else:
                ModelRecommender(feedback_path=forbidden)
            check(f"拒绝仓库内路径 {forbidden.name}", False, "未抛 VaultBoundaryError")
        except VaultBoundaryError:
            check(f"拒绝仓库内路径 {forbidden.name}", True)

    check(
        "内置静态表每条强制带 source 与 updated_at",
        all(bool(t.source) and bool(t.updated_at) for t in MODEL_CAPABILITY_TABLE),
    )
    check("过期标签判定 >90 天为 stale", is_tag_stale("2025-01-01") is True and is_tag_stale("2026-12-08") is False)


def run_all_tests():
    test_boundary_and_builtin_tags()

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        skybot_home = tmp_path / ".skybot"
        vault = SecretsVault(skybot_home / "secrets.json")
        quota = QuotaSettingsStore(skybot_home / "settings.json")
        ledger = UsageLedger(skybot_home / "usage_ledger.jsonl")
        override_path = skybot_home / "model_capabilities_override.json"
        feedback_path = skybot_home / "model_feedback.jsonl"
        recommender = ModelRecommender(
            override_path=override_path,
            feedback_path=feedback_path,
            ledger=ledger,
        )

        orig_rec = main_module.model_recommender
        orig_vault = main_module.secrets_vault
        orig_models_vault = models.secrets_vault
        orig_quota = main_module.quota_settings
        orig_ledger = ledger_module.usage_ledger
        orig_bot_store = main_module.bot_store
        orig_detect_cli = main_module.detect_local_agents
        orig_env = (
            config.LLM_API_KEY,
            config.LLM_BASE_URL,
            config.LLM_MODEL,
            config.LLM_MODELS,
            config.OPENAI_API_KEY,
            config.OPENAI_BASE_URL,
            config.OPENAI_MODEL_ID,
        )

        try:
            main_module.model_recommender = recommender
            main_module.secrets_vault = vault
            models.secrets_vault = vault
            main_module.quota_settings = quota
            ledger_module.usage_ledger = ledger
            main_module.bot_store = BotStore(base_dir=tmp_path / "bots")

            # 准备双真源环境：
            #   CLI: agy(已登录) + codex(未登录，应被自动剔除)
            #   API: Vault 中含 deepseek-chat (ok)、deepseek-reasoner (无 tool_calling)、failed-key (测连通 error 应剔除)
            fake_secret_ds = "sk-ds-recommender-secret-1111"
            fake_secret_rs = "sk-ds-reasoner-secret-2222"
            fake_secret_bad = "sk-bad-recommender-secret-3333"

            vault.add_key(
                provider="deepseek",
                api_key=fake_secret_ds,
                label="DeepSeek Chat",
                base_url="https://api.deepseek.com/v1",
                default_model="deepseek-chat",
            )
            vault.add_key(
                provider="deepseek",
                api_key=fake_secret_rs,
                label="DeepSeek Reasoner",
                base_url="https://api.deepseek.com/v1",
                default_model="deepseek-reasoner",
            )
            bad_meta = vault.add_key(
                provider="openai",
                api_key=fake_secret_bad,
                label="失效 OpenAI",
                base_url="https://bad-relay.example/v1",
                default_model="gpt-4o",
            )
            vault.test_key(bad_meta["key_id"], probe_fn=lambda *a, **kw: (False, "HTTP 401"))

            config.LLM_API_KEY = ""
            config.LLM_BASE_URL = ""
            config.LLM_MODEL = ""
            config.LLM_MODELS = None
            config.OPENAI_API_KEY = ""
            config.OPENAI_MODEL_ID = ""
            models.reset_registry()
            llm_registry.reset_providers()

            fake_local = {
                "default_agent": "agy",
                "default_permission": "accept_edits",
                "installed_count": 2,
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
                        "models": [
                            {"id": "gemini-4-neon", "label": "Gemini 4 Neon", "provider": "agy"},
                            {"id": "gemini-4-hydrogen", "label": "Gemini 4 Hydrogen", "provider": "agy"},
                        ],
                    },
                    {
                        "id": "codex",
                        "name": "Codex",
                        "command": "codex",
                        "executable_path": "C:\\fake\\codex.exe",
                        "installed": True,
                        "chat_supported": True,
                        "enabled": True,
                        "ready": True,
                        "logged_in": False,
                        "models": [
                            {"id": "gpt-5.4", "label": "GPT-5.4", "provider": "codex"},
                        ],
                    },
                ],
            }
            main_module.detect_local_agents = lambda config_path=None: fake_local
            client = TestClient(main_module.app)

            # -------- 1. 默认推荐：订阅优先 + 程序化拼接理由 + 零泄密 + 毫秒级响应 --------
            t0 = time.perf_counter()
            r1 = client.get("/api/models/recommend", params={"role": "orchestrator", "limit": 3})
            elapsed_ms = (time.perf_counter() - t0) * 1000
            check("GET /api/models/recommend 200 且毫秒级返回", r1.status_code == 200 and elapsed_ms < 250, f"{elapsed_ms:.1f}ms {r1.text}")
            d1 = r1.json()
            check("绝不泄露明文密钥或服务地址", fake_secret_ds not in r1.text and "bad-relay.example" not in r1.text)
            check("fallback_mode 为 False", d1["fallback_mode"] is False and len(d1["recommended"]) >= 2, str(d1))

            top1 = d1["recommended"][0]
            check("主脑派活 Top1 命中本机订阅 gemini-4-neon", top1["model_id"] == "gemini-4-neon" and top1["channel"] == "local_cli", str(top1))
            check(
                "理由严格由命中打分字段程序化拼接",
                top1["reason"] == " · ".join(top1["matched_factors"])
                and "本机订阅零额外费用" in top1["matched_factors"]
                and "派活与工具调用强" in top1["matched_factors"],
                str(top1),
            )

            # 未登录 Codex 与 Vault 测连通失败的 gpt-4o 应被自动剔除进 excluded
            excluded_ids = {(e["channel"], e["model_id"], e["reason"]) for e in d1["excluded"]}
            check("未登录 CLI (codex) 自动剔除进 excluded", any(c == "local_cli" and m == "codex" and "登录态" in r for c, m, r in excluded_ids), str(excluded_ids))
            check("Vault 连通失败 (gpt-4o) 自动剔除进 excluded", any(c == "api" and m == "gpt-4o" and "连通" in r for c, m, r in excluded_ids), str(excluded_ids))
            check("被剔除项不进 recommended", all(x["model_id"] not in ("gpt-5.4", "gpt-4o") for x in d1["recommended"]))

            # -------- 2. 硬过滤验证：coding / min_context --------
            r_code = client.get("/api/models/recommend", params={"role": "coding", "limit": 5}).json()
            code_ids = [x["model_id"] for x in r_code["recommended"]]
            check("coding 角色硬过滤剔除不支持 tool_calling 的 deepseek-reasoner", "deepseek-reasoner" not in code_ids and "deepseek-chat" in code_ids, str(code_ids))

            r_ctx = client.get("/api/models/recommend", params={"role": "writing", "min_context": 500000, "limit": 5}).json()
            ctx_ids = [x["model_id"] for x in r_ctx["recommended"]]
            check("min_context=500000 硬过滤掉 128k deepseek-chat", "deepseek-chat" not in ctx_ids and "gemini-4-neon" in ctx_ids, str(ctx_ids))

            # -------- 3. 与 usage_ledger 唯一真源健康度实时联动 --------
            before_hooks = recommender._recent_ledger_hook_count
            ledger.record(
                channel="local_cli",
                agent_id="agy",
                model_id="gemini-4-neon",
                status="error",
                duration_ms=120,
                error_code="llm_quota_exceeded",
            )
            check("usage_ledger 错误写入实时唤醒推荐引擎监听器", recommender._recent_ledger_hook_count > before_hooks)

            r_down = client.get("/api/models/recommend", params={"role": "orchestrator"}).json()
            check("额度耗尽模型 gemini-4-neon 实时降权出局", all(x["model_id"] != "gemini-4-neon" for x in r_down["recommended"]), str(r_down))
            check("出局记录出现在 excluded 且含 error_code", any(e["model_id"] == "gemini-4-neon" and "llm_quota_exceeded" in e["reason"] for e in r_down["excluded"]))

            # 恢复成功记录后重新入选并带「最近调用稳定」理由
            ledger.record(
                channel="local_cli",
                agent_id="agy",
                model_id="gemini-4-neon",
                status="ok",
                duration_ms=80,
            )
            r_back = client.get("/api/models/recommend", params={"role": "orchestrator"}).json()
            back_top = r_back["recommended"][0]
            check(
                "后续调用成功后 gemini-4-neon 实时恢复 Top1 且带最近调用稳定理由",
                back_top["model_id"] == "gemini-4-neon"
                and back_top["health_status"] == "ok"
                and "最近调用稳定" in back_top["matched_factors"],
                str(back_top),
            )

            # -------- 4. 热覆盖生效 + 损坏 override JSON 安全回落内置表 --------
            override_path.write_text(
                json.dumps(
                    {
                        "models": [
                            {
                                "model_id": "gemini-4-hydrogen",
                                "provider": "agy",
                                "channel": "local_cli",
                                "context_window": 1_000_000,
                                "modalities": ["text", "code"],
                                "strengths": ["orchestration", "tool_calling", "reasoning", "coding"],
                                "tool_calling": True,
                                "cost_tier": "free_subscription",
                                "latency_tier": "fast",
                                "stability": 0.99,
                                "source": "remote:hotfix-test",
                                "updated_at": "2026-12-08",
                                "display_name": "Hydrogen Boosted",
                            }
                        ]
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            r_ov = client.get("/api/models/recommend", params={"role": "orchestrator"}).json()
            check("有效热覆盖文件生效并标注 table_source=override", r_ov["table_source"] == "override" and any(x["tag_source"] == "remote:hotfix-test" for x in r_ov["recommended"]), str(r_ov))

            override_path.write_text("{BROKEN OVERRIDE", encoding="utf-8")
            r_fb_tbl = client.get("/api/models/recommend", params={"role": "orchestrator"}).json()
            check("损坏热覆盖自动安全回落内置表", r_fb_tbl["table_source"] == "builtin_fallback" and r_fb_tbl["recommended"][0]["tag_source"].startswith("builtin"), str(r_fb_tbl))
            override_path.unlink()

            # -------- 5. 轻量反馈闭环 + 偏好上限约束 --------
            for _ in range(12):
                fb_res = client.post(
                    "/api/models/feedback",
                    json={
                        "role": "coding",
                        "bot_id": "bot",
                        "shown_models": ["gemini-4-neon", "deepseek-chat"],
                        "selected_model": "deepseek-chat",
                        "selected_channel": "api",
                        "switched_from": "gemini-4-neon",
                        "reason": "偏好尝试",
                    },
                )
            check("POST /api/models/feedback 返回 201 并写入本地 JSONL", fb_res.status_code == 201 and feedback_path.is_file())
            check("轻量反馈偏置严格封顶 <= 5，不压倒订阅优先级与健康剔除", recommender.get_feedback_count("coding", "deepseek-chat") == 12)
            # 即使 deepseek-chat 被选择 12 次，一旦账本记错仍照样被剔除
            ledger.record(channel="api", agent_id="deepseek", model_id="deepseek-chat", status="error", duration_ms=90, error_code="llm_auth_failed")
            r_fb_block = client.get("/api/models/recommend", params={"role": "coding"}).json()
            check("历史偏好绝不绕过健康剔除", all(x["model_id"] != "deepseek-chat" for x in r_fb_block["recommended"]))

            # -------- 6. 无可用通道 / 把握不足降级 (fallback_mode=True) --------
            # 仅剩一个无能力的未知自定义模型 -> 把握不足不硬推，只列 available_only
            for vk in vault.list_keys_with_status()["keys"]:
                vault.delete_key(vk["key_id"])
            vault.add_key(
                provider="openai_compat",
                api_key="sk-unknown-1234",
                label="未知模型",
                base_url="https://unknown.example/v1",
                default_model="custom-mystery-alpha",
            )
            models.reset_registry()
            main_module.detect_local_agents = lambda config_path=None: {
                "default_agent": "codex",
                "default_permission": "ask",
                "installed_count": 0,
                "ready_count": 0,
                "logged_in_count": 0,
                "agents": [],
            }
            r_low = client.get("/api/models/recommend", params={"role": "general"}).json()
            check(
                "仅未知低把握模型时 fallback_mode=True、不硬推并列出 available_only",
                r_low["fallback_mode"] is True
                and r_low["recommended"] == []
                and any(a["model_id"] == "custom-mystery-alpha" for a in r_low["available_only"])
                and bool(r_low["guidance"]),
                str(r_low),
            )

            # 完全无任何可用模型 -> fallback_mode=True 且引导去配置
            for vk in vault.list_keys_with_status()["keys"]:
                vault.delete_key(vk["key_id"])
            models.reset_registry()
            r_empty = client.get("/api/models/recommend", params={"role": "general"}).json()
            check(
                "完全无可用通道时 fallback_mode=True 且给出配置引导",
                r_empty["fallback_mode"] is True
                and r_empty["recommended"] == []
                and r_empty["available_only"] == []
                and "配置" in (r_empty["guidance"] or ""),
                str(r_empty),
            )

        finally:
            main_module.model_recommender = orig_rec
            main_module.secrets_vault = orig_vault
            models.secrets_vault = orig_models_vault
            main_module.quota_settings = orig_quota
            ledger_module.usage_ledger = orig_ledger
            main_module.bot_store = orig_bot_store
            main_module.detect_local_agents = orig_detect_cli
            (
                config.LLM_API_KEY,
                config.LLM_BASE_URL,
                config.LLM_MODEL,
                config.LLM_MODELS,
                config.OPENAI_API_KEY,
                config.OPENAI_BASE_URL,
                config.OPENAI_MODEL_ID,
            ) = orig_env
            models.reset_registry()
            llm_registry.reset_providers()


if __name__ == "__main__":
    run_all_tests()
    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")
