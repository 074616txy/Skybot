# app/orchestration/group_runner.py
# =====================================================
# 多 Bot 群聊编排引擎（对齐 Orca 编排内核 + Skybot 项目空间管辖模型）：
#
# 核心机制：
#   1. @路由：按出现顺序解析消息中的 @Bot名 / @bot_id；未 @ 时优先交给 Leader，其次首位成员。
#   2. 双引擎驱动：群内成员既支持 API 模型（Skybot.stream_chat），也支持本地 CLI（agy/codex/claude/gemini/opencode）。
#   3. 项目空间共享工作目录：优先使用群聊所属项目空间的 workspace_path，透传 permission_mode 与 approval_manager。
#   4. 接力与主动协作：
#      - API Bot：原生工具 `local_handoff` + `local_ask_owner`；
#      - CLI Bot：文本协议块 `[SKYBOT_HANDOFF]` + `[SKYBOT_ASK_OWNER]`；
#   5. 防死循环硬红线：禁止自己转给自己、禁止转给群外 Bot，单次用户触发最多 3 跳接力。
# =====================================================

from __future__ import annotations

import json
import logging
import re
import uuid
from datetime import datetime
from typing import Any, Callable, Iterator

from pydantic import BaseModel, ConfigDict, Field, StrictStr

from app.agents.local_cli import stream_local_cli_chat
from app.agents.skybot import Skybot
from app.bots.store import BotStore
from app.core import models
from app.groups.store import GroupStore
from app.memory.session_memory import SessionMemory
from app.projects.monitor import project_monitor_store
from app.tools.owner_ask import (
    ASK_OWNER_TOOL_DEFINITION,
    ASK_OWNER_TOOL_NAME,
    AskOwnerArgs,
    PROACTIVE_OWNER_GUIDE_API,
    PROACTIVE_OWNER_GUIDE_CLI,
    extract_cli_ask_owner_blocks,
)
from app.tools.validation import ToolOutcome, run_with_validation

logger = logging.getLogger(__name__)

# 防死循环硬上限：单次用户提问最多允许 3 次交接接力
MAX_HANDOFF_DEPTH = 3
HANDOFF_TOOL_NAME = "local_handoff"

_CLI_HANDOFF_RE = re.compile(
    r"\[SKYBOT_HANDOFF\]\s*(.*?)\s*\[/SKYBOT_HANDOFF\]",
    re.DOTALL | re.IGNORECASE,
)


class HandoffArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    to_bot: StrictStr = Field(..., min_length=1, description="目标 Bot 的 id 或名称（必须在当前群内且不能是自己）")
    task: StrictStr = Field(..., min_length=1, description="移交给下一个 Bot 的明确任务内容")
    reason: StrictStr = Field(default="", description="移交原因（可选，简短说明）")


HANDOFF_TOOL_DEFINITION: dict[str, Any] = {
    "type": "function",
    "function": {
        "name": HANDOFF_TOOL_NAME,
        "description": (
            "将当前任务或下一步工作移交给群聊中的另一位 Bot 成员继续完成。"
            "仅当问题需要其他成员协助或用户要求多 Bot 接力时调用，切勿移交给自己。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "to_bot": {
                    "type": "string",
                    "description": "目标 Bot 的 id 或显示名（必须是当前群内其他成员）",
                },
                "task": {
                    "type": "string",
                    "description": "交接给目标 Bot 的具体任务说明",
                },
                "reason": {
                    "type": "string",
                    "description": "移交原因（简短一句话）",
                },
            },
            "required": ["to_bot", "task"],
            "additionalProperties": False,
        },
    },
}


def _now_hm() -> str:
    return datetime.now().strftime("%H:%M")


def resolve_group_members(group: dict[str, Any], all_bots: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """计算当前群聊里可用的成员列表（仅包含 enabled=True 的 Bot）。"""
    enabled = [b for b in all_bots if b.get("enabled", True)]
    member_ids = group.get("member_ids") or []
    if not member_ids:
        return enabled
    by_id = {b["id"]: b for b in enabled}
    return [by_id[mid] for mid in member_ids if mid in by_id]


def resolve_group_leader(
    members: list[dict[str, Any]],
    leader_id: str | None = None,
) -> dict[str, Any] | None:
    """解析当前群聊的有效群主（Leader）：群级 leader_id > Bot 全局 is_leader > 首位成员。"""
    if not members:
        return None
    if leader_id:
        for bot in members:
            if bot["id"] == leader_id:
                return bot
    for bot in members:
        if bot.get("is_leader"):
            return bot
    return members[0]


def resolve_initial_targets(
    question: str,
    members: list[dict[str, Any]],
    leader_id: str | None = None,
) -> list[dict[str, Any]]:
    """解析用户消息里的 @路由；未匹配任何 @ 时由群主（Leader）最先回应，其余群成员依次跟进。"""
    if not members:
        return []

    # 构造所有候选别名（id 与 name），按长度降序，避免 @bot 抢先匹配 @bot-2
    alias_pairs: list[tuple[str, dict[str, Any]]] = []
    for bot in members:
        for alias in (bot["id"], bot["name"]):
            clean = str(alias or "").strip()
            if clean:
                alias_pairs.append((clean, bot))
    alias_pairs.sort(key=lambda pair: len(pair[0]), reverse=True)

    # 记录每个 Bot 首次被 @ 到的位置，保持用户书写顺序
    first_pos: dict[str, tuple[int, dict[str, Any]]] = {}
    for alias, bot in alias_pairs:
        # @ 后紧跟别名，且后面不能紧跟字母/数字/下划线/短横线（防止 @bot 误命中 @bot2）
        pattern = re.compile(r"@" + re.escape(alias) + r"(?![A-Za-z0-9_-])", re.IGNORECASE)
        match = pattern.search(question)
        if match:
            pos = match.start()
            prev = first_pos.get(bot["id"])
            if prev is None or pos < prev[0]:
                first_pos[bot["id"]] = (pos, bot)

    if first_pos:
        return [bot for _, bot in sorted(first_pos.values(), key=lambda x: x[0])]

    # 无人被 @：群主（Leader）最先回答，其余成员按顺序依次回应
    leader = resolve_group_leader(members, leader_id=leader_id)
    if leader is None:
        return list(members)
    return [leader] + [m for m in members if m["id"] != leader["id"]]


def _find_member(ref: str, members: list[dict[str, Any]]) -> dict[str, Any] | None:
    clean = ref.strip().lstrip("@")
    lowered = clean.lower()
    for bot in members:
        if bot["id"].lower() == lowered or bot["name"].lower() == lowered:
            return bot
    return None


def extract_cli_handoff_blocks(text: str) -> tuple[str, list[dict[str, Any]]]:
    """从本地 CLI 文本回复中提取 [SKYBOT_HANDOFF]...[/SKYBOT_HANDOFF] 协议块。"""
    if not text or "[SKYBOT_HANDOFF]" not in text.upper():
        return text, []

    parsed: list[dict[str, Any]] = []

    def _replace(match: re.Match[str]) -> str:
        raw_inner = match.group(1).strip()
        if raw_inner.startswith("```"):
            lines = raw_inner.splitlines()
            if len(lines) >= 2 and lines[0].startswith("```"):
                lines = lines[1:]
                if lines and lines[-1].strip().startswith("```"):
                    lines = lines[:-1]
                raw_inner = "\n".join(lines).strip()
        try:
            payload = json.loads(raw_inner)
            validated = HandoffArgs(**payload)
        except Exception:
            return match.group(0)
        parsed.append(validated.model_dump())
        return ""

    cleaned = _CLI_HANDOFF_RE.sub(_replace, text).strip()
    if parsed and not cleaned:
        cleaned = f"已安排把下一步任务移交给 {parsed[-1]['to_bot']}。"
    return cleaned, parsed


def _resolve_turn_permission_mode(cur_bot: dict[str, Any], request_mode: str | None) -> str:
    """群聊单回合权限解析：请求显式档位 > Bot 默认档位 > accept_edits。"""
    if request_mode and request_mode != "same_as_chat":
        return str(request_mode)
    bot_perm = cur_bot.get("permission_mode")
    if bot_perm and bot_perm != "same_as_chat":
        return str(bot_perm)
    return "accept_edits"


def _resolve_turn_workspace_root(cur_bot: dict[str, Any], project_workspace_root: str | None) -> str | None:
    """群聊单回合工作目录解析：优先使用群聊所属项目空间的 workspace_path（由项目管理 Bot），其次 Bot write_scope。"""
    if project_workspace_root and str(project_workspace_root).strip():
        return str(project_workspace_root).strip()
    scope = cur_bot.get("write_scope")
    if scope and str(scope).strip():
        return str(scope).strip()
    return None


def _build_group_system_prompt(
    bot: dict[str, Any],
    base_prompt: str | None,
    group: dict[str, Any],
    members: list[dict[str, Any]],
    *,
    leader: dict[str, Any] | None = None,
    can_handoff: bool,
    is_cli: bool = False,
    enable_ask_owner: bool = False,
    project_name: str | None = None,
    workspace_root: str | None = None,
) -> str:
    leader_id = leader["id"] if leader else None
    is_self_leader = leader_id == bot["id"]
    others = [m for m in members if m["id"] != bot["id"]]
    teammates_text = (
        "\n".join(
            f"- {m['name']}（id: {m['id']}，角色：{m.get('role', '个人助手')}"
            + ("，★ 本群群主/Leader" if m["id"] == leader_id else "")
            + "）"
            for m in others
        )
        if others
        else "（当前群内暂无其他成员）"
    )
    parts: list[str] = []
    if base_prompt:
        parts.append(base_prompt)
    else:
        parts.append(f"# {bot['name']}\n你是 {bot['name']}（角色：{bot.get('role', '个人助手')}）。")

    group_section = [
        f"## 群聊协作上下文（群名：{group['name']}）",
        f"你当前在多 Bot 项目群聊中发言，你的身份是 **{bot['name']}**（id: `{bot['id']}`）。",
    ]
    if is_self_leader:
        group_section.append(
            "你在本群的职位是：**群主（Leader）**。当主人未 @ 指定具体成员发言时，由你最先代表团队回应；"
            "如果主人询问“群主是谁”或群内分工，请直接明确回答你就是本群群主并询问主人有什么安排，无需调用工具查本地资料库。"
        )
    elif leader is not None:
        group_section.append(
            f"本群的群主（Leader）是 **{leader['name']}**（id: `{leader['id']}`），你是群成员。"
            f"如果主人询问“群主是谁”，请直接回答本群群主是 {leader['name']}，无需调用工具查本地资料库。"
        )
    if project_name or workspace_root:
        proj_line = f"所属项目空间：{project_name or group.get('project_id') or '默认项目'}"
        if workspace_root:
            proj_line += f"（共享工作目录：`{workspace_root}`）"
        group_section.append(proj_line)
    group_section.extend(
        [
            f"群内其他成员：\n{teammates_text}",
            "历史消息中带有 `[成员名]` 前缀的是其他成员之前的发言。如果前面群主或队友已经回答了核心内容，请结合你的角色简短补充或配合表态，不要机械重复废话。",
        ]
    )
    if can_handoff and others:
        if is_cli:
            group_section.append(
                "如确实需要把下一步任务移交给群内某位成员继续，请在回复末尾单独附加固定格式指令：\n"
                "[SKYBOT_HANDOFF]{\"to_bot\":\"目标成员id或名称\",\"task\":\"交接的具体任务\",\"reason\":\"简短原因\"}[/SKYBOT_HANDOFF]\n"
                "若你自己能直接完成，直接回答即可，不要无故移交。"
            )
        else:
            group_section.append(
                f"如确实需要把任务交给群内某位成员继续，可调用 `{HANDOFF_TOOL_NAME}` 工具（传入目标 `to_bot`、`task` 和简短 `reason`）；"
                "若你自己能直接完成，直接回答即可，不要无故移交。"
            )
    parts.append("\n".join(group_section))

    if enable_ask_owner:
        parts.append(PROACTIVE_OWNER_GUIDE_CLI if is_cli else PROACTIVE_OWNER_GUIDE_API)

    return "\n\n".join(parts)


def _history_to_memory_messages(
    history_records: list[dict[str, Any]],
    name_by_id: dict[str, str],
    limit: int = 12,
) -> list[dict[str, str]]:
    """把群聊磁盘历史转为 SessionMemory 可消费的 user/assistant 序列。"""
    converted: list[dict[str, str]] = []
    for rec in history_records[-limit:]:
        kind = rec.get("kind")
        if kind == "user":
            text = str(rec.get("text") or "").strip()
            if text:
                converted.append({"role": "user", "content": text})
        elif kind == "bot":
            text = str(rec.get("text") or "").strip()
            bid = str(rec.get("bot_id") or "")
            label = name_by_id.get(bid, bid or "助手")
            if text:
                converted.append({"role": "assistant", "content": f"[{label}] {text}"})
        elif kind == "handoff":
            src = name_by_id.get(str(rec.get("from_bot") or ""), str(rec.get("from_bot") or ""))
            dst = name_by_id.get(str(rec.get("to_bot") or ""), str(rec.get("to_bot") or ""))
            task = str(rec.get("task") or "")
            if src and dst and task:
                converted.append({"role": "assistant", "content": f"[{src} → {dst} 交接任务] {task}"})
    return converted


def stream_group_chat(
    *,
    group_id: str,
    question: str,
    bot_store: BotStore,
    group_store: GroupStore,
    model_id: str | None = None,
    user_context: dict | None = None,
    workspace_root: str | None = None,
    permission_mode: str | None = None,
    approval_manager: Any = None,
    project_id: str | None = None,
    ask_owner_callback: Callable[..., dict[str, Any]] | None = None,
    active_inbox_item_id: str | None = None,
) -> Iterator[dict[str, Any]]:
    """执行一次多 Bot 群聊流式编排，按顺序 yield SSE 事件字典。"""
    run_id = uuid.uuid4().hex[:12]
    group = group_store.get_group(group_id)
    if group is None:
        yield {
            "type": "error",
            "message": f"群聊 {group_id!r} 不存在。",
            "code": "group_not_found",
            "retryable": False,
            "run_id": run_id,
        }
        return

    eff_project_id = project_id or group.get("project_id")
    project_bots = (
        bot_store.list_bots(scope="project", project_id=str(eff_project_id))
        if eff_project_id
        else []
    )
    personal_bots = bot_store.list_bots(scope="personal")
    merged_by_id: dict[str, dict[str, Any]] = {b["id"]: b for b in personal_bots}
    for pb in project_bots:
        merged_by_id[pb["id"]] = pb
    all_bots = sorted(merged_by_id.values(), key=lambda b: (not b.get("is_leader"), b.get("created_at", ""), b["id"]))
    members = resolve_group_members(group, all_bots)
    if not members:
        yield {
            "type": "error",
            "message": "当前群聊没有已启用的 Bot 成员，请先创建或启用至少一个 Bot。",
            "code": "no_group_members",
            "retryable": False,
            "run_id": run_id,
        }
        return

    project_name = (
        str(user_context.get("project_name") or "").strip() or None
        if isinstance(user_context, dict)
        else None
    )
    group_session_id = f"group-{group_id}"

    name_by_id = {b["id"]: b["name"] for b in all_bots}
    group_leader = resolve_group_leader(members, leader_id=group.get("leader_id"))
    initial_targets = resolve_initial_targets(question, members, leader_id=group.get("leader_id"))

    # 先把用户发言持久化进群聊记录，避免刷新丢失提问
    user_record = {
        "id": uuid.uuid4().hex[:10],
        "kind": "user",
        "text": question,
        "time": _now_hm(),
    }
    group_history = list(group.get("messages") or [])
    group_store.append_messages(group_id, [user_record])

    # 队列项：(bot_dict, prompt_for_this_bot)
    queue: list[tuple[dict[str, Any], str]] = [(bot, question) for bot in initial_targets]
    # 已纳入历史供后续同轮 Bot 看到的记录（初始为既有历史，不含本次 user_record，因为 user_record 会作为 question 传入）
    rolling_history: list[dict[str, Any]] = list(group_history)
    user_added_to_rolling = False

    turns_completed = 0
    handoffs_used = 0
    active_stream = None
    dispatch_id_by_bot: dict[str, str] = {}
    pending_deps_by_bot: dict[str, list[str]] = {}
    had_needs_you = False
    had_fatal_error = False

    if eff_project_id:
        try:
            project_monitor_store.record_run_start(
                str(eff_project_id),
                run_id=run_id,
                title=f"群聊 {group.get('name') or group_id} · {question[:48]}",
                kind="group",
                bot_id=group_leader["id"] if group_leader else None,
                session_id=group_session_id,
                group_id=group_id,
            )
        except Exception:
            pass

    try:
        while queue:
            cur_bot, turn_question = queue.pop(0)
            bot_id = cur_bot["id"]
            turn_id = uuid.uuid4().hex[:8]
            dispatch_id = f"{run_id}-{turn_id}"
            dispatch_id_by_bot[bot_id] = dispatch_id
            if eff_project_id:
                try:
                    project_monitor_store.upsert_dispatch(
                        str(eff_project_id),
                        run_id=run_id,
                        dispatch_id=dispatch_id,
                        bot_id=bot_id,
                        bot_name=cur_bot.get("name") or bot_id,
                        title=turn_question[:80],
                        status="in-progress",
                        depends_on=pending_deps_by_bot.get(bot_id),
                    )
                except Exception:
                    pass
            cli_agent_id = str(cur_bot.get("cli_agent") or "").strip() or None
            eff_workspace = _resolve_turn_workspace_root(cur_bot, workspace_root)
            eff_perm = _resolve_turn_permission_mode(cur_bot, permission_mode)

            other_members = [m for m in members if m["id"] != bot_id]
            can_handoff = bool(other_members) and handoffs_used < MAX_HANDOFF_DEPTH
            pending_handoffs: list[dict[str, Any]] = []
            turn_created_inbox: list[dict[str, Any]] = []

            base_prompt = (
                bot_store.resolve_bot_system_prompt(bot_id, project_id=eff_project_id)
                if callable(getattr(bot_store, "resolve_bot_system_prompt", None))
                else bot_store.build_bot_system_prompt(bot_id)
            )
            mem_messages = _history_to_memory_messages(rolling_history, name_by_id, limit=12)

            turn_answer: str | None = None
            turn_trace: list[dict[str, Any]] = []

            if cli_agent_id:
                group_prompt = _build_group_system_prompt(
                    cur_bot,
                    base_prompt,
                    group,
                    members,
                    leader=group_leader,
                    can_handoff=can_handoff,
                    is_cli=True,
                    enable_ask_owner=ask_owner_callback is not None,
                    project_name=project_name,
                    workspace_root=eff_workspace,
                )
                effective_cli_model = model_id or cur_bot.get("default_model")
                active_stream = stream_local_cli_chat(
                    agent_id=cli_agent_id,
                    question=turn_question,
                    history=mem_messages,
                    system_prompt=group_prompt,
                    user_context=user_context,
                    bot_id=bot_id,
                    workspace_root=eff_workspace,
                    permission_mode=eff_perm,
                    model_id=effective_cli_model,
                    approval_manager=approval_manager,
                    session_id=group_session_id,
                    project_id=eff_project_id,
                    workspace_mode="studio",
                )
                try:
                    for ev in active_stream:
                        ev_type = ev.get("type")
                        if ev_type == "done":
                            raw_ans = str(ev.get("answer") or "")
                            turn_trace = list(ev.get("trace") or [])
                            cleaned_ans, ask_blocks = extract_cli_ask_owner_blocks(raw_ans)
                            cleaned_ans, ho_blocks = extract_cli_handoff_blocks(cleaned_ans)

                            if ask_owner_callback is not None:
                                for blk in ask_blocks:
                                    rec = ask_owner_callback(
                                        title=blk["title"],
                                        context=blk["context"],
                                        ask_type=blk.get("ask_type") or "decision",
                                        options=blk.get("options"),
                                        recommended_index=blk.get("recommended_index", 0),
                                        bot_id=bot_id,
                                        session_id=group_session_id,
                                        project_id=eff_project_id,
                                        group_id=group_id,
                                        active_inbox_item_id=active_inbox_item_id,
                                    )
                                    turn_created_inbox.append(rec)
                                    yield {
                                        "type": "inbox_created",
                                        "item_id": rec["id"],
                                        "kind": rec["kind"],
                                        "title": rec["title"],
                                        "bot_id": bot_id,
                                        "turn_id": turn_id,
                                        "run_id": run_id,
                                    }

                            if can_handoff:
                                for ho_blk in ho_blocks:
                                    if handoffs_used + len(pending_handoffs) >= MAX_HANDOFF_DEPTH:
                                        break
                                    target = _find_member(ho_blk["to_bot"], members)
                                    if target is None or target["id"] == bot_id:
                                        continue
                                    pending_handoffs.append(
                                        {
                                            "from_bot": bot_id,
                                            "to_bot": target["id"],
                                            "target_bot": target,
                                            "task": str(ho_blk["task"]).strip(),
                                            "reason": str(ho_blk.get("reason") or "").strip(),
                                        }
                                    )

                            turn_answer = cleaned_ans
                            yield {
                                "type": "bot_done",
                                "answer": turn_answer,
                                "trace": turn_trace,
                                "bot_id": bot_id,
                                "turn_id": turn_id,
                                "run_id": run_id,
                            }
                        else:
                            patched = dict(ev)
                            patched["run_id"] = run_id
                            patched["bot_id"] = bot_id
                            patched["turn_id"] = turn_id
                            yield patched
                finally:
                    close = getattr(active_stream, "close", None)
                    if callable(close):
                        close()
                    active_stream = None
            else:
                # 为当前 API Bot 解析模型：未显式传 model_id 时各自走自己绑定的 provider/default_model
                try:
                    profile = models.resolve_for_bot(
                        model_id,
                        bot_provider=cur_bot.get("provider"),
                        bot_default_model=cur_bot.get("default_model"),
                    )
                except (
                    models.UnknownModelError,
                    models.ModelProviderMismatchError,
                    models.ProviderNotConfiguredError,
                ) as e:
                    yield {
                        "type": "error",
                        "message": f"{cur_bot['name']}：{e}",
                        "code": "model_resolution_error",
                        "retryable": False,
                        "bot_id": bot_id,
                        "turn_id": turn_id,
                        "run_id": run_id,
                    }
                    continue

                def _make_group_tool_executor(
                    _cur_bot=cur_bot,
                    _pending=pending_handoffs,
                    _used_so_far=handoffs_used,
                    _created_out=turn_created_inbox,
                ):
                    def _execute(name: str, raw_args: dict) -> ToolOutcome | None:
                        if name == HANDOFF_TOOL_NAME and can_handoff:
                            def _handoff_handler(to_bot: str, task: str, reason: str = "") -> str:
                                if _used_so_far + len(_pending) >= MAX_HANDOFF_DEPTH:
                                    raise ValueError(
                                        f"本轮交接已达上限（最多 {MAX_HANDOFF_DEPTH} 跳），请直接总结回复用户。"
                                    )
                                target = _find_member(to_bot, members)
                                if target is None:
                                    valid = "、".join(
                                        f"{m['name']}({m['id']})" for m in members if m["id"] != _cur_bot["id"]
                                    )
                                    raise ValueError(f"找不到群内成员 {to_bot!r}，可移交对象：{valid}")
                                if target["id"] == _cur_bot["id"]:
                                    raise ValueError("不能将任务移交给自己，请直接完成或移交给其他群成员。")
                                _pending.append(
                                    {
                                        "from_bot": _cur_bot["id"],
                                        "to_bot": target["id"],
                                        "target_bot": target,
                                        "task": task.strip(),
                                        "reason": reason.strip(),
                                    }
                                )
                                return (
                                    f"已安排把任务「{task.strip()}」移交给 {target['name']}（{target['id']}）。"
                                    "请用一句简短的话告知用户你已完成交接即可，无需替对方执行。"
                                )

                            return run_with_validation(
                                tool_name=HANDOFF_TOOL_NAME,
                                model=HandoffArgs,
                                handler=_handoff_handler,
                                raw_args=raw_args,
                            )

                        if name == ASK_OWNER_TOOL_NAME and ask_owner_callback is not None:
                            def _ask_handler(
                                title: str,
                                context: str,
                                ask_type: str = "decision",
                                options: list[str] | None = None,
                                recommended_index: int | None = 0,
                            ) -> str:
                                rec = ask_owner_callback(
                                    title=title,
                                    context=context,
                                    ask_type=ask_type,
                                    options=options,
                                    recommended_index=recommended_index,
                                    bot_id=_cur_bot["id"],
                                    session_id=group_session_id,
                                    project_id=eff_project_id,
                                    group_id=group_id,
                                    active_inbox_item_id=active_inbox_item_id,
                                )
                                _created_out.append(rec)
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

                        return None

                    return _execute

                extra_tools: list[dict[str, Any]] = []
                if can_handoff:
                    extra_tools.append(HANDOFF_TOOL_DEFINITION)
                if ask_owner_callback is not None:
                    extra_tools.append(ASK_OWNER_TOOL_DEFINITION)

                group_prompt = _build_group_system_prompt(
                    cur_bot,
                    base_prompt,
                    group,
                    members,
                    leader=group_leader,
                    can_handoff=can_handoff,
                    is_cli=False,
                    enable_ask_owner=ask_owner_callback is not None,
                    project_name=project_name,
                    workspace_root=eff_workspace,
                )
                # 群聊每次回合用临时内存 SessionMemory（持久化由 group_store 统一落盘，不污染单聊 session）
                temp_memory = SessionMemory(max_rounds=10, initial_messages=mem_messages)
                agent = Skybot(
                    memory=temp_memory,
                    extra_tools=extra_tools or None,
                    extra_tool_executor=_make_group_tool_executor() if extra_tools else None,
                )

                active_stream = agent.stream_chat(
                    question=turn_question,
                    user_context=user_context,
                    profile=profile,
                    system_prompt=group_prompt,
                    bot_id=bot_id,
                    workspace_root=eff_workspace,
                    permission_mode=eff_perm,
                    approval_manager=approval_manager,
                    session_id=group_session_id,
                    project_id=eff_project_id,
                    workspace_mode="studio",
                )
                emitted_inbox_idx = 0
                try:
                    for ev in active_stream:
                        while emitted_inbox_idx < len(turn_created_inbox):
                            rec = turn_created_inbox[emitted_inbox_idx]
                            emitted_inbox_idx += 1
                            yield {
                                "type": "inbox_created",
                                "item_id": rec["id"],
                                "kind": rec["kind"],
                                "title": rec["title"],
                                "bot_id": bot_id,
                                "turn_id": turn_id,
                                "run_id": run_id,
                            }
                        ev_type = ev.get("type")
                        if ev_type == "done":
                            turn_answer = str(ev.get("answer") or "")
                            turn_trace = list(ev.get("trace") or [])
                            yield {
                                "type": "bot_done",
                                "answer": turn_answer,
                                "trace": turn_trace,
                                "bot_id": bot_id,
                                "turn_id": turn_id,
                                "run_id": run_id,
                            }
                        else:
                            patched = dict(ev)
                            patched["run_id"] = run_id
                            patched["bot_id"] = bot_id
                            patched["turn_id"] = turn_id
                            yield patched
                    while emitted_inbox_idx < len(turn_created_inbox):
                        rec = turn_created_inbox[emitted_inbox_idx]
                        emitted_inbox_idx += 1
                        yield {
                            "type": "inbox_created",
                            "item_id": rec["id"],
                            "kind": rec["kind"],
                            "title": rec["title"],
                            "bot_id": bot_id,
                            "turn_id": turn_id,
                            "run_id": run_id,
                        }
                finally:
                    close = getattr(active_stream, "close", None)
                    if callable(close):
                        close()
                    active_stream = None

            if not user_added_to_rolling:
                rolling_history.append(user_record)
                user_added_to_rolling = True

            if turn_answer is not None:
                turns_completed += 1
                if eff_project_id:
                    if turn_created_inbox:
                        had_needs_you = True
                    try:
                        project_monitor_store.upsert_dispatch(
                            str(eff_project_id),
                            run_id=run_id,
                            dispatch_id=dispatch_id,
                            bot_id=bot_id,
                            bot_name=cur_bot.get("name") or bot_id,
                            title=turn_question[:80],
                            status="needs-you" if turn_created_inbox else "done",
                            detail=turn_answer[:160],
                        )
                    except Exception:
                        pass
                bot_record = {
                    "id": uuid.uuid4().hex[:10],
                    "kind": "bot",
                    "bot_id": bot_id,
                    "text": turn_answer,
                    "trace": turn_trace,
                    "time": _now_hm(),
                }
                group_store.append_messages(group_id, [bot_record])
                rolling_history.append(bot_record)
            elif eff_project_id:
                had_fatal_error = True
                try:
                    project_monitor_store.upsert_dispatch(
                        str(eff_project_id),
                        run_id=run_id,
                        dispatch_id=dispatch_id,
                        bot_id=bot_id,
                        bot_name=cur_bot.get("name") or bot_id,
                        title=turn_question[:80],
                        status="canceled",
                        detail="未能返回有效结果",
                    )
                except Exception:
                    pass

            # 按顺序派发本回合产生的 handoff（插到队首实现紧接式接力）
            if pending_handoffs:
                next_items: list[tuple[dict[str, Any], str]] = []
                for ho in pending_handoffs:
                    if handoffs_used >= MAX_HANDOFF_DEPTH:
                        break
                    handoffs_used += 1
                    if eff_project_id:
                        to_bot_id = ho["to_bot"]
                        from_dispatch = dispatch_id_by_bot.get(ho["from_bot"], dispatch_id)
                        deps = list(pending_deps_by_bot.get(to_bot_id) or [])
                        if from_dispatch not in deps:
                            deps.append(from_dispatch)
                        pending_deps_by_bot[to_bot_id] = deps
                        try:
                            project_monitor_store.record_audit_event(
                                str(eff_project_id),
                                tool_name="local_handoff",
                                category="handoff",
                                bot_id=ho["from_bot"],
                                session_id=group_session_id,
                                group_id=group_id,
                                args={"to_bot": to_bot_id, "task": ho["task"]},
                                status="ok",
                                summary=ho["reason"] or ho["task"],
                            )
                        except Exception:
                            pass
                    ho_record = {
                        "id": uuid.uuid4().hex[:10],
                        "kind": "handoff",
                        "from_bot": ho["from_bot"],
                        "to_bot": ho["to_bot"],
                        "task": ho["task"],
                        "reason": ho["reason"],
                        "time": _now_hm(),
                    }
                    group_store.append_messages(group_id, [ho_record])
                    rolling_history.append(ho_record)
                    yield {
                        "type": "handoff",
                        "from_bot": ho["from_bot"],
                        "to_bot": ho["to_bot"],
                        "task": ho["task"],
                        "reason": ho["reason"],
                        "bot_id": ho["to_bot"],
                        "run_id": run_id,
                    }
                    handoff_prompt = (
                        f"【来自 {cur_bot['name']} 的交接任务】{ho['task']}"
                        + (f"\n移交原因：{ho['reason']}" if ho["reason"] else "")
                        + f"\n原始用户问题：{question}"
                    )
                    next_items.append((ho["target_bot"], handoff_prompt))
                # 若被 handoff 的目标本来还在初始全员排队中，去重避免同一轮重复发言
                handed_ids = {t_bot["id"] for t_bot, _ in next_items}
                deduped_queue = [(b, q) for (b, q) in queue if not (b["id"] in handed_ids and q == question)]
                queue = next_items + deduped_queue

        if eff_project_id:
            try:
                final_status = "needs-you" if had_needs_you else ("canceled" if (had_fatal_error and turns_completed == 0) else "done")
                project_monitor_store.record_run_finish(
                    str(eff_project_id),
                    run_id=run_id,
                    status=final_status,
                    detail=f"完成 {turns_completed} 轮，交接 {handoffs_used} 次",
                )
            except Exception:
                pass
        yield {
            "type": "done",
            "turns": turns_completed,
            "handoffs": handoffs_used,
            "run_id": run_id,
        }
    finally:
        if eff_project_id:
            try:
                runs_data = project_monitor_store.get_project_tasks(str(eff_project_id))["runs"]
                cur_run = next((r for r in runs_data if r.get("run_id") == run_id), None)
                if cur_run and cur_run.get("status") == "in-progress":
                    project_monitor_store.record_run_finish(
                        str(eff_project_id),
                        run_id=run_id,
                        status="canceled",
                        detail="群聊流提前终止",
                    )
            except Exception:
                pass
        if active_stream is not None:
            close = getattr(active_stream, "close", None)
            if callable(close):
                close()
