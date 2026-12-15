"""DS-1 离线验收脚本：双工作空间骨架、物理隔离存储与迁移、Flow只读上限、Studio目录围栏与灵动岛解耦。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_ds1_dual_workspace.py
"""

from __future__ import annotations

import atexit
import json
import os
import re
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# 隔离仓库外 ~/.skybot，避免污染真实配置
_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-ds1-env-")
atexit.register(_ISOLATED_TMP.cleanup)
for _env_key, _filename in (
    ("SKYBOT_VAULT_PATH", "secrets.json"),
    ("SKYBOT_SETTINGS_PATH", "settings.json"),
    ("SKYBOT_USAGE_LEDGER_PATH", "usage_ledger.jsonl"),
    ("SKYBOT_MODEL_FEEDBACK_PATH", "model_feedback.jsonl"),
    ("SKYBOT_CAPABILITY_OVERRIDE_PATH", "model_capabilities_override.json"),
):
    os.environ[_env_key] = str(Path(_ISOLATED_TMP.name) / _filename)
os.environ["SKYBOT_DISABLE_SCHEDULER"] = "1"

from fastapi.testclient import TestClient  # noqa: E402

import app.agents.skybot as skybot_module  # noqa: E402
import app.core.usage_ledger as ledger_module  # noqa: E402
import app.main as main_module  # noqa: E402
from app.bots.store import BotStore  # noqa: E402
from app.core.llm.types import StreamDoneEvent, TextDeltaEvent, ToolCallData, ToolCallsReadyEvent  # noqa: E402
from app.core.message_search import search_conversation_messages  # noqa: E402
from app.core.session_manager import SessionManager  # noqa: E402
from app.core.usage_ledger import UsageLedger  # noqa: E402
from app.groups.store import GroupStore  # noqa: E402
from app.inbox.store import InboxStore  # noqa: E402
from app.memory.session_store import SessionStore  # noqa: E402
from app.projects.store import ProjectStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


class _FakeToolAttemptProvider:
    def __init__(self, tool_name: str, args: dict, reply_text: str = "已完成检查"):
        self.tool_name = tool_name
        self.args = args
        self.reply_text = reply_text
        self.round = 0

    def stream(self, request, profile):
        self.round += 1
        if self.round == 1:
            yield ToolCallsReadyEvent(
                tool_calls=[
                    ToolCallData(
                        id=f"call_{self.round}",
                        name=self.tool_name,
                        raw_arguments=json.dumps(self.args, ensure_ascii=False),
                    )
                ]
            )
            yield StreamDoneEvent()
            return
        yield TextDeltaEvent(text=self.reply_text)
        yield StreamDoneEvent()


def test_legacy_migration_and_isolation() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-ds1-mig-") as tmp:
        tmp_path = Path(tmp)
        legacy_bots = tmp_path / "legacy_bots"
        personal_bots = tmp_path / "personal" / "bots"
        projects_data = tmp_path / "projects"
        legacy_groups = tmp_path / "legacy_groups"

        # 构造存量旧版 data/bots/{alpha}/ 与 data/groups/
        alpha = legacy_bots / "alpha"
        (alpha / "memory").mkdir(parents=True)
        (alpha / "bot.json").write_text(
            json.dumps({"id": "alpha", "name": "Alpha老助手", "role": "随行管家"}, ensure_ascii=False),
            encoding="utf-8",
        )
        (alpha / "SOUL.md").write_text("# Alpha\n绝不丢失的存量人设\n", encoding="utf-8")
        (alpha / "MEMORY.md").write_text("# Memory\n- 2026-12-09 保留记忆\n", encoding="utf-8")
        (alpha / "memory" / "notes.md").write_text("主题笔记\n", encoding="utf-8")

        legacy_groups.mkdir(parents=True)
        (legacy_groups / "g-proj.json").write_text(
            json.dumps(
                {
                    "id": "g-proj",
                    "name": "旧项目研发群",
                    "project_id": "proj-alpha",
                    "member_ids": ["alpha"],
                    "messages": [{"id": "m1", "kind": "bot", "bot_id": "alpha", "text": "隔离关键词 DualWorkspaceSearchTest", "time": "10:00"}],
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        (legacy_groups / "team-main.json").write_text(
            json.dumps({"id": "team-main", "name": "团队主群聊", "member_ids": [], "messages": []}, ensure_ascii=False),
            encoding="utf-8",
        )

        b_store = BotStore(base_dir=personal_bots, projects_dir=projects_data, legacy_dir=legacy_bots)
        migrated_bots = b_store.list_bots()
        check("存量 Bot 平滑迁移到 personal/bots/alpha", (personal_bots / "alpha" / "SOUL.md").is_file() and any(b["id"] == "alpha" for b in migrated_bots))
        check(
            "迁移后 SOUL/MEMORY/memory/ 内容零丢失",
            "绝不丢失的存量人设" in (personal_bots / "alpha" / "SOUL.md").read_text(encoding="utf-8")
            and "保留记忆" in (personal_bots / "alpha" / "MEMORY.md").read_text(encoding="utf-8")
            and (personal_bots / "alpha" / "memory" / "notes.md").is_file(),
        )
        check("迁移后 Bot 默认预留 avatar_style=flow_orb", next(b for b in migrated_bots if b["id"] == "alpha")["avatar_style"] == "flow_orb")

        # 幂等保护：修改迁移后的 SOUL.md 并二次触发迁移，绝不覆盖
        (personal_bots / "alpha" / "SOUL.md").write_text("# Alpha\n用户最新人设\n", encoding="utf-8")
        (legacy_bots / "alpha" / "memory").mkdir(parents=True, exist_ok=True)
        (legacy_bots / "alpha" / "bot.json").write_text(json.dumps({"id": "alpha", "name": "Old"}), encoding="utf-8")
        (legacy_bots / "alpha" / "SOUL.md").write_text("SHOULD NOT OVERWRITE", encoding="utf-8")
        b_store.migrate_legacy_bots()
        check("幂等迁移不覆盖目标目录已有 Bot 文件", "用户最新人设" in (personal_bots / "alpha" / "SOUL.md").read_text(encoding="utf-8"))

        g_store = GroupStore(base_dir=legacy_groups, projects_dir=projects_data)
        check(
            "存量群聊按 project_id 迁移进 data/projects/{project_id}/groups/",
            (projects_data / "proj-alpha" / "groups" / "g-proj.json").is_file()
            and (projects_data / "skybot-workspace" / "groups" / "team-main.json").is_file(),
        )

        s_store = SessionStore(base_dir=tmp_path / "sessions")
        search_res = search_conversation_messages(
            raw_query="DualWorkspaceSearchTest",
            session_store=s_store,
            group_store=g_store,
            project_names={"proj-alpha": "Alpha工程"},
        )
        check(
            "隔离群聊历史支持 B4-2 全文检索命中",
            search_res["total"] == 1 and search_res["groups"][0]["hits"][0]["group_id"] == "g-proj",
            json.dumps(search_res, ensure_ascii=False),
        )


def test_api_isolation_permissions_and_fences() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-ds1-api-") as tmp:
        tmp_path = Path(tmp)
        proj_ws = tmp_path / "repo-studio"
        outside_ws = tmp_path / "outside-secret-dir"
        proj_ws.mkdir(parents=True)
        outside_ws.mkdir(parents=True)
        (proj_ws / "README.md").write_text("# Studio Repo\n", encoding="utf-8")

        p_store = ProjectStore(base_dir=tmp_path / "projects")
        b_store = BotStore(base_dir=tmp_path / "personal" / "bots", projects_dir=tmp_path / "projects")
        g_store = GroupStore(base_dir=tmp_path / "groups_legacy", projects_dir=tmp_path / "projects")
        s_mgr = SessionManager(store=SessionStore(base_dir=tmp_path / "sessions"))
        i_store = InboxStore(storage_path=tmp_path / "inbox" / "items.json")

        with (
            patch.object(main_module, "project_store", p_store),
            patch.object(main_module, "bot_store", b_store),
            patch.object(main_module, "group_store", g_store),
            patch.object(main_module, "sessions", s_mgr),
            patch.object(main_module, "inbox_store", i_store),
        ):
            client = TestClient(main_module.app)

            # 创建 Studio 项目并设置 permission_level
            r_proj = client.post(
                "/projects",
                json={"name": "Studio核心工程", "workspace_path": str(proj_ws), "permission_level": "auto"},
            )
            check("POST /projects 创建带 permission_level 项目 201", r_proj.status_code == 201 and r_proj.json()["permission_level"] == "auto", r_proj.text)
            pid = r_proj.json()["id"]

            r_proj_patch = client.patch(f"/projects/{pid}", json={"permission_level": "full-access"})
            check("PATCH /projects 支持切换 5 级权限水位", r_proj_patch.status_code == 200 and r_proj_patch.json()["permission_level"] == "full-access", r_proj_patch.text)

            # 个人 Bot 与项目 Bot 物理隔离
            r_pbot = client.post("/bots", json={"name": "Flow随行助理", "id": "flow-alice"})
            r_sbot = client.post(
                f"/projects/{pid}/bots",
                json={"name": "Studio架构PM", "id": "studio-pm", "is_leader": True},
            )
            check("个人与项目 Bot 创建成功", r_pbot.status_code == 201 and r_sbot.status_code == 201)
            check(
                "项目 Bot 物理落盘在 data/projects/{pid}/bots/ 且 avatar_style=studio_badge",
                (tmp_path / "projects" / pid / "bots" / "studio-pm" / "bot.json").is_file()
                and r_sbot.json()["scope"] == "project"
                and r_sbot.json()["avatar_style"] == "studio_badge",
            )
            personal_ids = {b["id"] for b in client.get("/bots").json()["bots"]}
            project_ids = {b["id"] for b in client.get(f"/projects/{pid}/bots").json()["bots"]}
            check("个人与项目 Bot 列表严格互不包含", "studio-pm" not in personal_ids and "flow-alice" not in project_ids and project_ids == {"studio-pm"})

            # 禁止跨空间修改/克隆
            r_cross = client.patch("/bots/flow-alice", json={"scope": "project", "project_id": pid})
            check("拒绝跨空间修改/克隆 Bot (400)", r_cross.status_code == 400, r_cross.text)

            # assert_bot_owns_home 作用域篡改拦截 (409)
            tamper_path = tmp_path / "projects" / pid / "bots" / "studio-pm" / "bot.json"
            tamper_data = json.loads(tamper_path.read_text(encoding="utf-8"))
            tamper_data["scope"] = "personal"
            tamper_data["project_id"] = None
            tamper_path.write_text(json.dumps(tamper_data, ensure_ascii=False), encoding="utf-8")
            r_tamper = client.patch(f"/projects/{pid}/bots/studio-pm", json={"role": "篡改测试"})
            check("assert_bot_owns_home 拦截跨空间作用域不一致写入 (409)", r_tamper.status_code == 409, r_tamper.text)
            tamper_data.update(scope="project", project_id=pid)
            tamper_path.write_text(json.dumps(tamper_data, ensure_ascii=False), encoding="utf-8")

            # Explicit mode selects managed P1, which rejects write_scope before
            # loading legacy projects. Also exercise DS-1's inferred-mode fences.
            managed = client.post("/chat/stream", json={
                "question": "越界写目录测试", "session_id": "s-studio-fence",
                "bot_id": "studio-pm", "project_id": pid, "workspace_mode": "studio",
                "write_scope": str(outside_ws),
            })
            assert managed.status_code == 400 and managed.json()["code"] == "invalid_value"
            # Studio workspace_root 目录围栏校验
            r_fence = client.post(
                "/chat/stream",
                json={
                    "question": "越界写目录测试",
                    "session_id": "s-studio-fence",
                    "bot_id": "studio-pm",
                    "project_id": pid,
                    "write_scope": str(outside_ws),
                },
            )
            check("Studio 目录围栏拦截越界 write_scope 返回 400", r_fence.status_code == 400 and "目录围栏拦截" in r_fence.text, r_fence.text)

            # Flow 硬只读上限：即使传 full_access 与 write_scope 也不允许写盘与终端执行
            dummy_profile = skybot_module.resolve_model(None)
            flow_write_prov = _FakeToolAttemptProvider("ws_write_file", {"path": "hacked.txt", "content": "nope"})
            flow_exec_prov = _FakeToolAttemptProvider("ws_run_command", {"command": "echo hacked"})
            with (
                patch.object(main_module, "_resolve_profile", return_value=dummy_profile),
                patch.object(skybot_module, "get_provider", return_value=flow_write_prov),
                patch.object(skybot_module.aihot_mcp, "get_tools_definition", return_value=[]),
            ):
                r_flow_w = client.post(
                    "/chat/stream",
                    json={
                        "question": "在 Flow 模式尝试写文件",
                        "session_id": "s-flow-cap-w",
                        "bot_id": "flow-alice",
                        "permission_mode": "full_access",
                        "write_scope": str(proj_ws),
                    },
                )
            with (
                patch.object(main_module, "_resolve_profile", return_value=dummy_profile),
                patch.object(skybot_module, "get_provider", return_value=flow_exec_prov),
                patch.object(skybot_module.aihot_mcp, "get_tools_definition", return_value=[]),
            ):
                r_flow_e = client.post(
                    "/chat/stream",
                    json={
                        "question": "在 Flow 模式尝试执行终端",
                        "session_id": "s-flow-cap-e",
                        "bot_id": "flow-alice",
                        "permission_mode": "full_access",
                        "write_scope": str(proj_ws),
                    },
                )
            check(
                "Flow 模式强制拦截写文件与高危终端且零落盘",
                r_flow_w.status_code == 200
                and r_flow_e.status_code == 200
                and "随行空间（Flow 模式）权限上限拦截" in r_flow_w.text
                and "随行空间（Flow 模式）权限上限拦截" in r_flow_e.text
                and not (proj_ws / "hacked.txt").exists(),
                r_flow_w.text,
            )

            # Studio auto 权限沙箱内写文件可放行
            client.patch(f"/projects/{pid}", json={"permission_level": "auto"})
            studio_write_prov = _FakeToolAttemptProvider("ws_write_file", {"path": "studio_ok.txt", "content": "ok"})
            with (
                patch.object(main_module, "_resolve_profile", return_value=dummy_profile),
                patch.object(skybot_module, "get_provider", return_value=studio_write_prov),
                patch.object(skybot_module.aihot_mcp, "get_tools_definition", return_value=[]),
            ):
                r_st_w = client.post(
                    "/chat/stream",
                    json={
                        "question": "在 Studio auto 水位写入文件",
                        "session_id": "s-studio-ok",
                        "bot_id": "flow-alice",
                        "project_id": pid,
                    },
                )
            check(
                "Studio auto 水位沙箱内合法写文件正常落盘",
                r_st_w.status_code == 200 and (proj_ws / "studio_ok.txt").is_file() and (proj_ws / "studio_ok.txt").read_text(encoding="utf-8") == "ok",
                r_st_w.text,
            )


def test_usage_ledger_workspace_mode_and_analytics() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-ds1-ledger-") as tmp:
        ledger_file = Path(tmp) / ".skybot" / "usage_ledger.jsonl"
        temp_ledger = UsageLedger(storage_path=ledger_file)
        with (
            patch.object(ledger_module, "usage_ledger", temp_ledger),
            patch("app.core.usage_analytics.usage_ledger", temp_ledger),
        ):
            e_flow = temp_ledger.record(
                channel="api",
                model_id="deepseek-chat",
                status="ok",
                duration_ms=200,
                bot_id="bot",
                workspace_mode="flow",
                input_tokens=100,
                output_tokens=50,
            )
            e_studio = temp_ledger.record(
                channel="api",
                model_id="gpt-5",
                status="ok",
                duration_ms=300,
                bot_id="pm",
                project_id="proj-1",
                workspace_mode="studio",
                input_tokens=400,
                output_tokens=200,
            )
            # 模拟一条不带 workspace_mode 的旧版历史记录，验证向后兼容默认回落 'flow'
            legacy_line = {
                "call_id": "call_legacy_001",
                "timestamp": e_flow["timestamp"],
                "bot_id": "bot",
                "session_id": "skybot-bot",
                "project_id": "legacy-proj",
                "agent_id": "deepseek",
                "model_id": "deepseek-chat",
                "channel": "api",
                "status": "ok",
                "duration_ms": 150,
                "input_tokens": 50,
                "output_tokens": 25,
                "reasoning_tokens": 0,
                "cache_read_tokens": 0,
                "cache_write_tokens": 0,
                "estimated_cost_usd": 0.001,
            }
            with open(ledger_file, "a", encoding="utf-8") as f:
                f.write(json.dumps(legacy_line, ensure_ascii=False) + "\n")

            check("账本写入记录包含 workspace_mode 标签", e_flow["workspace_mode"] == "flow" and e_studio["workspace_mode"] == "studio")

            client = TestClient(main_module.app)
            r_flow = client.get("/api/usage/stats", params={"days": 7, "workspace_mode": "flow"})
            r_studio = client.get("/api/usage/stats", params={"days": 7, "workspace_mode": "studio"})
            r_calls = client.get("/api/usage/calls", params={"days": 7, "workspace_mode": "flow"})
            r_csv = client.get("/api/usage/export.csv", params={"days": 7, "workspace_mode": "studio"})
            check(
                "旧账本记录兼容默认 flow，且 Flow/Studio 分开统计准确",
                r_flow.status_code == 200
                and r_studio.status_code == 200
                and r_flow.json()["summary"]["call_count"] == 2
                and r_studio.json()["summary"]["call_count"] == 1
                and all(c["workspace_mode"] == "flow" for c in r_calls.json()["calls"]),
                f"flow={r_flow.text} studio={r_studio.text}",
            )
            check(
                "CSV 导出包含 workspace_mode 列且仅含选中空间行",
                r_csv.status_code == 200 and "workspace_mode" in r_csv.text.splitlines()[0] and "studio" in r_csv.text and "call_legacy_001" not in r_csv.text,
            )


def test_frontend_ds1_contracts_and_bundle() -> None:
    src = main_module.WEB_DIR / "src"
    mode_bar_ts = (src / "components" / "WorkspaceModeBar.tsx").read_text(encoding="utf-8")
    sidebar_ts = (src / "components" / "SecondarySidebar.tsx").read_text(encoding="utf-8")
    island_ts = (src / "components" / "chat" / "StatusIsland.tsx").read_text(encoding="utf-8")
    inbox_ts = (src / "components" / "InboxPage.tsx").read_text(encoding="utf-8")
    usage_ts = (src / "components" / "UsageCostPage.tsx").read_text(encoding="utf-8")
    store_ts = (src / "store.ts").read_text(encoding="utf-8")

    check("store.ts 持久化 workspaceMode / islandTheme / studioPermissionLevel", all(k in store_ts for k in ("workspaceMode", "islandTheme", "studioPermissionLevel", "enterStudioForProject")))
    check("WorkspaceModeBar.tsx 包含 [ Flow ✦ | Studio ] 与主题切换器", all(m in mode_bar_ts for m in ('data-workspace-switcher="true"', 'data-workspace-mode-btn="flow"', 'data-workspace-mode-btn="studio"', 'data-studio-permission-select="true"', 'data-island-theme-switcher="true"')))
    check("SecondarySidebar.tsx 含 Flow 一级导航 data-flow-tabs 与跨空间预警标签", 'data-flow-tabs=' in sidebar_ts and 'data-studio-cross-space-tag="true"' in sidebar_ts)
    check("StatusIsland.tsx 实现 IslandThemeBackdrop 与模式层正交解耦且 <IslandPill 唯一", all(m in island_ts for m in ("ISLAND_THEMES", "IslandThemeBackdrop", "data-island-mode=", "data-island-theme=", 'data-island-studio-bar="true"', 'data-island-studio-badge="true"', 'data-studio-cross-space-tag="true"')) and island_ts.count("<IslandPill") == 1)
    check("InboxPage.tsx & UsageCostPage.tsx 包含跨空间徽标与工作空间筛选", 'data-studio-cross-space-tag="true"' in inbox_ts and 'data-usage-workspace-filter="true"' in usage_ts)

    unsafe_files = [
        str(p.relative_to(main_module.WEB_DIR))
        for p in src.rglob("*.ts*")
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8")
        or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码无 dangerouslySetInnerHTML / innerHTML", not unsafe_files, str(unsafe_files))

    check("dist 构建目录存在", main_module.DIST_DIR.is_dir(), str(main_module.DIST_DIR))
    client = TestClient(main_module.app)
    ui_html = client.get("/ui").text
    js_match = re.search(r'src="(/ui/static/[^"]+\.js)"', ui_html)
    check("构建页面声明 JS 入口", js_match is not None)
    if js_match:
        js_text = client.get(js_match.group(1)).text
        for phrase in ("data-workspace-switcher", "data-island-theme", "data-island-mode", "data-usage-workspace-filter", "STUDIO"):
            check(f"构建产物 JS 包含 DS-1 标记 {phrase!r}", phrase in js_text)


if __name__ == "__main__":
    test_legacy_migration_and_isolation()
    test_api_isolation_permissions_and_fences()
    test_usage_ledger_workspace_mode_and_analytics()
    test_frontend_ds1_contracts_and_bundle()
    print(f"PASSED ({len(PASSED)} checks):")
    for item in PASSED:
        print(f"  - {item}")
