"""P1-2 离线验收脚本：主脑「建助手提案卡（单/多选）」闭环与「聊天 ≠ 派活」三处联动。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_p1_bot_proposal_and_dispatch.py
"""

from __future__ import annotations

import atexit
import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# 隔离仓库外用户目录 ~/.skybot，避免污染真实配置
_ISOLATED_ENV_TMP = tempfile.TemporaryDirectory(prefix="skybot-p1-2-env-")
atexit.register(_ISOLATED_ENV_TMP.cleanup)
for _env_key, _filename in (
    ("SKYBOT_VAULT_PATH", "secrets.json"),
    ("SKYBOT_SETTINGS_PATH", "settings.json"),
    ("SKYBOT_USAGE_LEDGER_PATH", "usage_ledger.jsonl"),
    ("SKYBOT_MODEL_FEEDBACK_PATH", "model_feedback.jsonl"),
    ("SKYBOT_CAPABILITY_OVERRIDE_PATH", "model_capabilities_override.json"),
):
    os.environ.setdefault(_env_key, str(Path(_ISOLATED_ENV_TMP.name) / _filename))

from fastapi.testclient import TestClient  # noqa: E402

import app.agents.skybot as skybot_module  # noqa: E402
import app.main as main_module  # noqa: E402
from app.bots.proposals import BotProposalStore  # noqa: E402
from app.bots.store import BotStore  # noqa: E402
from app.core.llm.types import (  # noqa: E402
    StreamDoneEvent,
    TextDeltaEvent,
    ToolCallData,
    ToolCallsReadyEvent,
)
from app.core.models import ModelProfile  # noqa: E402
from app.core.session_manager import SessionManager  # noqa: E402
from app.inbox import InboxStore  # noqa: E402
from app.memory.session_store import SessionStore  # noqa: E402
from app.tools.owner_ask import (  # noqa: E402
    DISPATCH_TASK_TOOL_NAME,
    PROPOSE_BOT_TOOL_NAME,
    extract_cli_dispatch_blocks,
)

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def parse_sse_events(body: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for frame in re.split(r"\r?\n\r?\n", body.strip()):
        if not frame.strip():
            continue
        ev_type = ""
        data_lines: list[str] = []
        for line in frame.splitlines():
            if line.startswith("event:"):
                ev_type = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if data_lines:
            events.append((ev_type, json.loads("\n".join(data_lines))))
    return events


def _fake_local_agents_ready():
    return {
        "default_agent": "codex",
        "default_permission": "accept_edits",
        "ready_count": 1,
        "logged_in_count": 1,
        "installed_count": 1,
        "agents": [
            {
                "id": "codex",
                "name": "Codex CLI",
                "installed": True,
                "enabled": True,
                "chat_supported": True,
                "ready": True,
                "logged_in": True,
                "models": [{"id": "gpt-5.4", "label": "GPT-5.4"}],
            }
        ],
    }


DUMMY_PROFILE = ModelProfile(
    id="mock",
    label="Mock",
    model="mock-model",
    base_url="https://mock.local/v1",
    api_key="mock-key",
    provider="openai",
)


def _fake_local_agents_empty():
    return {
        "default_agent": "codex",
        "default_permission": "accept_edits",
        "ready_count": 0,
        "logged_in_count": 0,
        "installed_count": 0,
        "agents": [],
    }


def test_single_proposal_and_cli_and_reject_confirm() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-p1-2-single-") as tmp:
        tmp_path = Path(tmp)
        bots_dir = tmp_path / "bots"
        sessions_dir = tmp_path / "sessions"
        inbox_file = tmp_path / "inbox.json"
        prop_file = tmp_path / "proposals.json"

        orig_bot_store = main_module.bot_store
        orig_sessions = main_module.sessions
        orig_inbox = main_module.inbox_store
        orig_prop = main_module.proposal_store
        orig_detect = main_module.detect_local_agents
        orig_resolve_cli = main_module.resolve_effective_default_agent
        orig_provider = skybot_module.get_provider
        orig_resolve_profile = main_module._resolve_profile
        orig_mcp = skybot_module.aihot_mcp.get_tools_definition
        orig_stream_cli = main_module.stream_local_cli_chat
        orig_spawn = main_module._spawn_bot_resume_for_inbox_item
        spawned_threads: list = []

        try:
            main_module.bot_store = BotStore(base_dir=bots_dir)
            main_module.sessions = SessionManager(store=SessionStore(base_dir=sessions_dir))
            main_module.inbox_store = InboxStore(storage_path=inbox_file)
            main_module.proposal_store = BotProposalStore(storage_path=prop_file)
            main_module.detect_local_agents = _fake_local_agents_ready
            main_module.resolve_effective_default_agent = lambda: "codex"
            main_module._resolve_profile = lambda *a, **kw: DUMMY_PROFILE
            skybot_module.aihot_mcp.get_tools_definition = lambda: []

            def _tracked_spawn(*args, **kwargs):
                t = orig_spawn(*args, **kwargs)
                spawned_threads.append(t)
                return t

            main_module._spawn_bot_resume_for_inbox_item = _tracked_spawn

            # 确保默认种子 bot 存在
            seed = main_module.bot_store.get_bot("bot")
            check("种子 bot 存在", seed is not None)

            # 1) API 原生工具 local_propose_bot 产出 SSE bot_proposal + 同步收件箱
            class _ProposeStreamProvider:
                def __init__(self) -> None:
                    self.turn = 0

                def stream(self, request, profile):
                    self.turn += 1
                    if self.turn == 1:
                        yield ToolCallsReadyEvent(
                            tool_calls=[
                                ToolCallData(
                                    id="tc-prop-1",
                                    name=PROPOSE_BOT_TOOL_NAME,
                                    raw_arguments=json.dumps(
                                        {
                                            "title": "新建前端专职助手",
                                            "bot_id": "fe-helper",
                                            "bot_name": "前端助手",
                                            "role": "前端研发",
                                            "tagline": "专门盯样式还原与交互细节",
                                            "target_scope": "app/web/src",
                                            "reason": "单靠我一个兼顾全栈容易切碎上下文，单独建一个前端助手更稳。",
                                            "recommended_channel": "local_cli",
                                            "recommended_cli_agent": "codex",
                                            "recommended_model": "gpt-5.4",
                                            "initial_task": "检查首页布局边距",
                                        },
                                        ensure_ascii=False,
                                    ),
                                )
                            ]
                        )
                        yield StreamDoneEvent()
                        return
                    yield TextDeltaEvent(
                        text="单看这一次也可以我直接改，但长期盯样式建议建个专职前端助手，请在下方卡片确认。"
                    )
                    yield StreamDoneEvent()

            propose_provider = _ProposeStreamProvider()
            skybot_module.get_provider = lambda profile: propose_provider
            client = TestClient(main_module.app)

            r_stream = client.post(
                "/chat/stream",
                json={"question": "以后专门找人负责前端还原吧", "session_id": "main-chat-1", "bot_id": "bot"},
            )
            check("API 流式发起提案返回 200", r_stream.status_code == 200, r_stream.text[:200])
            evs = parse_sse_events(r_stream.text)
            prop_evs = [d for name, d in evs if name == "bot_proposal"]
            check("SSE 下发 bot_proposal 事件", len(prop_evs) == 1, str(evs))
            prop_data = prop_evs[0]["proposal"]
            check("提案初始为 pending 且不提前建目录", prop_data["status"] == "pending" and not (bots_dir / "fe-helper").exists())
            check("提案同步落入收件箱 needs_you", bool(prop_data.get("inbox_item_id")))

            # 2) 点「先不建」无副作用
            r_rej = client.post(f"/api/bots/proposals/{prop_data['proposal_id']}/resolve", json={"action": "reject"})
            check("拒绝提案返回 200", r_rej.status_code == 200, r_rej.text)
            check("拒绝后状态变为 rejected", r_rej.json()["proposal"]["status"] == "rejected")
            check("拒绝后绝不生成任何 Bot 目录", not (bots_dir / "fe-helper").exists())

            # 3) CLI 协议块路径 [SKYBOT_BOT_PROPOSAL]...[/SKYBOT_BOT_PROPOSAL]
            def _fake_cli_stream(**kwargs):
                ans = (
                    "我先解释为什么：需要专职跟进接口联调。\n"
                    "[SKYBOT_BOT_PROPOSAL]"
                    '{"title":"新建联调助手","bot_id":"api-helper","bot_name":"联调助手","role":"后端联调",'
                    '"reason":"接口改动频繁，单独跟踪不容易漏","recommended_channel":"local_cli",'
                    '"recommended_cli_agent":"codex","recommended_model":"gpt-5.4","initial_task":"核对 /inbox 响应字段"}'
                    "[/SKYBOT_BOT_PROPOSAL]"
                )
                on_complete = kwargs.get("on_complete")
                if callable(on_complete):
                    on_complete(ans)
                yield {"type": "done", "answer": ans, "trace": [], "run_id": "r-cli-prop"}

            main_module.bot_store.create_bot({
                "id": "cli-brain",
                "name": "主脑CLI",
                "role": "总控主脑",
                "is_leader": True,
                "cli_agent": "codex",
                "default_model": "gpt-5.4",
            })
            main_module.stream_local_cli_chat = _fake_cli_stream
            r_cli = client.post(
                "/chat/stream",
                json={"question": "帮我加个联调助手", "session_id": "main-cli-1", "bot_id": "cli-brain"},
            )
            check("CLI 提案流返回 200", r_cli.status_code == 200, r_cli.text[:200])
            cli_evs = parse_sse_events(r_cli.text)
            cli_prop_evs = [d for name, d in cli_evs if name == "bot_proposal"]
            cli_done_evs = [d for name, d in cli_evs if name == "done"]
            check("CLI 协议块正确发出 bot_proposal SSE", len(cli_prop_evs) == 1)
            check(
                "CLI 正文干净剥离 SKYBOT_BOT_PROPOSAL 标记",
                "[SKYBOT_BOT_PROPOSAL]" not in (cli_done_evs[0].get("answer") or ""),
            )
            cli_prop_id = cli_prop_evs[0]["proposal"]["proposal_id"]

            # 后续派活首项任务走同一 CLI stub，切换为纯完成答复避免重复提取提案
            def _fake_cli_task_finish(**kwargs):
                ans = "已完成首项检查"
                on_complete = kwargs.get("on_complete")
                if callable(on_complete):
                    on_complete(ans)
                yield {"type": "done", "answer": ans, "trace": [], "run_id": "r-cli-done"}

            main_module.stream_local_cli_chat = _fake_cli_task_finish

            # 4) 确认创建「确认，建这个助手」+ 自动派发首项任务到独立子会话
            r_conf = client.post(
                f"/api/bots/proposals/{cli_prop_id}/resolve",
                json={"action": "confirm", "auto_dispatch": True},
            )
            check("确认提案返回 200", r_conf.status_code == 200, r_conf.text[:300])
            conf_json = r_conf.json()
            check("提案状态流转为 created", conf_json["proposal"]["status"] == "created")
            check("真实创建 data/bots/api-helper 目录及 SOUL.md", (bots_dir / "api-helper" / "SOUL.md").is_file())
            check("自动派发首项任务生成独立子会话与事项", len(conf_json["dispatched_tasks"]) == 1)
            disp_task = conf_json["dispatched_tasks"][0]
            check(
                "子会话元信息标记 session_kind=task 且绑定 parent_session_id",
                disp_task["session_id"].startswith("task-")
                and disp_task["item"]["kind"] == "task"
                and disp_task["item"]["parent_session_id"] == "main-cli-1",
            )
            for t in spawned_threads:
                t.join(timeout=5.0)
        finally:
            main_module._spawn_bot_resume_for_inbox_item = orig_spawn
            main_module.bot_store = orig_bot_store
            main_module.sessions = orig_sessions
            main_module.inbox_store = orig_inbox
            main_module.proposal_store = orig_prop
            main_module.detect_local_agents = orig_detect
            main_module.resolve_effective_default_agent = orig_resolve_cli
            main_module._resolve_profile = orig_resolve_profile
            skybot_module.get_provider = orig_provider
            skybot_module.aihot_mcp.get_tools_definition = orig_mcp
            main_module.stream_local_cli_chat = orig_stream_cli


def test_batch_multiselect_and_rollback_safety() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-p1-2-batch-") as tmp:
        tmp_path = Path(tmp)
        bots_dir = tmp_path / "bots"
        sessions_dir = tmp_path / "sessions"
        inbox_file = tmp_path / "inbox.json"
        prop_file = tmp_path / "proposals.json"

        orig_bot_store = main_module.bot_store
        orig_sessions = main_module.sessions
        orig_inbox = main_module.inbox_store
        orig_prop = main_module.proposal_store
        orig_detect = main_module.detect_local_agents
        orig_resolve_cli = main_module.resolve_effective_default_agent

        try:
            main_module.bot_store = BotStore(base_dir=bots_dir)
            main_module.sessions = SessionManager(store=SessionStore(base_dir=sessions_dir))
            main_module.inbox_store = InboxStore(storage_path=inbox_file)
            main_module.proposal_store = BotProposalStore(storage_path=prop_file)
            main_module.detect_local_agents = _fake_local_agents_ready
            main_module.resolve_effective_default_agent = lambda: "codex"
            client = TestClient(main_module.app)

            # 1) 批量三选二创建
            r_create = client.post(
                "/api/bots/proposals",
                json={
                    "title": "组建 3 人审校助手团",
                    "source_session_id": "main-batch",
                    "items": [
                        {"item_id": "it-1", "bot_id": "team-ui", "bot_name": "UI审校", "role": "设计", "recommended_channel": "local_cli", "recommended_cli_agent": "codex"},
                        {"item_id": "it-2", "bot_id": "team-qa", "bot_name": "测试卫士", "role": "测试", "recommended_channel": "local_cli", "recommended_cli_agent": "codex"},
                        {"item_id": "it-3", "bot_id": "team-sec", "bot_name": "安全哨兵", "role": "审计", "recommended_channel": "local_cli", "recommended_cli_agent": "codex"},
                    ],
                },
            )
            check("创建批量提案返回 201", r_create.status_code == 201, r_create.text[:200])
            batch_prop = r_create.json()
            check("批量提案标记 is_batch=True", batch_prop["is_batch"] is True and len(batch_prop["items"]) == 3)

            r_res = client.post(
                f"/api/bots/proposals/{batch_prop['proposal_id']}/resolve",
                json={"action": "confirm", "selected_item_ids": ["it-1", "it-3"], "auto_dispatch": False},
            )
            check("批量多选确认返回 200", r_res.status_code == 200, r_res.text[:200])
            res_json = r_res.json()
            created_ids = [b["bot_id"] for b in res_json["created_bots"]]
            check("仅创建勾选的 it-1 和 it-3", created_ids == ["team-ui", "team-sec"], str(created_ids))
            check("未勾选的 it-2 未创建目录", not (bots_dir / "team-qa").exists())

            # 2) ID 冲突兜底（409 且保留原目录、卡片保持 pending）
            r_conf_prop = client.post(
                "/api/bots/proposals",
                json={
                    "title": "冲突 ID 测试",
                    "bot_id": "team-ui",
                    "bot_name": "重复助手",
                    "recommended_channel": "local_cli",
                    "recommended_cli_agent": "codex",
                },
            ).json()
            r_conflict = client.post(
                f"/api/bots/proposals/{r_conf_prop['proposal_id']}/resolve",
                json={"action": "confirm"},
            )
            check("Bot ID 冲突返回 409", r_conflict.status_code == 409, r_conflict.text)
            check("冲突后原 Bot 目录完好无损", (bots_dir / "team-ui" / "bot.json").is_file())
            prop_after_err = client.get(f"/api/bots/proposals/{r_conf_prop['proposal_id']}").json()
            check("失败后卡片停留 pending 并记录错误提示", prop_after_err["status"] == "pending" and bool(prop_after_err["error_message"]))

            # 3) 中途目录写入异常回滚测试：第 1 个成功后第 2 个抛 PermissionError，第 1 个必须干净删除
            r_fail_prop = client.post(
                "/api/bots/proposals",
                json={
                    "title": "途中失败回滚测试",
                    "items": [
                        {"item_id": "rb-1", "bot_id": "rollback-one", "bot_name": "回滚一号", "recommended_channel": "local_cli", "recommended_cli_agent": "codex"},
                        {"item_id": "rb-2", "bot_id": "rollback-two", "bot_name": "回滚二号", "recommended_channel": "local_cli", "recommended_cli_agent": "codex"},
                    ],
                },
            ).json()
            real_create = main_module.bot_store.create_bot
            call_count = {"n": 0}

            def _failing_create(data):
                call_count["n"] += 1
                if call_count["n"] == 2:
                    raise PermissionError("模拟磁盘权限不足")
                return real_create(data)

            main_module.bot_store.create_bot = _failing_create
            try:
                r_fail = client.post(
                    f"/api/bots/proposals/{r_fail_prop['proposal_id']}/resolve",
                    json={"action": "confirm"},
                )
            finally:
                main_module.bot_store.create_bot = real_create

            check("批量途中权限失败返回 500", r_fail.status_code == 500, r_fail.text)
            check("回滚后不残留 rollback-one 半成品目录", not (bots_dir / "rollback-one").exists() and not (bots_dir / "rollback-two").exists())
            rb_state = client.get(f"/api/bots/proposals/{r_fail_prop['proposal_id']}").json()
            check("途中失败后卡片保持 pending 可重试", rb_state["status"] == "pending" and "PermissionError" in (rb_state.get("error_message") or ""))

            # 4) 通道失效阻断（未就绪 local_cli 或不存在 api 模型返回 400 且不建目录）
            main_module.detect_local_agents = _fake_local_agents_empty
            main_module.resolve_effective_default_agent = lambda: None
            r_bad_cli = client.post(
                "/api/bots/proposals",
                json={"title": "失效通道测试", "bot_id": "bad-ch-bot", "bot_name": "坏通道助手", "recommended_channel": "local_cli", "recommended_cli_agent": "codex"},
            ).json()
            check("显式指定 local_cli 绝不被推荐引擎跨通道覆盖为 api", r_bad_cli["recommended_channel"] == "local_cli")
            r_bad_res = client.post(f"/api/bots/proposals/{r_bad_cli['proposal_id']}/resolve", json={"action": "confirm"})
            check("CLI 通道失效拒绝创建并返回 400", r_bad_res.status_code == 400, r_bad_res.text)
            check("CLI 通道失效未创建目录", not (bots_dir / "bad-ch-bot").exists())

            r_bad_api = client.post(
                "/api/bots/proposals",
                json={"title": "不存在API模型测试", "bot_id": "bad-api-bot", "bot_name": "坏API助手", "recommended_channel": "api", "recommended_model": "nonexistent-model-xyz"},
            ).json()
            r_bad_api_res = client.post(f"/api/bots/proposals/{r_bad_api['proposal_id']}/resolve", json={"action": "confirm"})
            check("API 模型不可用拒绝创建并返回 400", r_bad_api_res.status_code == 400, r_bad_api_res.text)
            check("API 模型不可用未创建目录", not (bots_dir / "bad-api-bot").exists())
        finally:
            main_module.bot_store = orig_bot_store
            main_module.sessions = orig_sessions
            main_module.inbox_store = orig_inbox
            main_module.proposal_store = orig_prop
            main_module.detect_local_agents = orig_detect
            main_module.resolve_effective_default_agent = orig_resolve_cli


def test_chat_vs_dispatch_three_way_linkage() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-p1-2-dispatch-") as tmp:
        tmp_path = Path(tmp)
        bots_dir = tmp_path / "bots"
        sessions_dir = tmp_path / "sessions"
        inbox_file = tmp_path / "inbox.json"
        prop_file = tmp_path / "proposals.json"

        orig_bot_store = main_module.bot_store
        orig_sessions = main_module.sessions
        orig_inbox = main_module.inbox_store
        orig_prop = main_module.proposal_store
        orig_provider = skybot_module.get_provider
        orig_resolve_profile = main_module._resolve_profile
        orig_mcp = skybot_module.aihot_mcp.get_tools_definition
        orig_spawn = main_module._spawn_bot_resume_for_inbox_item
        spawned_threads: list = []

        try:
            main_module.bot_store = BotStore(base_dir=bots_dir)
            main_module.sessions = SessionManager(store=SessionStore(base_dir=sessions_dir))
            main_module.inbox_store = InboxStore(storage_path=inbox_file)
            main_module.proposal_store = BotProposalStore(storage_path=prop_file)
            main_module._resolve_profile = lambda *a, **kw: DUMMY_PROFILE
            skybot_module.aihot_mcp.get_tools_definition = lambda: []

            def _tracked_spawn(*args, **kwargs):
                t = orig_spawn(*args, **kwargs)
                spawned_threads.append(t)
                return t

            main_module._spawn_bot_resume_for_inbox_item = _tracked_spawn

            main_module.bot_store.create_bot({"id": "brain", "name": "主脑", "role": "总控主脑", "is_leader": True})
            main_module.bot_store.create_bot({"id": "lanxi", "name": "蓝汐", "role": "后端开发"})
            client = TestClient(main_module.app)

            # 验证 CLI [SKYBOT_DISPATCH] 协议块提取
            cleaned_disp, disp_blocks = extract_cli_dispatch_blocks(
                '正在安排：\n[SKYBOT_DISPATCH]{"target_bot_id":"lanxi","title":"索引梳理","task":"检查慢查询"}[/SKYBOT_DISPATCH]'
            )
            check(
                "extract_cli_dispatch_blocks 正确提取并剥离派活协议块",
                len(disp_blocks) == 1
                and disp_blocks[0]["target_bot_id"] == "lanxi"
                and "[SKYBOT_DISPATCH]" not in cleaned_disp,
            )

            # 1) 验证派活 tool (local_dispatch_task) 发出 SSE task_dispatched 并建立隔离任务子会话 + Inbox task
            class _DispatchStreamProvider:
                def __init__(self) -> None:
                    self.turn = 0

                def stream(self, request, profile):
                    self.turn += 1
                    if self.turn == 1:
                        yield ToolCallsReadyEvent(
                            tool_calls=[
                                ToolCallData(
                                    id="tc-disp-1",
                                    name=DISPATCH_TASK_TOOL_NAME,
                                    raw_arguments=json.dumps(
                                        {
                                            "target_bot_id": "lanxi",
                                            "title": "梳理数据库索引",
                                            "task": "排查慢查询并整理索引清单",
                                        },
                                        ensure_ascii=False,
                                    ),
                                )
                            ]
                        )
                        yield StreamDoneEvent()
                        return
                    yield TextDeltaEvent(text="已交给蓝汐在独立子会话中执行完成。")
                    yield StreamDoneEvent()

            dispatch_provider = _DispatchStreamProvider()
            skybot_module.get_provider = lambda profile: dispatch_provider
            r_disp_sse = client.post(
                "/chat/stream",
                json={"question": "请让蓝汐梳理一下数据库索引", "session_id": "skybot-brain", "bot_id": "brain"},
            )
            check("派活流返回 200", r_disp_sse.status_code == 200)
            disp_evs = [d for name, d in parse_sse_events(r_disp_sse.text) if name == "task_dispatched"]
            check("SSE 下发 task_dispatched 事件", len(disp_evs) == 1, str(r_disp_sse.text))
            for t in spawned_threads:
                t.join(timeout=5.0)

            # 2) 用 REST /api/tasks/dispatch 验证「讨论区透传 + 进行中 needs_you 置顶 + 归档/撤销联动作用于子会话」
            r_d1 = client.post(
                "/api/tasks/dispatch",
                json={
                    "target_bot_id": "lanxi",
                    "title": "正在跑的任务A",
                    "task": "分析接口延迟",
                    "parent_session_id": "skybot-brain",
                    "source_bot_id": "brain",
                    "run_in_background": False,
                },
            )
            check("派发任务 A 返回 201", r_d1.status_code == 201, r_d1.text)
            task_a = r_d1.json()
            item_a_id = task_a["item"]["id"]
            sess_a_id = task_a["session_id"]

            # 创建另一个随后触发 needs_you 的事项 B
            r_d2 = client.post(
                "/inbox",
                json={
                    "kind": "action",
                    "title": "等你确认接口签名B",
                    "body": "需要拍板后继续",
                    "bot_id": "lanxi",
                    "parent_session_id": "skybot-brain",
                },
            )
            check("创建等你回答事项 B 返回 201", r_d2.status_code == 201)

            # 校验 status=active 下 needs_you 永远排在 in_progress 前面
            active_res = client.get("/inbox", params={"status": "active"}).json()["items"]
            check(
                "进行中组内 needs_you（等你回答）永远置顶于 in_progress 之上",
                len(active_res) >= 2 and active_res[0]["status"] == "needs_you" and active_res[1]["status"] == "in_progress",
                str([(x["title"], x["status"]) for x in active_res]),
            )

            # 校验会话列表包含 task 子会话且带 session_kind='task'
            sess_list = client.get("/sessions").json()["sessions"]
            found_a = next((s for s in sess_list if s["session_id"] == sess_a_id), None)
            check(
                "会话列表可见独立子会话且带 session_kind='task' 与 inbox_item_id",
                found_a is not None and found_a["session_kind"] == "task" and found_a["inbox_item_id"] == item_a_id,
                str(sess_list),
            )

            # 校验讨论区继续发消息直接透传进底层子会话
            r_reply = client.post(
                f"/inbox/{item_a_id}/reply",
                json={"message": "补充需求：重点看 p99 超过 200ms 的接口", "resume_bot": False},
            )
            check("讨论区回复返回 200", r_reply.status_code == 200, r_reply.text)
            child_msgs = client.get(f"/sessions/{sess_a_id}/messages").json()["messages"]
            check(
                "讨论区消息直接透传写入底层子会话记忆",
                any("重点看 p99 超过 200ms 的接口" in m["content"] for m in child_msgs),
                str(child_msgs),
            )

            # 校验归档与撤销归档同步收起/恢复关联子会话
            r_arch = client.patch(f"/inbox/{item_a_id}", json={"status": "archived"})
            check("归档事项成功", r_arch.status_code == 200 and r_arch.json()["status"] == "archived")
            sess_after_arch = client.get("/sessions").json()["sessions"]
            check("归档事项后默认会话列表同步收起关联子会话", not any(s["session_id"] == sess_a_id for s in sess_after_arch))
            sess_with_arch = client.get("/sessions", params={"include_archived": "true"}).json()["sessions"]
            check("include_archived=true 时仍保留已归档子会话", any(s["session_id"] == sess_a_id and s["archived"] for s in sess_with_arch))

            r_unarch = client.post(f"/inbox/{item_a_id}/unarchive")
            check("撤销归档返回 200 且恢复原状态", r_unarch.status_code == 200 and r_unarch.json()["status"] == "in_progress", r_unarch.text)
            sess_after_unarch = client.get("/sessions").json()["sessions"]
            check("撤销归档后同步恢复关联子会话可见", any(s["session_id"] == sess_a_id and not s["archived"] for s in sess_after_unarch))
        finally:
            for t in spawned_threads:
                t.join(timeout=5.0)
            main_module._spawn_bot_resume_for_inbox_item = orig_spawn
            main_module._resolve_profile = orig_resolve_profile
            main_module.bot_store = orig_bot_store
            main_module.sessions = orig_sessions
            main_module.inbox_store = orig_inbox
            main_module.proposal_store = orig_prop
            skybot_module.get_provider = orig_provider
            skybot_module.aihot_mcp.get_tools_definition = orig_mcp


def test_frontend_p1_2_contracts_and_bundle() -> None:
    src_dir = main_module.WEB_DIR / "src"
    card_ts = (src_dir / "components" / "chat" / "BotProposalCard.tsx").read_text(encoding="utf-8")
    strip_ts = (src_dir / "components" / "chat" / "TaskDispatchStrip.tsx").read_text(encoding="utf-8")
    inbox_ts = (src_dir / "components" / "InboxPage.tsx").read_text(encoding="utf-8")
    drawer_ts = (src_dir / "components" / "RightDrawer.tsx").read_text(encoding="utf-8")
    sidebar_ts = (src_dir / "components" / "SecondarySidebar.tsx").read_text(encoding="utf-8")
    store_ts = (src_dir / "stores" / "chatStreamStore.ts").read_text(encoding="utf-8")

    for label, text in (
        ("BotProposalCard 待你确认", "待你确认" in card_ts),
        ("BotProposalCard 确认，建这个助手", "确认，建这个助手" in card_ts),
        ("BotProposalCard 确认，建这几个", "确认，建这几个" in card_ts),
        ("BotProposalCard 先不建", "先不建" in card_ts),
        ("BotProposalCard 都不是，我自己说", "都不是，我自己说" in card_ts),
        ("TaskDispatchStrip 状态标签", all(w in strip_ts for w in ("等你回答", "正在做什么", "已完成", "没做完", "进入事项"))),
        ("InboxPage 撤销归档与讨论区透传", "撤销归档" in inbox_ts and "replyToItem" in inbox_ts),
        ("RightDrawer 接入真实助手事项", "useInboxStore" in drawer_ts and "助手事项" in drawer_ts),
        ("SecondarySidebar 显示助手事项标签", "助手事项" in sidebar_ts and "session_kind === 'task'" in sidebar_ts),
        ("保留 model_id: selectedModel 契约", "model_id: selectedModel" in store_ts),
    ):
        check(label, text)

    unsafe_files = [
        str(p.relative_to(main_module.WEB_DIR))
        for p in src_dir.rglob("*.ts*")
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8")
        or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码无 dangerouslySetInnerHTML / innerHTML", not unsafe_files, str(unsafe_files))

    client = TestClient(main_module.app)
    ui_html = client.get("/ui").text
    js_match = re.search(r'src="(/ui/static/[^"]+\.js)"', ui_html)
    check("dist 构建产物包含 JS 入口", js_match is not None)
    if js_match:
        js_text = client.get(js_match.group(1)).text
        for phrase in ("确认，建这个助手", "确认，建这几个", "都不是，我自己说", "撤销归档"):
            check(f"构建产物 JS 包含文案 {phrase!r}", phrase in js_text)


if __name__ == "__main__":
    test_single_proposal_and_cli_and_reject_confirm()
    test_batch_multiselect_and_rollback_safety()
    test_chat_vs_dispatch_three_way_linkage()
    test_frontend_p1_2_contracts_and_bundle()
    print(f"PASSED ({len(PASSED)} checks):")
    for item in PASSED:
        print(f"  - {item}")
