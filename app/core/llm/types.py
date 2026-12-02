"""LLM 抽象层共用类型。

1A 只放"所有 Provider 都要用到"的最小结构：厂商、能力、超时，
以及后续非流式 / 流式调用共用的工具调用与结果形状。
具体怎么连上游由 providers/ 里的适配器负责，这里不碰 SDK。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum


class Provider(str, Enum):
    """上游协议 / 厂商。

    继承 str：配置文件里可以直接写 "openai" / "deepseek"，
    比较和序列化都不用额外转换。
    """

    OPENAI = "openai"
    DEEPSEEK = "deepseek"
    # 兼容 OpenAI 协议的中转 / 自建服务：协议一样，但没有可识别的厂商主机名
    OPENAI_COMPAT = "openai_compat"


@dataclass(frozen=True)
class ModelCapabilities:
    """这个档案支持哪些能力。

    目前只描述"请求要不要带工具、能不能流式、有没有推理内容"，
    1F 用它决定给不支持的档案省略 tools 参数。
    """

    supports_tools: bool = True
    supports_streaming: bool = True
    supports_reasoning: bool = False


@dataclass(frozen=True)
class TimeoutConfig:
    """连接与读取空闲超时（秒）。

    读取超时按"多久没收到新数据"定义，不是整轮请求的总耗时；
    1D 才会真正接到客户端上，这里先作为档案配置存在。
    """

    connect_timeout: float = 10.0
    read_timeout: float = 60.0


@dataclass(frozen=True)
class ToolCall:
    """模型请求的一次工具调用。

    arguments 保留上游给的原文（JSON 字符串），不在这一层解析：
    1B 要求适配器保留每轮工具参数原文，解析和纠错仍由 Agent 负责。
    """

    id: str
    name: str
    arguments: str


@dataclass
class ChatResult:
    """一次非流式调用的标准结果（1B 起由 Provider 产出）。"""

    content: str | None = None
    tool_calls: list[ToolCall] = field(default_factory=list)
