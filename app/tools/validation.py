# app/tools/validation.py
# =====================================================
# 【本地工具的参数契约】用 Pydantic 模型在执行前校验参数，并把失败转成 LLM 能处理的文本。
#
# 为什么需要这一层？
#   工具执行的参数是"模型生成的 JSON"，不是人写的代码。模型会犯错：
#   漏字段、把数字写成字符串、多塞一个它自己发明的字段、传 null。
#   如果不校验：
#     · execute(**arguments) 直接抛 TypeError → 整个 /chat 500，整轮对话白费；
#     · 或者多出来的字段被默默忽略，模型以为"我传了 path 生效了"，行为不可预期。
#
# 这层的三个决定：
#   1. 每个工具自己声明参数模型（tool 模块里的 XxxArgs），校验发生在调用它的地方，
#      模型只负责"说明书"，代码负责"守门"。
#   2. extra="forbid"：多余字段一律拒绝。知识检索尤其重要——模型可以借多余字段
#      尝试指定文件路径，这里必须挡住。
#   3. 失败不抛异常，而是返回一段"给模型看的中文错误说明"：
#      模型读到自己的参数哪里错，可以选择修正重试或改用别的方式回答。
#      同时调用方会把 ok=False 记进 trace，人也能看到这次调用为什么失败。
# =====================================================

import logging
from dataclasses import dataclass
from typing import Any, Callable

from pydantic import BaseModel, ValidationError

logger = logging.getLogger(__name__)


@dataclass
class ToolOutcome:
    """工具调用结果：成功与否 + 回喂给 LLM 的文本。"""

    ok: bool
    content: str


# Pydantic 校验错误类型 → 给模型看的中文说明。
# 不直接暴露英文原文，是因为模型对"Field required"这种提示改写时容易跑偏；
# 英文原文仍会以括号附在后面，方便人排查。
_ERROR_HINTS = {
    "missing": "缺少必填字段",
    "extra_forbidden": "不支持的多余字段（本工具不接受这个参数，请删掉）",
    "string_type": "类型不对，需要字符串",
    "int_type": "类型不对，需要整数",
    "float_type": "类型不对，需要数字",
    "bool_type": "类型不对，需要布尔值",
    "string_too_short": "内容太短（不能为空字符串）",
    "too_short": "数量太少",
    "too_long": "数量太多",
    "greater_than_equal": "数值小于允许的最小值",
    "less_than_equal": "数值超过允许的最大值",
    "string_too_long": "字符串太长",
    "none_required": "这里不接受 null",
}

_TYPE_NAMES = {str: "string（字符串）", int: "integer（整数）", float: "number（数字）", bool: "boolean（布尔）"}


def _type_label(annotation: Any) -> str:
    return _TYPE_NAMES.get(annotation, getattr(annotation, "__name__", str(annotation)))


def _describe_fields(model: type[BaseModel]) -> str:
    """把模型的参数清单压成一行，附在错误信息里，模型照着改就行。"""
    required: list[str] = []
    optional: list[str] = []
    for name, field in model.model_fields.items():
        label = f"{name}: {_type_label(field.annotation)}"
        if field.is_required():
            required.append(label)
        else:
            optional.append(f"{label}（可选，默认 {field.default!r}）")
    parts = required + optional
    return "、".join(parts) if parts else "无（本工具不接受任何参数）"


def _format_validation_error(tool_name: str, model: type[BaseModel], error: ValidationError) -> str:
    lines = [f"[参数校验失败] 工具 {tool_name} 拒绝了本次调用（未执行）。"]
    for item in error.errors():
        loc = ".".join(str(part) for part in item["loc"]) or "(整体)"
        raw_msg = item.get("msg", "")
        hint = _ERROR_HINTS.get(item.get("type", ""), raw_msg)
        lines.append(f"- 参数 {loc}：{hint}（原始：{raw_msg}）")
    lines.append(f"允许的参数：{_describe_fields(model)}。")
    lines.append("请按上面的说明修正参数后重试；多余字段不要传，也不要传 null 占位。")
    return "\n".join(lines)


def run_with_validation(
    *,
    tool_name: str,
    model: type[BaseModel],
    handler: Callable[..., str],
    raw_args: Any,
) -> ToolOutcome:
    """校验 → 执行 → 兜住异常，三步都不会把异常抛给 /chat。"""
    # 1) 参数必须是 JSON 对象。模型偶尔会传一个 JSON 数组或裸字符串，先兜住
    if not isinstance(raw_args, dict):
        logger.warning(f"[工具校验] {tool_name} 的参数不是对象：{type(raw_args).__name__}")
        return ToolOutcome(
            ok=False,
            content=(
                f"[参数校验失败] 工具 {tool_name} 的参数必须是 JSON 对象，"
                f"收到的是 {type(raw_args).__name__}。允许的参数：{_describe_fields(model)}。"
            ),
        )

    # 2) 校验：缺字段 / 错类型 / 多余字段都在这里被挡住
    try:
        parsed = model.model_validate(raw_args)
    except ValidationError as e:
        logger.warning(f"[工具校验] {tool_name} 参数不合法：{e.errors()}")
        return ToolOutcome(ok=False, content=_format_validation_error(tool_name, model, e))

    # 3) 执行：工具内部炸了也只影响这一次调用，不能让整轮请求挂掉
    try:
        return ToolOutcome(ok=True, content=handler(**parsed.model_dump()))
    except Exception as e:  # noqa: BLE001 - 这里要兜住工具的任何异常
        logger.warning(f"[工具执行] {tool_name} 执行失败：{type(e).__name__}: {e}")
        return ToolOutcome(
            ok=False,
            content=(
                f"[工具执行失败] {tool_name} 抛出了异常：{type(e).__name__}: {e}。"
                "请告诉主人这个工具这次没成功，或换一种方式回答，不要编造结果。"
            ),
        )
