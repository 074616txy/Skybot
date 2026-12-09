"""B3-2 离线验收脚本：自动化引擎双存储边界、Cron 最短10分钟校验、自然语言解析、本机时钟不补跑调度、连续3次失败置顶+Inbox联动、自动归档与6个API+前端契约。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b3_automations_engine.py
"""

from __future__ import annotations

import atexit
import os
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b3-2-env-")
atexit.register(_ISOLATED_TMP.cleanup)
os.environ.setdefault("SKYBOT_DISABLE_SCHEDULER", "1")
os.environ.setdefault("SKYBOT_SCHEDULES_PATH", str(Path(_ISOLATED_TMP.name) / "schedules.json"))
for _env_key, _filename in (
    ("SKYBOT_VAULT_PATH", "secrets.json"),
    ("SKYBOT_SETTINGS_PATH", "settings.json"),
    ("SKYBOT_USAGE_LEDGER_PATH", "usage_ledger.jsonl"),
    ("SKYBOT_MODEL_FEEDBACK_PATH", "model_feedback.jsonl"),
    ("SKYBOT_CAPABILITY_OVERRIDE_PATH", "model_capabilities_override.json"),
):
    os.environ.setdefault(_env_key, str(Path(_ISOLATED_TMP.name) / _filename))

from fastapi.testclient import TestClient  # noqa: E402

import app.main as main_module  # noqa: E402
from app.automations import (  # noqa: E402
    AutomationScheduler,
    AutomationStore,
    AutomationValidationError,
    compute_next_cron_run,
    parse_natural_language_automation,
    validate_cron_min_interval,
)
from app.bots import BotStore  # noqa: E402
from app.core.secrets_vault import VaultBoundaryError  # noqa: E402
from app.core.session_manager import SessionManager  # noqa: E402
from app.inbox import InboxStore  # noqa: E402
from app.memory.session_store import SessionStore  # noqa: E402
from app.projects import ProjectStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def main() -> int:
    # 1. Cron 最短 10 分钟校验与步进计算
    for bad_cron in ("* * * * *", "*/5 * * * *", "0,5 * * * *", "55,0 * * * *", "0 9 * *"):
        raised = False
        try:
            validate_cron_min_interval(bad_cron)
        except AutomationValidationError:
            raised = True
        check(f"拒绝过密或非法 Cron: {bad_cron}", raised)

    for good_cron in ("*/10 * * * *", "0 9 * * 1-5", "30 18 * * 0,6", "0 9 1 * *"):
        clean = validate_cron_min_interval(good_cron)
        check(f"通过合法 Cron: {good_cron}", clean == good_cron)

    mon_morning = compute_next_cron_run(
        "0 9 * * 1-5",
        datetime.fromisoformat("2026-12-11T10:00:00+08:00"),  # 周五 10:00 -> 下一个工作日周一 09:00
    )
    check(
        "工作日 Cron 跳过周末精准推进到下周一 09:00",
        mon_morning.strftime("%Y-%m-%d %H:%M") == "2026-12-14 09:00",
        mon_morning.isoformat(),
    )

    # 2. 自然语言解析
    sample_bots = [
        {"id": "bot-main", "name": "紫璃", "is_leader": True, "enabled": True, "cli_agent": "gemini", "default_model": "gemini-2.5-pro"},
        {"id": "bot-dev", "name": "蓝汐", "is_leader": False, "enabled": True, "cli_agent": None, "default_model": "deepseek-chat"},
    ]
    sample_projects = [
        {"id": "proj-alpha", "name": "Alpha工坊", "workspace_path": str(Path(_ISOLATED_TMP.name) / "ws-alpha")},
    ]
    ref_now = datetime.fromisoformat("2026-12-09T08:00:00+08:00")

    nl1 = parse_natural_language_automation(
        "每天早上 9 点汇总昨天项目提交发给我",
        bots=sample_bots,
        projects=sample_projects,
        now=ref_now,
    )
    check(
        "NL 解析每天早上 9 点",
        nl1["schedule_type"] == "cron" and nl1["cron_expr"] == "0 9 * * *" and nl1["schedule_label"] == "每天 09:00",
        str(nl1),
    )

    nl2 = parse_natural_language_automation(
        "让蓝汐在 Alpha工坊 每 5 分钟巡检报错日志",
        bots=sample_bots,
        projects=sample_projects,
        now=ref_now,
    )
    check(
        "NL 每5分钟自动钳位到10分钟并给 warning 且匹配项目/Bot",
        nl2["cron_expr"] == "*/10 * * * *"
        and len(nl2["warnings"]) >= 1
        and nl2["project_id"] == "proj-alpha"
        and nl2["bot_id"] == "bot-dev",
        str(nl2),
    )

    nl3 = parse_natural_language_automation(
        "明天上午 10 点半提醒我检查发布清单",
        bots=sample_bots,
        projects=sample_projects,
        now=ref_now,
    )
    check(
        "NL 识别明天一次性任务及 10:30",
        nl3["schedule_type"] == "once" and "2026-12-10T10:30" in str(nl3["run_at"]),
        str(nl3),
    )

    # 3. 双存储边界（全局绝不进仓库 + 工作区写 <workspace>/.skybot/schedules.json + 迁移无重复）
    with tempfile.TemporaryDirectory(prefix="skybot-b3-2-store-") as tmpdir:
        tmp = Path(tmpdir)
        bot_store = BotStore(tmp / "bots")
        proj_store = ProjectStore(tmp / "projects")
        ws_dir = tmp / "my-project-ws"
        ws_dir.mkdir(parents=True, exist_ok=True)
        proj = proj_store.create_project({"id": "ws-proj", "name": "工作区项目", "workspace_path": str(ws_dir)})

        bad_global_store = AutomationStore(
            global_path=ROOT / "data" / "illegal_schedules.json",
            project_store=proj_store,
            bot_store=bot_store,
        )
        blocked_repo_write = False
        try:
            bad_global_store.create_automation(
                {
                    "name": "越界测试",
                    "prompt": "do not write into repo",
                    "schedule_type": "cron",
                    "cron_expr": "*/15 * * * *",
                    "bot_id": "default",
                },
                now=ref_now,
            )
        except VaultBoundaryError:
            blocked_repo_write = True
        check("全局自动化写入仓库目录被 VaultBoundaryError 硬拦截", blocked_repo_write)

        global_sched = tmp / "home_skybot" / "schedules.json"
        store = AutomationStore(global_path=global_sched, project_store=proj_store, bot_store=bot_store)

        a_global = store.create_automation(
            {
                "name": "全局早报",
                "prompt": "总结全局待办",
                "schedule_type": "cron",
                "cron_expr": "0 9 * * *",
                "bot_id": "default",
            },
            now=ref_now,
        )
        a_ws = store.create_automation(
            {
                "name": "项目巡检",
                "prompt": "检查测试",
                "schedule_type": "cron",
                "cron_expr": "*/15 * * * *",
                "project_id": proj["id"],
                "bot_id": "default",
            },
            now=ref_now,
        )
        ws_sched = ws_dir / ".skybot" / "schedules.json"
        check("全局记录落盘在仓库外 global_path", global_sched.is_file() and a_global["storage_scope"] == "global")
        check("工作区记录落盘在 <workspace>/.skybot/schedules.json", ws_sched.is_file() and a_ws["storage_scope"] == "workspace")

        # 从工作区迁回全局应清除旧文件里的副本，绝不重复
        moved = store.update_automation(a_ws["id"], {"project_id": None}, now=ref_now)
        all_listed, _ = store.list_automations(now=ref_now)
        check(
            "跨存储边界迁移无重复条目",
            moved["storage_scope"] == "global" and len([x for x in all_listed if x["id"] == a_ws["id"]]) == 1,
            str(len(all_listed)),
        )

        # 4. 本机时钟调度器：错过不补跑 + 实时触发 + 连续失败3次置顶 + 收件箱联动
        inbox = InboxStore(tmp / "inbox.json")
        calls: list[str] = []
        should_fail = {"flag": False}

        def fake_runner(rec: dict) -> tuple[bool, str]:
            calls.append(rec["id"])
            if should_fail["flag"]:
                return False, "模拟连续失败报错"
            return True, f"成功完成：{rec['name']}"

        scheduler = AutomationScheduler(store, fake_runner, inbox_store=inbox, live_grace_sec=90.0)

        # a) 错过执行时间 > live_grace_sec -> 绝不补跑
        due_dt = datetime.fromisoformat(a_global["next_run_at"])
        missed_now = due_dt + timedelta(minutes=15)
        scheduler.tick(now=missed_now)
        check("错过预定窗口 (>90s) 绝不补跑，runner 调用 0 次", len(calls) == 0, str(calls))
        reloaded = store.get_automation(a_global["id"])
        check(
            "错过后 next_run_at 自动推进至未来",
            reloaded is not None and reloaded["next_run_at"] > format(due_dt.isoformat()),
            str(reloaded and reloaded["next_run_at"]),
        )

        # b) 实时窗口内精确触发
        due2 = datetime.fromisoformat(reloaded["next_run_at"])
        scheduler.tick(now=due2 + timedelta(seconds=20))
        check("实时窗口内准确触发 1 次", len(calls) == 1 and calls[0] == a_global["id"], str(calls))

        # c) 连续失败 3 次置顶 needs_attention + 同步创建高优收件箱事项
        should_fail["flag"] = True
        for _ in range(3):
            updated_fail, _ = scheduler.run_now(a_ws["id"], now=ref_now)
        check(
            "连续失败 3 次置为 needs_attention 并停止自动调度",
            updated_fail["status"] == "needs_attention"
            and updated_fail["consecutive_failures"] == 3
            and updated_fail["enabled"] is False
            and bool(updated_fail["inbox_item_id"]),
            str(updated_fail),
        )
        inbox_items, inbox_counts = inbox.list_items()
        check(
            "连续失败 3 次同步推送高优 error/needs_you 到 NavRail 收件箱",
            inbox_counts["needs_you"] == 1
            and any(it["id"] == updated_fail["inbox_item_id"] and it["kind"] == "error" for it in inbox_items),
            str(inbox_items),
        )
        top_list, _ = store.list_automations(now=ref_now)
        check("「要处理」在列表排序中永远置顶", top_list[0]["id"] == a_ws["id"], str([x["id"] for x in top_list]))

        # d) 恢复成功后自动解除 needs_attention 并关闭对应 Inbox 事项
        should_fail["flag"] = False
        recovered, run_rec = scheduler.run_now(a_ws["id"], now=ref_now + timedelta(minutes=1))
        _, inbox_counts_after = inbox.list_items()
        check(
            "重跑成功后恢复 active 且自动消除 Inbox 待办",
            recovered["status"] == "active"
            and recovered["consecutive_failures"] == 0
            and run_rec["status"] == "ok"
            and inbox_counts_after["needs_you"] == 0,
            str(recovered),
        )

        # 5. 一次性跑完满 1 天 & 暂停满 14 天自动归档 + 可恢复
        once_item = store.create_automation(
            {
                "name": "单次发布核对",
                "prompt": "核对包产物",
                "schedule_type": "once",
                "run_at": (ref_now + timedelta(hours=1)).isoformat(timespec="seconds"),
                "bot_id": "default",
            },
            now=ref_now,
        )
        done_once, _ = scheduler.run_now(once_item["id"], now=ref_now + timedelta(hours=1))
        check("一次性任务运行完后标记 completed_at", bool(done_once.get("completed_at")))

        paused_item = store.create_automation(
            {
                "name": "休眠任务",
                "prompt": "暂停测试",
                "schedule_type": "cron",
                "cron_expr": "0 10 * * *",
                "enabled": False,
                "bot_id": "default",
            },
            now=ref_now,
        )

        # 2 天后：仅一次性完成任务归档，暂停任务暂未满 14 天不归档
        store.sweep_auto_archive(now=ref_now + timedelta(days=2))
        once_after_2d = store.get_automation(once_item["id"])
        paused_after_2d = store.get_automation(paused_item["id"])
        check(
            "一次性完成满 1 天自动归档",
            once_after_2d is not None and once_after_2d["status"] == "archived" and once_after_2d["archived_reason"] == "once_completed_1d",
        )
        check(
            "暂停未满 14 天不误归档",
            paused_after_2d is not None and paused_after_2d["status"] == "paused",
        )

        # 15 天后：暂停任务也自动归档，并支持手动恢复
        store.sweep_auto_archive(now=ref_now + timedelta(days=15))
        paused_after_15d = store.get_automation(paused_item["id"])
        check(
            "暂停满 14 天自动归档",
            paused_after_15d is not None and paused_after_15d["status"] == "archived" and paused_after_15d["archived_reason"] == "paused_14d",
        )
        restored = store.update_automation(paused_item["id"], {"action": "restore"}, now=ref_now + timedelta(days=15))
        check("已归档自动化可恢复为 active", restored["status"] == "active" and restored["enabled"] is True)

    # 6. FastAPI 6 个接口完整联调（隔离子进程/临时存储替换）
    orig_store = main_module.automation_store
    orig_sched = main_module.automation_scheduler
    orig_sessions = main_module.sessions
    orig_inbox = main_module.inbox_store
    orig_proj = main_module.project_store

    with tempfile.TemporaryDirectory(prefix="skybot-b3-2-api-") as apidir:
        api_tmp = Path(apidir)
        test_proj_store = ProjectStore(api_tmp / "projects")
        test_inbox = InboxStore(api_tmp / "inbox.json")
        test_sessions = SessionManager(max_sessions=20, store=SessionStore(api_tmp / "sessions"))
        test_auto_store = AutomationStore(
            global_path=api_tmp / "schedules.json",
            project_store=test_proj_store,
            bot_store=main_module.bot_store,
        )

        def api_runner(rec: dict) -> tuple[bool, str]:
            sid = rec["session_id"]
            test_sessions.set_session_meta(sid, bot_id=rec["bot_id"], project_id=rec.get("project_id"), title=f"自动化 · {rec['name']}")
            sky = test_sessions.get_session(sid, bot_id=rec["bot_id"], project_id=rec.get("project_id"))
            sky.memory.add_user(rec["prompt"])
            sky.memory.add_assistant("API 试跑完成，已续接专属持久会话。")
            return True, "API 试跑完成，已续接专属持久会话。"

        test_sched = AutomationScheduler(test_auto_store, api_runner, inbox_store=test_inbox)

        main_module.project_store = test_proj_store
        main_module.inbox_store = test_inbox
        main_module.sessions = test_sessions
        main_module.automation_store = test_auto_store
        main_module.automation_scheduler = test_sched

        try:
            client = TestClient(main_module.app)

            r_parse = client.post("/api/automations/parse-nl", json={"text": "每天早上 9 点汇总提交"})
            check("POST /api/automations/parse-nl 返回 200 及 cron_expr", r_parse.status_code == 200 and r_parse.json()["cron_expr"] == "0 9 * * *", r_parse.text)

            r_bad = client.post(
                "/api/automations",
                json={"name": "过密", "prompt": "hi", "schedule_type": "cron", "cron_expr": "*/3 * * * *"},
            )
            check("POST /api/automations 拒绝 <10分钟 Cron 返回 400", r_bad.status_code == 400, r_bad.text)

            r_create = client.post(
                "/api/automations",
                json={"name": "接口测试任务", "prompt": "执行汇报", "schedule_type": "cron", "cron_expr": "*/15 * * * *"},
            )
            check("POST /api/automations 创建成功 201", r_create.status_code == 201, r_create.text)
            created_id = r_create.json()["id"]
            created_sid = r_create.json()["session_id"]

            r_list = client.get("/api/automations")
            check("GET /api/automations 包含新建记录与计数", r_list.status_code == 200 and r_list.json()["counts"]["total"] == 1, r_list.text)

            r_run = client.post(f"/api/automations/{created_id}/run-now")
            check(
                "POST /api/automations/{id}/run-now 成功并写入专属会话历史",
                r_run.status_code == 200
                and r_run.json()["run"]["status"] == "ok"
                and len(test_sessions.get_session_detail(created_sid)["messages"]) == 2,
                r_run.text,
            )

            r_patch = client.patch(f"/api/automations/{created_id}", json={"action": "pause"})
            check("PATCH /api/automations/{id} 支持 pause 动作", r_patch.status_code == 200 and r_patch.json()["status"] == "paused", r_patch.text)

            r_del = client.delete(f"/api/automations/{created_id}")
            check("DELETE /api/automations/{id} 成功", r_del.status_code == 200 and r_del.json()["deleted"] is True, r_del.text)
        finally:
            main_module.automation_store = orig_store
            main_module.automation_scheduler = orig_sched
            main_module.sessions = orig_sessions
            main_module.inbox_store = orig_inbox
            main_module.project_store = orig_proj

    # 7. 前端静态契约 & 安全扫描（禁用 FAKE_AUTOMATIONS / dangerouslySetInnerHTML / innerHTML）
    auto_tsx = (ROOT / "app" / "web" / "src" / "components" / "AutomationsPage.tsx").read_text(encoding="utf-8")
    rail_tsx = (ROOT / "app" / "web" / "src" / "components" / "NavRail.tsx").read_text(encoding="utf-8")
    check(
        "AutomationsPage.tsx 已彻底移除假数据并接入真实 API 与专属会话直达",
        "FAKE_AUTOMATIONS" not in auto_tsx
        and "parseAutomationNL" in auto_tsx
        and "runAutomationNowApi" in auto_tsx
        and "openSingleChat" in auto_tsx
        and "needs_attention" in auto_tsx,
    )
    check(
        "NavRail.tsx 保留收件箱 needs_you 角标并将轮盘工作流连接到 note 视图",
        "needs_you" in rail_tsx and "view: 'note'" in rail_tsx,
    )

    src_dir = ROOT / "app" / "web" / "src"
    unsafe_html_hits = [
        str(p)
        for p in list(src_dir.rglob("*.ts")) + list(src_dir.rglob("*.tsx"))
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8") or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码零 dangerouslySetInnerHTML 与 .innerHTML", len(unsafe_html_hits) == 0, str(unsafe_html_hits))

    print(f"B3-2 AUTOMATIONS ENGINE VERIFIED ({len(PASSED)}/{len(PASSED)} checks passed)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
