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

from pydantic import BaseModel, Field, field_validator

ASK_OWNER_TOOL_NAME = "local_ask_owner"

_CLI_BLOCK_RE = re.compile(
    r"\[SKYBOT_ASK_OWNER\]\s*(.*?)\s*\[/SKYBOT_ASK_OWNER\]",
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


def extract_cli_ask_owner_blocks(text: str) -> tuple[str, list[dict[str, Any]]]:
    """从本地 CLI 文本回复中提取 [SKYBOT_ASK_OWNER]...[/SKYBOT_ASK_OWNER] 协议块。

    返回 (剥离合法协议块后的正文, 校验通过的 AskOwnerArgs 字典列表)。
    解析失败时 fail-soft，不抛异常，也不破坏原回复。
    """
    if not text or "[SKYBOT_ASK_OWNER]" not in text.upper():
        return text, []

    parsed_blocks: list[dict[str, Any]] = []

    def _replace(match: re.Match[str]) -> str:
        raw_inner = match.group(1).strip()
        # 兼容模型把 JSON 包在 ```json ... ``` 里的情况
        if raw_inner.startswith("```"):
            lines = raw_inner.splitlines()
            if len(lines) >= 2 and lines[0].startswith("```"):
                lines = lines[1:]
                if lines and lines[-1].strip().startswith("```"):
                    lines = lines[:-1]
                raw_inner = "\n".join(lines).strip()
        try:
            payload = json.loads(raw_inner)
            validated = AskOwnerArgs(**payload)
        except Exception:
            # 格式损坏则原样保留文本，避免误删有效信息
            return match.group(0)
        parsed_blocks.append(validated.model_dump())
        return ""

    cleaned_text = _CLI_BLOCK_RE.sub(_replace, text).strip()
    if parsed_blocks and not cleaned_text:
        last_title = parsed_blocks[-1]["title"]
        cleaned_text = f"已将待确认事项「{last_title}」推入收件箱与顶部灵动岛，请拍板或完成后回应我，我会继续推进。"
    return cleaned_text, parsed_blocks


PROACTIVE_OWNER_GUIDE_API = (
    "【主动协作机制】你具备与主人协同工作的能力：当遇到以下情况无法擅自拍板或需主人配合时，"
    "请主动调用 `local_ask_owner` 工具，将事项推入主人的收件箱与顶部灵动岛：\n"
    "1) 多个可行技术/设计方案需要主人二选一或确认取舍（ask_type='decision'）；\n"
    "2) 需要主人亲手完成外部前提操作（例如重启电脑/软件、配置本地环境变量、扫码授权登录、修改外部系统设置等，"
    "ask_type='action'，选项如 ['已完成，继续', '暂缓处理']）。\n"
    "调用成功并收到提示后，直接简短告诉主人你已停在什么位置、等待他回应即可；普通问答直接作答，不要滥用此工具。"
)

PROACTIVE_OWNER_GUIDE_CLI = (
    "【主动协作机制】当你遇到（1）需要主人拍板的方案分歧（ask_type='decision'），或"
    "（2）需要主人亲手完成的外部操作后你才能继续（如配置环境变量、重启服务/软件、手动登录授权，ask_type='action'）时，"
    "请先简述你已查明/完成的内容，并在回复最末尾单独附加一段固定格式指令，系统会自动推入主人收件箱与顶部灵动岛并在主人回应后唤醒你：\n"
    "[SKYBOT_ASK_OWNER]{\"title\":\"一句话说明需主人决定或操作什么\",\"context\":\"已排查情况与需配合细节\","
    "\"ask_type\":\"action\",\"options\":[\"已完成，继续\",\"暂缓处理\"]}[/SKYBOT_ASK_OWNER]\n"
    "普通聊天和自己能直接完成的工作请正常回答，不要滥用该标记。"
)
