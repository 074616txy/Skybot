# app/tools/owner_ask.py
# =====================================================
# Bot 主动向主人发起决策 / 人工操作请示的工具与 CLI 协议解析器
#
# 核心闭环：
#   1. API LLM 路径：调用原生工具 `local_ask_owner`；
#   2. 本地 CLI 路径（agy/claude/codex/gemini 等）：在回复末尾输出
#      [SKYBOT_ASK_OWNER]{...}[/SKYBOT_ASK_OWNER] 协议块；
#   3. 后端将其落地进收件箱（needs_you）并实时推给灵动岛前哨；
#   4. 主人点击选项或回复后，事项自动切 `in_progress` 并后台唤醒 Bot 继续推进。
# =====================================================

from __future__ import annotations

import json
import re
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

ASK_OWNER_TOOL_NAME = "local_ask_owner"
PROPOSE_BOT_TOOL_NAME = "local_propose_bot"
DISPATCH_TASK_TOOL_NAME = "local_dispatch_task"

_CLI_BLOCK_RE = re.compile(
    r"\[SKYBOT_ASK_OWNER\]\s*(.*?)\s*\[/SKYBOT_ASK_OWNER\]",
    re.DOTALL | re.IGNORECASE,
)
_CLI_PROPOSAL_RE = re.compile(
    r"\[SKYBOT_BOT_PROPOSAL\]\s*(.*?)\s*\[/SKYBOT_BOT_PROPOSAL\]",
    re.DOTALL | re.IGNORECASE,
)
_CLI_DISPATCH_RE = re.compile(
    r"\[SKYBOT_DISPATCH\]\s*(.*?)\s*\[/SKYBOT_DISPATCH\]",
    re.DOTALL | re.IGNORECASE,
)


class AskOwnerArgs(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    context: str = Field(..., min_length=1, max_length=2000)
    ask_type: Literal["decision", "action"] = "decision"
    options: list[str] = Field(default_factory=list, max_length=6)
    recommended_index: int | None = 0

    @field_validator("title", "context")
    @classmethod
    def _strip_required(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("字段不能为空")
        return s

    @field_validator("options")
    @classmethod
    def _clean_options(cls, v: list[str]) -> list[str]:
        cleaned: list[str] = []
        for item in v:
            s = str(item or "").strip()
            if s and s not in cleaned:
                cleaned.append(s)
        return cleaned[:4]


ASK_OWNER_TOOL_DEFINITION: dict[str, Any] = {
    "type": "function",
    "function": {
        "name": ASK_OWNER_TOOL_NAME,
        "description": (
            "当遇到以下两类阻塞情况时调用此工具，将待定事项推入主人收件箱与顶部灵动岛等待主人回应："
            "(1) 需要主人拍板的架构/方案抉择 (ask_type='decision')；"
            "(2) 需要主人亲手完成的外部操作，如重启软件、配置环境变量、登录授权、网页操作等 (ask_type='action')。"
            "普通问答直接回答即可，不要滥用。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "title": {
                    "type": "string",
                    "description": "一句话说清需要主人决定或操作什么（15-40 字以内，便于灵动岛一眼看懂）",
                },
                "context": {
                    "type": "string",
                    "description": "说明当前已排查/完成的情况、背景依据以及需要主人做什么",
                },
                "ask_type": {
                    "type": "string",
                    "enum": ["decision", "action"],
                    "description": "decision=方案/决策拍板；action=需要主人手动执行某个操作后再继续",
                },
                "options": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "给主人的快捷按钮选项（最多 4 个），例如 ['重启好了，继续', '暂缓处理'] 或 ['方案 A', '方案 B']",
                },
                "recommended_index": {
                    "type": ["integer", "null"],
                    "description": "推荐选项的 0-based 下标，不推荐传 null",
                },
            },
            "required": ["title", "context", "ask_type"],
            "additionalProperties": False,
        },
    },
}


def build_owner_options(
    ask_type: str,
    options: list[str] | None = None,
    recommended_index: int | None = 0,
) -> list[dict[str, Any]]:
    """根据请示类型和选项文案构造标准 InboxOption 列表。"""
    cleaned = [str(o).strip() for o in (options or []) if str(o).strip()][:4]
    if not cleaned:
        if ask_type == "action":
            return [
                {"id": "done_continue", "label": "已完成，继续", "style": "primary", "recommended": True},
                {"id": "defer", "label": "暂缓处理", "style": "default", "recommended": False},
            ]
        return [
            {"id": "confirm", "label": "同意继续", "style": "primary", "recommended": True},
            {"id": "reject", "label": "暂不执行", "style": "danger", "recommended": False},
        ]

    built: list[dict[str, Any]] = []
    for idx, label in enumerate(cleaned):
        is_rec = recommended_index is not None and idx == recommended_index
        built.append(
            {
                "id": f"opt-{idx + 1}",
                "label": label,
                "style": "primary" if is_rec else "default",
                "recommended": is_rec,
            }
        )
    return built


def _strip_markdown_fence(raw_inner: str) -> str:
    text = raw_inner.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if len(lines) >= 2 and lines[0].startswith("```"):
            lines = lines[1:]
            if lines and lines[-1].strip().startswith("```"):
                lines = lines[:-1]
            text = "\n".join(lines).strip()
    return text


def _extract_cli_json_blocks(
    text: str,
    *,
    marker: str,
    pattern: re.Pattern[str],
    model_cls: type[BaseModel],
) -> tuple[str, list[dict[str, Any]]]:
    """通用 CLI 协议块解析（解析失败 fail-soft 保留原文）。"""
    if not text or marker not in text.upper():
        return text, []

    parsed_blocks: list[dict[str, Any]] = []

    def _replace(match: re.Match[str]) -> str:
        raw_inner = _strip_markdown_fence(match.group(1))
        try:
            payload = json.loads(raw_inner)
            validated = model_cls(**payload)
        except Exception:
            return match.group(0)
        parsed_blocks.append(validated.model_dump())
        return ""

    cleaned = pattern.sub(_replace, text).strip()
    return cleaned, parsed_blocks


class BotProposalItemArgs(BaseModel):
    item_id: str | None = Field(default=None, max_length=64)
    bot_id: str | None = Field(default=None, max_length=64)
    bot_name: str = Field(..., min_length=1, max_length=64)
    role: str = Field(default="个人助手", max_length=64)
    tagline: str = Field(default="", max_length=200)
    schedule_hint: str | None = Field(default=None, max_length=120)
    target_scope: str = Field(default="当前工作空间", max_length=160)
    reason: str = Field(default="", max_length=500)
    recommended_channel: Literal["local_cli", "api"] | None = None
    recommended_cli_agent: str | None = None
    recommended_provider: Literal["any", "deepseek", "openai", "gemini", "anthropic", "openai_compat"] = "any"
    recommended_model: str | None = None
    recommend_reason: str | None = None
    theme_color: str = "#10B981"
    permission_mode: Literal["same_as_chat", "ask", "accept_edits", "auto_approve", "full_access"] = "accept_edits"
    soul_draft: str = ""
    initial_task: str | None = None


class ProposeBotArgs(BaseModel):
    title: str = Field(default="", max_length=160)
    bot_id: str | None = Field(default=None, max_length=64)
    bot_name: str | None = Field(default=None, max_length=64)
    role: str = Field(default="个人助手", max_length=64)
    tagline: str = Field(default="", max_length=200)
    schedule_hint: str | None = Field(default=None, max_length=120)
    target_scope: str = Field(default="当前工作空间", max_length=160)
    reason: str = Field(default="", max_length=500)
    recommended_channel: Literal["local_cli", "api"] | None = None
    recommended_cli_agent: str | None = None
    recommended_provider: Literal["any", "deepseek", "openai", "gemini", "anthropic", "openai_compat"] = "any"
    recommended_model: str | None = None
    recommend_reason: str | None = None
    theme_color: str = "#10B981"
    permission_mode: Literal["same_as_chat", "ask", "accept_edits", "auto_approve", "full_access"] = "accept_edits"
    soul_draft: str = ""
    initial_task: str | None = None
    items: list[BotProposalItemArgs] = Field(default_factory=list, max_length=12)

    @model_validator(mode="after")
    def _validate_target(self) -> "ProposeBotArgs":
        if not self.items and not (self.bot_name and self.bot_name.strip()):
            raise ValueError("必须提供 bot_name 或至少一项 items")
        if not self.title.strip():
            first_name = self.items[0].bot_name if self.items else (self.bot_name or "新助手")
            self.title = (
                f"新建 {len(self.items)} 位协作助手"
                if len(self.items) > 1
                else f"新建助手：{first_name}"
            )
        return self


class DispatchTaskArgs(BaseModel):
    target_bot_id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1, max_length=160)
    task: str = Field(..., min_length=1, max_length=4000)
    project_id: str | None = None

    @field_validator("target_bot_id", "title", "task")
    @classmethod
    def _strip_req(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("字段不能为空")
        return s


PROPOSE_BOT_TOOL_DEFINITION: dict[str, Any] = {
    "type": "function",
    "function": {
        "name": PROPOSE_BOT_TOOL_NAME,
        "description": (
            "当用户需要长期、定时或专职推进某类工作，你判断应当新建 1 个助手或一组助手（助手团）时，"
            "先在正文里用大白话向主人说明『为什么要加、不加直接做行不行』，再调用此工具生成交互式建助手提案卡。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "提案卡标题"},
                "bot_name": {"type": "string", "description": "单个助手显示名（批量提案可省略并填 items）"},
                "role": {"type": "string", "description": "职责标签，如 前端研发 / 架构审校 / 调研助手"},
                "tagline": {"type": "string", "description": "一句话说明它负责什么"},
                "schedule_hint": {"type": ["string", "null"], "description": "触发时机或定时说明（可选）"},
                "target_scope": {"type": "string", "description": "作用范围（如 当前项目目录 / 个人知识库）"},
                "reason": {"type": "string", "description": "大白话解释为什么建议加这个助手"},
                "recommended_channel": {"type": "string", "enum": ["local_cli", "api"]},
                "recommended_cli_agent": {"type": ["string", "null"]},
                "recommended_provider": {"type": "string"},
                "recommended_model": {"type": ["string", "null"]},
                "soul_draft": {"type": "string", "description": "SOUL.md 人设草案"},
                "initial_task": {"type": ["string", "null"], "description": "主人确认创建后立刻自动派给它的首项任务"},
                "items": {
                    "type": "array",
                    "description": "批量建立多个助手时填写，支持主人勾选确认",
                    "items": {
                        "type": "object",
                        "properties": {
                            "bot_name": {"type": "string"},
                            "role": {"type": "string"},
                            "tagline": {"type": "string"},
                            "schedule_hint": {"type": ["string", "null"]},
                            "target_scope": {"type": "string"},
                            "reason": {"type": "string"},
                            "recommended_channel": {"type": "string", "enum": ["local_cli", "api"]},
                            "recommended_cli_agent": {"type": ["string", "null"]},
                            "recommended_model": {"type": ["string", "null"]},
                            "soul_draft": {"type": "string"},
                            "initial_task": {"type": ["string", "null"]},
                        },
                        "required": ["bot_name"],
                    },
                },
            },
            "additionalProperties": False,
        },
    },
}


DISPATCH_TASK_TOOL_DEFINITION: dict[str, Any] = {
    "type": "function",
    "function": {
        "name": DISPATCH_TASK_TOOL_NAME,
        "description": (
            "当确认要把某项具体任务正式交办给某个已有专职助手执行时调用此工具（聊天不等于派活）。"
            "系统会为该任务创建独立子会话与绑定事项，方便主人查看状态并随时下钻插话。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "target_bot_id": {"type": "string", "description": "接活的助手 ID 或名称"},
                "title": {"type": "string", "description": "事项短标题"},
                "task": {"type": "string", "description": "交代给该助手的明确任务说明与交付要求"},
                "project_id": {"type": ["string", "null"], "description": "归属项目 ID（可选）"},
            },
            "required": ["target_bot_id", "title", "task"],
            "additionalProperties": False,
        },
    },
}


def extract_cli_ask_owner_blocks(text: str) -> tuple[str, list[dict[str, Any]]]:
    """从本地 CLI 文本回复中提取 [SKYBOT_ASK_OWNER]...[/SKYBOT_ASK_OWNER] 协议块。

    返回 (剥离合法协议块后的正文, 校验通过的 AskOwnerArgs 字典列表)。
    解析失败时 fail-soft，不抛异常，也不破坏原回复。
    """
    cleaned_text, parsed_blocks = _extract_cli_json_blocks(
        text,
        marker="[SKYBOT_ASK_OWNER]",
        pattern=_CLI_BLOCK_RE,
        model_cls=AskOwnerArgs,
    )
    if parsed_blocks and not cleaned_text:
        last_title = parsed_blocks[-1]["title"]
        cleaned_text = f"已将待确认事项「{last_title}」推入收件箱与顶部灵动岛，请拍板或完成后回应我，我会继续推进。"
    return cleaned_text, parsed_blocks


def extract_cli_bot_proposal_blocks(text: str) -> tuple[str, list[dict[str, Any]]]:
    """提取 [SKYBOT_BOT_PROPOSAL]...[/SKYBOT_BOT_PROPOSAL] 建助手提案协议块。"""
    cleaned_text, parsed_blocks = _extract_cli_json_blocks(
        text,
        marker="[SKYBOT_BOT_PROPOSAL]",
        pattern=_CLI_PROPOSAL_RE,
        model_cls=ProposeBotArgs,
    )
    if parsed_blocks and not cleaned_text:
        last_title = parsed_blocks[-1]["title"]
        cleaned_text = f"已为你准备好建助手提案「{last_title}」，请在下方卡片确认后再正式创建。"
    return cleaned_text, parsed_blocks


def extract_cli_dispatch_blocks(text: str) -> tuple[str, list[dict[str, Any]]]:
    """提取 [SKYBOT_DISPATCH]...[/SKYBOT_DISPATCH] 派活协议块。"""
    cleaned_text, parsed_blocks = _extract_cli_json_blocks(
        text,
        marker="[SKYBOT_DISPATCH]",
        pattern=_CLI_DISPATCH_RE,
        model_cls=DispatchTaskArgs,
    )
    if parsed_blocks and not cleaned_text:
        last_title = parsed_blocks[-1]["title"]
        cleaned_text = f"已将该任务「{last_title}」正式派发给对应助手并建好独立子会话与跟踪事项。"
    return cleaned_text, parsed_blocks


PROACTIVE_OWNER_GUIDE_API = (
    "【主动协作机制】你具备与主人协同工作的能力：\n"
    "1) 当遇到架构二选一抉择或需要主人外部配合的操作时，调用 `local_ask_owner`，将事项推入收件箱与顶部灵动岛；\n"
    "2) 当主人需要新增专职助手或助手团时，先用大白话说明『为什么要加、不加直接做行不行』，再调用 `local_propose_bot` 弹出待确认提案卡，切勿未经确认私自建助手；\n"
    "3) 当主人明确同意把某件事正式交给已有助手执行时，调用 `local_dispatch_task` 为该任务开启独立子会话并绑定事项（普通聊天不要误派活）。"
)

PROACTIVE_OWNER_GUIDE_CLI = (
    "【主动协作机制】当你需要在对话外同步触发结构化卡片或派活时，可在回复末尾附带固定协议块：\n"
    "1) 阻塞请示："
    "[SKYBOT_ASK_OWNER]{\"title\":\"一句话说明需主人决定或操作什么\",\"context\":\"已排查情况与需配合细节\","
    "\"ask_type\":\"action\",\"options\":[\"已完成，继续\",\"暂缓处理\"]}[/SKYBOT_ASK_OWNER]\n"
    "2) 建议新增助手（须先在正文用大白话说明为什么要加、不加行不行）："
    "[SKYBOT_BOT_PROPOSAL]{\"title\":\"新建专职助手\",\"bot_name\":\"名字\",\"role\":\"职责\","
    "\"reason\":\"为什么加它\",\"target_scope\":\"作用域\",\"initial_task\":\"可选首项任务\"}[/SKYBOT_BOT_PROPOSAL]\n"
    "3) 正式派活给已有助手："
    "[SKYBOT_DISPATCH]{\"target_bot_id\":\"助手ID\",\"title\":\"事项标题\",\"task\":\"具体任务内容\"}[/SKYBOT_DISPATCH]\n"
    "普通聊天和自己能直接完成的工作请正常回答，不要滥用上述标记。"
)
