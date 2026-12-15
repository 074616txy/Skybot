import logging
import os
import re
import shutil
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from typing import Any, Literal

from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from pydantic import BaseModel

from app.agents.local_cli import (
    detect_local_agents,
    get_local_agent_models,
    resolve_effective_default_agent,
    stream_local_cli_chat,
    update_local_agents_config,
)
from app.automations import (
    AutomationConflictError,
    AutomationNotFoundError,
    AutomationScheduler,
    AutomationStore,
    AutomationValidationError,
    parse_natural_language_automation,
)
from app.bots import (
    BotAlreadyExistsError,
    BotNotFoundError,
    BotOwnershipError,
    BotStore,
    InvalidBotIdError,
    VersionConflictError,
)
from app.bots.proposals import BotProposalStore
from app.core import models
from app.core.approvals import ApprovalDecision, ApprovalScope, approval_manager
from app.core.context_compact import compact_session_messages
from app.core.llm import registry as llm_registry
from app.core.llm.errors import LLMError
from app.core.message_search import search_conversation_messages
from app.core.model_recommender import model_recommender
from app.core.usage_analytics import UsageGroupBy, export_usage_csv, get_usage_calls, get_usage_stats
from app.core.secrets_vault import (
    VaultBoundaryError,
    VaultKeyNotFoundError,
    VaultReadOnlyError,
    quota_settings,
    secrets_vault,
)
from app.core.session_manager import SessionManager
from app.core.session_queue import session_queue
from app.goals import (
    GoalConflictError,
    GoalNotFoundError,
    GoalStore,
    GoalValidationError,
)
from app.groups import (
    GroupAlreadyExistsError,
    GroupNotFoundError,
    GroupStore,
    InvalidGroupIdError,
)
from app.inbox import InboxStore
from app.media import AttachmentStore, CustomEmojiStore, InvalidMediaIdError
from app.orchestration import stream_group_chat
from app.plugins import (
    PluginNotFoundError,
    PluginStore,
    PluginValidationError,
    detect_cli_tools,
)
from app.projects import (
    InvalidProjectIdError,
    ProjectAlreadyExistsError,
    ProjectNotFoundError,
    ProjectStore,
    collect_project_diff,
    project_monitor_store,
    revert_project_file,
)
from app.projects.native import (
    build_project_file_tree,
    clone_git_project,
    create_new_project_folder,
    current_platform_label,
    default_projects_parent_dir,
    pick_local_folder,
)
from app.projects.worktrees import (
    WorktreeDirtyError,
    create_worktree,
    get_head_commit,
    is_git_repo,
    list_worktrees,
    remove_worktree,
    rollback_git_workspace,
)
from app.tools.owner_ask import (
    ASK_OWNER_TOOL_DEFINITION,
    ASK_OWNER_TOOL_NAME,
    AskOwnerArgs,
    DISPATCH_TASK_TOOL_DEFINITION,
    DISPATCH_TASK_TOOL_NAME,
    DispatchTaskArgs,
    PROACTIVE_OWNER_GUIDE_API,
    PROACTIVE_OWNER_GUIDE_CLI,
    PROPOSE_BOT_TOOL_DEFINITION,
    PROPOSE_BOT_TOOL_NAME,
    ProposeBotArgs,
    build_owner_options,
    extract_cli_ask_owner_blocks,
    extract_cli_bot_proposal_blocks,
    extract_cli_dispatch_blocks,
)
from app.tools.validation import run_with_validation
from app.tools.workspace import assert_workspace_root_fence, resolve_sandbox_path
from app.schemas.automations import (
    AutomationCreateRequest,
    AutomationListResponse,
    AutomationParseNLRequest,
    AutomationParseNLResponse,
    AutomationPatchRequest,
    AutomationRecord,
    AutomationRunNowResponse,
)
from app.schemas.goals import (
    GoalConfirmRequest,
    GoalCreateRequest,
    GoalListResponse,
    GoalPatchRequest,
    GoalRecord,
    GoalSyncRequest,
)
from app.schemas.plugins import (
    CliToolRecord,
    McpHealthResponse,
    McpServerCreateRequest,
    McpServerPatchRequest,
    McpServerRecord,
    PluginsOverviewResponse,
    SkillCreateRequest,
    SkillPatchRequest,
    SkillRecord,
)
from app.schemas.bots import (
    BotCreateRequest,
    BotListResponse,
    BotRecord,
    BotTextFileResponse,
    BotTextFileUpdateRequest,
    BotUpdateRequest,
    SessionDeleteResponse,
    SessionListResponse,
    SessionMessagesResponse,
)
from app.schemas.chat import ChatRequest, ChatResponse
from app.schemas.groups import (
    GroupChatRequest,
    GroupCreateRequest,
    GroupDetail,
    GroupListResponse,
    GroupUpdateRequest,
)
from app.schemas.inbox import (
    InboxCreateRequest,
    InboxItemRecord,
    InboxListResponse,
    InboxPatchRequest,
    InboxReplyRequest,
    InboxResolveRequest,
)
from app.schemas.proposals import (
    BotProposalCreateRequest,
    BotProposalListResponse,
    BotProposalPayload,
    BotProposalResolveRequest,
    BotProposalResolveResponse,
    TaskDispatchRequest,
    TaskDispatchResponse,
)
from app.schemas.projects import (
    MonitorRevertRequest,
    PickFolderRequest,
    PickFolderResponse,
    ProjectBootstrapTeamRequest,
    ProjectCloneRequest,
    ProjectCreateNewRequest,
    ProjectCreateRequest,
    ProjectDefaultsResponse,
    ProjectListResponse,
    ProjectRecord,
    ProjectUpdateRequest,
)
from app.schemas.queue import (
    QueueDequeueResponse,
    QueueEnqueueRequest,
    QueueEnqueueResponse,
    QueueItemActionRequest,
    QueueItemActionResponse,
    QueuePauseRequest,
    QueueResumeRequest,
    QueueResumeResponse,
    SessionQueueStateResponse,
)
from app.schemas.sessions_ops import (
    ProjectWorktreesResponse,
    SessionCompactRequest,
    SessionCompactResponse,
    SessionForkRequest,
    SessionForkResponse,
    SessionRollbackRequest,
    SessionRollbackResponse,
    WorktreeCreateRequest,
    WorktreeItem,
)
from app.schemas.quota import (
    ChannelQuotaSummary,
    QuotaDefaultUpdateRequest,
    QuotaResetOverridesRequest,
    QuotaResetOverridesResponse,
    VaultCreateRequest,
    VaultListResponse,
    VaultSecretMeta,
    VaultTestResponse,
    VaultUpdateRequest,
)
from app.schemas.recommender import (
    ModelFeedbackRequest,
    ModelFeedbackResponse,
    ModelRecommendationResponse,
    TeamRecommendationResponse,
)

logger = logging.getLogger(__name__)

# FastAPI 入口：把 Skybot 暴露成 HTTP 接口，同时托管最小 Web UI。


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    if os.environ.get("SKYBOT_DISABLE_SCHEDULER") != "1":
        try:
            automation_scheduler.start()
        except Exception as exc:
            logger.warning(f"[AutomationScheduler] 启动失败：{exc}")
    try:
        yield
    finally:
        try:
            automation_scheduler.stop(timeout=2.0)
        except Exception as exc:
            logger.warning(f"[AutomationScheduler] 停止失败：{exc}")


app = FastAPI(title="Skybot Agent", lifespan=_lifespan)

# 会话管理器：按 session_id 隔离记忆。
# 之前用全局单例 skybot=Skybot()，所有请求共享一份记忆（串台）。
# 现在每个 session_id 拥有自己的 Skybot，互不干扰。
sessions = SessionManager(max_sessions=100)

# Bot 目录管理器：data/bots/{bot_id}/（bot.json + SOUL.md + MEMORY.md）
bot_store = BotStore()

# P2 群聊管理器：data/groups/{group_id}.json
group_store = GroupStore()

# 项目空间管理器：data/projects/{project_id}.json（由项目管理 Bot）
project_store = ProjectStore()

# 收件箱管理器：data/inbox/items.json（前哨灵动岛 + 行动指挥台共享持久化数据源）
inbox_store = InboxStore()

# 建助手提案仓库：data/proposals/bot_proposals.json（P1-2 单/多选提案卡片闭环）
proposal_store = BotProposalStore()

# B2-4：自定义收藏表情 & 录屏/聊天附件本地持久化仓库
custom_emoji_store = CustomEmojiStore()
attachment_store = AttachmentStore()

# B3-2：自动化引擎双边界存储 + 轻量本机时钟调度器
automation_store = AutomationStore(project_store=project_store, bot_store=bot_store)


def _execute_automation_turn(record: dict[str, Any]) -> tuple[bool, str]:
    """执行单次自动化任务，续接其专属持久化会话，并严守互不自动回落铁律。"""
    sid = str(record.get("session_id") or record.get("id") or "auto-default")
    bot_id = str(record.get("bot_id") or "default")
    project_id = str(record["project_id"]).strip() if record.get("project_id") else None
    auto_name = str(record.get("name") or sid)

    try:
        sessions.set_session_meta(
            sid,
            bot_id=bot_id,
            project_id=project_id,
            title=f"自动化 · {auto_name}",
        )
    except ValueError:
        sid = f"auto-{uuid.uuid4().hex[:8]}"
        sessions.set_session_meta(
            sid,
            bot_id=bot_id,
            project_id=project_id,
            title=f"自动化 · {auto_name}",
        )

    skybot = sessions.get_session(sid, bot_id=bot_id, project_id=project_id)

    bot_rec = None
    try:
        bot_rec = (
            bot_store.resolve_bot(bot_id, project_id=project_id)
            if callable(getattr(bot_store, "resolve_bot", None))
            else bot_store.get_bot(bot_id)
        )
    except Exception:
        bot_rec = None

    workspace_root = None
    if project_id:
        try:
            proj = project_store.get_project(project_id)
            if proj and proj.get("workspace_path"):
                workspace_root = str(proj["workspace_path"]).strip() or None
        except Exception:
            workspace_root = None
    if not workspace_root and bot_rec and bot_rec.get("write_scope"):
        workspace_root = str(bot_rec["write_scope"]).strip() or None

    perm = "accept_edits"
    if bot_rec and bot_rec.get("permission_mode") and bot_rec["permission_mode"] != "same_as_chat":
        perm = str(bot_rec["permission_mode"])
    eff_ws_mode: Literal["flow", "studio"] = "studio" if project_id else "flow"
    if eff_ws_mode == "flow":
        perm = "own"

    base_prompt = None
    try:
        base_prompt = (
            bot_store.resolve_bot_system_prompt(bot_id, project_id=project_id)
            if callable(getattr(bot_store, "resolve_bot_system_prompt", None))
            else bot_store.build_bot_system_prompt(bot_id)
        )
    except Exception:
        base_prompt = None

    eff_context = _merge_project_context(
        project_id,
        {"automation_id": record.get("id"), "automation_name": auto_name},
    )

    req_channel = str(record.get("channel") or "default")
    bot_cli = str(bot_rec["cli_agent"]).strip() if (bot_rec and bot_rec.get("cli_agent")) else None
    rec_cli = str(record["cli_agent"]).strip() if record.get("cli_agent") else None
    bot_default_model = bot_rec.get("default_model") if bot_rec else None
    req_model = str(record["model_id"]).strip() if record.get("model_id") else None

    cli_agent_id: str | None = None
    if req_channel == "local_cli":
        cli_agent_id = rec_cli or bot_cli or resolve_effective_default_agent()
        if not cli_agent_id:
            return False, "当前自动化已指定「本机订阅账号」通道，但未检测到可用 CLI 代理，按防误扣费铁律不会自动回落到 API。"
    elif req_channel == "api":
        cli_agent_id = None
    else:
        if bot_cli:
            cli_agent_id = bot_cli
        else:
            local_data = detect_local_agents()
            ready_count = int(local_data.get("ready_count") or 0)
            default_ch = quota_settings.get_default_channel(local_ready_count=ready_count)
            bot_prov = str(bot_rec.get("provider") or "any") if bot_rec else "any"
            if default_ch == "local_cli" and bot_prov == "any":
                cli_agent_id = _effective_cli_agent_from(local_data) or resolve_effective_default_agent()
                if not cli_agent_id:
                    return False, "当前全局默认通道为「本机订阅账号」，但未检测到可用 CLI 代理，不会自动回落到 API。"

    prompt_text = str(record.get("prompt") or "").strip() or auto_name

    if cli_agent_id:
        eff_prompt = _attach_proactive_guide(base_prompt, is_cli=True, explicit_override=False, bot_id=bot_id)
        eff_model = req_model or (bot_default_model if cli_agent_id == bot_cli else None)

        def _save_auto_cli(ans: str) -> None:
            skybot.memory.add_user(prompt_text)
            skybot.memory.add_assistant(ans)

        stream = stream_local_cli_chat(
            agent_id=cli_agent_id,
            question=prompt_text,
            history=skybot.memory.get_messages(),
            system_prompt=eff_prompt,
            user_context=eff_context,
            bot_id=bot_id,
            workspace_root=workspace_root,
            permission_mode=perm,
            model_id=eff_model,
            approval_manager=approval_manager,
            session_id=sid,
            project_id=project_id,
            workspace_mode=eff_ws_mode,
            on_complete=_save_auto_cli,
        )
        answer = ""
        err_msg = ""
        try:
            for ev in stream:
                if ev.get("type") == "done":
                    answer = str(ev.get("answer") or "")
                elif ev.get("type") == "error":
                    err_msg = str(ev.get("message") or "本地 CLI 执行失败")
        finally:
            close = getattr(stream, "close", None)
            if callable(close):
                close()
        if err_msg and not answer:
            return False, err_msg
        return True, answer or "已完成定时任务"

    # API 通道：同样严守防误扣费铁律
    try:
        profile = _resolve_profile(
            req_model,
            bot_id=bot_id,
            project_id=project_id,
            ignore_bot_default_model=(req_channel == "api" and bool(bot_cli)),
        )
    except HTTPException as exc:
        return False, str(exc.detail)

    if not (profile.api_key or "").strip() or not (profile.base_url or "").strip():
        if not req_model:
            locked_prov = (
                str(bot_rec.get("provider"))
                if bot_rec and bot_rec.get("provider") not in (None, "", "any")
                else None
            )
            fallback_profile = next(
                (
                    cand
                    for cand in models.registry().values()
                    if (cand.api_key or "").strip()
                    and (cand.base_url or "").strip()
                    and (not locked_prov or cand.provider == locked_prov)
                ),
                None,
            )
            if fallback_profile is not None:
                profile = fallback_profile

    if not (profile.api_key or "").strip() or not (profile.base_url or "").strip():
        return False, "当前自动化需走「API 按量通道」，但服务端尚未配置可用 API 密钥，不会自动回落到本机订阅。"

    api_prompt = _attach_proactive_guide(base_prompt, is_cli=False, explicit_override=False, bot_id=bot_id)
    stream = skybot.stream_chat(
        question=prompt_text,
        user_context=eff_context,
        profile=profile,
        system_prompt=api_prompt,
        bot_id=bot_id,
        workspace_root=workspace_root,
        permission_mode=perm,
        approval_manager=approval_manager,
        session_id=sid,
        project_id=project_id,
        workspace_mode=eff_ws_mode,
    )
    answer = ""
    err_msg = ""
    try:
        for ev in stream:
            if ev.get("type") == "done":
                answer = str(ev.get("answer") or "")
            elif ev.get("type") == "error":
                err_msg = str(ev.get("message") or "模型执行失败")
    finally:
        close = getattr(stream, "close", None)
        if callable(close):
            close()
    if err_msg and not answer:
        return False, err_msg
    return True, answer or "已完成定时任务"


automation_scheduler = AutomationScheduler(
    automation_store,
    _execute_automation_turn,
    inbox_store=inbox_store,
)

# B3-3：/goal 目标空间存储（data/goals/goals.json）
goal_store = GoalStore()


def _attach_goal_space_prompt(base_prompt: str | None, session_id: str | None) -> str | None:
    """若当前会话绑定了活跃 Goal，向系统提示追加只读活规格与增量同步规范。"""
    if not session_id:
        return base_prompt
    try:
        goal = goal_store.find_by_session_id(session_id)
    except Exception:
        goal = None
    if not goal or goal.get("stage") == "done":
        return base_prompt
    spec = goal.get("spec") or {}
    criteria_lines = "\n".join(
        f"  - [{c.get('status', 'pending')}] {c.get('text', '')}"
        for c in (spec.get("acceptance_criteria") or [])[:6]
    )
    task_lines = "\n".join(
        f"  - {t.get('id')}: {t.get('title')} ({t.get('status')})"
        for t in (goal.get("tasks") or [])[:8]
    )
    addon = (
        "\n\n[目标空间 /goal 协作指引]\n"
        f"- 当前目标：{goal.get('title')}（阶段：{goal.get('stage')}，规格 v{goal.get('spec_version')}）\n"
        f"- 预期结果：{spec.get('outcome', '')}\n"
        f"- 验收标准：\n{criteria_lines or '  - 待补充'}\n"
        f"- 当前任务图：\n{task_lines or '  - 待拆解'}\n"
        "- 如本轮对齐或执行更新了规格/范围/决策/任务进展，可在回复末尾附一段 "
        "```skybot-goal-sync\n{\"stage\":\"awaiting_confirm|running|needs_you|reviewing\",\"decisions\":[...],\"open_questions\":[...]}\n``` "
        "供右侧只读活规格面板自动同步；仅在涉及范围/安全/权限或不可逆决策时暂停并标出 needs_you。"
    )
    return (base_prompt or "").rstrip() + addon


# B4-1：统一插件中心仓库（~/.skybot/skills 与 mcp_servers + Vault 凭据分流）
plugin_store = PluginStore(project_store=project_store, vault=secrets_vault)


def _attach_skill_prompt(
    base_prompt: str | None,
    question: str | None,
    *,
    project_id: str | None = None,
) -> str | None:
    """当用户输入以已启用的 /<slug> 开头时，注入对应 Skill / 内置元技能指令。"""
    if not question or not str(question).strip().startswith("/"):
        return base_prompt
    try:
        matched = plugin_store.find_enabled_skill_by_command(question, project_id=project_id)
    except Exception:
        matched = None
    if not matched:
        return base_prompt
    addon = (
        f"\n\n[已触发技能 {matched['command']} · {matched['name']}]\n"
        f"{matched['content']}"
    )
    return (base_prompt or "").rstrip() + addon


def _resolve_bot_name(bot_id: str | None, project_id: str | None = None) -> str | None:
    if not bot_id:
        return None
    try:
        if callable(getattr(bot_store, "resolve_bot", None)):
            bot = bot_store.resolve_bot(bot_id, project_id=project_id)
            if bot and bot.get("name"):
                return str(bot["name"])
            if project_id is None and callable(getattr(bot_store, "list_all_bots", None)):
                for item in bot_store.list_all_bots():
                    if item.get("id") == bot_id and item.get("name"):
                        return str(item["name"])
        else:
            bot = bot_store.get_bot(bot_id)
            if bot and bot.get("name"):
                return str(bot["name"])
    except Exception:
        pass
    return None


def _resolve_project_name(project_id: str | None) -> str | None:
    if not project_id:
        return None
    try:
        proj = project_store.get_project(project_id)
        if proj and proj.get("name"):
            return str(proj["name"])
    except Exception:
        pass
    return None


def _on_approval_created(pending) -> None:
    if inbox_store.find_by_approval_id(pending.id) is not None:
        return
    inbox_store.create_item(
        kind="approval",
        status="needs_you",
        priority="high",
        title=f"需要审批：{pending.tool}",
        body=pending.summary or f"请求执行高危工具 {pending.tool}",
        bot_id=pending.bot_id,
        bot_name=_resolve_bot_name(pending.bot_id, project_id=pending.project_id),
        project_id=pending.project_id,
        project_name=_resolve_project_name(pending.project_id),
        session_id=pending.session_id,
        approval_id=pending.id,
        tool_name=pending.tool,
        tool_args=pending.args,
        options=[
            {"id": "approved", "label": "允许执行", "style": "primary", "recommended": True},
            {"id": "rejected", "label": "拒绝", "style": "danger", "recommended": False},
        ],
    )


def _on_approval_resolved(pending) -> None:
    inbox_store.sync_approval_resolved(pending.id, pending.status, pending.reason)


approval_manager.add_listener(
    on_created=_on_approval_created,
    on_resolved=_on_approval_resolved,
)


def _record_stream_inbox_event(
    event: dict,
    *,
    started_at: float,
    bot_id: str | None,
    session_id: str | None = None,
    project_id: str | None = None,
    group_id: str | None = None,
    group_name: str | None = None,
    summary_text: str | None = None,
    had_handoff: bool = False,
    suppress_result: bool = False,
) -> None:
    ev_type = event.get("type")
    eff_bot_id = event.get("bot_id") or bot_id
    bot_name = _resolve_bot_name(eff_bot_id, project_id=project_id)
    project_name = _resolve_project_name(project_id)

    if ev_type == "error":
        err_msg = str(event.get("message") or "执行失败").strip()
        title = (
            f"群聊「{group_name or group_id}」执行异常"
            if group_id
            else f"{bot_name or eff_bot_id or 'Bot'} 执行异常"
        )
        inbox_store.create_item(
            kind="error",
            status="unread",
            priority="high",
            title=title,
            body=err_msg[:400],
            bot_id=eff_bot_id,
            bot_name=bot_name,
            project_id=project_id,
            project_name=project_name,
            session_id=session_id,
            group_id=group_id,
        )
        return

    if ev_type != "done" or suppress_result:
        return

    elapsed = time.perf_counter() - started_at
    if group_id:
        turns = int(event.get("turns") or 0)
        if elapsed >= 8.0 or had_handoff or turns > 1:
            preview = (summary_text or "").strip()
            if len(preview) > 220:
                preview = preview[:217] + "..."
            inbox_store.create_item(
                kind="result",
                status="unread",
                priority="normal",
                title=f"群聊交付：{group_name or group_id}（{turns} 轮响应）",
                body=preview or "群聊编排任务已执行完成",
                bot_id=eff_bot_id,
                bot_name=bot_name,
                project_id=project_id,
                project_name=project_name,
                group_id=group_id,
            )
        return

    trace = event.get("trace") if isinstance(event.get("trace"), list) else []
    has_substantive_tool = any(
        isinstance(t, dict)
        and t.get("type") == "tool_call"
        and not str(t.get("name") or "").startswith("local_cli:")
        and t.get("name") != ASK_OWNER_TOOL_NAME
        for t in trace
    )
    if elapsed >= 8.0 or has_substantive_tool:
        ans = str(event.get("answer") or "").strip()
        preview = (ans[:217] + "...") if len(ans) > 220 else ans
        inbox_store.create_item(
            kind="result",
            status="unread",
            priority="normal",
            title=f"任务交付：{bot_name or eff_bot_id or '助手'}（{round(elapsed, 1)}s）",
            body=preview or "任务已执行完成",
            bot_id=eff_bot_id,
            bot_name=bot_name,
            project_id=project_id,
            project_name=project_name,
            session_id=session_id,
        )


def _attach_proactive_guide(
    base_prompt: str | None,
    *,
    is_cli: bool,
    explicit_override: bool,
    bot_id: str | None,
) -> str | None:
    """在不覆盖测试显式 system_prompt 的前提下，为 Bot 注入主动发起待定事项的协作规范。"""
    if not bot_id or explicit_override:
        return base_prompt
    guide = PROACTIVE_OWNER_GUIDE_CLI if is_cli else PROACTIVE_OWNER_GUIDE_API
    if base_prompt and base_prompt.strip():
        return f"{base_prompt.strip()}\n\n{guide}"
    return guide


def _create_or_reask_owner_item(
    *,
    title: str,
    context: str,
    ask_type: str,
    options: list[str] | None = None,
    recommended_index: int | None = 0,
    bot_id: str | None = None,
    session_id: str | None = None,
    project_id: str | None = None,
    group_id: str | None = None,
    active_inbox_item_id: str | None = None,
) -> dict:
    """将 Bot 主动发起的决策/人工操作事项写入收件箱，或在续跑中原地推进并拉回 needs_you。"""
    bot_name = _resolve_bot_name(bot_id)
    project_name = _resolve_project_name(project_id)
    built_opts = build_owner_options(ask_type, options, recommended_index)
    kind = "action" if ask_type == "action" else "decision"

    if active_inbox_item_id:
        updated = inbox_store.append_timeline_entry(
            active_inbox_item_id,
            actor="bot",
            actor_name=bot_name or bot_id or "Bot",
            text=f"需要你进一步{'操作' if kind == 'action' else '拍板'}：{title}\n{context}",
            status_after="needs_you",
            options=built_opts,
            title=title,
            body=context,
            kind=kind,
        )
        if updated is not None:
            return updated

    return inbox_store.create_item(
        kind=kind,
        status="needs_you",
        priority="high",
        title=title,
        body=context,
        bot_id=bot_id,
        bot_name=bot_name,
        project_id=project_id,
        project_name=project_name,
        session_id=session_id,
        group_id=group_id,
        options=built_opts,
    )


def _create_proposal_record(
    payload: dict[str, Any],
    *,
    source_bot_id: str | None = None,
    source_session_id: str | None = None,
    project_id: str | None = None,
    sync_to_inbox: bool = True,
) -> dict[str, Any]:
    """统一构造建助手提案并可选写入收件箱 needs_you。"""

    def _recommend_for_role(role: str, channel: str = "all") -> dict[str, Any] | None:
        clean_ch = channel if channel in ("all", "local_cli", "api") else "all"
        return model_recommender.recommend(
            role=role,
            channel=clean_ch,  # type: ignore[arg-type]
            limit=1,
            local_agents_data=detect_local_agents(),
            bot_store=bot_store,
            vault=secrets_vault,
            quota_settings=quota_settings,
        )

    prop = proposal_store.create_proposal(
        payload,
        source_bot_id=source_bot_id,
        source_session_id=source_session_id,
        project_id=project_id,
        recommender_fn=_recommend_for_role,
    )
    if sync_to_inbox:
        source_bot_name = _resolve_bot_name(source_bot_id)
        project_name = _resolve_project_name(project_id)
        item_names = "、".join(it["bot_name"] for it in prop.get("items") or []) or prop["bot_name"]
        rec_item = inbox_store.create_item(
            kind="decision",
            status="needs_you",
            priority="high",
            title=f"建助手提案：{prop['title']}",
            body=f"建议创建：{item_names}（{prop.get('reason') or prop.get('tagline') or '可在对话卡片确认或取消'}）",
            bot_id=source_bot_id,
            bot_name=source_bot_name,
            project_id=project_id,
            project_name=project_name,
            session_id=source_session_id,
            proposal_id=prop["proposal_id"],
            options=[
                {"id": "confirm", "label": "去对话查看提案", "style": "primary", "recommended": True},
                {"id": "reject", "label": "先不建", "style": "danger", "recommended": False},
            ],
        )
        prop = proposal_store.bind_inbox_item(prop["proposal_id"], rec_item["id"]) or prop
    return prop


def _validate_proposal_item_channel(item: dict[str, Any]) -> None:
    """确认建助手前校验推荐通道与模型确实可用，失效时拒绝落盘。"""
    rec_channel = item.get("recommended_channel") or "local_cli"
    rec_model = (str(item.get("recommended_model") or "").strip()) or None
    if rec_channel == "local_cli":
        local_data = detect_local_agents()
        agents = local_data.get("agents") or []
        target_cli = (str(item.get("recommended_cli_agent") or "").strip()) or resolve_effective_default_agent()
        matched = next((a for a in agents if a.get("id") == target_cli), None)
        if not target_cli or matched is None or not (
            matched.get("installed") and matched.get("enabled") and matched.get("chat_supported")
        ):
            raise HTTPException(
                status_code=400,
                detail=f"模型通道不可用：本机订阅 CLI 代理 {target_cli or '默认代理'} 未就绪，请检查本地登录或改选可用通道。",
            )
        return

    all_profiles = list(models.registry().values())
    configured = [
        p for p in all_profiles
        if (p.api_key or "").strip() and (p.base_url or "").strip()
    ]
    if not configured:
        raise HTTPException(
            status_code=400,
            detail="模型通道不可用：尚未配置可用 API 密钥，请先前往「设置 › 保险库」添加并测试通道。",
        )
    if rec_model and rec_model.lower() != "auto":
        matched = next(
            (p for p in configured if p.id == rec_model or p.model == rec_model),
            None,
        )
        if matched is None:
            raise HTTPException(
                status_code=400,
                detail=f"模型通道不可用：API 模型 {rec_model!r} 尚未配置有效密钥或已下线。",
            )


def _process_cli_orchestration_blocks(
    ans: str,
    *,
    bot_id: str | None,
    session_id: str,
    project_id: str | None,
    meta: dict[str, Any],
) -> str:
    """统一提取并落盘 CLI 回复中的 ask_owner / bot_proposal / dispatch 协议块。"""
    cleaned, ask_blocks = extract_cli_ask_owner_blocks(ans)
    cleaned, prop_blocks = extract_cli_bot_proposal_blocks(cleaned)
    cleaned, disp_blocks = extract_cli_dispatch_blocks(cleaned)

    for blk in ask_blocks:
        rec = _create_or_reask_owner_item(
            title=blk["title"],
            context=blk["context"],
            ask_type=blk.get("ask_type") or "decision",
            options=blk.get("options"),
            recommended_index=blk.get("recommended_index", 0),
            bot_id=bot_id,
            session_id=session_id,
            project_id=project_id,
        )
        meta["created"].append(rec)

    for p_blk in prop_blocks:
        prop = _create_proposal_record(
            p_blk,
            source_bot_id=bot_id,
            source_session_id=session_id,
            project_id=project_id,
            sync_to_inbox=True,
        )
        meta["proposals"].append(prop)

    for d_blk in disp_blocks:
        try:
            disp = _dispatch_task_to_bot(
                target_bot_id=d_blk["target_bot_id"],
                title=d_blk["title"],
                task=d_blk["task"],
                project_id=d_blk.get("project_id") or project_id,
                parent_session_id=session_id,
                source_bot_id=bot_id,
                run_in_background=True,
            )
            meta["dispatches"].append(disp)
        except HTTPException as exc:
            logger.warning(f"[CLI Dispatch] 派活失败：{exc.detail}")

    return cleaned


def _resolve_target_bot_record(
    target_bot_or_name: str,
    *,
    project_id: str | None = None,
) -> dict[str, Any] | None:
    key = str(target_bot_or_name or "").strip()
    if not key:
        return None
    try:
        bot = (
            bot_store.resolve_bot(key, project_id=project_id)
            if callable(getattr(bot_store, "resolve_bot", None))
            else bot_store.get_bot(key)
        )
        if bot is not None:
            return bot
    except InvalidBotIdError:
        pass
    lowered = key.lower()
    candidates = []
    if project_id:
        candidates.extend(bot_store.list_bots(scope="project", project_id=project_id))
    candidates.extend(bot_store.list_bots())
    for candidate in candidates:
        if candidate["id"].lower() == lowered or candidate["name"].strip().lower() == lowered:
            return candidate
    return None


def _dispatch_task_to_bot(
    *,
    target_bot_id: str,
    title: str,
    task: str,
    project_id: str | None = None,
    parent_session_id: str | None = None,
    source_bot_id: str | None = None,
    proposal_id: str | None = None,
    run_in_background: bool = True,
) -> dict[str, Any]:
    """聊天 ≠ 派活：为派出去的活建独立子会话并同步绑定 Inbox 事项。"""
    bot_rec = _resolve_target_bot_record(target_bot_id, project_id=project_id)
    if bot_rec is None:
        raise HTTPException(status_code=404, detail=f"目标助手 {target_bot_id!r} 不存在")

    resolved_bot_id = str(bot_rec["id"])
    bot_name = str(bot_rec.get("name") or resolved_bot_id)
    source_bot_name = _resolve_bot_name(source_bot_id)
    project_name = _resolve_project_name(project_id)
    child_session_id = f"task-{resolved_bot_id[:16]}-{uuid.uuid4().hex[:6]}"
    sessions.store.validate_session_id(child_session_id)

    inbox_item = inbox_store.create_item(
        kind="task",
        status="in_progress",
        priority="normal",
        title=title.strip(),
        body=task.strip(),
        bot_id=resolved_bot_id,
        bot_name=bot_name,
        project_id=project_id,
        project_name=project_name,
        session_id=child_session_id,
        parent_session_id=parent_session_id,
        dispatched_by_bot_id=source_bot_id,
        dispatched_by_bot_name=source_bot_name,
        proposal_id=proposal_id,
        task_phase_label="正在开始执行",
        failed=False,
    )
    sessions.create_task_session(
        child_session_id,
        bot_id=resolved_bot_id,
        project_id=project_id,
        title=title.strip(),
        initial_user_message=task.strip(),
        inbox_item_id=inbox_item["id"],
        parent_session_id=parent_session_id,
        persist_initial_user=not run_in_background,
    )
    if run_in_background:
        _spawn_bot_resume_for_inbox_item(inbox_item, task.strip(), raw_passthrough=True)

    return {
        "item": inbox_item,
        "session_id": child_session_id,
        "bot_id": resolved_bot_id,
        "bot_name": bot_name,
        "parent_session_id": parent_session_id,
        "title": inbox_item["title"],
        "status": inbox_item["status"],
    }


def _make_ask_owner_turn_tool(
    *,
    bot_id: str | None,
    session_id: str | None,
    project_id: str | None,
    group_id: str | None = None,
    active_inbox_item_id: str | None = None,
    created_items_out: list[dict],
    created_proposals_out: list[dict] | None = None,
    created_dispatches_out: list[dict] | None = None,
    enable_orchestration_tools: bool = False,
):
    """构造单轮作用域下的主动协作工具（请示主人 / 建助手提案 / 正式派活）。"""

    def _executor(name: str, raw_args: dict):
        if name == ASK_OWNER_TOOL_NAME:
            def _ask_handler(
                title: str,
                context: str,
                ask_type: str = "decision",
                options: list[str] | None = None,
                recommended_index: int | None = 0,
            ) -> str:
                rec = _create_or_reask_owner_item(
                    title=title,
                    context=context,
                    ask_type=ask_type,
                    options=options,
                    recommended_index=recommended_index,
                    bot_id=bot_id,
                    session_id=session_id,
                    project_id=project_id,
                    group_id=group_id,
                    active_inbox_item_id=active_inbox_item_id,
                )
                created_items_out.append(rec)
                return (
                    f"已将该{'操作请求' if ask_type == 'action' else '决策'}事项"
                    f"「{rec['title']}」（ID: {rec['id']}）推送到主人的收件箱与顶部灵动岛。"
                    "请用一两句简洁的话告知主人你已停在此处等待他回应即可。"
                )

            return run_with_validation(
                tool_name=ASK_OWNER_TOOL_NAME,
                model=AskOwnerArgs,
                handler=_ask_handler,
                raw_args=raw_args,
            )

        if enable_orchestration_tools and name == PROPOSE_BOT_TOOL_NAME:
            def _propose_handler(**kwargs: Any) -> str:
                prop = _create_proposal_record(
                    kwargs,
                    source_bot_id=bot_id,
                    source_session_id=session_id,
                    project_id=project_id,
                    sync_to_inbox=True,
                )
                if created_proposals_out is not None:
                    created_proposals_out.append(prop)
                return (
                    f"已生成建助手提案卡片「{prop['title']}」（ID: {prop['proposal_id']}），"
                    "当前处于待主人确认状态（未创建目录）。请简短提示主人在卡片中确认或取消。"
                )

            return run_with_validation(
                tool_name=PROPOSE_BOT_TOOL_NAME,
                model=ProposeBotArgs,
                handler=_propose_handler,
                raw_args=raw_args,
            )

        if enable_orchestration_tools and name == DISPATCH_TASK_TOOL_NAME:
            def _dispatch_handler(
                target_bot_id: str,
                title: str,
                task: str,
                project_id: str | None = None,
            ) -> str:
                eff_proj = project_id or _dispatch_project_fallback
                dispatched = _dispatch_task_to_bot(
                    target_bot_id=target_bot_id,
                    title=title,
                    task=task,
                    project_id=eff_proj,
                    parent_session_id=session_id,
                    source_bot_id=bot_id,
                    run_in_background=True,
                )
                if created_dispatches_out is not None:
                    created_dispatches_out.append(dispatched)
                return (
                    f"已正式把任务「{title}」派给「{dispatched['bot_name']}」，"
                    f"独立子会话 {dispatched['session_id']} 与事项 {dispatched['item']['id']} 已启动。"
                )

            return run_with_validation(
                tool_name=DISPATCH_TASK_TOOL_NAME,
                model=DispatchTaskArgs,
                handler=_dispatch_handler,
                raw_args=raw_args,
            )

        return None

    _dispatch_project_fallback = project_id
    defs = [ASK_OWNER_TOOL_DEFINITION]
    if enable_orchestration_tools:
        defs = [ASK_OWNER_TOOL_DEFINITION, PROPOSE_BOT_TOOL_DEFINITION, DISPATCH_TASK_TOOL_DEFINITION]
    return defs, _executor


def _resume_bot_for_inbox_item(
    item: dict,
    owner_reply_summary: str,
    *,
    raw_passthrough: bool = False,
) -> None:
    """在主人回应收件箱/灵动岛或从事项讨论区插话后，于后台唤醒对应 Bot 或群聊推进任务。"""
    item_id = str(item.get("id") or "")
    bot_id = item.get("bot_id")
    group_id = item.get("group_id")
    project_id = item.get("project_id")
    is_task_item = item.get("kind") == "task"
    resume_prompt = (
        owner_reply_summary
        if raw_passthrough
        else (
            f"【收件箱事项进展回应】针对你之前提出的事项「{item.get('title') or ''}」：\n"
            f"主人已回应：{owner_reply_summary}\n"
            "请基于主人的回应继续推进后续工作。如果推进过程中遇到需要主人继续配合的新阻塞，"
            "可再次主动发起待确认请求；若已全部完成，请给出清晰简洁的结果说明。"
        )
    )

    try:
        if group_id:
            group = group_store.get_group(str(group_id))
            eff_proj_id = (group.get("project_id") if group else None) or project_id
            group_context = _merge_project_context(eff_proj_id, {"inbox_item_id": item_id})
            group_workspace = None
            if eff_proj_id:
                try:
                    proj = project_store.get_project(str(eff_proj_id))
                    if proj and proj.get("workspace_path"):
                        group_workspace = str(proj["workspace_path"]).strip() or None
                except Exception:
                    group_workspace = None
            last_answer = ""
            last_bot_id = bot_id
            err_msg = ""
            group_reasked = False
            stream = stream_group_chat(
                group_id=str(group_id),
                question=resume_prompt,
                bot_store=bot_store,
                group_store=group_store,
                user_context=group_context,
                workspace_root=group_workspace,
                approval_manager=approval_manager,
                project_id=eff_proj_id,
                ask_owner_callback=_create_or_reask_owner_item,
                active_inbox_item_id=item_id,
            )
            try:
                for ev in stream:
                    if ev.get("type") == "bot_done":
                        last_answer = str(ev.get("answer") or "")
                        last_bot_id = ev.get("bot_id") or last_bot_id
                    elif ev.get("type") == "inbox_created":
                        group_reasked = True
                    elif ev.get("type") == "error" and ev.get("message"):
                        err_msg = str(ev["message"])
            finally:
                close = getattr(stream, "close", None)
                if callable(close):
                    close()

            if group_reasked:
                return
            if err_msg and not last_answer:
                inbox_store.append_timeline_entry(
                    item_id,
                    actor="system",
                    actor_name="系统",
                    text=f"后台续跑失败：{err_msg}",
                    status_after="unread",
                )
            else:
                actor_name = _resolve_bot_name(last_bot_id) or str(last_bot_id or "团队")
                inbox_store.append_timeline_entry(
                    item_id,
                    actor="bot",
                    actor_name=actor_name,
                    text=(last_answer or "群聊已完成后续推进")[:2000],
                    status_after="unread",
                )
            return

        if not bot_id:
            inbox_store.append_timeline_entry(
                item_id,
                actor="system",
                actor_name="系统",
                text="该事项未绑定具体 Bot，已记录主人回应。",
                status_after="done",
            )
            return

        bot_rec = None
        try:
            bot_rec = (
                bot_store.resolve_bot(str(bot_id), project_id=project_id)
                if callable(getattr(bot_store, "resolve_bot", None))
                else bot_store.get_bot(str(bot_id))
            )
        except Exception:
            bot_rec = None

        sid = str(item.get("session_id") or f"skybot-{bot_id}")
        skybot = sessions.get_session(sid, bot_id=str(bot_id), project_id=project_id)

        workspace_root = None
        if project_id:
            try:
                proj = project_store.get_project(str(project_id))
                if proj and proj.get("workspace_path"):
                    workspace_root = str(proj["workspace_path"]).strip()
            except Exception:
                workspace_root = None
        if not workspace_root and bot_rec and bot_rec.get("write_scope"):
            workspace_root = str(bot_rec["write_scope"]).strip() or None

        eff_ws_mode: Literal["flow", "studio"] = "studio" if project_id else "flow"
        perm = "accept_edits"
        if bot_rec and bot_rec.get("permission_mode") and bot_rec["permission_mode"] != "same_as_chat":
            perm = str(bot_rec["permission_mode"])
        if eff_ws_mode == "flow":
            perm = "own"

        base_prompt = None
        try:
            base_prompt = (
                bot_store.resolve_bot_system_prompt(str(bot_id), project_id=project_id)
                if callable(getattr(bot_store, "resolve_bot_system_prompt", None))
                else bot_store.build_bot_system_prompt(str(bot_id))
            )
        except Exception:
            base_prompt = None

        eff_context = _merge_project_context(
            project_id,
            {"inbox_item_id": item_id, "inbox_title": item.get("title")},
        )
        bot_name = _resolve_bot_name(str(bot_id), project_id=project_id) or str(bot_id)
        cli_agent_id = str(bot_rec["cli_agent"]).strip() if (bot_rec and bot_rec.get("cli_agent")) else None

        reasked = False
        final_answer = ""
        err_msg = ""

        if cli_agent_id:
            eff_prompt = _attach_proactive_guide(base_prompt, is_cli=True, explicit_override=False, bot_id=str(bot_id))
            cli_cleaned: dict[str, Any] = {"answer": None, "blocks": []}

            def _save_resumed_cli(ans: str) -> None:
                cleaned, blocks = extract_cli_ask_owner_blocks(ans)
                cli_cleaned["answer"] = cleaned
                cli_cleaned["blocks"] = blocks
                skybot.memory.add_user(resume_prompt)
                skybot.memory.add_assistant(cleaned)

            stream = stream_local_cli_chat(
                agent_id=cli_agent_id,
                question=resume_prompt,
                history=skybot.memory.get_messages(),
                system_prompt=eff_prompt,
                user_context=eff_context,
                bot_id=str(bot_id),
                workspace_root=workspace_root,
                permission_mode=perm,
                model_id=bot_rec.get("default_model") if bot_rec else None,
                approval_manager=approval_manager,
                session_id=sid,
                project_id=project_id,
                workspace_mode=eff_ws_mode,
                on_complete=_save_resumed_cli,
            )
            try:
                for ev in stream:
                    ev_type = ev.get("type")
                    if ev_type == "done":
                        raw_ans = str(ev.get("answer") or "")
                        if cli_cleaned["answer"] is not None:
                            final_answer = str(cli_cleaned["answer"])
                            blocks = cli_cleaned["blocks"]
                        else:
                            final_answer, blocks = extract_cli_ask_owner_blocks(raw_ans)
                        for blk in blocks:
                            _create_or_reask_owner_item(
                                title=blk["title"],
                                context=blk["context"],
                                ask_type=blk.get("ask_type") or "decision",
                                options=blk.get("options"),
                                recommended_index=blk.get("recommended_index", 0),
                                bot_id=str(bot_id),
                                session_id=sid,
                                project_id=project_id,
                                active_inbox_item_id=item_id,
                            )
                            reasked = True
                    elif ev_type == "error":
                        err_msg = str(ev.get("message") or "本地 CLI 续跑失败")
            finally:
                close = getattr(stream, "close", None)
                if callable(close):
                    close()
        else:
            profile = _resolve_profile(None, bot_id=str(bot_id), project_id=project_id)
            eff_prompt = _attach_proactive_guide(base_prompt, is_cli=False, explicit_override=False, bot_id=str(bot_id))
            reask_items: list[dict] = []
            turn_tools, turn_executor = _make_ask_owner_turn_tool(
                bot_id=str(bot_id),
                session_id=sid,
                project_id=project_id,
                active_inbox_item_id=item_id,
                created_items_out=reask_items,
            )
            stream = skybot.stream_chat(
                question=resume_prompt,
                user_context=eff_context,
                profile=profile,
                system_prompt=eff_prompt,
                bot_id=str(bot_id),
                workspace_root=workspace_root,
                permission_mode=perm,
                approval_manager=approval_manager,
                session_id=sid,
                project_id=project_id,
                turn_tools=turn_tools,
                turn_tool_executor=turn_executor,
                workspace_mode=eff_ws_mode,
            )
            try:
                for ev in stream:
                    ev_type = ev.get("type")
                    if ev_type == "done":
                        final_answer = str(ev.get("answer") or "")
                    elif ev_type == "error":
                        err_msg = str(ev.get("message") or "模型续跑失败")
            finally:
                close = getattr(stream, "close", None)
                if callable(close):
                    close()
            reasked = len(reask_items) > 0

        if reasked:
            if is_task_item:
                inbox_store.append_timeline_entry(
                    item_id,
                    actor="system",
                    actor_name="系统",
                    text="需要你的确认后继续执行",
                    task_phase_label="等你回答",
                    failed=False,
                )
            return
        if err_msg and not final_answer:
            inbox_store.append_timeline_entry(
                item_id,
                actor="system",
                actor_name="系统",
                text=f"后台续跑失败：{err_msg}",
                status_after="unread",
                task_phase_label=(f"没做完：{err_msg[:80]}" if is_task_item else None),
                failed=(True if is_task_item else None),
            )
        else:
            inbox_store.append_timeline_entry(
                item_id,
                actor="bot",
                actor_name=bot_name,
                text=(final_answer or "已完成后续推进")[:2000],
                status_after="unread",
                task_phase_label=("已完成" if is_task_item else None),
                failed=(False if is_task_item else None),
            )
    except HTTPException as e:
        inbox_store.append_timeline_entry(
            item_id,
            actor="system",
            actor_name="系统",
            text=f"后台续跑受阻：{e.detail}",
            status_after="unread",
            task_phase_label=(f"没做完：{e.detail}" if is_task_item else None),
            failed=(True if is_task_item else None),
        )
    except Exception as e:
        logger.warning(f"[InboxResume] 续跑 {item_id} 异常：{type(e).__name__}: {e}")
        inbox_store.append_timeline_entry(
            item_id,
            actor="system",
            actor_name="系统",
            text=f"后台续跑失败：{type(e).__name__}: {e}",
            status_after="unread",
            task_phase_label=(f"没做完：{type(e).__name__}" if is_task_item else None),
            failed=(True if is_task_item else None),
        )


def _spawn_bot_resume_for_inbox_item(
    item: dict,
    owner_reply_summary: str,
    *,
    raw_passthrough: bool = False,
) -> threading.Thread:
    t = threading.Thread(
        target=_resume_bot_for_inbox_item,
        args=(item, owner_reply_summary),
        kwargs={"raw_passthrough": raw_passthrough},
        daemon=True,
    )
    t.start()
    return t

# 前端静态文件目录（原生 HTML/CSS/JS，无构建步骤）
WEB_DIR = Path(__file__).resolve().parent / "web"


@app.get("/")
def root():
    # 健康检查：保持原样，自动化 / 部署探活都靠它
    return {"message": "Skybot is running"}


@app.get("/models")
def list_models(bot_id: str | None = None, project_id: str | None = None):
    """可选模型列表：只给 id、label 和 provider，绝不返回 base_url / api_key。

    P1 扩展：传 bot_id 时按该 Bot 绑定的 provider 过滤模型列表（支持项目专属 Bot）。
    """
    if not bot_id:
        return {"default": models.DEFAULT_MODEL_ID, "models": models.public_models()}

    try:
        bot = (
            bot_store.resolve_bot(bot_id, project_id=project_id)
            if callable(getattr(bot_store, "resolve_bot", None))
            else bot_store.get_bot(bot_id)
        )
    except InvalidBotIdError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if bot is None:
        raise HTTPException(status_code=404, detail=f"Bot {bot_id!r} 不存在")

    cli_agent = (bot.get("cli_agent") or "").strip()
    if cli_agent:
        cli_models = get_local_agent_models(cli_agent)
        default_id = bot.get("default_model") or (cli_models[0]["id"] if cli_models else models.DEFAULT_MODEL_ID)
        return {
            "default": default_id,
            "bot_provider": cli_agent,
            "cli_agent": cli_agent,
            "provider_unconfigured": len(cli_models) == 0,
            "models": cli_models,
        }

    bot_provider = bot.get("provider") or "any"
    items = models.public_models(provider=bot_provider)
    locked = bot_provider != "any"
    effective_default = bot.get("default_model") or (
        items[0]["id"] if locked and items else models.DEFAULT_MODEL_ID
    )
    return {
        "default": effective_default,
        "bot_provider": bot_provider,
        "provider_unconfigured": locked and len(items) == 0,
        "models": items,
    }


def _resolve_profile(
    model_id: str | None,
    bot_id: str | None = None,
    *,
    project_id: str | None = None,
    ignore_bot_default_model: bool = False,
):
    """把请求里的 model_id（结合 Bot 绑定的 provider/default_model）换成服务端配置。

    非法 ID 或厂商不匹配在建流之前直接报 400，避免 200 SSE 开流后无法给 4xx。
    """
    bot = None
    if bot_id:
        try:
            bot = (
                bot_store.resolve_bot(bot_id, project_id=project_id)
                if callable(getattr(bot_store, "resolve_bot", None))
                else bot_store.get_bot(bot_id)
            )
        except InvalidBotIdError:
            bot = None
    try:
        return models.resolve_for_bot(
            model_id,
            bot_provider=bot.get("provider") if bot else None,
            bot_default_model=None if ignore_bot_default_model else (bot.get("default_model") if bot else None),
        )
    except models.UnknownModelError:
        raise HTTPException(
            status_code=400,
            detail=f"未知的模型 ID：{model_id}。可选值见 GET /models。",
        )
    except (models.ModelProviderMismatchError, models.ProviderNotConfiguredError) as e:
        raise HTTPException(status_code=400, detail=str(e))


def _resolve_system_prompt(request: ChatRequest) -> str | None:
    """P1 人设优先级：显式非空 system_prompt > Bot 目录 SOUL.md + MEMORY.md > 内置默认。"""
    if request.system_prompt is not None and request.system_prompt.strip():
        return request.system_prompt
    if request.bot_id:
        if callable(getattr(bot_store, "resolve_bot_system_prompt", None)):
            return bot_store.resolve_bot_system_prompt(request.bot_id, project_id=request.project_id)
        return bot_store.build_bot_system_prompt(request.bot_id)
    return None


def _merge_project_context(
    project_id: str | None,
    user_context: dict | None,
    *,
    worktree_path: str | None = None,
    worktree_branch: str | None = None,
) -> dict | None:
    """当对话归属于某个项目空间时，把项目名与工作目录/Worktree 路径合并进本轮 user_context（只当轮有效）。"""
    if not project_id:
        return user_context
    try:
        project = project_store.get_project(project_id)
    except Exception:
        return user_context
    if project is None:
        return user_context
    merged = dict(user_context) if isinstance(user_context, dict) else {}
    merged.setdefault("project_id", project["id"])
    merged.setdefault("project_name", project["name"])
    effective_ws = worktree_path or project.get("workspace_path")
    if effective_ws:
        merged["workspace_path"] = effective_ws
    if worktree_branch:
        merged["worktree_branch"] = worktree_branch
    merged.setdefault("chat_scope", "项目专属对话（与 Bot 个人主聊天隔离）")
    return merged


def _prepare_session_worktree(request: ChatRequest) -> tuple[str | None, str | None]:
    """解析或首次绑定会话的 Git Worktree（仅在首条消息按需创建或校验，互不覆盖主分支）。"""
    wt_path, wt_branch = sessions.get_session_worktree(request.session_id)
    if wt_path:
        return wt_path, wt_branch

    wt_mode = getattr(request, "worktree_mode", None)
    if not request.project_id or wt_mode not in ("new", "existing"):
        return None, None

    try:
        proj = project_store.get_project(request.project_id)
    except Exception:
        proj = None
    repo_ws = str(proj.get("workspace_path") or "").strip() if proj else ""
    if not repo_ws:
        raise HTTPException(status_code=400, detail="当前项目未绑定本地 Git 目录，无法使用 Worktree")

    if wt_mode == "new":
        try:
            created = create_worktree(
                repo_ws,
                branch_name=getattr(request, "worktree_branch", None),
                session_id=request.session_id,
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        except RuntimeError as e:
            raise HTTPException(status_code=500, detail=str(e))
        sessions.bind_worktree(
            request.session_id,
            created["path"],
            created.get("branch"),
            bot_id=request.bot_id,
            project_id=request.project_id,
        )
        return created["path"], created.get("branch")

    req_wt_path = (getattr(request, "worktree_path", None) or "").strip()
    if not req_wt_path:
        return None, None
    info = list_worktrees(repo_ws)
    want = os.path.normcase(os.path.abspath(req_wt_path))
    matched = next(
        (wt for wt in info["worktrees"] if os.path.normcase(os.path.abspath(wt["path"])) == want),
        None,
    )
    if matched is None:
        raise HTTPException(status_code=400, detail=f"未找到指定的 Worktree：{req_wt_path}")
    if matched.get("is_main"):
        return None, None
    sessions.bind_worktree(
        request.session_id,
        matched["path"],
        matched.get("branch"),
        bot_id=request.bot_id,
        project_id=request.project_id,
    )
    return matched["path"], matched.get("branch")


def _resolve_workspace_mode(request: ChatRequest) -> Literal["flow", "studio"]:
    """解析本轮工作空间模式：显式参数优先，否则有 project_id 即视为 studio，无则 flow。"""
    req_mode = getattr(request, "workspace_mode", None)
    if req_mode in ("flow", "studio"):
        return req_mode
    return "studio" if request.project_id else "flow"


def _resolve_workspace_root(
    request: ChatRequest,
    *,
    wt_path: str | None = None,
    workspace_mode: str | None = None,
) -> str | None:
    """解析本轮可用的项目工作目录并校验 Studio workspace_root 目录围栏。"""
    eff_wt = wt_path or sessions.get_session_worktree(request.session_id)[0]
    proj_ws: str | None = None
    if request.project_id:
        try:
            proj = project_store.get_project(request.project_id)
        except Exception:
            proj = None
        if proj and proj.get("workspace_path"):
            proj_ws = str(proj["workspace_path"]).strip() or None

    if request.write_scope and request.write_scope.strip():
        candidate = request.write_scope.strip()
        if (workspace_mode == "studio" or request.project_id) and proj_ws:
            try:
                assert_workspace_root_fence(candidate, proj_ws, allowed_worktree_path=eff_wt)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc))
        return candidate
    if eff_wt and eff_wt.strip():
        return eff_wt.strip()
    if proj_ws:
        return proj_ws
    return None


def _build_turn_config(request: ChatRequest) -> dict | None:
    cfg: dict[str, Any] = {}
    if request.model_id:
        cfg["model"] = request.model_id
    if getattr(request, "channel_override", None):
        cfg["channel"] = request.channel_override
    if getattr(request, "cli_agent_override", None):
        cfg["cli_agent"] = request.cli_agent_override
    if getattr(request, "reasoning_effort", None):
        cfg["reasoning_effort"] = request.reasoning_effort
    return cfg or None


def _resolve_permission_mode(request: ChatRequest, *, workspace_mode: str | None = None) -> str:
    """解析本轮权限档位：Flow 空间硬上限为 own(只读)；Studio 优先显式 > 项目水位 > Bot > accept_edits。"""
    if workspace_mode == "flow":
        return "own"
    if request.permission_mode and request.permission_mode != "same_as_chat":
        return request.permission_mode
    if request.project_id:
        try:
            proj = project_store.get_project(request.project_id)
        except Exception:
            proj = None
        if proj and proj.get("permission_level"):
            return str(proj["permission_level"])
    if request.bot_id:
        try:
            bot = (
                bot_store.resolve_bot(request.bot_id, project_id=request.project_id)
                if callable(getattr(bot_store, "resolve_bot", None))
                else bot_store.get_bot(request.bot_id)
            )
        except Exception:
            bot = None
        if bot and bot.get("permission_mode") and bot["permission_mode"] != "same_as_chat":
            return str(bot["permission_mode"])
    return "accept_edits"


@app.post("/chat", response_model=ChatResponse)
def chat(request: ChatRequest):
    # 按客户端传来的 session_id 取对应会话（不存在则自动创建），并记录所属 bot_id 与 project_id
    skybot = sessions.get_session(
        request.session_id,
        bot_id=request.bot_id,
        project_id=request.project_id,
    )
    wt_path, wt_branch = _prepare_session_worktree(request)
    eff_ws_mode = _resolve_workspace_mode(request)
    # 模型在这一步确定：非法 ID / 厂商不匹配直接 400，不会调用模型
    profile = _resolve_profile(request.model_id, bot_id=request.bot_id, project_id=request.project_id)
    effective_prompt = _resolve_system_prompt(request)
    effective_context = _merge_project_context(
        request.project_id,
        request.user_context,
        worktree_path=wt_path,
        worktree_branch=wt_branch,
    )
    workspace_root = _resolve_workspace_root(request, wt_path=wt_path, workspace_mode=eff_ws_mode)
    permission_mode = _resolve_permission_mode(request, workspace_mode=eff_ws_mode)
    pre_turn_commit = get_head_commit(workspace_root) if workspace_root else None
    turn_config = _build_turn_config(request)
    # chat() 现在返回 (answer, trace)：回答 + 本轮工具轨迹
    # 把客户端注入的 user_context 透传下去，供 agent 参考当前用户/场景背景
    try:
        answer, trace = skybot.chat(
            question=request.question,
            user_context=effective_context,
            profile=profile,
            system_prompt=effective_prompt,
            bot_id=request.bot_id,
            workspace_root=workspace_root,
            permission_mode=permission_mode,
            session_id=request.session_id,
            project_id=request.project_id,
            user_git_commit=pre_turn_commit,
            turn_config=turn_config,
            workspace_mode=eff_ws_mode,
        )
    except LLMError as e:
        # 统一错误体系 -> HTTP 状态码；只回 user_message，不泄漏上游堆栈和密钥
        logger.warning(f"[chat] 模型调用失败：{e.code} {e.detail}")
        raise HTTPException(status_code=e.http_status, detail=e.user_message)

    return ChatResponse(answer=answer, trace=trace)


# ---------- P1：Bot 目录与文档管理接口 ----------


def _handle_bot_error(exc: Exception) -> None:
    if isinstance(exc, (InvalidBotIdError, ValueError)):
        raise HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, BotNotFoundError):
        raise HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, VersionConflictError):
        raise HTTPException(
            status_code=409,
            detail={"message": str(exc), "current_version": exc.current_version},
        )
    if isinstance(exc, (BotAlreadyExistsError, BotOwnershipError)):
        raise HTTPException(status_code=409, detail=str(exc))
    raise exc


@app.get("/bots", response_model=BotListResponse)
def list_bots(scope: str = "personal", project_id: str | None = None):
    try:
        return {"bots": bot_store.list_bots(scope=scope, project_id=project_id)}
    except Exception as e:
        _handle_bot_error(e)


@app.post("/bots", response_model=BotRecord, status_code=201)
def create_bot(request: BotCreateRequest):
    try:
        payload = request.model_dump()
        return bot_store.create_bot(payload, scope=request.scope, project_id=request.project_id)
    except Exception as e:
        _handle_bot_error(e)


@app.get("/bots/{bot_id}", response_model=BotRecord)
def get_bot(bot_id: str, scope: str = "personal", project_id: str | None = None):
    try:
        bot = bot_store.get_bot(bot_id, scope=scope, project_id=project_id)
    except Exception as e:
        _handle_bot_error(e)
    if bot is None:
        raise HTTPException(status_code=404, detail=f"Bot {bot_id!r} 不存在")
    return bot


@app.patch("/bots/{bot_id}", response_model=BotRecord)
def update_bot(
    bot_id: str,
    request: BotUpdateRequest,
    scope: str = "personal",
    project_id: str | None = None,
):
    try:
        patch = request.model_dump(exclude_unset=True)
        return bot_store.update_bot(bot_id, patch, scope=scope, project_id=project_id)
    except Exception as e:
        _handle_bot_error(e)


@app.delete("/bots/{bot_id}")
def delete_bot(bot_id: str, scope: str = "personal", project_id: str | None = None):
    try:
        bot_store.delete_bot(bot_id, scope=scope, project_id=project_id)
        return {"deleted": True, "bot_id": bot_id, "scope": scope, "project_id": project_id}
    except Exception as e:
        _handle_bot_error(e)


@app.get("/bots/{bot_id}/soul", response_model=BotTextFileResponse)
def get_bot_soul(bot_id: str, scope: str = "personal", project_id: str | None = None):
    try:
        return bot_store.read_soul(bot_id, scope=scope, project_id=project_id)
    except Exception as e:
        _handle_bot_error(e)


@app.put("/bots/{bot_id}/soul", response_model=BotTextFileResponse)
def put_bot_soul(
    bot_id: str,
    request: BotTextFileUpdateRequest,
    scope: str = "personal",
    project_id: str | None = None,
):
    try:
        return bot_store.write_soul(
            bot_id,
            request.content,
            expected_version=request.expected_version,
            scope=scope,
            project_id=project_id,
        )
    except Exception as e:
        _handle_bot_error(e)


@app.get("/bots/{bot_id}/memory", response_model=BotTextFileResponse)
def get_bot_memory(bot_id: str, scope: str = "personal", project_id: str | None = None):
    try:
        return bot_store.read_memory(bot_id, scope=scope, project_id=project_id)
    except Exception as e:
        _handle_bot_error(e)


@app.put("/bots/{bot_id}/memory", response_model=BotTextFileResponse)
def put_bot_memory(
    bot_id: str,
    request: BotTextFileUpdateRequest,
    scope: str = "personal",
    project_id: str | None = None,
):
    try:
        return bot_store.write_memory(
            bot_id,
            request.content,
            expected_version=request.expected_version,
            scope=scope,
            project_id=project_id,
        )
    except Exception as e:
        _handle_bot_error(e)


def _require_project_record(project_id: str) -> dict[str, Any]:
    try:
        proj = project_store.get_project(project_id)
    except Exception as e:
        _handle_project_error(e)
    if proj is None:
        raise HTTPException(status_code=404, detail=f"项目 {project_id!r} 不存在")
    return proj


@app.get("/projects/{project_id}/bots", response_model=BotListResponse)
def list_project_bots(project_id: str):
    _require_project_record(project_id)
    try:
        return {"bots": bot_store.list_bots(scope="project", project_id=project_id)}
    except Exception as e:
        _handle_bot_error(e)


@app.post("/projects/{project_id}/bots", response_model=BotRecord, status_code=201)
def create_project_bot(project_id: str, request: BotCreateRequest):
    _require_project_record(project_id)
    try:
        payload = request.model_dump()
        payload["scope"] = "project"
        payload["project_id"] = project_id
        return bot_store.create_bot(payload, scope="project", project_id=project_id)
    except Exception as e:
        _handle_bot_error(e)


@app.get("/projects/{project_id}/bots/{bot_id}", response_model=BotRecord)
def get_project_bot(project_id: str, bot_id: str):
    _require_project_record(project_id)
    try:
        bot = bot_store.get_bot(bot_id, scope="project", project_id=project_id)
    except Exception as e:
        _handle_bot_error(e)
    if bot is None:
        raise HTTPException(status_code=404, detail=f"项目 {project_id!r} 下不存在 Bot {bot_id!r}")
    return bot


@app.patch("/projects/{project_id}/bots/{bot_id}", response_model=BotRecord)
def update_project_bot(project_id: str, bot_id: str, request: BotUpdateRequest):
    _require_project_record(project_id)
    try:
        patch = request.model_dump(exclude_unset=True)
        return bot_store.update_bot(bot_id, patch, scope="project", project_id=project_id)
    except Exception as e:
        _handle_bot_error(e)


@app.delete("/projects/{project_id}/bots/{bot_id}")
def delete_project_bot(project_id: str, bot_id: str):
    _require_project_record(project_id)
    try:
        bot_store.delete_bot(bot_id, scope="project", project_id=project_id)
        return {"deleted": True, "bot_id": bot_id, "scope": "project", "project_id": project_id}
    except Exception as e:
        _handle_bot_error(e)


@app.get("/projects/{project_id}/bots/{bot_id}/soul", response_model=BotTextFileResponse)
def get_project_bot_soul(project_id: str, bot_id: str):
    _require_project_record(project_id)
    try:
        return bot_store.read_soul(bot_id, scope="project", project_id=project_id)
    except Exception as e:
        _handle_bot_error(e)


@app.put("/projects/{project_id}/bots/{bot_id}/soul", response_model=BotTextFileResponse)
def put_project_bot_soul(project_id: str, bot_id: str, request: BotTextFileUpdateRequest):
    _require_project_record(project_id)
    try:
        return bot_store.write_soul(
            bot_id,
            request.content,
            expected_version=request.expected_version,
            scope="project",
            project_id=project_id,
        )
    except Exception as e:
        _handle_bot_error(e)


@app.get("/projects/{project_id}/bots/{bot_id}/memory", response_model=BotTextFileResponse)
def get_project_bot_memory(project_id: str, bot_id: str):
    _require_project_record(project_id)
    try:
        return bot_store.read_memory(bot_id, scope="project", project_id=project_id)
    except Exception as e:
        _handle_bot_error(e)


@app.put("/projects/{project_id}/bots/{bot_id}/memory", response_model=BotTextFileResponse)
def put_project_bot_memory(project_id: str, bot_id: str, request: BotTextFileUpdateRequest):
    _require_project_record(project_id)
    try:
        return bot_store.write_memory(
            bot_id,
            request.content,
            expected_version=request.expected_version,
            scope="project",
            project_id=project_id,
        )
    except Exception as e:
        _handle_bot_error(e)


@app.get("/projects/{project_id}/groups", response_model=GroupListResponse)
def list_project_groups(project_id: str):
    _require_project_record(project_id)
    return {"groups": group_store.list_groups(project_id=project_id)}


@app.post("/projects/{project_id}/groups", response_model=GroupDetail, status_code=201)
def create_project_group(project_id: str, request: GroupCreateRequest):
    _require_project_record(project_id)
    try:
        payload = request.model_dump()
        payload["project_id"] = project_id
        return group_store.create_group(payload)
    except Exception as e:
        _handle_group_error(e)


@app.post("/api/projects/{project_id}/bootstrap-pm")
def bootstrap_project_pm(project_id: str):
    """DS-2 工程舱初始化：幂等预置隔离的 项目经理 PM Bot（data/projects/{project_id}/bots/）。"""
    proj = _require_project_record(project_id)
    existing = bot_store.list_bots(scope="project", project_id=project_id)
    if existing:
        pm_bot = next((b for b in existing if b.get("id") == "pm" or b.get("is_leader")), existing[0])
        return {"created": False, "pm_bot": pm_bot, "bots": existing}

    pm_soul = (
        f"# 项目经理 PM（{proj['name']}）\n\n"
        f"你是项目「{proj['name']}」的工程主控与项目管理 Bot，直接向 Skyron 哥哥汇报。\n"
        f"- 工作区目录围栏：`{proj.get('workspace_path') or '未绑定本地目录'}`，严禁越界读写或泄漏 `.env` 与任何密钥。\n"
        "- 负责梳理代码架构、拆解任务依赖、推荐并协调前端/后端/测试子 Bot 交接执行。\n"
        "- 在非 `full-access` 权限水位下尊重写入与命令审批门禁。\n"
    )
    pm_payload = {
        "id": "pm",
        "name": "项目经理 PM",
        "role": "项目管理与架构统筹",
        "theme_color": "#06B6D4",
        "is_leader": True,
        "scope": "project",
        "project_id": project_id,
        "avatar_style": "studio_badge",
        "tagline": f"{proj['name']} · 工程总控与任务拆解",
        "soul": pm_soul,
    }
    try:
        pm_bot = bot_store.create_bot(pm_payload, scope="project", project_id=project_id)
    except BotAlreadyExistsError:
        existing = bot_store.list_bots(scope="project", project_id=project_id)
        pm_bot = next((b for b in existing if b.get("id") == "pm"), existing[0])
        return {"created": False, "pm_bot": pm_bot, "bots": existing}
    except Exception as e:
        _handle_bot_error(e)
    return {"created": True, "pm_bot": pm_bot, "bots": bot_store.list_bots(scope="project", project_id=project_id)}


@app.post("/api/projects/{project_id}/bootstrap-team")
def bootstrap_project_team(project_id: str, request: ProjectBootstrapTeamRequest):
    """DS-2 工程舱：按推荐方案一键批量创建项目隔离 Bot 并拉起工程研发群聊。"""
    proj = _require_project_record(project_id)
    created_bots: list[dict[str, Any]] = []
    existing_bots = bot_store.list_bots(scope="project", project_id=project_id)
    existing_ids = {b["id"] for b in existing_bots}

    for member in request.members:
        desired_id = (member.id or "").strip() or (
            "pm"
            if member.is_leader
            else (member.engineering_role or "").strip()
            or f"eng-{uuid.uuid4().hex[:6]}"
        )
        clean_id = re.sub(r"[^A-Za-z0-9_-]+", "-", desired_id).strip("-_").lower()[:36] or f"eng-{uuid.uuid4().hex[:6]}"
        if clean_id in existing_ids:
            continue
        cli_agent = (member.cli_agent or "").strip() or None
        provider = (member.provider or "any").strip() or "any"
        if cli_agent:
            provider = "any"
        soul_text = (member.soul or "").strip() or (
            f"# {member.name}（{proj['name']}）\n\n"
            f"你是项目「{proj['name']}」中的「{member.role}」。\n"
            f"- 目录围栏：`{proj.get('workspace_path') or '未绑定'}`，严守 `.env` 与密钥不读取不提交红线。\n"
            "- 仅在本项目工作区内协作，及时汇报改动路径、验证方式与结果。\n"
        )
        payload = {
            "id": clean_id,
            "name": member.name.strip(),
            "role": member.role.strip() or "工程助手",
            "theme_color": member.theme_color or "#10B981",
            "is_leader": bool(member.is_leader),
            "cli_agent": cli_agent,
            "provider": provider,
            "default_model": (member.model_id or "").strip() or None,
            "scope": "project",
            "project_id": project_id,
            "avatar_style": "studio_badge",
            "tagline": f"{proj['name']} · {member.role.strip() or '工程助手'}",
            "soul": soul_text,
        }
        try:
            created = bot_store.create_bot(payload, scope="project", project_id=project_id)
            created_bots.append(created)
            existing_ids.add(created["id"])
        except Exception as e:
            _handle_bot_error(e)

    all_bots = bot_store.list_bots(scope="project", project_id=project_id)
    created_group: dict[str, Any] | None = None
    if request.create_group and all_bots:
        proj_groups = group_store.list_groups(project_id=project_id)
        desired_group_name = (request.group_name or "").strip() or f"{proj['name']} · 研发群聊"
        leader = next((b for b in all_bots if b.get("is_leader") or b.get("id") == "pm"), all_bots[0])
        member_ids = [b["id"] for b in all_bots]
        if proj_groups:
            existing_grp = proj_groups[0]
            try:
                created_group = group_store.update_group(
                    existing_grp["id"],
                    {"member_ids": member_ids, "leader_id": leader["id"]},
                )
            except Exception:
                created_group = existing_grp
        else:
            created_group = group_store.create_group(
                {
                    "name": desired_group_name,
                    "member_ids": member_ids,
                    "leader_id": leader["id"],
                    "project_id": project_id,
                }
            )

    return {"created_bots": created_bots, "bots": all_bots, "group": created_group}


# ---------- P1：历史会话列表与回放接口 ----------


@app.get("/sessions", response_model=SessionListResponse)
def list_sessions(
    bot_id: str | None = None,
    project_id: str | None = None,
    scope: str | None = None,
    include_archived: bool = False,
):
    return {
        "sessions": sessions.list_sessions(
            bot_id=bot_id,
            project_id=project_id,
            scope=scope,
            include_archived=include_archived,
        )
    }


@app.get("/sessions/{session_id}/messages", response_model=SessionMessagesResponse)
def get_session_messages(session_id: str):
    try:
        return sessions.get_session_detail(session_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.delete("/sessions/{session_id}", response_model=SessionDeleteResponse)
def delete_session(session_id: str, delete_worktree: bool = False):
    try:
        sessions.store.validate_session_id(session_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    detail = sessions.get_session_detail(session_id)
    wt_deleted = False
    if delete_worktree and detail.get("worktree_path") and detail.get("project_id"):
        try:
            proj = project_store.get_project(str(detail["project_id"]))
        except Exception:
            proj = None
        repo_ws = str(proj.get("workspace_path") or "").strip() if proj else ""
        if repo_ws:
            try:
                remove_worktree(repo_ws, str(detail["worktree_path"]), force=False)
                wt_deleted = True
            except WorktreeDirtyError as e:
                raise HTTPException(status_code=409, detail=str(e))
            except ValueError:
                wt_deleted = False
            except RuntimeError as e:
                raise HTTPException(status_code=500, detail=str(e))

    session_queue.clear_session(session_id)
    approval_manager.clear_session_approvals(session_id)
    deleted = sessions.delete_session(session_id)
    return {"deleted": deleted, "session_id": session_id, "worktree_deleted": wt_deleted}


# ---------- B2-2：对话分叉与回退接口 ----------


@app.post("/api/sessions/{session_id}/fork", response_model=SessionForkResponse, status_code=201)
def fork_session(session_id: str, request: SessionForkRequest):
    _validate_queue_session_id(session_id)
    detail = sessions.get_session_detail(session_id)
    raw_msgs = detail.get("messages") or []
    if not raw_msgs or request.message_index < 0 or request.message_index >= len(raw_msgs):
        raise HTTPException(status_code=400, detail="分叉位置超出当前会话消息范围")

    prefix = [dict(m) for m in raw_msgs[: request.message_index + 1]]
    anchor = prefix[-1]
    forked_msg_id = (
        (request.message_id or "").strip()
        or (anchor.get("msg_id") if isinstance(anchor, dict) else None)
        or f"{session_id}-{request.message_index}"
    )
    parent_title = str(detail.get("title") or session_id)
    prompt_preview = " ".join((request.initial_prompt or "").split()).strip()
    new_title = (
        (request.title or "").strip()
        or (prompt_preview[:30] + ("…" if len(prompt_preview) > 30 else "") if prompt_preview else "")
        or f"{parent_title} · 分支"
    )
    new_sid = f"fork-{session_id[:20]}-{uuid.uuid4().hex[:8]}"
    created = sessions.create_forked_session(
        new_sid,
        messages=prefix,
        bot_id=detail.get("bot_id"),
        project_id=detail.get("project_id"),
        title=new_title,
        parent_session_id=session_id,
        forked_from_message_id=str(forked_msg_id),
        worktree_path=detail.get("worktree_path"),
        worktree_branch=detail.get("worktree_branch"),
    )
    summary = {k: v for k, v in created.items() if k != "messages"}
    return {
        "session": summary,
        "parent_session_id": session_id,
        "parent_title": parent_title,
        "forked_from_message_id": str(forked_msg_id),
        "inherited_count": len(prefix),
        "messages": created.get("messages") or [],
    }


@app.post("/api/sessions/{session_id}/rollback", response_model=SessionRollbackResponse)
def rollback_session(session_id: str, request: SessionRollbackRequest):
    _validate_queue_session_id(session_id)
    detail = sessions.get_session_detail(session_id)
    raw_msgs = detail.get("messages") or []
    if not raw_msgs or request.message_index < 0 or request.message_index >= len(raw_msgs):
        raise HTTPException(status_code=400, detail="回退节点超出当前会话消息范围")

    target_idx = request.message_index
    if raw_msgs[target_idx].get("role") != "user":
        prev_user = next(
            (i for i in range(target_idx - 1, -1, -1) if raw_msgs[i].get("role") == "user"),
            None,
        )
        if prev_user is not None:
            target_idx = prev_user

    target_msg = raw_msgs[target_idx]
    kept = [dict(m) for m in raw_msgs[:target_idx]]
    restored_text = str(target_msg.get("content") or "") if target_msg.get("role") == "user" else ""
    target_commit = target_msg.get("git_commit") if isinstance(target_msg, dict) else None
    restored_cfg = target_msg.get("turn_config") if isinstance(target_msg, dict) else None

    code_rolled_back = False
    rolled_back_commit: str | None = None
    if request.scope in ("code", "both"):
        ws_root = detail.get("worktree_path")
        if not ws_root and detail.get("project_id"):
            try:
                proj = project_store.get_project(str(detail["project_id"]))
            except Exception:
                proj = None
            ws_root = proj.get("workspace_path") if proj else None
        if not ws_root or not is_git_repo(str(ws_root)):
            raise HTTPException(status_code=400, detail="当前会话未绑定 Git 仓库工作目录，仅支持回退对话。")
        try:
            rb = rollback_git_workspace(str(ws_root), target_commit=target_commit)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        except RuntimeError as e:
            raise HTTPException(status_code=500, detail=str(e))
        code_rolled_back = True
        rolled_back_commit = rb.get("rolled_back_to")

    if request.scope in ("conversation", "both"):
        updated = sessions.replace_session_messages(session_id, kept)
        session_queue.clear_session(session_id)
        kept_msgs = updated.get("messages") or []
        discarded_count = len(raw_msgs) - len(kept_msgs)
    else:
        kept_msgs = [dict(m) for m in raw_msgs]
        discarded_count = 0

    return {
        "session_id": session_id,
        "scope": request.scope,
        "kept_count": len(kept_msgs),
        "discarded_count": discarded_count,
        "restored_text": restored_text,
        "restored_turn_config": restored_cfg,
        "code_rolled_back": code_rolled_back,
        "rolled_back_to_commit": rolled_back_commit,
        "messages": kept_msgs,
    }


@app.post("/api/sessions/{session_id}/compact", response_model=SessionCompactResponse)
def compact_session_api(
    session_id: str,
    request: SessionCompactRequest = Body(default_factory=SessionCompactRequest),
):
    _validate_queue_session_id(session_id)
    detail = sessions.get_session_detail(session_id)
    raw_msgs = detail.get("messages") or []
    bot_id = detail.get("bot_id")
    eff_model = (request.model_id or "").strip() or None
    eff_provider = None
    if bot_id:
        try:
            bot_rec = (
                bot_store.resolve_bot(str(bot_id), project_id=detail.get("project_id"))
                if callable(getattr(bot_store, "resolve_bot", None))
                else bot_store.get_bot(str(bot_id))
            )
            if bot_rec:
                if not eff_model:
                    eff_model = bot_rec.get("default_model")
                eff_provider = bot_rec.get("cli_agent") or bot_rec.get("provider")
        except Exception:
            pass

    compacted = compact_session_messages(
        raw_msgs,
        keep_recent=request.keep_recent,
        reason=request.reason,
        model_id=eff_model,
        provider=eff_provider,
    )
    if compacted["messages"]:
        updated = sessions.replace_session_messages(session_id, compacted["messages"])
        saved_msgs = updated.get("messages") or compacted["messages"]
    else:
        saved_msgs = []
    return {
        "session_id": session_id,
        "before_tokens": compacted["before_tokens"],
        "after_tokens": compacted["after_tokens"],
        "freed_tokens": compacted["freed_tokens"],
        "context_used_tokens": compacted["context_used_tokens"],
        "context_limit_tokens": compacted["context_limit_tokens"],
        "compacted_count": compacted["compacted_count"],
        "kept_count": compacted["kept_count"],
        "summary": compacted["summary"],
        "reason": request.reason,
        "messages": saved_msgs,
    }


# ---------- B2-1：会话指令队列与引导/插队/撤回接口 ----------


def _validate_queue_session_id(session_id: str) -> str:
    try:
        return sessions.store.validate_session_id(session_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/sessions/{session_id}/queue", response_model=SessionQueueStateResponse)
def get_session_queue_state(session_id: str):
    _validate_queue_session_id(session_id)
    return session_queue.get_state(session_id)


@app.post("/api/sessions/{session_id}/queue", response_model=QueueEnqueueResponse, status_code=201)
def enqueue_session_instruction(session_id: str, request: QueueEnqueueRequest):
    _validate_queue_session_id(session_id)
    try:
        item, queue_state = session_queue.enqueue(
            session_id,
            content=request.content,
            model=request.model,
            channel=request.channel,
            cli_agent=request.cli_agent,
            reasoning_effort=request.reasoning_effort,
            mode=request.mode,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"item": item, "queue": queue_state}


@app.post("/api/sessions/{session_id}/queue/{item_id}/action", response_model=QueueItemActionResponse)
def act_on_session_queue_item(session_id: str, item_id: str, request: QueueItemActionRequest):
    _validate_queue_session_id(session_id)
    try:
        item, queue_state = session_queue.apply_action(
            session_id,
            item_id,
            action=request.action,
            target_index=request.target_index,
            direction=request.direction,
        )
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"action": request.action, "item": item, "queue": queue_state}


@app.post("/api/sessions/{session_id}/queue/pause", response_model=SessionQueueStateResponse)
def pause_session_queue(session_id: str, request: QueuePauseRequest = Body(default_factory=QueuePauseRequest)):
    _validate_queue_session_id(session_id)
    return session_queue.pause(session_id, reason=request.reason)


@app.post("/api/sessions/{session_id}/queue/resume", response_model=QueueResumeResponse)
def resume_session_queue(session_id: str, request: QueueResumeRequest):
    _validate_queue_session_id(session_id)
    try:
        discarded, queue_state = session_queue.resume(session_id, request.action)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"action": request.action, "discarded_items": discarded, "queue": queue_state}


@app.post("/api/sessions/{session_id}/queue/dequeue", response_model=QueueDequeueResponse)
def dequeue_session_instruction(session_id: str):
    _validate_queue_session_id(session_id)
    item, queue_state = session_queue.dequeue(session_id)
    return {"item": item, "queue": queue_state}


# ---------- 项目空间管理接口（由项目管理 Bot） ----------


def _handle_project_error(exc: Exception) -> None:
    if isinstance(exc, (InvalidProjectIdError, ValueError)):
        raise HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, ProjectNotFoundError):
        raise HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, ProjectAlreadyExistsError):
        raise HTTPException(status_code=409, detail=str(exc))
    raise exc


@app.get("/projects", response_model=ProjectListResponse)
def list_projects():
    return {"projects": project_store.list_projects()}


@app.post("/projects", response_model=ProjectRecord, status_code=201)
def create_project(request: ProjectCreateRequest):
    try:
        return project_store.create_project(request.model_dump())
    except Exception as e:
        _handle_project_error(e)


@app.get("/projects/defaults", response_model=ProjectDefaultsResponse)
def get_project_defaults():
    return {
        "default_parent_dir": default_projects_parent_dir(),
        "platform_label": current_platform_label(),
    }


@app.post("/projects/pick-folder", response_model=PickFolderResponse)
async def pick_project_folder(request: PickFolderRequest = PickFolderRequest()):
    """弹出系统原生文件夹选择框（Windows / macOS / Linux）。"""
    try:
        picked = await run_in_threadpool(
            pick_local_folder,
            request.initial_dir,
            request.title,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    if not picked:
        return {"path": None, "name": None}
    folder_name = Path(picked).name or picked
    return {"path": picked, "name": folder_name}


@app.post("/projects/create-new", response_model=ProjectRecord, status_code=201)
async def create_new_local_project(request: ProjectCreateNewRequest):
    """对齐 Orca「创建新项目」：真正在本地创建目录 + git init 并登记到项目空间。"""
    try:
        target = await run_in_threadpool(
            create_new_project_folder,
            request.name,
            request.parent_dir,
            request.init_git,
        )
        return project_store.create_project(
            {
                "name": target.name,
                "workspace_path": str(target),
                "description": "",
            }
        )
    except Exception as e:
        _handle_project_error(e)


@app.post("/projects/clone", response_model=ProjectRecord, status_code=201)
async def clone_remote_project(request: ProjectCloneRequest):
    """对齐 Orca「从 URL 克隆」：执行 git clone 到本地目录并登记到项目空间。"""
    try:
        target = await run_in_threadpool(
            clone_git_project,
            request.url,
            request.parent_dir,
            request.name,
        )
        return project_store.create_project(
            {
                "name": target.name,
                "workspace_path": str(target),
                "description": f"Cloned from {request.url}",
            }
        )
    except RuntimeError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        _handle_project_error(e)


@app.get("/projects/{project_id}", response_model=ProjectRecord)
def get_project(project_id: str):
    try:
        rec = project_store.get_project(project_id)
    except Exception as e:
        _handle_project_error(e)
    if rec is None:
        raise HTTPException(status_code=404, detail=f"项目 {project_id!r} 不存在")
    return rec


@app.patch("/projects/{project_id}", response_model=ProjectRecord)
def update_project(project_id: str, request: ProjectUpdateRequest):
    try:
        return project_store.update_project(project_id, request.model_dump(exclude_unset=True))
    except Exception as e:
        _handle_project_error(e)


@app.delete("/projects/{project_id}")
def delete_project(project_id: str):
    try:
        project_store.delete_project(project_id)
        return {"deleted": True, "project_id": project_id}
    except Exception as e:
        _handle_project_error(e)


@app.get("/projects/{project_id}/files")
def list_project_files(project_id: str, depth: int = 4):
    """读取项目绑定本地目录的真实文件树（供右侧抽屉「项目文件」展示）。"""
    try:
        rec = project_store.get_project(project_id)
    except Exception as e:
        _handle_project_error(e)
    if rec is None:
        raise HTTPException(status_code=404, detail=f"项目 {project_id!r} 不存在")
    ws = rec.get("workspace_path")
    if not ws:
        return {"project_id": project_id, "workspace_path": None, "nodes": []}
    clamped_depth = max(1, min(6, depth))
    nodes = build_project_file_tree(ws, max_depth=clamped_depth)
    return {"project_id": project_id, "workspace_path": ws, "nodes": nodes}


@app.get("/projects/{project_id}/file")
def read_project_file(project_id: str, path: str):
    """只读预览项目工作区内的单个文本文件（受路径沙箱与 .env 安全红线保护）。"""
    try:
        rec = project_store.get_project(project_id)
    except Exception as e:
        _handle_project_error(e)
    if rec is None:
        raise HTTPException(status_code=404, detail=f"项目 {project_id!r} 不存在")
    ws = rec.get("workspace_path")
    if not ws:
        raise HTTPException(status_code=400, detail="该项目尚未绑定本地工作目录")
    try:
        target = resolve_sandbox_path(ws, path)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not target.is_file():
        raise HTTPException(status_code=404, detail=f"文件不存在：{path}")
    text = target.read_text(encoding="utf-8", errors="replace")
    truncated = len(text) > 32000
    if truncated:
        text = text[:32000] + "\n\n...（文件过长，仅预览前 32000 字符）"
    return {"project_id": project_id, "path": path, "content": text, "truncated": truncated}


# ---------- B2-2：项目 Git Worktree 管理接口 ----------


def _get_project_workspace_or_404(project_id: str) -> str | None:
    try:
        rec = project_store.get_project(project_id)
    except Exception as e:
        _handle_project_error(e)
    if rec is None:
        raise HTTPException(status_code=404, detail=f"项目 {project_id!r} 不存在")
    ws = rec.get("workspace_path")
    return str(ws).strip() if isinstance(ws, str) and ws.strip() else None


@app.get("/api/projects/{project_id}/worktrees", response_model=ProjectWorktreesResponse)
def get_project_worktrees(project_id: str):
    ws = _get_project_workspace_or_404(project_id)
    info = list_worktrees(ws)
    return {"project_id": project_id, **info}


@app.post("/api/projects/{project_id}/worktrees", response_model=WorktreeItem, status_code=201)
def create_project_worktree_api(project_id: str, request: WorktreeCreateRequest = Body(default_factory=WorktreeCreateRequest)):
    ws = _get_project_workspace_or_404(project_id)
    if not ws:
        raise HTTPException(status_code=400, detail="当前项目尚未绑定本地工作目录，无法创建 Worktree")
    try:
        return create_worktree(
            ws,
            branch_name=request.branch_name,
            base_ref=request.base_ref,
            session_id=request.session_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- DS-2：Studio 工程舱右栏三监控面接口 ----------


@app.get("/api/projects/{project_id}/monitor/diff")
async def get_project_monitor_diff(project_id: str, worktree_path: str | None = None):
    """改动 & Diff：扫描项目 Git 工作区的新建/修改/删除文件及 Diff（严守 .env 屏蔽红线）。"""
    ws = _get_project_workspace_or_404(project_id)
    if not ws:
        return {
            "project_id": project_id,
            "is_git_repo": False,
            "workspace_path": None,
            "branch": None,
            "summary": {"added": 0, "modified": 0, "deleted": 0, "insertions": 0, "deletions": 0},
            "files": [],
            "note": "该项目尚未绑定本地工作目录",
        }
    try:
        data = await run_in_threadpool(collect_project_diff, ws, worktree_path=worktree_path)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))
    return {"project_id": project_id, **data}


@app.post("/api/projects/{project_id}/monitor/revert-file")
async def post_project_monitor_revert_file(project_id: str, request: MonitorRevertRequest):
    """单文件一键回滚（受路径沙箱与 .env 安全红线保护）。"""
    ws = _get_project_workspace_or_404(project_id)
    if not ws:
        raise HTTPException(status_code=400, detail="该项目尚未绑定本地工作目录")
    try:
        res = await run_in_threadpool(
            revert_project_file,
            ws,
            request.path,
            worktree_path=request.worktree_path,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))
    return {"project_id": project_id, **res}


@app.get("/api/projects/{project_id}/monitor/tasks")
async def get_project_monitor_tasks(project_id: str):
    """任务树：聚合项目 Run → Task → Dispatch 拓扑与六态实时状态。"""
    _require_project_record(project_id)
    try:
        return await run_in_threadpool(
            project_monitor_store.get_project_tasks,
            project_id,
            goal_store=goal_store,
            inbox_store=inbox_store,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/projects/{project_id}/monitor/audit")
async def get_project_monitor_audit(project_id: str, category: str | None = None, limit: int = 80):
    """工具审计：返回当前项目脱敏后的 Shell / 文件 / MCP / 交接调用时间线。"""
    _require_project_record(project_id)
    try:
        return await run_in_threadpool(
            project_monitor_store.get_project_audit,
            project_id,
            category=category,
            limit=limit,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# ---------- B2-4：自定义收藏表情 & 录屏/聊天附件持久化接口 ----------


@app.get("/api/emojis/custom")
def list_custom_emojis():
    return {"emojis": custom_emoji_store.list_emojis()}


@app.post("/api/emojis/custom", status_code=201)
async def upload_custom_emoji(
    file: UploadFile = File(...),
    label: str = Form(default=""),
):
    raw = await file.read()
    try:
        return custom_emoji_store.save_emoji(
            filename=file.filename or "emoji.png",
            content_type=file.content_type,
            data=raw,
            label=label,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/emojis/custom/{emoji_id}/file")
def serve_custom_emoji_file(emoji_id: str):
    try:
        found = custom_emoji_store.get_emoji_file(emoji_id)
    except InvalidMediaIdError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if found is None:
        raise HTTPException(status_code=404, detail=f"自定义表情 {emoji_id!r} 不存在")
    path, content_type, _ = found
    return FileResponse(path, media_type=content_type)


@app.delete("/api/emojis/custom/{emoji_id}")
def delete_custom_emoji(emoji_id: str):
    try:
        deleted = custom_emoji_store.delete_emoji(emoji_id)
    except InvalidMediaIdError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not deleted:
        raise HTTPException(status_code=404, detail=f"自定义表情 {emoji_id!r} 不存在")
    return {"deleted": True, "id": emoji_id}


@app.post("/api/attachments/upload", status_code=201)
async def upload_chat_attachment(file: UploadFile = File(...)):
    raw = await file.read()
    try:
        return attachment_store.save_attachment(
            filename=file.filename or "attachment.bin",
            content_type=file.content_type,
            data=raw,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/attachments/{attachment_id}/file")
def serve_chat_attachment_file(attachment_id: str):
    try:
        found = attachment_store.get_attachment_file(attachment_id)
    except InvalidMediaIdError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if found is None:
        raise HTTPException(status_code=404, detail=f"附件 {attachment_id!r} 不存在")
    path, content_type, _ = found
    return FileResponse(path, media_type=content_type)


@app.delete("/api/projects/{project_id}/worktrees")
def delete_project_worktree_api(project_id: str, path: str, force: bool = False):
    ws = _get_project_workspace_or_404(project_id)
    if not ws:
        raise HTTPException(status_code=400, detail="当前项目尚未绑定本地工作目录")
    try:
        return remove_worktree(ws, path, force=force)
    except WorktreeDirtyError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- DS-2：Studio 工程舱右栏三监控面接口 ----------


@app.get("/api/projects/{project_id}/monitor/diff")
async def get_project_monitor_diff(project_id: str, worktree_path: str | None = None):
    """改动 & Diff：扫描项目 Git 工作区的新建/修改/删除文件及 Diff（严守 .env 屏蔽红线）。"""
    ws = _get_project_workspace_or_404(project_id)
    if not ws:
        return {
            "project_id": project_id,
            "is_git_repo": False,
            "workspace_path": None,
            "branch": None,
            "summary": {"added": 0, "modified": 0, "deleted": 0, "insertions": 0, "deletions": 0},
            "files": [],
            "note": "该项目尚未绑定本地工作目录",
        }
    try:
        data = await run_in_threadpool(collect_project_diff, ws, worktree_path=worktree_path)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))
    return {"project_id": project_id, **data}


@app.post("/api/projects/{project_id}/monitor/revert-file")
async def post_project_monitor_revert_file(project_id: str, request: MonitorRevertRequest):
    """单文件一键回滚（受路径沙箱与 .env 安全红线保护）。"""
    ws = _get_project_workspace_or_404(project_id)
    if not ws:
        raise HTTPException(status_code=400, detail="该项目尚未绑定本地工作目录")
    try:
        res = await run_in_threadpool(
            revert_project_file,
            ws,
            request.path,
            worktree_path=request.worktree_path,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))
    return {"project_id": project_id, **res}


@app.get("/api/projects/{project_id}/monitor/tasks")
async def get_project_monitor_tasks(project_id: str):
    """任务树：聚合项目 Run → Task → Dispatch 拓扑与六态实时状态。"""
    _require_project_record(project_id)
    try:
        return await run_in_threadpool(
            project_monitor_store.get_project_tasks,
            project_id,
            goal_store=goal_store,
            inbox_store=inbox_store,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/projects/{project_id}/monitor/audit")
async def get_project_monitor_audit(project_id: str, category: str | None = None, limit: int = 80):
    """工具审计：返回当前项目脱敏后的 Shell / 文件 / MCP / 交接调用时间线。"""
    _require_project_record(project_id)
    try:
        return await run_in_threadpool(
            project_monitor_store.get_project_audit,
            project_id,
            category=category,
            limit=limit,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# ---------- B2-4：自定义收藏表情 & 录屏/聊天附件持久化接口 ----------


@app.get("/api/emojis/custom")
def list_custom_emojis():
    return {"emojis": custom_emoji_store.list_emojis()}


@app.post("/api/emojis/custom", status_code=201)
async def upload_custom_emoji(
    file: UploadFile = File(...),
    label: str = Form(default=""),
):
    raw = await file.read()
    try:
        return custom_emoji_store.save_emoji(
            filename=file.filename or "emoji.png",
            content_type=file.content_type,
            data=raw,
            label=label,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/emojis/custom/{emoji_id}/file")
def serve_custom_emoji_file(emoji_id: str):
    try:
        found = custom_emoji_store.get_emoji_file(emoji_id)
    except InvalidMediaIdError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if found is None:
        raise HTTPException(status_code=404, detail=f"自定义表情 {emoji_id!r} 不存在")
    path, content_type, _ = found
    return FileResponse(path, media_type=content_type)


@app.delete("/api/emojis/custom/{emoji_id}")
def delete_custom_emoji(emoji_id: str):
    try:
        deleted = custom_emoji_store.delete_emoji(emoji_id)
    except InvalidMediaIdError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not deleted:
        raise HTTPException(status_code=404, detail=f"自定义表情 {emoji_id!r} 不存在")
    return {"deleted": True, "id": emoji_id}


@app.post("/api/attachments/upload", status_code=201)
async def upload_chat_attachment(file: UploadFile = File(...)):
    raw = await file.read()
    try:
        return attachment_store.save_attachment(
            filename=file.filename or "attachment.bin",
            content_type=file.content_type,
            data=raw,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/attachments/{attachment_id}/file")
def serve_chat_attachment_file(attachment_id: str):
    try:
        found = attachment_store.get_attachment_file(attachment_id)
    except InvalidMediaIdError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if found is None:
        raise HTTPException(status_code=404, detail=f"附件 {attachment_id!r} 不存在")
    path, content_type, _ = found
    return FileResponse(path, media_type=content_type)


# ---------- P2：多 Bot 群聊管理与流式编排接口 ----------


def _handle_group_error(exc: Exception) -> None:
    if isinstance(exc, (InvalidGroupIdError, ValueError)):
        raise HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, GroupNotFoundError):
        raise HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, GroupAlreadyExistsError):
        raise HTTPException(status_code=409, detail=str(exc))
    raise exc


@app.get("/groups", response_model=GroupListResponse)
def list_groups(project_id: str | None = None):
    return {"groups": group_store.list_groups(project_id=project_id)}


@app.post("/groups", response_model=GroupDetail, status_code=201)
def create_group(request: GroupCreateRequest):
    try:
        return group_store.create_group(request.model_dump())
    except Exception as e:
        _handle_group_error(e)


@app.get("/groups/{group_id}", response_model=GroupDetail)
def get_group(group_id: str):
    try:
        detail = group_store.get_group(group_id)
    except Exception as e:
        _handle_group_error(e)
    if detail is None:
        raise HTTPException(status_code=404, detail=f"群聊 {group_id!r} 不存在")
    return detail


@app.patch("/groups/{group_id}", response_model=GroupDetail)
def update_group(group_id: str, request: GroupUpdateRequest):
    try:
        return group_store.update_group(group_id, request.model_dump(exclude_unset=True))
    except Exception as e:
        _handle_group_error(e)


@app.delete("/groups/{group_id}")
def delete_group(group_id: str):
    try:
        group_store.delete_group(group_id)
        return {"deleted": True, "group_id": group_id}
    except Exception as e:
        _handle_group_error(e)


@app.delete("/groups/{group_id}/messages", response_model=GroupDetail)
def clear_group_messages(group_id: str):
    try:
        return group_store.clear_messages(group_id)
    except Exception as e:
        _handle_group_error(e)


@app.post("/groups/{group_id}/chat/stream")
def group_chat_stream(group_id: str, request: GroupChatRequest):
    """P2 多 Bot 群聊流式编排（@路由 + local_handoff 接力）。"""
    try:
        group = group_store.get_group(group_id)
    except Exception as e:
        _handle_group_error(e)
    if group is None:
        raise HTTPException(status_code=404, detail=f"群聊 {group_id!r} 不存在")

    # 显式传了非法 model_id 时在建流前拦截
    if request.model_id is not None and str(request.model_id).strip():
        try:
            models.resolve(request.model_id)
        except models.UnknownModelError:
            raise HTTPException(
                status_code=400,
                detail=f"未知的模型 ID：{request.model_id}。可选值见 GET /models。",
            )

    eff_project_id = group.get("project_id")
    group_context = _merge_project_context(eff_project_id, request.user_context)
    proj_rec = None
    if eff_project_id:
        try:
            proj_rec = project_store.get_project(str(eff_project_id))
        except Exception:
            proj_rec = None
    proj_ws = (
        str(proj_rec["workspace_path"]).strip() or None
        if proj_rec and proj_rec.get("workspace_path")
        else None
    )
    group_workspace: str | None = None
    if request.write_scope and request.write_scope.strip():
        cand_ws = request.write_scope.strip()
        if proj_ws:
            try:
                assert_workspace_root_fence(cand_ws, proj_ws)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc))
        group_workspace = cand_ws
    else:
        group_workspace = proj_ws

    eff_group_perm = request.permission_mode
    if not eff_group_perm or eff_group_perm == "same_as_chat":
        eff_group_perm = (
            str(proj_rec["permission_level"])
            if proj_rec and proj_rec.get("permission_level")
            else None
        )
    group_started = time.perf_counter()

    async def events():
        stream = stream_group_chat(
            group_id=group_id,
            question=request.question,
            bot_store=bot_store,
            group_store=group_store,
            model_id=request.model_id,
            user_context=group_context,
            workspace_root=group_workspace,
            permission_mode=eff_group_perm,
            approval_manager=approval_manager,
            project_id=eff_project_id,
            ask_owner_callback=_create_or_reask_owner_item,
        )
        last_bot_answer = ""
        last_bot_id: str | None = None
        had_handoff = False
        created_inbox_count = 0
        try:
            while True:
                event = await run_in_threadpool(_next_event, stream)
                if event is _STREAM_END:
                    break
                ev_type = event.get("type")
                if ev_type == "bot_done":
                    last_bot_answer = str(event.get("answer") or "")
                    last_bot_id = event.get("bot_id") or last_bot_id
                elif ev_type == "handoff":
                    had_handoff = True
                elif ev_type == "inbox_created":
                    created_inbox_count += 1
                if ev_type in ("done", "error"):
                    _record_stream_inbox_event(
                        event,
                        started_at=group_started,
                        bot_id=last_bot_id,
                        project_id=eff_project_id,
                        group_id=group_id,
                        group_name=group.get("name"),
                        summary_text=last_bot_answer,
                        had_handoff=had_handoff,
                        suppress_result=created_inbox_count > 0,
                    )
                yield _sse(event).encode("utf-8")
        finally:
            close = getattr(stream, "close", None)
            if callable(close):
                close()

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


# ---------- 本地已安装 CLI Agent 探测与配置（对齐 Orca） ----------


class LocalAgentsUpdateRequest(BaseModel):
    default_agent: str | None = None
    default_permission: str | None = None
    enabled: dict[str, bool] | None = None


@app.get("/local-agents")
async def get_local_agents():
    """扫描本机已安装的官方 CLI Agent（Claude / Codex / Antigravity / Gemini / OpenCode 等）。"""
    return await run_in_threadpool(detect_local_agents)


@app.patch("/local-agents")
async def patch_local_agents(request: LocalAgentsUpdateRequest):
    """保存默认代理、默认权限与各本地 CLI 的启用开关。"""
    return await run_in_threadpool(
        update_local_agents_config,
        request.model_dump(exclude_unset=True),
    )


# ---------- P0-1 v1.1：双通道额度总览 & 仓库外安全 Vault 接口 ----------


def _handle_vault_error(exc: Exception) -> None:
    if isinstance(exc, (VaultBoundaryError, ValueError)):
        raise HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, VaultKeyNotFoundError):
        raise HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, VaultReadOnlyError):
        raise HTTPException(status_code=503, detail=str(exc))
    raise exc


def _effective_cli_agent_from(local_data: dict[str, Any]) -> str | None:
    agents = local_data.get("agents") or []
    default_id = str(local_data.get("default_agent") or "").strip()
    if default_id and any(a.get("id") == default_id and a.get("ready") for a in agents):
        return default_id
    first_ready = next((a.get("id") for a in agents if a.get("ready")), None)
    return str(first_ready) if first_ready else None


def _build_quota_summary() -> dict[str, Any]:
    local_data = detect_local_agents()
    agents = local_data.get("agents") or []
    ready_count = int(local_data.get("ready_count") or sum(1 for a in agents if a.get("ready")))
    logged_in_count = int(local_data.get("logged_in_count") or sum(1 for a in agents if a.get("logged_in")))
    eff_agent = _effective_cli_agent_from(local_data)

    default_channel = quota_settings.get_default_channel(local_ready_count=ready_count)
    vault_state = secrets_vault.list_keys_with_status()
    env_providers = models.env_provider_summary()

    active_keys = list(vault_state.get("keys") or [])
    enabled_vault_keys = [k for k in active_keys if k.get("enabled", True)]
    configured_providers: list[str] = []
    seen_prov: set[str] = set()
    for item in enabled_vault_keys:
        p = str(item.get("provider") or "")
        if p and p not in seen_prov:
            seen_prov.add(p)
            configured_providers.append(p)
    for item in env_providers:
        p = str(item.get("provider") or "")
        if p and p not in seen_prov:
            seen_prov.add(p)
            configured_providers.append(p)

    env_model_count = sum(int(p.get("model_count") or 0) for p in env_providers)
    total_model_count = len(models.public_models())

    overrides: list[dict[str, Any]] = []
    all_bot_records = (
        bot_store.list_all_bots()
        if callable(getattr(bot_store, "list_all_bots", None))
        else bot_store.list_bots()
    )
    for bot in all_bot_records:
        bot_cli = str(bot.get("cli_agent") or "").strip() or None
        bot_prov = str(bot.get("provider") or "any").strip() or "any"
        bot_model = str(bot.get("default_model") or "").strip() or None

        if default_channel == "local_cli":
            is_override = (
                (bot_cli is None)
                or (eff_agent is not None and bot_cli != eff_agent)
                or bool(bot_model)
            )
        else:
            is_override = (bot_cli is not None) or (bot_prov != "any") or bool(bot_model)

        if not is_override:
            continue

        if bot_cli:
            ch = "local_cli"
            model_text = f"{bot_cli} · {bot_model}" if bot_model else f"本机 {bot_cli}"
            summary_text = f"本机订阅 · {bot_cli}" + (f" ({bot_model})" if bot_model else "")
        else:
            ch = "api"
            if bot_model:
                model_text = f"{bot_prov} · {bot_model}" if bot_prov != "any" else bot_model
            elif bot_prov != "any":
                model_text = f"{bot_prov} · 默认"
            else:
                model_text = "默认 API"
            summary_text = f"API 按量 · {model_text}"

        overrides.append(
            {
                "target_id": bot["id"],
                "target_name": bot.get("name") or bot["id"],
                "channel": ch,
                "cli_agent": bot_cli,
                "provider": bot_prov,
                "model": model_text,
                "summary": summary_text,
            }
        )

    return {
        "default_channel": default_channel,
        "auto_fallback_allowed": False,
        "local_cli": {
            "ready_count": ready_count,
            "logged_in_count": logged_in_count,
            "installed_count": int(local_data.get("installed_count") or 0),
            "default_agent": str(local_data.get("default_agent") or "codex"),
            "default_permission": str(local_data.get("default_permission") or "accept_edits"),
            "effective_default_agent": eff_agent,
            "agents": agents,
        },
        "api": {
            "configured_count": len(configured_providers),
            "configured_providers": configured_providers,
            "vault_key_count": len(enabled_vault_keys),
            "env_model_count": env_model_count,
            "total_model_count": total_model_count,
            "active_keys": active_keys,
            "env_providers": env_providers,
            "vault_status": str(vault_state.get("status") or "empty"),
            "vault_read_only": bool(vault_state.get("read_only", False)),
            "vault_warning": vault_state.get("warning"),
            "vault_path_display": str(vault_state.get("vault_path_display") or "~/.skybot/secrets.json"),
        },
        "overrides": overrides,
    }


@app.get("/api/quota/summary", response_model=ChannelQuotaSummary)
async def get_quota_summary():
    """汇总双通道额度状态、L1 默认通道及 L2 Bot 单独覆盖清单。"""
    return await run_in_threadpool(_build_quota_summary)


@app.patch("/api/quota/default", response_model=ChannelQuotaSummary)
async def patch_quota_default(request: QuotaDefaultUpdateRequest):
    """更新 L1 全局默认通道或本机默认 CLI / 权限档位（互不自动回落）。"""
    def _apply() -> dict[str, Any]:
        if request.default_channel is not None:
            quota_settings.set_default_channel(request.default_channel)
        cli_patch: dict[str, Any] = {}
        if request.default_agent is not None:
            cli_patch["default_agent"] = request.default_agent
        if request.default_permission is not None:
            cli_patch["default_permission"] = request.default_permission
        if cli_patch:
            update_local_agents_config(cli_patch)
        return _build_quota_summary()

    try:
        return await run_in_threadpool(_apply)
    except Exception as e:
        _handle_vault_error(e)


@app.post("/api/quota/reset-overrides", response_model=QuotaResetOverridesResponse)
async def reset_quota_overrides(
    request: QuotaResetOverridesRequest | None = Body(default=None),
):
    """一键将所有（或指定）单独覆盖了通道的 Bot 恢复跟随当前 L1 全局默认。"""
    def _apply() -> dict[str, Any]:
        summary = _build_quota_summary()
        target_filter = set(request.bot_ids) if (request and request.bot_ids) else None
        override_ids = [
            item["target_id"]
            for item in summary["overrides"]
            if target_filter is None or item["target_id"] in target_filter
        ]

        if summary["default_channel"] == "local_cli":
            eff_agent = summary["local_cli"].get("effective_default_agent")
            if not eff_agent:
                raise HTTPException(
                    status_code=400,
                    detail="本机暂未检测到可用的 CLI 订阅代理，无法将助手切回本机订阅；请先安装登录或切换全局默认到 API Key 通道。",
                )
            for bid in override_ids:
                bot_store.update_bot(
                    bid,
                    {"cli_agent": eff_agent, "provider": "any", "default_model": None},
                )
        else:
            for bid in override_ids:
                bot_store.update_bot(
                    bid,
                    {"cli_agent": None, "provider": "any", "default_model": None},
                )

        return {
            "reset_count": len(override_ids),
            "reset_ids": override_ids,
            "summary": _build_quota_summary(),
        }

    return await run_in_threadpool(_apply)


@app.get("/api/vault/keys", response_model=VaultListResponse)
def list_vault_keys():
    """读取仓库外保险库列表（永远只返回脱敏后的元数据）。"""
    try:
        return secrets_vault.list_keys_with_status()
    except Exception as e:
        _handle_vault_error(e)


@app.post("/api/vault/keys", response_model=VaultSecretMeta, status_code=201)
def create_vault_key(request: VaultCreateRequest):
    """新增一条 API Key 至仓库外保险库并刷新服务端可用模型表。"""
    try:
        created = secrets_vault.add_key(
            provider=request.provider,
            api_key=request.api_key,
            label=request.label,
            base_url=request.base_url,
            default_model=request.default_model,
            enabled=request.enabled,
        )
        models.reset_registry()
        llm_registry.reset_providers()
        return created
    except Exception as e:
        _handle_vault_error(e)


@app.patch("/api/vault/keys/{key_id}", response_model=VaultSecretMeta)
def update_vault_key(key_id: str, request: VaultUpdateRequest):
    """编辑或替换仓库外保险库密钥，并实时刷新模型注册表。"""
    try:
        updated = secrets_vault.update_key(key_id, request.model_dump(exclude_unset=True))
        models.reset_registry()
        llm_registry.reset_providers()
        return updated
    except Exception as e:
        _handle_vault_error(e)


@app.delete("/api/vault/keys/{key_id}")
def delete_vault_key(key_id: str):
    """从仓库外保险库移除密钥并清空连接池缓存。"""
    try:
        secrets_vault.delete_key(key_id)
        models.reset_registry()
        llm_registry.reset_providers()
        return {"deleted": True, "key_id": key_id}
    except Exception as e:
        _handle_vault_error(e)


@app.post("/api/vault/keys/{key_id}/test", response_model=VaultTestResponse)
async def test_vault_key(key_id: str):
    """测试仓库外保险库指定密钥的连通性与额度状态，结果写回脱敏记录。"""
    try:
        return await run_in_threadpool(secrets_vault.test_key, key_id)
    except Exception as e:
        _handle_vault_error(e)


# ---------- P0-2：三层模型推荐引擎与轻量反馈接口 ----------


@app.get("/api/models/recommend", response_model=ModelRecommendationResponse | TeamRecommendationResponse)
async def recommend_models(
    role: str = "general",
    roles: str | None = None,
    bot_id: str | None = None,
    channel: str = "all",
    require_tools: bool = False,
    require_code: bool = False,
    min_context: int = 0,
    limit: int = 3,
):
    """零额外 token、毫秒级输出带可解释理由的模型推荐；传入 roles=pm,frontend,backend,qa 时返回批量工程编队推荐。"""
    clean_channel = channel if channel in ("all", "local_cli", "api") else "all"
    if roles and roles.strip():
        role_list = [part.strip() for part in roles.split(",") if part.strip()]
        return await run_in_threadpool(
            lambda: model_recommender.recommend_engineering_team(
                roles=role_list,
                channel=clean_channel,  # type: ignore[arg-type]
                limit=limit,
                local_agents_data=detect_local_agents(),
                bot_store=bot_store,
                vault=secrets_vault,
                quota_settings=quota_settings,
            )
        )
    return await run_in_threadpool(
        lambda: model_recommender.recommend(
            role=role,
            bot_id=bot_id,
            channel=clean_channel,  # type: ignore[arg-type]
            require_tools=require_tools,
            require_code=require_code,
            min_context=max(0, min_context),
            limit=limit,
            local_agents_data=detect_local_agents(),
            bot_store=bot_store,
            vault=secrets_vault,
            quota_settings=quota_settings,
        )
    )


@app.get("/api/models/recommend/team", response_model=TeamRecommendationResponse)
async def recommend_engineering_team(
    roles: str = "pm,frontend,backend,qa",
    channel: str = "all",
    limit: int = 3,
):
    """DS-2 工程角色批量模型推荐便捷入口。"""
    clean_channel = channel if channel in ("all", "local_cli", "api") else "all"
    role_list = [part.strip() for part in roles.split(",") if part.strip()]
    return await run_in_threadpool(
        lambda: model_recommender.recommend_engineering_team(
            roles=role_list,
            channel=clean_channel,  # type: ignore[arg-type]
            limit=limit,
            local_agents_data=detect_local_agents(),
            bot_store=bot_store,
            vault=secrets_vault,
            quota_settings=quota_settings,
        )
    )


@app.post("/api/models/feedback", response_model=ModelFeedbackResponse, status_code=201)
def record_model_feedback(request: ModelFeedbackRequest):
    """记录用户的模型选用、手动切换或失败反馈到本地 JSONL。"""
    try:
        return model_recommender.record_feedback(
            role=request.role,
            bot_id=request.bot_id,
            shown_models=request.shown_models,
            selected_model=request.selected_model,
            selected_channel=request.selected_channel,
            switched_from=request.switched_from,
            failed_model=request.failed_model,
            reason=request.reason,
        )
    except Exception as e:
        _handle_vault_error(e)


# ---------- B3-1：本机用量与成本账本分析接口 ----------


def _build_usage_name_maps() -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    bot_names: dict[str, str] = {}
    project_names: dict[str, str] = {}
    session_titles: dict[str, str] = {}
    try:
        all_b = (
            bot_store.list_all_bots()
            if callable(getattr(bot_store, "list_all_bots", None))
            else bot_store.list_bots()
        )
        for b in all_b:
            if isinstance(b, dict) and b.get("id"):
                bot_names[str(b["id"])] = str(b.get("name") or b["id"])
    except Exception:
        pass
    try:
        for p in project_store.list_projects():
            if isinstance(p, dict) and p.get("id"):
                project_names[str(p["id"])] = str(p.get("name") or p["id"])
    except Exception:
        pass
    try:
        for s in sessions.list_sessions(include_archived=True):
            if isinstance(s, dict) and s.get("session_id"):
                session_titles[str(s["session_id"])] = str(s.get("title") or s["session_id"])
    except Exception:
        pass
    return bot_names, project_names, session_titles


@app.get("/api/usage/stats")
def api_usage_stats(
    days: int = 7,
    start_date: str | None = None,
    end_date: str | None = None,
    channel: str = "all",
    workspace_mode: str = "all",
    group_by: UsageGroupBy = "model",
    bot_id: str | None = None,
    model_id: str | None = None,
    account: str | None = None,
    project_id: str | None = None,
    session_id: str | None = None,
):
    b_names, p_names, s_titles = _build_usage_name_maps()
    return get_usage_stats(
        days=days,
        start_date=start_date,
        end_date=end_date,
        channel=channel,
        workspace_mode=workspace_mode,
        group_by=group_by,
        bot_id=bot_id,
        model_id=model_id,
        account=account,
        project_id=project_id,
        session_id=session_id,
        bot_names=b_names,
        project_names=p_names,
        session_titles=s_titles,
    )


@app.get("/api/usage/calls")
def api_usage_calls(
    days: int = 7,
    start_date: str | None = None,
    end_date: str | None = None,
    channel: str = "all",
    workspace_mode: str = "all",
    bot_id: str | None = None,
    model_id: str | None = None,
    account: str | None = None,
    project_id: str | None = None,
    session_id: str | None = None,
    limit: int = 50,
    offset: int = 0,
):
    b_names, p_names, s_titles = _build_usage_name_maps()
    return get_usage_calls(
        days=days,
        start_date=start_date,
        end_date=end_date,
        channel=channel,
        workspace_mode=workspace_mode,
        bot_id=bot_id,
        model_id=model_id,
        account=account,
        project_id=project_id,
        session_id=session_id,
        limit=limit,
        offset=offset,
        bot_names=b_names,
        project_names=p_names,
        session_titles=s_titles,
    )


@app.get("/api/usage/export.csv")
def api_usage_export_csv(
    days: int = 7,
    start_date: str | None = None,
    end_date: str | None = None,
    channel: str = "all",
    workspace_mode: str = "all",
    bot_id: str | None = None,
    model_id: str | None = None,
    account: str | None = None,
    project_id: str | None = None,
    session_id: str | None = None,
):
    b_names, p_names, s_titles = _build_usage_name_maps()
    csv_body = export_usage_csv(
        days=days,
        start_date=start_date,
        end_date=end_date,
        channel=channel,
        workspace_mode=workspace_mode,
        bot_id=bot_id,
        model_id=model_id,
        account=account,
        project_id=project_id,
        session_id=session_id,
        bot_names=b_names,
        project_names=p_names,
        session_titles=s_titles,
    )
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="skybot-usage.csv"'},
    )


# ---------- B3-2：自动化引擎接口（Automations） ----------


@app.get("/api/automations", response_model=AutomationListResponse)
def list_automations_api(
    status: str | None = None,
    project_id: str | None = None,
    include_archived: bool = True,
):
    items, counts = automation_store.list_automations(
        status=status,
        project_id=project_id,
        include_archived=include_archived,
        running_ids=automation_scheduler.get_running_ids(),
    )
    return {"automations": items, "counts": counts}


@app.post("/api/automations/parse-nl", response_model=AutomationParseNLResponse)
def parse_automation_nl_api(request: AutomationParseNLRequest):
    bots = bot_store.list_bots()
    projects = project_store.list_projects()
    try:
        return parse_natural_language_automation(
            request.text,
            bots=bots,
            projects=projects,
            default_project_id=request.project_id,
            default_bot_id=request.bot_id,
        )
    except AutomationValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/automations", response_model=AutomationRecord, status_code=201)
def create_automation_api(request: AutomationCreateRequest):
    try:
        created = automation_store.create_automation(request.model_dump())
    except VaultBoundaryError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except AutomationValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    try:
        sessions.set_session_meta(
            created["session_id"],
            bot_id=created.get("bot_id"),
            project_id=created.get("project_id"),
            title=f"自动化 · {created['name']}",
        )
    except Exception:
        pass
    return created


@app.patch("/api/automations/{automation_id}", response_model=AutomationRecord)
def update_automation_api(automation_id: str, request: AutomationPatchRequest):
    patch = request.model_dump(exclude_unset=True)
    try:
        updated = automation_store.update_automation(
            automation_id,
            patch,
            running_ids=automation_scheduler.get_running_ids(),
        )
    except AutomationNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except VaultBoundaryError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except AutomationValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    # 若通过手动恢复/重置清空了失败，顺带解除关联的收件箱待办
    if patch.get("action") in ("resume", "restore", "reset_failures") and updated.get("inbox_item_id"):
        try:
            inbox_store.append_timeline_entry(
                str(updated["inbox_item_id"]),
                actor="owner",
                actor_name="主人",
                text=f"已在自动化面板中恢复「{updated['name']}」。",
                status_after="done",
            )
            updated = automation_store.update_automation(
                automation_id,
                {"inbox_item_id": None},
                running_ids=automation_scheduler.get_running_ids(),
            )
        except Exception:
            pass
    return updated


@app.delete("/api/automations/{automation_id}")
def delete_automation_api(automation_id: str):
    if automation_id in automation_scheduler.get_running_ids():
        raise HTTPException(status_code=409, detail="该自动化正在执行中，请等待本轮完成后再删除")
    deleted = automation_store.delete_automation(automation_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"自动化 {automation_id!r} 不存在")
    return {"deleted": True, "id": automation_id}


@app.post("/api/automations/{automation_id}/run-now", response_model=AutomationRunNowResponse)
async def run_automation_now_api(automation_id: str):
    try:
        updated, run_entry = await run_in_threadpool(automation_scheduler.run_now, automation_id)
    except AutomationNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except AutomationConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except VaultBoundaryError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"automation": updated, "run": run_entry}


# ---------- B3-3：/goal 目标空间编排接口 ----------


@app.get("/api/goals", response_model=GoalListResponse)
def list_goals_api(
    project_id: str | None = None,
    stage: str | None = None,
    session_id: str | None = None,
):
    items, counts = goal_store.list_goals(
        project_id=project_id,
        stage=stage,
        session_id=session_id,
    )
    return {"goals": items, "counts": counts}


@app.post("/api/goals", response_model=GoalRecord, status_code=201)
def create_goal_api(request: GoalCreateRequest):
    payload = request.model_dump()
    sid = (payload.get("session_id") or "").strip() or None
    if sid and not payload.get("recent_messages"):
        try:
            detail = sessions.get_session_detail(sid)
            msgs = list(detail.get("messages") or [])
            if msgs:
                payload["recent_messages"] = msgs[-6:]
        except Exception:
            pass
    try:
        created = goal_store.create_goal(payload)
    except GoalValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    try:
        sessions.set_session_meta(
            created["session_id"],
            bot_id=created.get("bot_id"),
            project_id=created.get("project_id"),
            title=f"Goal · {created['title']}",
        )
    except Exception:
        pass
    return created


@app.get("/api/goals/{goal_id}", response_model=GoalRecord)
def get_goal_api(goal_id: str):
    goal = goal_store.get_goal(goal_id)
    if goal is None:
        raise HTTPException(status_code=404, detail=f"Goal {goal_id!r} 不存在")
    return goal


@app.patch("/api/goals/{goal_id}", response_model=GoalRecord)
def update_goal_api(goal_id: str, request: GoalPatchRequest):
    patch = request.model_dump(exclude_unset=True)
    try:
        return goal_store.update_goal(goal_id, patch)
    except GoalNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except GoalValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/goals/{goal_id}/confirm", response_model=GoalRecord)
def confirm_goal_api(goal_id: str, request: GoalConfirmRequest | None = None):
    expected = request.expected_spec_version if request else None
    try:
        return goal_store.confirm_goal(goal_id, expected_spec_version=expected)
    except GoalNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except GoalConflictError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/goals/{goal_id}/sync", response_model=GoalRecord)
def sync_goal_api(goal_id: str, request: GoalSyncRequest):
    try:
        return goal_store.sync_from_conversation(
            goal_id,
            user_message=request.user_message,
            assistant_message=request.assistant_message,
        )
    except GoalNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.delete("/api/goals/{goal_id}")
def delete_goal_api(goal_id: str):
    if not goal_store.delete_goal(goal_id):
        raise HTTPException(status_code=404, detail=f"Goal {goal_id!r} 不存在")
    return {"deleted": True, "id": goal_id}


# ---------- B4-1：Skills / MCP / 本机开发 CLI 统一插件中心接口 ----------


@app.get("/api/plugins/overview", response_model=PluginsOverviewResponse)
async def get_plugins_overview_api(project_id: str | None = None, refresh_cli: bool = False):
    try:
        return await run_in_threadpool(
            plugin_store.get_overview,
            project_id=project_id,
            refresh_cli=refresh_cli,
        )
    except VaultBoundaryError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/skills", response_model=SkillRecord, status_code=201)
def create_skill_api(request: SkillCreateRequest):
    try:
        return plugin_store.create_skill(request.model_dump())
    except (PluginValidationError, VaultBoundaryError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except PluginNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.patch("/api/skills/{skill_id}", response_model=SkillRecord)
def update_skill_api(skill_id: str, request: SkillPatchRequest):
    patch = request.model_dump(exclude_unset=True)
    try:
        return plugin_store.update_skill(skill_id, patch)
    except PluginNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except (PluginValidationError, VaultBoundaryError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/skills/{skill_id}")
def delete_skill_api(skill_id: str):
    try:
        deleted = plugin_store.delete_skill(skill_id)
    except (PluginValidationError, VaultBoundaryError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except PluginNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Skill {skill_id!r} 不存在")
    return {"deleted": True, "id": skill_id}


@app.post("/api/mcp/servers", response_model=McpServerRecord, status_code=201)
def create_mcp_server_api(request: McpServerCreateRequest):
    try:
        return plugin_store.create_mcp_server(request.model_dump())
    except (PluginValidationError, VaultBoundaryError, VaultReadOnlyError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except PluginNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.patch("/api/mcp/servers/{server_id}", response_model=McpServerRecord)
def update_mcp_server_api(server_id: str, request: McpServerPatchRequest):
    patch = request.model_dump(exclude_unset=True)
    try:
        return plugin_store.update_mcp_server(server_id, patch)
    except PluginNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except (PluginValidationError, VaultBoundaryError, VaultReadOnlyError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/mcp/servers/{server_id}")
def delete_mcp_server_api(server_id: str):
    try:
        deleted = plugin_store.delete_mcp_server(server_id)
    except (VaultBoundaryError, VaultReadOnlyError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not deleted:
        raise HTTPException(status_code=404, detail=f"MCP 服务 {server_id!r} 不存在")
    return {"deleted": True, "id": server_id}


@app.post("/api/mcp/servers/{server_id}/health", response_model=McpHealthResponse)
async def probe_mcp_server_api(server_id: str):
    try:
        return await run_in_threadpool(plugin_store.probe_mcp_server, server_id)
    except PluginNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except (PluginValidationError, VaultBoundaryError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/cli-tools", response_model=list[CliToolRecord])
async def list_cli_tools_api(refresh: bool = False):
    return await run_in_threadpool(detect_cli_tools, force_refresh=refresh)


# ---------- B4-2：全局全文检索接口 ----------


@app.get("/api/search/messages")
async def search_messages_api(q: str = "", limit: int = 30):
    b_names, p_names, _ = _build_usage_name_maps()
    return await run_in_threadpool(
        search_conversation_messages,
        raw_query=q,
        session_store=sessions.store,
        group_store=group_store,
        bot_names=b_names,
        project_names=p_names,
        limit=limit,
    )


# ---------- 树苗阶段 #1：高危操作审批接口（Human-in-the-Loop） ----------


class ApprovalDecisionRequest(BaseModel):
    decision: ApprovalDecision
    reason: str = ""
    scope: ApprovalScope = "once"


@app.get("/approvals")
def list_pending_approvals():
    return {"approvals": approval_manager.list_pending()}


@app.post("/approvals/{approval_id}")
def resolve_approval(approval_id: str, request: ApprovalDecisionRequest):
    item = approval_manager.resolve(
        approval_id,
        request.decision,
        reason=request.reason,
        scope=request.scope,
    )
    if item is None:
        raise HTTPException(status_code=404, detail=f"审批单 {approval_id!r} 不存在或已过期")
    return item.to_public_dict()


# ---------- P1-2：建助手提案卡与聊天 ≠ 派活接口 ----------


@app.get("/api/bots/proposals", response_model=BotProposalListResponse)
def list_bot_proposals(session_id: str | None = None, status: str | None = None):
    return {"proposals": proposal_store.list_proposals(session_id=session_id, status=status)}


@app.post("/api/bots/proposals", response_model=BotProposalPayload, status_code=201)
def create_bot_proposal(request: BotProposalCreateRequest):
    return _create_proposal_record(
        request.model_dump(exclude={"sync_to_inbox", "source_bot_id", "source_session_id", "project_id"}),
        source_bot_id=request.source_bot_id,
        source_session_id=request.source_session_id,
        project_id=request.project_id,
        sync_to_inbox=request.sync_to_inbox,
    )


@app.get("/api/bots/proposals/{proposal_id}", response_model=BotProposalPayload)
def get_bot_proposal(proposal_id: str):
    prop = proposal_store.get_proposal(proposal_id)
    if prop is None:
        raise HTTPException(status_code=404, detail=f"建助手提案 {proposal_id!r} 不存在")
    return prop


@app.post("/api/bots/proposals/{proposal_id}/resolve", response_model=BotProposalResolveResponse)
def resolve_bot_proposal(proposal_id: str, request: BotProposalResolveRequest):
    prop = proposal_store.get_proposal(proposal_id)
    if prop is None:
        raise HTTPException(status_code=404, detail=f"建助手提案 {proposal_id!r} 不存在")

    if prop["status"] == "created":
        return {
            "proposal": prop,
            "created_bots": prop.get("created_bots") or [],
            "dispatched_tasks": [],
        }
    if prop["status"] == "rejected" and request.action == "reject":
        return {"proposal": prop, "created_bots": [], "dispatched_tasks": []}
    if prop["status"] != "pending":
        raise HTTPException(status_code=409, detail=f"建助手提案 {proposal_id!r} 状态已为 {prop['status']}，不可重复处理")

    if request.action == "reject":
        rejected = proposal_store.mark_rejected(proposal_id)
        linked_inbox_id = prop.get("inbox_item_id")
        if linked_inbox_id:
            inbox_store.resolve_item(
                str(linked_inbox_id),
                option_id="reject",
                decision="rejected",
                reply_text="已取消建助手",
                mark_done=True,
            )
        return {"proposal": rejected, "created_bots": [], "dispatched_tasks": []}

    all_items = prop.get("items") or []
    selected_set = set(request.selected_item_ids) if request.selected_item_ids is not None else None
    target_items = [
        it for it in all_items
        if selected_set is None or it.get("item_id") in selected_set
    ]
    if not target_items:
        msg = "请至少勾选一位要创建的助手。"
        proposal_store.set_error(proposal_id, msg)
        raise HTTPException(status_code=400, detail=msg)

    # 1. 事前冲突与通道校验（绝不留下半成品目录）
    seen_ids: set[str] = set()
    for it in target_items:
        explicit_id = (str(it.get("bot_id") or "").strip()) or None
        if explicit_id:
            try:
                bot_store.validate_bot_id(explicit_id)
            except InvalidBotIdError as exc:
                proposal_store.set_error(proposal_id, str(exc))
                raise HTTPException(status_code=400, detail=str(exc))
            if explicit_id in seen_ids or bot_store.get_bot(explicit_id) is not None:
                msg = f"Bot ID {explicit_id!r} 已存在冲突，请更换 ID 后重试。"
                proposal_store.set_error(proposal_id, msg)
                raise HTTPException(status_code=409, detail=msg)
            seen_ids.add(explicit_id)
        try:
            _validate_proposal_item_channel(it)
        except HTTPException as exc:
            proposal_store.set_error(proposal_id, str(exc.detail))
            raise

    # 2. 原子批量创建；任一项失败立即清理本批新建目录，保证不残留半成品
    created_ids: list[str] = []
    created_bots_meta: list[dict[str, Any]] = []
    dispatched_tasks: list[dict[str, Any]] = []
    item_updates: dict[str, dict[str, Any]] = {}

    try:
        for it in target_items:
            rec = bot_store.create_bot({
                "id": it.get("bot_id"),
                "name": it["bot_name"],
                "role": it.get("role") or "个人助手",
                "theme_color": it.get("theme_color") or "#10B981",
                "is_leader": False,
                "provider": it.get("recommended_provider") or "any",
                "default_model": it.get("recommended_model"),
                "cli_agent": (
                    it.get("recommended_cli_agent")
                    if it.get("recommended_channel") == "local_cli"
                    else None
                ),
                "permission_mode": it.get("permission_mode") or "accept_edits",
                "tagline": it.get("tagline") or "",
                "soul": it.get("soul_draft") or None,
            })
            created_ids.append(rec["id"])
            entry_meta: dict[str, Any] = {
                "bot_id": rec["id"],
                "bot_name": rec["name"],
                "role": rec["role"],
                "theme_color": rec["theme_color"],
                "dispatch_item_id": None,
                "dispatch_session_id": None,
            }
            created_bots_meta.append(entry_meta)
            item_updates[it["item_id"]] = {
                "created_bot_id": rec["id"],
                "dispatch_item_id": None,
                "dispatch_session_id": None,
            }

        if request.auto_dispatch:
            for it, meta in zip(target_items, created_bots_meta):
                task_text = (str(it.get("initial_task") or prop.get("initial_task") or "")).strip()
                if not task_text:
                    continue
                dispatched = _dispatch_task_to_bot(
                    target_bot_id=meta["bot_id"],
                    title=f"首项任务 · {meta['bot_name']}",
                    task=task_text,
                    project_id=prop.get("project_id"),
                    parent_session_id=prop.get("source_session_id"),
                    source_bot_id=prop.get("source_bot_id"),
                    proposal_id=proposal_id,
                    run_in_background=True,
                )
                meta["dispatch_item_id"] = dispatched["item"]["id"]
                meta["dispatch_session_id"] = dispatched["session_id"]
                item_updates[it["item_id"]]["dispatch_item_id"] = dispatched["item"]["id"]
                item_updates[it["item_id"]]["dispatch_session_id"] = dispatched["session_id"]
                dispatched_tasks.append(dispatched)
    except BotAlreadyExistsError as exc:
        for cid in created_ids:
            try:
                bot_store.delete_bot(cid)
            except Exception:
                shutil.rmtree(bot_store.base_dir / cid, ignore_errors=True)
        proposal_store.set_error(proposal_id, str(exc))
        raise HTTPException(status_code=409, detail=str(exc))
    except HTTPException as exc:
        for cid in created_ids:
            try:
                bot_store.delete_bot(cid)
            except Exception:
                shutil.rmtree(bot_store.base_dir / cid, ignore_errors=True)
        proposal_store.set_error(proposal_id, str(exc.detail))
        raise
    except Exception as exc:
        for cid in created_ids:
            try:
                bot_store.delete_bot(cid)
            except Exception:
                shutil.rmtree(bot_store.base_dir / cid, ignore_errors=True)
        err_detail = f"创建助手失败并已清理残留目录：{type(exc).__name__}: {exc}"
        proposal_store.set_error(proposal_id, err_detail)
        raise HTTPException(status_code=500, detail=err_detail)

    updated_prop = proposal_store.mark_created(
        proposal_id,
        created_bots=created_bots_meta,
        item_updates=item_updates,
    )
    linked_inbox_id = prop.get("inbox_item_id")
    if linked_inbox_id:
        inbox_store.resolve_item(
            str(linked_inbox_id),
            option_id="confirm",
            decision="approved",
            reply_text="已确认并创建助手",
            mark_done=True,
        )
    return {
        "proposal": updated_prop,
        "created_bots": created_bots_meta,
        "dispatched_tasks": dispatched_tasks,
    }


@app.post("/api/tasks/dispatch", response_model=TaskDispatchResponse, status_code=201)
def dispatch_task_api(request: TaskDispatchRequest):
    dispatched = _dispatch_task_to_bot(
        target_bot_id=request.target_bot_id,
        title=request.title,
        task=request.task,
        project_id=request.project_id,
        parent_session_id=request.parent_session_id,
        source_bot_id=request.source_bot_id,
        run_in_background=request.run_in_background,
    )
    return {
        "item": dispatched["item"],
        "session_id": dispatched["session_id"],
        "bot_id": dispatched["bot_id"],
        "bot_name": dispatched["bot_name"],
    }


# ---------- 收件箱接口（行动指挥台 + 灵动岛前哨联动） ----------


@app.get("/inbox", response_model=InboxListResponse)
def list_inbox_items(
    status: str | None = None,
    kind: str | None = None,
    project_id: str | None = None,
    parent_session_id: str | None = None,
):
    items, counts = inbox_store.list_items(
        status=status,
        kind=kind,
        project_id=project_id,
        parent_session_id=parent_session_id,
    )
    return {"items": items, "counts": counts}


@app.post("/inbox", response_model=InboxItemRecord, status_code=201)
def create_inbox_item(request: InboxCreateRequest):
    bot_name = request.bot_name or _resolve_bot_name(request.bot_id)
    project_name = request.project_name or _resolve_project_name(request.project_id)
    return inbox_store.create_item(
        kind=request.kind,
        priority=request.priority,
        title=request.title,
        body=request.body,
        bot_id=request.bot_id,
        bot_name=bot_name,
        project_id=request.project_id,
        project_name=project_name,
        session_id=request.session_id,
        group_id=request.group_id,
        parent_session_id=request.parent_session_id,
        options=[opt.model_dump() for opt in request.options],
    )


@app.post("/inbox/mark-all-read")
def mark_all_inbox_read():
    changed = inbox_store.mark_all_read()
    return {"updated": changed}


@app.post("/inbox/{item_id}/resolve", response_model=InboxItemRecord)
def resolve_inbox_item(item_id: str, request: InboxResolveRequest):
    existing = inbox_store.get_item(item_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"收件箱条目 {item_id!r} 不存在")

    decision = request.decision
    if decision is None and request.option_id in ("approved", "rejected"):
        decision = request.option_id  # type: ignore[assignment]

    if existing.get("approval_id"):
        eff_decision: ApprovalDecision = decision or "approved"
        eff_scope: ApprovalScope = (
            "session"
            if (getattr(request, "approval_scope", "once") == "session" or request.option_id == "approved_session")
            else "once"
        )
        eff_reply = request.reply_text
        if not eff_reply.strip() and eff_decision == "approved" and eff_scope == "session":
            eff_reply = "本会话内允许"
        approval_manager.resolve(
            str(existing["approval_id"]),
            eff_decision,
            reason=eff_reply,
            scope=eff_scope,
        )
        updated = inbox_store.resolve_item(
            item_id,
            option_id=request.option_id or ("approved_session" if eff_scope == "session" else eff_decision),
            decision=eff_decision,
            reply_text=eff_reply,
            mark_done=request.mark_done,
        )
    elif existing.get("kind") in ("decision", "action", "task") and request.resume_bot and (existing.get("bot_id") or existing.get("group_id")):
        updated = inbox_store.resolve_item(
            item_id,
            option_id=request.option_id,
            decision=decision,
            reply_text=request.reply_text,
            mark_done=False,
            next_status="in_progress",
        )
        if updated is None:
            raise HTTPException(status_code=404, detail=f"收件箱条目 {item_id!r} 不存在")
        res_info = updated.get("resolution") or {}
        parts = []
        if res_info.get("option_label"):
            parts.append(f"选择「{res_info['option_label']}」")
        if res_info.get("reply_text"):
            parts.append(f"附言：{res_info['reply_text']}")
        owner_reply_summary = "，".join(parts) if parts else "已确认继续"
        _spawn_bot_resume_for_inbox_item(updated, owner_reply_summary)
        return updated
    else:
        updated = inbox_store.resolve_item(
            item_id,
            option_id=request.option_id,
            decision=decision,
            reply_text=request.reply_text,
            mark_done=request.mark_done,
        )

    if updated is None:
        raise HTTPException(status_code=404, detail=f"收件箱条目 {item_id!r} 不存在")
    return updated


@app.patch("/inbox/{item_id}", response_model=InboxItemRecord)
def patch_inbox_item(item_id: str, request: InboxPatchRequest):
    updated = inbox_store.update_status(item_id, request.status)
    if updated is None:
        raise HTTPException(status_code=404, detail=f"收件箱条目 {item_id!r} 不存在")
    sid = updated.get("session_id")
    if sid and updated.get("kind") == "task":
        sessions.set_session_archived(str(sid), request.status == "archived")
    return updated


@app.post("/inbox/{item_id}/unarchive", response_model=InboxItemRecord)
def unarchive_inbox_item(item_id: str):
    updated = inbox_store.unarchive_item(item_id)
    if updated is None:
        raise HTTPException(status_code=404, detail=f"收件箱条目 {item_id!r} 不存在")
    sid = updated.get("session_id")
    if sid and updated.get("kind") == "task":
        sessions.set_session_archived(str(sid), False)
    return updated


@app.post("/inbox/{item_id}/reply", response_model=InboxItemRecord)
def reply_inbox_item_discussion(item_id: str, request: InboxReplyRequest):
    """在收件箱/助手事项讨论区发消息：直接透传进底层子会话并唤醒继续执行。"""
    existing = inbox_store.get_item(item_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"收件箱条目 {item_id!r} 不存在")

    msg = request.message.strip()
    will_resume = bool(request.resume_bot and (existing.get("bot_id") or existing.get("group_id")))
    updated = inbox_store.append_timeline_entry(
        item_id,
        actor="owner",
        actor_name="主人",
        text=msg,
        status_after=("in_progress" if will_resume else None),
        task_phase_label=("已接收补充指示，继续执行" if existing.get("kind") == "task" and will_resume else None),
        failed=(False if existing.get("kind") == "task" and will_resume else None),
    )
    if updated is None:
        raise HTTPException(status_code=404, detail=f"收件箱条目 {item_id!r} 不存在")

    sid = updated.get("session_id")
    if will_resume:
        _spawn_bot_resume_for_inbox_item(updated, msg, raw_passthrough=True)
    elif sid:
        try:
            child_bot = sessions.get_session(
                str(sid),
                bot_id=updated.get("bot_id"),
                project_id=updated.get("project_id"),
            )
            child_bot.memory.add_user(msg)
        except Exception:
            pass
    return updated


@app.delete("/inbox/{item_id}")
def delete_inbox_item(item_id: str):
    deleted = inbox_store.delete_item(item_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"收件箱条目 {item_id!r} 不存在")
    return {"deleted": True, "item_id": item_id}


# ---------- 流式对话（SSE） ----------
# 为什么用 SSE 而不是 WebSocket？
#   这里只有"服务端单向往客户端推"，SSE 就是一条普通 HTTP 长响应，
#   用 fetch 读取流即可，不需要握手、心跳、重连协议；失败也能用普通 HTTP 状态码表达。

def _sse(event: dict) -> str:
    """把一个事件字典编码成一帧 SSE。

    SSE 的格式是：event: <类型>\n data: <一行 JSON>\n\n（空行代表一帧结束）。
    数据里如果出现换行会把帧切坏，所以统一用 JSON（json.dumps 默认会转义换行）。
    """
    import json

    event_type = event.get("type", "message")
    return f"event: {event_type}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n"


_STREAM_END = object()


def _next_event(stream):
    """在线程里取下一个 Agent 事件；StopIteration 不能跨线程传播，用哨兵代替。"""
    try:
        return next(stream)
    except StopIteration:
        return _STREAM_END


def chat_stream(request: ChatRequest):
    """流式聊天：同一套 ChatRequest，事件流回传 status / delta / trace / done / error。

    与非流式的区别只有"怎么交付"：
      · 文本增量到达就发，用户能先看到开头；
      · 工具轨迹边执行边发，不用等整轮结束；
      · 带 bot_id 的请求额外下发 status 状态机（thinking / responding / tool_running），
        供前端灵动岛显示当前阶段；
      · 只有完整成功才写会话记忆（见 skybot.stream_chat），失败残片不进历史。
    """
    from app.settings_usage import record_done

    skybot = sessions.get_session(
        request.session_id,
        bot_id=request.bot_id,
        project_id=request.project_id,
    )
    wt_path, wt_branch = _prepare_session_worktree(request)
    effective_prompt = _attach_skill_prompt(
        _attach_goal_space_prompt(
            _resolve_system_prompt(request),
            request.session_id,
        ),
        request.question,
        project_id=request.project_id,
    )
    explicit_override = request.system_prompt is not None and bool(request.system_prompt.strip())
    eff_ws_mode = _resolve_workspace_mode(request)
    effective_context = _merge_project_context(
        request.project_id,
        request.user_context,
        worktree_path=wt_path,
        worktree_branch=wt_branch,
    )
    workspace_root = _resolve_workspace_root(request, wt_path=wt_path, workspace_mode=eff_ws_mode)
    permission_mode = _resolve_permission_mode(request, workspace_mode=eff_ws_mode)
    pre_turn_commit = get_head_commit(workspace_root) if workspace_root else None
    turn_config = _build_turn_config(request)

    # 若该 Bot 绑定了本地 CLI 代理（如 codex / claude / gemini / opencode），
    # 直接走本地官方 CLI 订阅登录态；当携带 L3 会话级 channel_override 时严格执行互不自动回落铁律。
    bot_rec = None
    cli_agent_id: str | None = None
    bot_default_model: str | None = None
    if request.bot_id:
        try:
            bot_rec = (
                bot_store.resolve_bot(request.bot_id, project_id=request.project_id)
                if callable(getattr(bot_store, "resolve_bot", None))
                else bot_store.get_bot(request.bot_id)
            )
            if bot_rec and bot_rec.get("cli_agent"):
                cli_agent_id = str(bot_rec["cli_agent"]).strip() or None
                bot_default_model = bot_rec.get("default_model")
        except Exception:
            cli_agent_id = None

    channel_override = getattr(request, "channel_override", None)
    reasoning_effort = getattr(request, "reasoning_effort", None)
    had_cli_binding = bool(cli_agent_id)
    original_cli_agent = cli_agent_id

    if channel_override == "local_cli":
        cli_override = (getattr(request, "cli_agent_override", None) or "").strip() or None
        cli_agent_id = cli_override or cli_agent_id or resolve_effective_default_agent()
        if not cli_agent_id:
            session_queue.pause(request.session_id, reason="通道校验失败，已暂停后续排队指令")
            raise HTTPException(
                status_code=400,
                detail="当前会话已指定「本机订阅账号」通道，但未检测到可用 CLI 代理。按防误扣费铁律不会自动回落到 API Key，请安装/开启本地 CLI 或手动切回 API 通道。",
            )
        if cli_agent_id != original_cli_agent:
            bot_default_model = None
    elif channel_override == "api":
        cli_agent_id = None

    if cli_agent_id:
        cli_prompt = _attach_proactive_guide(
            effective_prompt,
            is_cli=True,
            explicit_override=explicit_override,
            bot_id=request.bot_id,
        )
        if getattr(request, "is_steer", False):
            cli_prompt = (
                f"{cli_prompt}\n\n[中途引导指令] 本条消息是用户发出的引导 (Steer)，"
                "请在承接上文的基础上优先按该指示调整或补充执行。"
            )
        cli_turn_meta: dict[str, Any] = {
            "cleaned_answer": None,
            "created": [],
            "proposals": [],
            "dispatches": [],
        }

        def _save_cli_turn(ans: str) -> None:
            cleaned_ans = _process_cli_orchestration_blocks(
                ans,
                bot_id=request.bot_id,
                session_id=request.session_id,
                project_id=request.project_id,
                meta=cli_turn_meta,
            )
            cli_turn_meta["cleaned_answer"] = cleaned_ans
            skybot.memory.add_user(
                request.question,
                is_steer=getattr(request, "is_steer", False),
                git_commit=pre_turn_commit,
                turn_config=turn_config,
            )
            skybot.memory.add_assistant(cleaned_ans)

        effective_cli_model = request.model_id or bot_default_model
        cli_started = time.perf_counter()
        cli_mon_run_id = uuid.uuid4().hex[:12]
        cli_mon_proj = request.project_id if eff_ws_mode == "studio" and request.project_id else None
        if cli_mon_proj:
            try:
                project_monitor_store.record_run_start(
                    cli_mon_proj,
                    run_id=cli_mon_run_id,
                    title=request.question[:72],
                    kind="chat",
                    bot_id=request.bot_id,
                    session_id=request.session_id,
                )
                project_monitor_store.upsert_dispatch(
                    cli_mon_proj,
                    run_id=cli_mon_run_id,
                    dispatch_id=f"{cli_mon_run_id}-cli",
                    bot_id=request.bot_id,
                    bot_name=bot_rec.get("name") if bot_rec else request.bot_id,
                    title=request.question[:72],
                    status="in-progress",
                )
            except Exception:
                pass

        async def cli_events():
            cli_mon_closed = False
            stream = stream_local_cli_chat(
                agent_id=cli_agent_id,
                question=request.question,
                history=skybot.memory.get_messages(),
                system_prompt=cli_prompt,
                user_context=effective_context,
                bot_id=request.bot_id,
                workspace_root=workspace_root,
                permission_mode=permission_mode,
                model_id=effective_cli_model,
                approval_manager=approval_manager,
                session_id=request.session_id,
                project_id=request.project_id,
                reasoning_effort=reasoning_effort,
                workspace_mode=eff_ws_mode,
                on_complete=_save_cli_turn,
            )
            try:
                while True:
                    event = await run_in_threadpool(_next_event, stream)
                    if event is _STREAM_END:
                        break
                    if event.get("type") == "done":
                        if cli_turn_meta["cleaned_answer"] is not None:
                            event = {**event, "answer": cli_turn_meta["cleaned_answer"]}
                        else:
                            cleaned_ans = _process_cli_orchestration_blocks(
                                str(event.get("answer") or ""),
                                bot_id=request.bot_id,
                                session_id=request.session_id,
                                project_id=request.project_id,
                                meta=cli_turn_meta,
                            )
                            event = {**event, "answer": cleaned_ans}
                        if cli_mon_proj:
                            cli_mon_closed = True
                            fin_st = "needs-you" if cli_turn_meta["created"] else "done"
                            try:
                                project_monitor_store.upsert_dispatch(
                                    cli_mon_proj,
                                    run_id=cli_mon_run_id,
                                    dispatch_id=f"{cli_mon_run_id}-cli",
                                    bot_id=request.bot_id,
                                    bot_name=bot_rec.get("name") if bot_rec else request.bot_id,
                                    title=request.question[:72],
                                    status=fin_st,
                                )
                                project_monitor_store.record_run_finish(cli_mon_proj, run_id=cli_mon_run_id, status=fin_st)
                            except Exception:
                                pass
                        for rec in cli_turn_meta["created"]:
                            yield _sse({
                                "type": "inbox_created",
                                "item_id": rec["id"],
                                "kind": rec["kind"],
                                "title": rec["title"],
                                "bot_id": request.bot_id,
                            }).encode("utf-8")
                        for prop in cli_turn_meta["proposals"]:
                            yield _sse({
                                "type": "bot_proposal",
                                "proposal": prop,
                                "bot_id": request.bot_id,
                            }).encode("utf-8")
                        for disp in cli_turn_meta["dispatches"]:
                            yield _sse({
                                "type": "task_dispatched",
                                "item_id": disp["item"]["id"],
                                "session_id": disp["session_id"],
                                "parent_session_id": disp.get("parent_session_id"),
                                "bot_id": disp["bot_id"],
                                "bot_name": disp["bot_name"],
                                "title": disp["title"],
                                "status": disp["status"],
                            }).encode("utf-8")
                    if event.get("type") == "error":
                        session_queue.pause(
                            request.session_id,
                            reason="上一轮执行出错，已自动暂停后续排队指令以防误消耗额度",
                        )
                        if cli_mon_proj:
                            cli_mon_closed = True
                            try:
                                project_monitor_store.upsert_dispatch(
                                    cli_mon_proj,
                                    run_id=cli_mon_run_id,
                                    dispatch_id=f"{cli_mon_run_id}-cli",
                                    bot_id=request.bot_id,
                                    title=request.question[:72],
                                    status="canceled",
                                    detail=str(event.get("message") or "")[:160],
                                )
                                project_monitor_store.record_run_finish(cli_mon_proj, run_id=cli_mon_run_id, status="canceled")
                            except Exception:
                                pass
                    if event.get("type") in ("done", "error"):
                        _record_stream_inbox_event(
                            event,
                            started_at=cli_started,
                            bot_id=request.bot_id,
                            session_id=request.session_id,
                            project_id=request.project_id,
                            suppress_result=bool(
                                cli_turn_meta["created"]
                                or cli_turn_meta["proposals"]
                                or cli_turn_meta["dispatches"]
                            ),
                        )
                    if event.get("type") == "done":
                        await run_in_threadpool(record_done, event, request.bot_id, effective_cli_model)
                    yield _sse(event).encode("utf-8")
            finally:
                if cli_mon_proj and not cli_mon_closed:
                    try:
                        project_monitor_store.record_run_finish(cli_mon_proj, run_id=cli_mon_run_id, status="canceled")
                    except Exception:
                        pass
                close = getattr(stream, "close", None)
                if callable(close):
                    close()

        return StreamingResponse(
            cli_events(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
            },
        )

    # 同样在建流之前校验模型：非法 ID / 厂商不匹配直接 400 JSON，而不是流里发一个 error 事件
    profile = _resolve_profile(
        request.model_id,
        bot_id=request.bot_id,
        project_id=request.project_id,
        ignore_bot_default_model=(channel_override == "api" and had_cli_binding),
    )
    if channel_override == "api":
        if not (profile.api_key or "").strip() or not (profile.base_url or "").strip():
            # 若未显式指定 model_id 且 default 档无密钥，尝试选用首个已配置有效的 API 档案（如 Vault）
            if not (request.model_id and str(request.model_id).strip()):
                locked_prov = (
                    str(bot_rec.get("provider"))
                    if bot_rec and bot_rec.get("provider") not in (None, "", "any")
                    else None
                )
                fallback_profile = next(
                    (
                        cand
                        for cand in models.registry().values()
                        if (cand.api_key or "").strip()
                        and (cand.base_url or "").strip()
                        and (not locked_prov or cand.provider == locked_prov)
                    ),
                    None,
                )
                if fallback_profile is not None:
                    profile = fallback_profile
        if not (profile.api_key or "").strip() or not (profile.base_url or "").strip():
            session_queue.pause(request.session_id, reason="通道校验失败，已暂停后续排队指令")
            raise HTTPException(
                status_code=400,
                detail="当前会话已指定「API Key 按量通道」，但服务端尚未配置可用 API 密钥。按防误扣费铁律不会自动回落到本机订阅，请前往「设置 › 保险库」添加密钥或手动切回本机订阅。",
            )

    chat_started = time.perf_counter()
    api_mon_run_id = uuid.uuid4().hex[:12]
    api_mon_proj = request.project_id if eff_ws_mode == "studio" and request.project_id else None
    if api_mon_proj:
        try:
            project_monitor_store.record_run_start(
                api_mon_proj,
                run_id=api_mon_run_id,
                title=request.question[:72],
                kind="chat",
                bot_id=request.bot_id,
                session_id=request.session_id,
            )
            project_monitor_store.upsert_dispatch(
                api_mon_proj,
                run_id=api_mon_run_id,
                dispatch_id=f"{api_mon_run_id}-api",
                bot_id=request.bot_id,
                bot_name=bot_rec.get("name") if bot_rec else request.bot_id,
                title=request.question[:72],
                status="in-progress",
            )
        except Exception:
            pass
    api_prompt = _attach_proactive_guide(
        effective_prompt,
        is_cli=False,
        explicit_override=explicit_override,
        bot_id=request.bot_id,
    )
    created_items_out: list[dict] = []
    created_proposals_out: list[dict] = []
    created_dispatches_out: list[dict] = []
    if request.bot_id:
        turn_tools, turn_executor = _make_ask_owner_turn_tool(
            bot_id=request.bot_id,
            session_id=request.session_id,
            project_id=request.project_id,
            created_items_out=created_items_out,
            created_proposals_out=created_proposals_out,
            created_dispatches_out=created_dispatches_out,
            enable_orchestration_tools=True,
        )
    else:
        turn_tools, turn_executor = None, None

    async def events():
        api_mon_closed = False
        # 每取一个事件就交给线程池执行，避免同步生成器卡住事件循环；
        # finally 里显式关闭 Agent 生成器：HTTP 客户端断开时把 GeneratorExit
        # 一路传给 Provider，再关闭上游模型流，不让请求在后台白跑。
        stream = skybot.stream_chat(
            question=request.question,
            user_context=effective_context,
            profile=profile,
            # P1：优先使用显式 system_prompt，否则自动注入 data/bots/{bot_id}/SOUL.md + MEMORY.md
            system_prompt=api_prompt,
            bot_id=request.bot_id,
            workspace_root=workspace_root,
            permission_mode=permission_mode,
            approval_manager=approval_manager,
            session_id=request.session_id,
            project_id=request.project_id,
            turn_tools=turn_tools,
            turn_tool_executor=turn_executor,
            reasoning_effort=reasoning_effort,
            is_steer=getattr(request, "is_steer", False),
            steer_consumer=(lambda sid=request.session_id: session_queue.consume_pending_steers(sid)),
            user_git_commit=pre_turn_commit,
            turn_config=turn_config,
            workspace_mode=eff_ws_mode,
        )
        emitted_inbox_idx = 0
        emitted_prop_idx = 0
        emitted_disp_idx = 0
        try:
            while True:
                event = await run_in_threadpool(_next_event, stream)
                while emitted_inbox_idx < len(created_items_out):
                    rec = created_items_out[emitted_inbox_idx]
                    emitted_inbox_idx += 1
                    yield _sse({
                        "type": "inbox_created",
                        "item_id": rec["id"],
                        "kind": rec["kind"],
                        "title": rec["title"],
                        "bot_id": request.bot_id,
                    }).encode("utf-8")
                while emitted_prop_idx < len(created_proposals_out):
                    prop = created_proposals_out[emitted_prop_idx]
                    emitted_prop_idx += 1
                    yield _sse({
                        "type": "bot_proposal",
                        "proposal": prop,
                        "bot_id": request.bot_id,
                    }).encode("utf-8")
                while emitted_disp_idx < len(created_dispatches_out):
                    disp = created_dispatches_out[emitted_disp_idx]
                    emitted_disp_idx += 1
                    yield _sse({
                        "type": "task_dispatched",
                        "item_id": disp["item"]["id"],
                        "session_id": disp["session_id"],
                        "parent_session_id": disp.get("parent_session_id"),
                        "bot_id": disp["bot_id"],
                        "bot_name": disp["bot_name"],
                        "title": disp["title"],
                        "status": disp["status"],
                    }).encode("utf-8")
                if event is _STREAM_END:
                    break
                if event.get("type") == "error":
                    session_queue.pause(
                        request.session_id,
                        reason="上一轮执行出错，已自动暂停后续排队指令以防误消耗额度",
                    )
                if event.get("type") in ("done", "error"):
                    if api_mon_proj:
                        api_mon_closed = True
                        fin_st = (
                            "canceled"
                            if event.get("type") == "error"
                            else ("needs-you" if created_items_out else "done")
                        )
                        try:
                            project_monitor_store.upsert_dispatch(
                                api_mon_proj,
                                run_id=api_mon_run_id,
                                dispatch_id=f"{api_mon_run_id}-api",
                                bot_id=request.bot_id,
                                bot_name=bot_rec.get("name") if bot_rec else request.bot_id,
                                title=request.question[:72],
                                status=fin_st,
                            )
                            project_monitor_store.record_run_finish(api_mon_proj, run_id=api_mon_run_id, status=fin_st)
                        except Exception:
                            pass
                    _record_stream_inbox_event(
                        event,
                        started_at=chat_started,
                        bot_id=request.bot_id,
                        session_id=request.session_id,
                        project_id=request.project_id,
                        suppress_result=bool(
                            created_items_out or created_proposals_out or created_dispatches_out
                        ),
                    )
                # yield 字节而不是 str：Starlette 用 latin-1 编码 str，
                # 中文会乱码，所以统一由 json.dumps(ensure_ascii=False) + 这里的编码处理。
                if event.get("type") == "done":
                    await run_in_threadpool(record_done, event, request.bot_id, getattr(profile, "id", None))
                yield _sse(event).encode("utf-8")
        finally:
            if api_mon_proj and not api_mon_closed:
                try:
                    project_monitor_store.record_run_finish(api_mon_proj, run_id=api_mon_run_id, status="canceled")
                except Exception:
                    pass
            close = getattr(stream, "close", None)
            if callable(close):
                close()

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={
            # 不要缓存：流式内容每次都不一样
            "Cache-Control": "no-cache",
            # 关掉 nginx 之类的代理缓冲，否则事件会被攒着一起发
            "X-Accel-Buffering": "no",
        },
    )


from app.stream_context import install_stream
from app.settings_router import router as p1_router
from app.workstation import Runtime

app.state.workstation = lambda: Runtime(
    sessions.store, inbox_store, goal_store, bot_store.list_all_bots,
    _dispatch_task_to_bot, resolve_inbox_item,
)

install_stream(app, app.post("/chat/stream"), sessions, chat_stream, _sse)
app.include_router(p1_router)

# ---------- 最小 Web UI ----------
# 只挂在 /ui 下，和 /chat 同源：页面里的 fetch("/chat") 不需要处理跨域，
# 也不需要任何代理配置。

# Vite 构建产物在 app/web/dist/；静态资源（JS/CSS/assets）挂在 /ui/static
DIST_DIR = WEB_DIR / "dist"
_USE_DIST = DIST_DIR.is_dir()

if _USE_DIST:
    # 新 React 栈：挂 dist 目录，SPA 兜底用 /ui 路由返回 index.html
    app.mount("/ui/static", StaticFiles(directory=DIST_DIR), name="ui-static")
else:
    # 降级：旧原生文件（dist 不存在时）
    app.mount("/ui/static", StaticFiles(directory=WEB_DIR), name="ui-static")


def _ui_page() -> FileResponse:
    if _USE_DIST:
        return FileResponse(DIST_DIR / "index.html", media_type="text/html; charset=utf-8")
    return FileResponse(WEB_DIR / "index.html", media_type="text/html; charset=utf-8")


@app.get("/ui", include_in_schema=False)
def ui() -> FileResponse:
    return _ui_page()


@app.get("/ui/", include_in_schema=False)
def ui_with_slash() -> FileResponse:
    return _ui_page()


# SPA 兜底：/ui/* 路径（前端路由）都返回 index.html
@app.get("/ui/{full_path:path}", include_in_schema=False)
def ui_spa(full_path: str) -> FileResponse:
    return _ui_page()


# 直接运行本文件时，从这里启动服务
# 注意：开 reload 时必须传 "模块:app" 字符串，而不是已建好的 app 对象
if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)
