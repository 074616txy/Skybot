"""P1 后端验收脚本：Bot 目录读写、按 Bot 绑定模型家族、历史会话列表与回放。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_p1_bots_sessions.py
"""

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient

import app.agents.skybot as skybot_module
import app.core.config as config
import app.core.models as models
import app.main as main_module
from app.bots.store import BotOwnershipError, BotStore
from app.core.session_manager import SessionManager
from app.memory.session_store import SessionStore
from tests._llm_doubles import install_provider

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


def run_tests():
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        bots_dir = tmp_path / "bots"
        sessions_dir = tmp_path / "sessions"

        orig_bot_store = main_module.bot_store
        orig_sessions = main_module.sessions
        orig_provider = skybot_module.get_provider
        orig_tools = skybot_module.aihot_mcp.get_tools_definition
        orig_llm_models = config.LLM_MODELS
        orig_base_url = config.LLM_BASE_URL

        captured_prompts: list[str] = []

        class _Reply:
            content = "收到，按人设回复"
            tool_calls = None

        def _fake_llm(messages, tools, **kwargs):
            sys_msgs = [m["content"] for m in messages if m.get("role") == "system"]
            captured_prompts.append("\n---\n".join(sys_msgs))
            return _Reply()

        try:
            main_module.bot_store = BotStore(base_dir=bots_dir)
            main_module.sessions = SessionManager(store=SessionStore(base_dir=sessions_dir))
            skybot_module.get_provider = install_provider(_fake_llm)
            skybot_module.aihot_mcp.get_tools_definition = lambda: []
            config.LLM_BASE_URL = "https://api.deepseek.com/v1"
            config.LLM_MODELS = json.dumps(
                [
                    {
                        "id": "ds-chat",
                        "label": "DeepSeek Chat",
                        "model": "deepseek-chat",
                        "base_url": "https://api.deepseek.com/v1",
                        "api_key": "sk-ds-fake",
                    },
                    {
                        "id": "gpt-4o",
                        "label": "GPT-4o",
                        "model": "gpt-4o",
                        "base_url": "https://api.openai.com/v1",
                        "api_key": "sk-oa-fake",
                    },
                    {
                        "id": "gemini-pro",
                        "label": "Gemini Pro",
                        "model": "gemini-2.5-pro",
                        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
                        "api_key": "sk-gm-fake",
                    },
                ]
            )
            models.reset_registry()

            client = TestClient(main_module.app)

            # 1. 首次列表仅初始化 1 个默认测试 bot（不预置 5 个写死角色）
            r = client.get("/bots")
            check("GET /bots 200", r.status_code == 200, r.text)
            bots = r.json()["bots"]
            check("首次仅种子化 1 个默认测试 bot", len(bots) == 1 and bots[0]["id"] == "bot" and bots[0]["name"] == "bot", str(bots))
            check("默认 bot 初始 provider 为 any", bots[0]["provider"] == "any")
            check("默认 bot 目录文件齐全", (bots_dir / "bot" / "bot.json").is_file() and (bots_dir / "bot" / "SOUL.md").is_file() and (bots_dir / "bot" / "MEMORY.md").is_file() and (bots_dir / "bot" / "memory").is_dir())

            # 2. SOUL.md / MEMORY.md 乐观锁读写 + 种子永不覆盖
            soul = client.get("/bots/bot/soul").json()
            check("GET /bots/bot/soul 带 version", bool(soul["version"]) and "bot" in soul["content"])

            put_ok = client.put("/bots/bot/soul", json={"content": "# 自定义灵魂\n始终用简短要点回复。", "expected_version": soul["version"]})
            check("PUT soul 匹配版本成功", put_ok.status_code == 200 and put_ok.json()["version"] != soul["version"], put_ok.text)

            put_conflict = client.put("/bots/bot/soul", json={"content": "旧版本强写", "expected_version": soul["version"]})
            check("PUT soul 旧版本返回 409 冲突", put_conflict.status_code == 409, str(put_conflict.status_code))

            # 再次触发 ensure_default_bot 绝不覆盖用户改过的 SOUL.md
            main_module.bot_store.ensure_default_bot()
            check("种子初始化不覆盖已有 SOUL.md", "自定义灵魂" in client.get("/bots/bot/soul").json()["content"])

            mem = client.get("/bots/bot/memory").json()
            mem_put = client.put("/bots/bot/memory", json={"content": "# Memory\n\n- 2026-12-07 记住 Skyron 喜欢简洁架构。", "expected_version": mem["version"]})
            check("PUT memory 持久化成功", mem_put.status_code == 200)

            # 3. 聊天自动注入 SOUL.md + MEMORY.md；显式 system_prompt 仍可覆盖
            captured_prompts.clear()
            c1 = client.post("/chat", json={"question": "你好", "session_id": "s-bot-1", "bot_id": "bot"})
            check("带 bot_id 聊天成功", c1.status_code == 200, c1.text)
            check("系统提示词注入了 SOUL.md", "自定义灵魂" in captured_prompts[-1], captured_prompts[-1])
            check("系统提示词注入了 MEMORY.md", "Skyron 喜欢简洁架构" in captured_prompts[-1], captured_prompts[-1])

            c2 = client.post("/chat", json={"question": "你好", "session_id": "s-bot-1", "bot_id": "bot", "system_prompt": "临时覆盖人设"})
            check("显式 system_prompt 优先覆盖", c2.status_code == 200 and "临时覆盖人设" in captured_prompts[-1] and "自定义灵魂" not in captured_prompts[-1])

            # 4. 创建新 Bot + 按 Bot 绑定模型家族过滤 + 跨厂商拦截
            create_gm = client.post(
                "/bots",
                json={"id": "my-gemini", "name": "Gemini 助手", "provider": "gemini", "theme_color": "#C4B5FD"},
            )
            check("POST /bots 创建成功", create_gm.status_code == 201 and create_gm.json()["id"] == "my-gemini", create_gm.text)

            dup = client.post("/bots", json={"id": "my-gemini", "name": "重名"})
            check("重复 bot_id 返回 409", dup.status_code == 409)

            bad_id = client.post("/bots", json={"id": "../evil", "name": "越界"})
            check("非法路径 bot_id 返回 400", bad_id.status_code == 400)

            m_gm = client.get("/models", params={"bot_id": "my-gemini"}).json()
            check("Gemini Bot 仅看到 gemini 模型", [x["id"] for x in m_gm["models"]] == ["gemini-pro"], str(m_gm))
            check("Gemini Bot 标记已配置", m_gm["bot_provider"] == "gemini" and m_gm["provider_unconfigured"] is False)

            mismatch = client.post("/chat", json={"question": "hi", "session_id": "s-gm", "bot_id": "my-gemini", "model_id": "gpt-4o"})
            check("跨厂商显式选模型被后端 400 拦截", mismatch.status_code == 400 and "不匹配" in mismatch.text, mismatch.text)

            # 绑定未配置的 anthropic 厂商
            client.post("/bots", json={"id": "my-claude", "name": "Claude 助手", "provider": "anthropic"})
            m_cl = client.get("/models", params={"bot_id": "my-claude"}).json()
            check("未配置厂商返回空列表与提示标记", m_cl["models"] == [] and m_cl["provider_unconfigured"] is True, str(m_cl))
            unconf_chat = client.post("/chat", json={"question": "hi", "session_id": "s-cl", "bot_id": "my-claude"})
            check("未配置厂商开聊返回 400 明确提示", unconf_chat.status_code == 400 and "anthropic" in unconf_chat.text, unconf_chat.text)

            # 5. assert_bot_owns_home 归属校验
            rogue_dir = bots_dir / "hijack"
            rogue_dir.mkdir(parents=True, exist_ok=True)
            (rogue_dir / "bot.json").write_text(json.dumps({"id": "someone-else", "name": "Other"}), encoding="utf-8")
            try:
                main_module.bot_store.assert_bot_owns_home(rogue_dir, "hijack")
                check("目录归属不匹配应拒绝", False, "未抛 BotOwnershipError")
            except BotOwnershipError:
                check("目录归属不匹配触发 BotOwnershipError", True)

            # 6. PATCH 更新 + DELETE 删除 Bot
            patched = client.patch("/bots/my-gemini", json={"role": "架构师", "permission_mode": "accept_edits"})
            check("PATCH /bots 更新配置成功", patched.status_code == 200 and patched.json()["role"] == "架构师" and patched.json()["permission_mode"] == "accept_edits")

            deleted = client.delete("/bots/my-claude")
            check("DELETE /bots 删除成功", deleted.status_code == 200 and not (bots_dir / "my-claude").exists())

            # 7. 历史会话列表、按 bot 筛选、消息回放与删除
            s_list = client.get("/sessions", params={"bot_id": "bot"}).json()["sessions"]
            check("GET /sessions 列出持久化会话", len(s_list) == 1 and s_list[0]["session_id"] == "s-bot-1" and s_list[0]["message_count"] >= 2, str(s_list))

            s_msgs = client.get("/sessions/s-bot-1/messages").json()
            check("GET /sessions/{id}/messages 回放历史消息", len(s_msgs["messages"]) >= 2 and s_msgs["messages"][0]["role"] == "user", str(s_msgs))

            bad_sess = client.get("/sessions/..bad/messages")
            check("非法 session_id 返回 400", bad_sess.status_code == 400)

            del_sess = client.delete("/sessions/s-bot-1")
            check("DELETE /sessions 删除会话成功", del_sess.status_code == 200 and del_sess.json()["deleted"] is True)
            check("删除后列表为空", client.get("/sessions", params={"bot_id": "bot"}).json()["sessions"] == [])
        finally:
            main_module.bot_store = orig_bot_store
            main_module.sessions = orig_sessions
            skybot_module.get_provider = orig_provider
            skybot_module.aihot_mcp.get_tools_definition = orig_tools
            config.LLM_MODELS = orig_llm_models
            config.LLM_BASE_URL = orig_base_url
            models.reset_registry()


if __name__ == "__main__":
    run_tests()
    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")
