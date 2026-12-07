# app/orchestration/group_runner.py
# =====================================================
# P2（种子版）多 Bot 群聊编排引擎：@路由 + local_handoff 接力
#
# 核心机制：
#   1. @路由：按出现顺序解析消息中的 @Bot名 / @bot_id；未 @ 时优先交给 Leader，其次首位成员。
#   2. local_handoff 工具：群聊模式动态挂载，允许发言 Bot 把子任务移交给群内其他 Bot。
#   3. 防死循环硬红线：禁止自己转给自己、禁止转给群外 Bot，单次用户触发最多 3 跳接力。
#   4. 复用 Skybot.stream_chat：每个 Bot 仍用自己的 SOUL.md、MEMORY.md、绑定模型和全套工具。
# =====================================================

from __future__ import annotations

import logging
import re
import uuid
from datetime import datetime
from typing import Any, Iterator

from pydantic import BaseModel, ConfigDict, Field, StrictStr

from app.agents.skybot import Skybot
from app.bots.store import BotStore
from app.core import models
from app.groups.store import GroupStore
from app.memory.session_memory import SessionMemory
from app.tools.validation import ToolOutcome, run_with_validation

logger = logging.getLogger(__name__)

# 防死循环硬上限：单次用户提问最多允许 3 次交接接力
MAX_HANDOFF_DEPTH = 3
HANDOFF_TOOL_NAME = "local_handoff"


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


def resolve_initial_targets(question: str, members: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """解析用户消息里的 @路由；未匹配任何 @ 时回退到 Leader 或首位成员。"""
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

    # 无人被 @：优先 Leader，否则首位成员
    for bot in members:
        if bot.get("is_leader"):
            return [bot]
    return [members[0]]


def _find_member(ref: str, members: list[dict[str, Any]]) -> dict[str, Any] | None:
    clean = ref.strip().lstrip("@")
    lowered = clean.lower()
    for bot in members:
        if bot["id"].lower() == lowered or bot["name"].lower() == lowered:
            return bot
    return None


def _build_group_system_prompt(
    bot: dict[str, Any],
    base_prompt: str | None,
    group: dict[str, Any],
    members: list[dict[str, Any]],
    can_handoff: bool,
) -> str:
    others = [m for m in members if m["id"] != bot["id"]]
    teammates_text = (
        "\n".join(f"- {m['name']}（id: {m['id']}，角色：{m.get('role', '个人助手')}）" for m in others)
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
        f"你当前在多 Bot 群聊中发言，你的身份是 **{bot['name']}**（id: `{bot['id']}`）。",
        f"群内其他成员：\n{teammates_text}",
        "历史消息中带有 `[成员名]` 前缀的是其他成员之前的发言，请结合上下文直接给出你的贡献，不要重复别人已经说过的废话。",
    ]
    if can_handoff and others:
        group_section.append(
            f"如确实需要把任务交给群内某位成员继续，可调用 `{HANDOFF_TOOL_NAME}` 工具（传入目标 `to_bot`、`task` 和简短 `reason`）；"
            "若你自己能直接完成，直接回答即可，不要无故移交。"
        )
    parts.append("\n".join(group_section))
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

    all_bots = bot_store.list_bots()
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

    name_by_id = {b["id"]: b["name"] for b in all_bots}
    initial_targets = resolve_initial_targets(question, members)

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

    try:
        while queue:
            cur_bot, turn_question = queue.pop(0)
            bot_id = cur_bot["id"]
            turn_id = uuid.uuid4().hex[:8]

            # 为当前 Bot 解析模型：未显式传 model_id 时各自走自己绑定的 provider/default_model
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

            other_members = [m for m in members if m["id"] != bot_id]
            can_handoff = bool(other_members) and handoffs_used < MAX_HANDOFF_DEPTH
            pending_handoffs: list[dict[str, Any]] = []

            def _make_handoff_executor(
                _cur_bot=cur_bot,
                _pending=pending_handoffs,
                _used_so_far=handoffs_used,
            ):
                def _execute(name: str, raw_args: dict) -> ToolOutcome | None:
                    if name != HANDOFF_TOOL_NAME:
                        return None

                    def _handler(to_bot: str, task: str, reason: str = "") -> str:
                        if _used_so_far + len(_pending) >= MAX_HANDOFF_DEPTH:
                            raise ValueError(
                                f"本轮交接已达上限（最多 {MAX_HANDOFF_DEPTH} 跳），请直接总结回复用户。"
                            )
                        target = _find_member(to_bot, members)
                        if target is None:
                            valid = "、".join(f"{m['name']}({m['id']})" for m in members if m["id"] != _cur_bot["id"])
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
                        handler=_handler,
                        raw_args=raw_args,
                    )

                return _execute

            base_prompt = bot_store.build_bot_system_prompt(bot_id)
            group_prompt = _build_group_system_prompt(
                cur_bot, base_prompt, group, members, can_handoff=can_handoff
            )
            mem_messages = _history_to_memory_messages(rolling_history, name_by_id, limit=12)
            # 群聊每次回合用临时内存 SessionMemory（持久化由 group_store 统一落盘，不污染单聊 session）
            temp_memory = SessionMemory(max_rounds=10, initial_messages=mem_messages)
            agent = Skybot(
                memory=temp_memory,
                extra_tools=[HANDOFF_TOOL_DEFINITION] if can_handoff else None,
                extra_tool_executor=_make_handoff_executor() if can_handoff else None,
            )

            turn_answer: str | None = None
            turn_trace: list[dict[str, Any]] = []
            active_stream = agent.stream_chat(
                question=turn_question,
                user_context=user_context,
                profile=profile,
                system_prompt=group_prompt,
                bot_id=bot_id,
            )
            try:
                for ev in active_stream:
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

            # 按顺序派发本回合产生的 handoff（插到队首实现紧接式接力）
            if pending_handoffs:
                next_items: list[tuple[dict[str, Any], str]] = []
                for ho in pending_handoffs:
                    if handoffs_used >= MAX_HANDOFF_DEPTH:
                        break
                    handoffs_used += 1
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
                queue = next_items + queue

        yield {
            "type": "done",
            "turns": turns_completed,
            "handoffs": handoffs_used,
            "run_id": run_id,
        }
    finally:
        if active_stream is not None:
            close = getattr(active_stream, "close", None)
            if callable(close):
                close()
