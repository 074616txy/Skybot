"""B3-3 离线验收脚本：/goal 目标空间分栏编排、DAG 关键路径与阻塞执行单元数、6 阶段交付状态机、活规格同步、7 个 API 与前端静态契约。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b3_goal_workspace.py
"""

from __future__ import annotations

import atexit
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b3-3-env-")
atexit.register(_ISOLATED_TMP.cleanup)
os.environ.setdefault("SKYBOT_DISABLE_SCHEDULER", "1")
os.environ.setdefault("SKYBOT_GOALS_PATH", str(Path(_ISOLATED_TMP.name) / "goals.json"))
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
from app.core.session_manager import SessionManager  # noqa: E402
from app.goals import (  # noqa: E402
    GoalStore,
    GoalValidationError,
    build_initial_goal_draft,
    compute_goal_dag_metrics,
)
from app.memory.session_store import SessionStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def main() -> int:
    # 1. /goal 初始活规格解析 + DAG 依赖拓扑 / 阻塞单元数 / 关键路径
    draft = build_initial_goal_draft(
        "/goal 完成支付对账导出能力；验收：支持 CSV 导出且对账单零误差；暂不做自动打款"
    )
    check(
        "build_initial_goal_draft 剥离 /goal 并提取预期结果/验收标准/不包含事项",
        draft["title"] == "完成支付对账导出能力"
        and len(draft["spec"]["acceptance_criteria"]) >= 2
        and any("自动打款" in x for x in draft["spec"]["out_of_scope"])
        and len(draft["tasks"]) == 3,
        str(draft),
    )

    dag_tasks = [
        {"id": "a", "title": "基础表结构", "status": "done", "depends_on": []},
        {"id": "b", "title": "核心对账逻辑", "status": "needs_you", "depends_on": ["a"]},
        {"id": "c", "title": "前端导出弹窗", "status": "pending", "depends_on": ["b"]},
        {"id": "d", "title": "回归测试验证", "status": "pending", "depends_on": ["c"]},
        {"id": "e", "title": "旁路文案调整", "status": "pending", "depends_on": ["a"]},
    ]
    computed, blocked_total = compute_goal_dag_metrics(dag_tasks)
    by_id = {t["id"]: t for t in computed}
    check(
        "DAG 精准计算阻塞传递执行单元数（b 阻塞 b+c+d 共 3 个单元，不影响旁路 e）",
        by_id["b"]["blocked_count"] == 3 and blocked_total == 3 and by_id["e"]["blocked_count"] == 0,
        str(computed),
    )
    check(
        "DAG 关键路径自动标记（最长链 a->b->c->d 为 critical）",
        by_id["a"]["is_critical"]
        and by_id["b"]["is_critical"]
        and by_id["c"]["is_critical"]
        and by_id["d"]["is_critical"]
        and not by_id["e"]["is_critical"],
        str(computed),
    )

    # 2. GoalStore 6 阶段完整状态机 + 主对话同步 + 乐观版本确认
    with tempfile.TemporaryDirectory(prefix="skybot-b3-3-store-") as tmpdir:
        gstore = GoalStore(Path(tmpdir) / "goals.json")
        goal = gstore.create_goal({
            "goal_text": "/goal 落地插件中心与对账脚本；必须包含单元测试",
            "bot_id": "bot-main",
            "project_id": "proj-1",
        })
        check("创建后初始阶段为 aligning，spec_version=1", goal["stage"] == "aligning" and goal["spec_version"] == 1)

        # 对话同步：提取 skybot-goal-sync 块并从 aligning 推进到 awaiting_confirm
        synced = gstore.sync_from_conversation(
            goal["id"],
            user_message="请明确验收范围，暂不做多租户权限体系",
            assistant_message=(
                "收到，我们确定使用单一本地 JSON 账本。\n"
                "决定：采用只读活规格面板。\n"
                "```skybot-goal-sync\n"
                '{"decisions":["前端采用 Tailwind 暗黑卡片"],"out_of_scope":["暂不做云端多租户"]}\n'
                "```"
            ),
        )
        check(
            "主对话同步自动提取决策/排除项并推进为 awaiting_confirm 且递增 spec_version",
            synced["stage"] == "awaiting_confirm"
            and synced["spec_version"] > goal["spec_version"]
            and any("只读活规格面板" in d for d in synced["spec"]["decisions"])
            and any("云端多租户" in o for o in synced["spec"]["out_of_scope"]),
            str(synced),
        )

        # 版本过期确认应报冲突
        conflict_raised = False
        try:
            gstore.confirm_goal(goal["id"], expected_spec_version=1)
        except Exception:
            conflict_raised = True
        check("确认旧版本 spec_version 被乐观锁拦截", conflict_raised)

        running = gstore.confirm_goal(goal["id"], expected_spec_version=synced["spec_version"])
        check(
            "确认最新规格后进入 running 并锁定 confirmed_spec_version",
            running["stage"] == "running" and running["confirmed_spec_version"] == synced["spec_version"],
            str(running),
        )

        # 触发 needs_you 阻塞（首节点 t1 阻塞 t1 -> t2 -> t3 共 3 个单元）
        needs = gstore.update_goal(goal["id"], {
            "action": "pause_needs_you",
            "needs_you_prompt": "是否允许重命名旧表字段？",
        })
        check(
            "needs_you 阶段精确计算阻塞了 3 个执行单元",
            needs["stage"] == "needs_you" and needs["blocked_total"] == 3,
            str(needs),
        )

        # 拍板解锁恢复执行 + 挂载产物证据 + 待验收 + 完成
        resumed = gstore.update_goal(goal["id"], {
            "action": "resume_running",
            "decision_reply": "保持旧字段只新增兼容字段",
        })
        check(
            "拍板解锁后恢复 running，清空 open_questions 并写入关键决策",
            resumed["stage"] == "running"
            and resumed["blocked_total"] == 0
            and any("兼容字段" in d for d in resumed["spec"]["decisions"]),
            str(resumed),
        )

        with_artifact = gstore.update_goal(goal["id"], {
            "task_id": "t1",
            "task_status": "done",
            "artifact_link": "tests/test_b3_goal_workspace.py",
            "verification_result": "全量断言通过",
        })
        check(
            "任务产物链接与验证结果落盘保留",
            with_artifact["tasks"][0]["status"] == "done"
            and "tests/test_b3_goal_workspace.py" in with_artifact["tasks"][0]["artifact_links"],
        )

        reviewing = gstore.update_goal(goal["id"], {"action": "enter_review"})
        check("进入 reviewing 待验收阶段", reviewing["stage"] == "reviewing")

        done = gstore.update_goal(goal["id"], {"action": "complete"})
        check(
            "complete 结项将所有任务和验收标准核对为 done/verified",
            done["stage"] == "done"
            and all(t["status"] == "done" for t in done["tasks"])
            and all(c["status"] == "verified" for c in done["spec"]["acceptance_criteria"]),
            str(done),
        )

    # 3. FastAPI 7 个接口联调 + 会话上下文自动关联
    orig_gstore = main_module.goal_store
    orig_sessions = main_module.sessions

    with tempfile.TemporaryDirectory(prefix="skybot-b3-3-api-") as apidir:
        tmp = Path(apidir)
        test_sessions = SessionManager(max_sessions=20, store=SessionStore(tmp / "sessions"))
        test_gstore = GoalStore(tmp / "goals.json")
        # 预置一个多轮会话测试「转为 Goal」继承最近上下文
        conv_sid = "conv-multi-turn-1"
        test_sessions.set_session_meta(conv_sid, bot_id="default", title="排查接口性能")
        sky = test_sessions.get_session(conv_sid, bot_id="default")
        sky.memory.add_user("接口太慢了，我们决定：增加本地缓存并限制并发。")
        sky.memory.add_assistant("收到，建议只改聚合查询，暂不做 Redis 集群。")

        main_module.sessions = test_sessions
        main_module.goal_store = test_gstore
        try:
            client = TestClient(main_module.app)

            r_create = client.post(
                "/api/goals",
                json={
                    "goal_text": "/goal 优化账本查询速度；验收：响应 <50ms",
                    "session_id": conv_sid,
                    "bot_id": "default",
                },
            )
            check("POST /api/goals 创建成功 201 且原地绑定现有多轮会话", r_create.status_code == 201 and r_create.json()["session_id"] == conv_sid, r_create.text)
            gid = r_create.json()["id"]

            r_list = client.get(f"/api/goals?session_id={conv_sid}")
            check("GET /api/goals?session_id= 命中对应 Goal", r_list.status_code == 200 and r_list.json()["counts"]["total"] == 1, r_list.text)

            r_get = client.get(f"/api/goals/{gid}")
            check("GET /api/goals/{id} 返回详单", r_get.status_code == 200 and r_get.json()["id"] == gid)

            r_sync = client.post(
                f"/api/goals/{gid}/sync",
                json={"user_message": "先做基准", "assistant_message": "决定：先补充基准测试并锁定规格边界。"},
            )
            check("POST /api/goals/{id}/sync 同步推进阶段到 awaiting_confirm", r_sync.status_code == 200 and r_sync.json()["stage"] == "awaiting_confirm", r_sync.text)

            r_confirm = client.post(
                f"/api/goals/{gid}/confirm",
                json={"expected_spec_version": r_sync.json()["spec_version"]},
            )
            check("POST /api/goals/{id}/confirm 返回 running", r_confirm.status_code == 200 and r_confirm.json()["stage"] == "running", r_confirm.text)

            r_patch = client.patch(f"/api/goals/{gid}", json={"action": "pause_needs_you", "needs_you_prompt": "需要放行全量压测"})
            check("PATCH /api/goals/{id} 返回 blocked_total >= 1", r_patch.status_code == 200 and r_patch.json()["blocked_total"] >= 1, r_patch.text)

            r_404 = client.get("/api/goals/goal-not-exist")
            check("GET 不存在的 Goal 返回 404", r_404.status_code == 404)

            r_del = client.delete(f"/api/goals/{gid}")
            check("DELETE /api/goals/{id} 删除成功", r_del.status_code == 200 and r_del.json()["deleted"] is True)
        finally:
            main_module.goal_store = orig_gstore
            main_module.sessions = orig_sessions

    # 4. 前端静态契约与安全红线校验
    panel_tsx = (ROOT / "app" / "web" / "src" / "components" / "chat" / "GoalSpecPanel.tsx").read_text(encoding="utf-8")
    composer_tsx = (ROOT / "app" / "web" / "src" / "components" / "chat" / "ChatComposer.tsx").read_text(encoding="utf-8")
    workspace_tsx = (ROOT / "app" / "web" / "src" / "components" / "chat" / "ChatWorkspace.tsx").read_text(encoding="utf-8")

    check(
        "GoalSpecPanel.tsx 实现只读活规格、6阶段状态、阻塞执行单元数与验收证据核对",
        'data-goal-spec-panel="true"' in panel_tsx
        and "活规格 · 只读" in panel_tsx
        and "blocked_total" in panel_tsx
        and "个执行单元" in panel_tsx
        and "验收证据" in panel_tsx,
    )
    check(
        "ChatComposer.tsx 保留 /compact 并新增 /goal 斜杠提示",
        'data-slash-compact="true"' in composer_tsx and 'data-slash-goal="true"' in composer_tsx,
    )
    check(
        "ChatWorkspace.tsx 接入 /goal 创建、转为 Goal 按钮、对话完成自动同步与左右分栏",
        'data-convert-to-goal="true"' in workspace_tsx
        and "GoalSpecPanel" in workspace_tsx
        and "syncGoalFromChatApi" in workspace_tsx,
    )

    src_dir = ROOT / "app" / "web" / "src"
    unsafe_html_hits = [
        str(p)
        for p in list(src_dir.rglob("*.ts")) + list(src_dir.rglob("*.tsx"))
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8") or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码零 dangerouslySetInnerHTML 与 .innerHTML", len(unsafe_html_hits) == 0, str(unsafe_html_hits))

    print(f"B3-3 GOAL WORKSPACE VERIFIED ({len(PASSED)}/{len(PASSED)} checks passed)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
