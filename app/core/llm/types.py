"""LLM 抽象层共用类型（按设计稿 app/core/llm/types.py）。

目标：Agent 不再接触 OpenAI SDK 的 ChatCompletionMessage / ChoiceDelta，
非流式与流式统一消费这里定义的标准结构，历史消息统一为纯 dict。
1A 只定义结构；Provider 在 1B（非流式）、1C（流式）产出这些类型。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

# 上游厂商 / 模型家族类型：支持按 Bot 绑定厂商与自动识别
ProviderKind = Literal["openai", "deepseek", "gemini", "anthropic", "openai_compat"]


@dataclass(frozen=True)
class ToolCallData:
    """模型请求的一次工具调用。

    raw_arguments 保留上游给的原始 JSON 字符串：
    参数是否合法由 skybot 做软失败校验并回喂模型自纠，
    Provider 不在这里 json.loads，避免把协议层的坏参数变成异常。
    """

    id: str
    name: str
    raw_arguments: str


@dataclass(frozen=True)
class LLMUsage:
    """单次模型调用的 Token 统计（缺失字段默认 0）。"""

    input_tokens: int = 0
    output_tokens: int = 0
    reasoning_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0


@dataclass(frozen=True)
class LLMRequest:
    """一次模型调用的标准入参。"""

    messages: list[dict[str, Any]]  # 强制纯 dict 列表，杜绝 SDK 对象混入历史
    tools: list[dict[str, Any]] | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    # 1E 重试红线：本次调用是否允许静默重试。
    # Agent 在本次 SSE 请求已输出过文字 / 工具轨迹后，会把后续回合置为 False。
    allow_retry: bool = True
    # P0-1：推理强度与用量账本上下文透传
    reasoning_effort: str | None = None
    telemetry: dict[str, Any] | None = None


@dataclass(frozen=True)
class LLMResponse:
    """一次非流式调用的标准结果。"""

    content: str
    tool_calls: list[ToolCallData] = field(default_factory=list)
    reasoning_content: str | None = None
    finish_reason: str = "stop"
    usage: LLMUsage | None = None


# ---------- 流式标准事件（与 SSE 协议解耦） ----------


@dataclass(frozen=True)
class TextDeltaEvent:
    type: Literal["text_delta"] = "text_delta"
    text: str = ""


@dataclass(frozen=True)
class ReasoningDeltaEvent:
    """预留给推理模型；当前可忽略，后续可映射为 trace。"""

    type: Literal["reasoning_delta"] = "reasoning_delta"
    text: str = ""


@dataclass(frozen=True)
class ToolCallsReadyEvent:
    """分片在 Provider 内按 index 组装完毕后一次性吐出。"""

    type: Literal["tool_calls_ready"] = "tool_calls_ready"
    tool_calls: list[ToolCallData] = field(default_factory=list)


@dataclass(frozen=True)
class StreamDoneEvent:
    type: Literal["done"] = "done"
    finish_reason: str = "stop"
    usage: LLMUsage | None = None


LLMStreamEvent = (
    TextDeltaEvent | ReasoningDeltaEvent | ToolCallsReadyEvent | StreamDoneEvent
)
