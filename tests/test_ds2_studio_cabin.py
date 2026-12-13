"""DS-2 离线验收脚本：Studio 工程舱入口、PM 推荐建队卡、项目隔离资产、右栏三监控面（Diff/回滚/任务树/工具审计）。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_ds2_studio_cabin.py
"""

from __future__ import annotations

import atexit
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# 隔离仓库外 ~/.skybot 与项目运行数据，避免污染真实配置
_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-ds2-env-")
atexit.register(_ISOLATED_TMP.cleanup)
for _env_key, _filename in (
    ("SKYBOT_VAULT_PATH", "secrets.json"),
    ("SKYBOT_SETTINGS_PATH", "settings.json"),
    ("SKYBOT_USAGE_LEDGER_PATH", "usage_ledger.jsonl"),
    ("SKYBOT_MODEL_FEEDBACK_PATH", "model_feedback.jsonl"),
    ("SKYBOT_CAPABILITY_OVERRIDE_PATH", "model_capabilities_override.json"),
):
    os.environ[_env_key] = str(Path(_ISOLATED_TMP.name) / _filename)
os.environ["SKYBOT_PROJECTS_DATA_DIR"] = str(Path(_ISOLATED_TMP.name) / "projects_data")
os.environ["SKYBOT_DISABLE_SCHEDULER"] = "1"

from fastapi.testclient import TestClient  # noqa: E402

import app.agents.skybot as skybot_module  # noqa: E402
import app.main as main_module  # noqa: E402
from app.bots.store import BotStore  # noqa: E402
from app.core.llm.types import LLMResponse, ToolCallData  # noqa: E402
from app.core.session_manager import SessionManager  # noqa: E402
from app.goals.store import GoalStore  # noqa: E402
from app.groups.store import GroupStore  # noqa: E402
from app.inbox.store import InboxStore  # noqa: E402
from app.memory.session_memory import SessionMemory  # noqa: E402
from app.memory.session_store import SessionStore  # noqa: E402
from app.projects.monitor import ProjectMonitorStore  # noqa: E402
from app.projects.store import ProjectStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def _git(cwd: Path, *args: str) -> None:
    proc = subprocess.run(
        ["git", "-C", str(cwd), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=15,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {proc.stderr or proc.stdout}")


def _fake_local_agents() -> dict:
    return {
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
                "installed": True,
                "chat_supported": True,
                "enabled": True,
                "ready": True,
                "logged_in": True,
                "models": [
                    {"id": "gemini-4-neon", "label": "Gemini 4 Neon", "provider": "agy"},
                    {"id": "claude-sonnet-5-5", "label": "Claude Sonnet 5.5", "provider": "agy"},
                ],
            }
        ],
    }


def test_team_recommendations_and_regression() -> None:
    client = TestClient(main_module.app)
    with patch.object(main_module, "detect_local_agents", side_effect=_fake_local_agents):
        r_single = client.get("/api/models/recommend", params={"role": "coding"})
        check("单角色 /api/models/recommend 保持原结构零回归", r_single.status_code == 200 and "recommended" in r_single.json() and "items" not in r_single.json())

        r_batch = client.get("/api/models/recommend", params={"roles": "pm,frontend,backend,qa"})
        check("批量 /api/models/recommend?roles=... 返回 200", r_batch.status_code == 200, r_batch.text)
        batch_data = r_batch.json()
        check(
            "批量推荐包含 pm / frontend / backend / qa 四个角色及推荐理由",
            batch_data.get("mode") == "batch"
            and batch_data.get("roles") == ["pm", "frontend", "backend", "qa"]
            and len(batch_data.get("items") or []) == 4
            and all(it.get("top_pick") and it["top_pick"].get("reason") for it in batch_data["items"]),
            str(batch_data),
        )

        r_team = client.get("/api/models/recommend/team")
        check("显式 /api/models/recommend/team 返回 200", r_team.status_code == 200 and len(r_team.json().get("items") or []) == 4)


def test_bootstrap_and_monitor_end_to_end() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-ds2-cabin-") as tmp:
        root = Path(tmp)
        repo = root / "sample-repo"
        repo.mkdir(parents=True, exist_ok=True)
        _git(repo, "init")
        _git(repo, "config", "user.name", "Skybot Test")
        _git(repo, "config", "user.email", "test@skybot.local")
        (repo / "app.py").write_text("print('v1')\nline2 = True\n", encoding="utf-8")
        (repo / "keep.txt").write_text("keep-me\n", encoding="utf-8")
        _git(repo, "add", ".")
        _git(repo, "commit", "-m", "init commit")

        proj_store = ProjectStore(root / "projects")
        b_store = BotStore(base_dir=root / "personal" / "bots", projects_dir=root / "proj_data", legacy_dir=root / "legacy_bots")
        g_store = GroupStore(base_dir=root / "groups_legacy", projects_dir=root / "proj_data")
        sess_mgr = SessionManager(max_sessions=30, store=SessionStore(root / "sessions"))
        in_store = InboxStore(root / "inbox.json")
        gl_store = GoalStore(root / "goals.json")
        mon_store = ProjectMonitorStore(root / "proj_data")

        with (
            patch.object(main_module, "project_store", proj_store),
            patch.object(main_module, "bot_store", b_store),
            patch.object(main_module, "group_store", g_store),
            patch.object(main_module, "sessions", sess_mgr),
            patch.object(main_module, "inbox_store", in_store),
            patch.object(main_module, "goal_store", gl_store),
            patch.object(main_module, "project_monitor_store", mon_store),
            patch.object(skybot_module, "project_monitor_store", mon_store),
        ):
            client = TestClient(main_module.app)

            p_res = client.post("/projects", json={"id": "proj-ds2", "name": "DS2 工程", "workspace_path": str(repo), "permission_level": "auto"})
            check("创建 Studio 测试项目成功", p_res.status_code == 201, p_res.text)
            check("新建空项目不隐式建 Bot", client.get("/projects/proj-ds2/bots").json()["bots"] == [])

            pm1 = client.post("/api/projects/proj-ds2/bootstrap-pm")
            pm2 = client.post("/api/projects/proj-ds2/bootstrap-pm")
            check(
                "bootstrap-pm 幂等预置隔离 PM Bot",
                pm1.status_code == 200
                and pm1.json()["created"] is True
                and pm1.json()["pm_bot"]["id"] == "pm"
                and pm1.json()["pm_bot"]["scope"] == "project"
                and pm2.status_code == 200
                and pm2.json()["created"] is False,
                pm1.text,
            )
            check("PM Bot 仅存在于项目目录且不泄漏到个人列表", all(b["id"] != "pm" for b in client.get("/bots", params={"scope": "personal"}).json()["bots"]))

            team_res = client.post(
                "/api/projects/proj-ds2/bootstrap-team",
                json={
                    "create_group": True,
                    "group_name": "DS2 研发群",
                    "members": [
                        {"id": "pm", "name": "项目经理 PM", "role": "统筹", "is_leader": True},
                        {"id": "ui-frontend", "name": "前端工程师", "role": "UI 前端", "cli_agent": "agy", "model_id": "claude-sonnet-5-5"},
                        {"id": "backend-dev", "name": "后端工程师", "role": "服务端", "cli_agent": "agy", "model_id": "gemini-4-neon"},
                    ],
                },
            )
            check("bootstrap-team 创建勾选编队与项目群聊", team_res.status_code == 200, team_res.text)
            t_json = team_res.json()
            check(
                "编队 Bots 隔离落盘且群主为 PM",
                len(t_json["bots"]) == 3
                and t_json["group"] is not None
                and t_json["group"]["leader_id"] == "pm"
                and (root / "proj_data" / "proj-ds2" / "bots" / "ui-frontend" / "bot.json").is_file(),
            )

            # 制造 added / modified / deleted + 敏感 .env 文件
            (repo / "app.py").write_text("print('v2')\nline2 = False\nline3 = 'added'\n", encoding="utf-8")
            (repo / "new_feature.py").write_text("def hello():\n    return 'hi'\n", encoding="utf-8")
            (repo / "keep.txt").unlink()
            env_name = "." + "env"
            (repo / env_name).write_text("SECRET_TOKEN=dummy_local_value\n", encoding="utf-8")

            d_res = client.get("/api/projects/proj-ds2/monitor/diff")
            check("monitor/diff 返回 200", d_res.status_code == 200, d_res.text)
            d_json = d_res.json()
            file_map = {f["path"]: f for f in d_json["files"]}
            check(
                "monitor/diff 精准分类 added/modified/deleted 并统计行数",
                d_json["is_git_repo"] is True
                and file_map.get("app.py", {}).get("status") == "modified"
                and file_map.get("new_feature.py", {}).get("status") == "added"
                and file_map.get("keep.txt", {}).get("status") == "deleted"
                and file_map["app.py"]["insertions"] >= 2
                and file_map["app.py"]["deletions"] >= 1,
                str(d_json),
            )
            check("monitor/diff 严守红线屏蔽敏感文件", env_name not in file_map and env_name not in d_res.text)

            # 回滚安全拦截 + 真实单文件回滚
            bad_rev = client.post("/api/projects/proj-ds2/monitor/revert-file", json={"path": "../escape.txt"})
            env_rev = client.post("/api/projects/proj-ds2/monitor/revert-file", json={"path": env_name})
            check("revert-file 拦截越界与敏感文件 (400)", bad_rev.status_code == 400 and env_rev.status_code == 400)

            r_mod = client.post("/api/projects/proj-ds2/monitor/revert-file", json={"path": "app.py"})
            r_add = client.post("/api/projects/proj-ds2/monitor/revert-file", json={"path": "new_feature.py"})
            r_del = client.post("/api/projects/proj-ds2/monitor/revert-file", json={"path": "keep.txt"})
            check(
                "revert-file 恢复修改/删除未跟踪/找回被删文件",
                r_mod.status_code == 200
                and r_mod.json()["action"] == "restored"
                and "v1" in (repo / "app.py").read_text(encoding="utf-8")
                and r_add.status_code == 200
                and r_add.json()["action"] == "removed_untracked"
                and not (repo / "new_feature.py").exists()
                and r_del.status_code == 200
                and (repo / "keep.txt").is_file(),
            )

            # 任务树（6 态 + Goal + Run + Inbox 聚合）
            created_goal = gl_store.create_goal(
                {
                    "goal_text": "完成 DS-2 验证",
                    "project_id": "proj-ds2",
                    "bot_id": "pm",
                }
            )
            gl_store.update_goal(
                created_goal["id"],
                {
                    "tasks": [
                        {"id": "t1", "title": "梳理架构", "status": "done", "depends_on": []},
                        {"id": "t2", "title": "等待决策", "status": "needs_you", "depends_on": ["t1"], "blocked_count": 2},
                        {"id": "t3", "title": "阻塞任务", "status": "blocked", "depends_on": ["t2"]},
                        {"id": "t4", "title": "待执行", "status": "pending", "depends_on": ["t3"]},
                        {"id": "t5", "title": "失败终止", "status": "failed", "depends_on": []},
                    ]
                },
            )
            mon_store.record_run_start("proj-ds2", run_id="run-live-1", title="实时群聊协作", kind="group", bot_id="pm")
            mon_store.upsert_dispatch("proj-ds2", run_id="run-live-1", dispatch_id="d1", bot_id="pm", title="PM 拆解", status="done")
            mon_store.upsert_dispatch("proj-ds2", run_id="run-live-1", dispatch_id="d2", bot_id="backend-dev", title="接口实现", status="in-progress", depends_on=["d1"])
            in_store.create_item(title="待确认发布", kind="decision", status="needs_you", project_id="proj-ds2", bot_id="pm")

            t_res = client.get("/api/projects/proj-ds2/monitor/tasks")
            check("monitor/tasks 返回 200 并聚合 6 态计数", t_res.status_code == 200, t_res.text)
            t_sum = t_res.json()["summary"]
            check(
                "monitor/tasks 包含全部 6 种规范状态",
                all(t_sum.get(st, 0) >= 1 for st in ("planned", "in-progress", "waiting", "needs-you", "done", "canceled")),
                str(t_sum),
            )

            # 工具审计 + 密钥脱敏 + Skybot 工具真实执行审计写入
            fake_tok = "sk-" + "dummyauditsecret12345678"
            mon_store.record_audit_event(
                "proj-ds2",
                tool_name="mcp:github",
                bot_id="pm",
                args={"api_key": "plaintext-key", "command": f"echo {fake_tok}"},
                status="ok",
                duration_ms=42,
                summary="测试脱敏",
            )

            class _FakeToolProvider:
                def __init__(self) -> None:
                    self.step = 0

                def generate(self, request, profile):
                    self.step += 1
                    if self.step == 1:
                        return LLMResponse(
                            content="",
                            tool_calls=[ToolCallData(id="tc_1", name="ws_list_files", raw_arguments='{"path":"."}')],
                        )
                    return LLMResponse(content="已读取目录")

            bot_agent = skybot_module.Skybot(memory=SessionMemory(max_rounds=5))
            with patch.object(skybot_module, "get_provider", return_value=_FakeToolProvider()):
                ans, _ = bot_agent.chat(
                    "查看根目录",
                    bot_id="pm",
                    workspace_root=str(repo),
                    permission_mode="auto",
                    project_id="proj-ds2",
                    workspace_mode="studio",
                )
            check("Skybot 工具执行写入审计日志", "已读取目录" in ans)

            a_res = client.get("/api/projects/proj-ds2/monitor/audit")
            check("monitor/audit 返回 200 并包含文件与 MCP 统计", a_res.status_code == 200 and a_res.json()["counts"]["file"] >= 1 and a_res.json()["counts"]["mcp"] >= 1, a_res.text)
            a_text = a_res.text
            check("monitor/audit 已对密钥入参与令牌彻底脱敏", "plaintext-key" not in a_text and fake_tok not in a_text and "***REDACTED***" in a_text)


def test_frontend_ds2_contracts_and_bundle() -> None:
    src = main_module.WEB_DIR / "src"
    app_ts = (src / "App.tsx").read_text(encoding="utf-8")
    bar_ts = (src / "components" / "WorkspaceModeBar.tsx").read_text(encoding="utf-8")
    entry_ts = (src / "components" / "StudioEntryView.tsx").read_text(encoding="utf-8")
    sidebar_ts = (src / "components" / "SecondarySidebar.tsx").read_text(encoding="utf-8")
    launch_ts = (src / "components" / "chat" / "StudioLaunchCard.tsx").read_text(encoding="utf-8")
    monitor_ts = (src / "components" / "StudioMonitorPanel.tsx").read_text(encoding="utf-8")
    composer_ts = (src / "components" / "chat" / "ChatComposer.tsx").read_text(encoding="utf-8")
    stream_ts = (src / "components" / "chat" / "MessageStream.tsx").read_text(encoding="utf-8")
    ws_ts = (src / "components" / "chat" / "ChatWorkspace.tsx").read_text(encoding="utf-8")

    check("App.tsx 接入 StudioEntryView 与 StudioMonitorPanel", "StudioEntryView" in app_ts and "StudioMonitorPanel" in app_ts)
    check("WorkspaceModeBar.tsx 含项目切换器/分支/水位/监控开关", all(m in bar_ts for m in ("data-studio-back-flow", "data-studio-project-switcher", "data-studio-permission-select", "data-studio-monitor-toggle")))
    check("StudioEntryView.tsx 含最近项目与打开本地文件夹入口", 'data-studio-entry="true"' in entry_ts and 'data-studio-open-folder="true"' in entry_ts)
    check("SecondarySidebar.tsx 含项目目录树 @引用 / 项目群聊 / 项目 Bot", all(m in sidebar_ts for m in ("data-studio-left-assets", "data-studio-file-tree", "data-file-tree-mention", "data-studio-project-groups", "data-studio-project-bots")))
    check("StudioLaunchCard.tsx 含 PM 启动卡与三层推荐建队区", all(m in launch_ts for m in ("data-studio-launch-card", "data-studio-team-recommend", "data-studio-bootstrap-team")))
    check("StudioMonitorPanel.tsx 含三监控面 Tab 与单文件回滚", all(m in monitor_ts for m in ('data-studio-monitor="true"', "data-studio-monitor-tab", "data-monitor-revert-file", "in-progress", "needs-you")))
    check("ChatComposer / MessageStream / ChatWorkspace 联动 @文件与接力分割线", "data-mention-file-item" in composer_ts and "data-studio-pm-pin" in stream_ts and "data-studio-handoff-divider" in stream_ts and "StudioLaunchCard" in ws_ts)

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
        for phrase in (
            "data-studio-entry",
            "data-studio-launch-card",
            "data-studio-monitor",
            "data-studio-left-assets",
            "data-studio-project-switcher",
            "data-studio-handoff-divider",
        ):
            check(f"构建产物 JS 包含 DS-2 标记 {phrase!r}", phrase in js_text)


if __name__ == "__main__":
    test_team_recommendations_and_regression()
    test_bootstrap_and_monitor_end_to_end()
    test_frontend_ds2_contracts_and_bundle()
    print(f"PASSED ({len(PASSED)} checks):")
    for item in PASSED:
        print(f"  - {item}")
