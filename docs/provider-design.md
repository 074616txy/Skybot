**核心结论**：结合业界成熟 Agent 与 AI 客户端（PydanticAI、Continue、Cline、Cherry Studio）的工程实践，以及 Skybot 当前的真实代码基线，我拍板采用“同步链路演进 + 协议无关的薄抽象层（`BaseLLMProvider`）+ OpenAI 兼容基类复用 + 显式接管超时与首包前重试”方案。该方案在不破坏现有 `GET /models`、`POST /chat`、`POST /chat/stream` 对外契约与百余项测试的前提下，彻底消除 OpenAI SDK 对象向 `agents/` 的抽象泄漏，并补齐 DeepSeek 与 ChatGPT 的差异化适配、超时控制、受控重试与统一错误边界。

---

### 业界参考与架构选型依据

在正式进入设计稿前，先说明几个从同类开源项目中提炼的“最优解”，它们直接决定了本设计稿的取舍：

* **事件流归一化（参考 PydanticAI / Cline）**：成熟 Agent 绝不把厂商 SDK 的原始 `ChatCompletionChunk` 暴露给 Agent 主循环，而是在 Provider 边界将其收敛为有限的强类型内部事件（文本增量、推理增量、完整工具调用、结束信号）。这样 `skybot.py` 只维护一套工具循环，未来接入 Anthropic 或 Gemini 原生 SDK 时内核零改动。
* **兼容基类 + 厂商钩子（参考 Continue / Cherry Studio）**：DeepSeek 与 OpenAI 同属 OpenAI Chat Completions 协议家族，但细节上存在差异（如 OpenAI 推理系列的参数名 `max_completion_tokens` 与 `temperature` 限制、DeepSeek 的 `reasoning_content` 字段及高峰期过载报错）。最优解不是写两套重复代码，也不是“只改 `base_url`”，而是沉淀一层 `OpenAICompatibleProvider` 基类，由极薄的 `OpenAIProvider` 与 `DeepSeekProvider` 子类通过钩子覆盖参数归一化与异常映射。
* **显式接管重试与流式超时（参考 OpenAI SDK / httpx 工程实践）**：关闭 SDK 隐式内置重试（`max_retries=0`），改由 Skybot 自己的重试守卫精确控制；同时利用 `openai` 客户端底层 `httpx.Timeout(connect, read, write, pool)` 的特性——在流式读取时，`read` 超时天然同时充当**首包超时（TTFT）**与**分片间空闲超时（Chunk Idle）**，既能防止请求假死，又不会误杀持续吐字的长回答。
* **同步链路优先（贴合 Skybot 现状）**：当前整仓（`main.py`、`skybot.py`、`llm.py` 及 4 套验收脚本）均为同步架构，且项目遵循“每次只推进一个明确功能”的节奏。本阶段保持同步接口，将数据结构设计为纯运行环境无关的 `dataclass`，待 P1 做“停止生成”或异步化改造时再平滑切换传输层，改动风险最低。



---

## 一、设计目标

1. **彻底隔离厂商 SDK**：`app/agents/skybot.py` 不再接触 OpenAI SDK 的 `ChatCompletionMessage`、`ChoiceDelta` 等对象，非流式与流式统一消费标准 `LLMResponse` / `LLMStreamEvent`，历史消息统一为纯 `dict`。


2. **统一封装 DeepSeek 与 OpenAI（ChatGPT）**：通过共享基类复用协议解析与流式 `tool_calls` 分片组装，通过厂商子类处理各自的参数怪癖、推理字段与错误细分。
3. **建立可控的超时与重试机制**：配置分级超时（连接超时 + 读取/分片空闲超时），实现带抖动的指数退避重试，并严守**流式首包前重试红线**（已向前端输出任意文本或工具事件后严禁静默重试）。
4. **统一错误体系与友好提示**：将 401/403、400、429、5xx、超时、流中断映射为受控的 `LLMError` 子类，屏蔽底层堆栈与密钥，同时为 `/chat`（HTTP 状态码）和 `/chat/stream`（SSE `error` 事件）提供一致的友好中文提示与 `retryable` 标记。
5. **无缝衔接现有模型切换**：向后兼容现有的 `app/core/models.py`、`LLM_MODELS` 环境变量、`GET /models` 与 `ChatRequest.model_id`，为 P1 界面重做预留模型能力元数据（`capabilities`）。



**本阶段明确不做（Non-Goals）**：不做全链路 `async` 重构；不做跨厂商自动降级回退；不顺手改造 `app/mcp/aihot.py`（留作独立技术债处理）。

---

## 二、方案结构

将当前单文件 `app/core/llm.py` 升级为职责清晰的 `app/core/llm/` 包，同时在 `app/core/llm/__init__.py` 中保留旧函数门面，确保过渡期测试与调用方平滑迁移。

```text
app/core/
├── config.py                    # 新增全局默认超时与重试次数环境变量（可选）
├── models.py                    # 兼容升级 ModelProfile（新增 provider / capabilities / timeout）
└── llm/                         # 替换原 app/core/llm.py（__init__.py 保留兼容导出）
    ├── __init__.py              # 对外门面 + 兼容旧 chat_with_tools / chat_with_tools_stream
    ├── types.py                 # 标准化 LLMRequest / LLMResponse / ToolCallData / LLMStreamEvent
    ├── errors.py                # 统一 LLMError 异常体系与友好文案映射
    ├── retry.py                 # 指数退避 + 抖动策略、流式首包前重试守卫
    ├── base.py                  # BaseLLMProvider 抽象基类
    ├── registry.py              # Provider 工厂与客户端连接池缓存（按 provider + base_url + api_key）
    └── providers/
        ├── __init__.py
        ├── openai_compat.py     # 共享基类：OpenAI 协议调用、流式 tool_calls 按 index 组装、异常归一化
        ├── openai.py            # OpenAI（ChatGPT）特化：参数适配、429 配额/限流细分
        └── deepseek.py          # DeepSeek 特化：reasoning_content 提取、高峰过载识别

```

**分层职责流向**：

* `app/main.py`：建流前调用 `models.resolve(model_id)` 校验模型（保持非法 ID 返回 400）；`/chat` 捕获 `LLMError` 转为对应 HTTP 异常，`/chat/stream` 沿用 SSE 封装。


* `app/agents/skybot.py`：删除 `_consume_stream_once` 中对 OpenAI `delta.tool_calls` 分片拼接的协议耦合代码，改为直接消费 `provider.stream(...)` 产出的标准事件，并在捕获 `LLMError` 时产出带 `code` / `retryable` 的 SSE `error` 事件。


* `app/core/llm/`：全权承接协议差异、流式分片组装、超时、重试与异常归一化。

---

## 三、关键接口定义

### 1. 模型档案与能力元数据（升级 `app/core/models.py`）

在保留原有 `id`、`label`、`model`、`base_url`、`api_key` 五个字段完全不变的前提下，新增三个带安全默认值的可选字段：

```python
from dataclasses import dataclass, field
from typing import Literal

ProviderKind = Literal["openai", "deepseek", "openai_compat"]

@dataclass(frozen=True)
class ModelCapabilities:
    streaming: bool = True
    tool_calling: bool = True
    reasoning: bool = False          # 如 deepseek-reasoner / o3-mini

@dataclass(frozen=True)
class ModelProfile:
    id: str
    label: str
    model: str
    base_url: str
    api_key: str
    provider: ProviderKind = "openai_compat"   # 缺省时根据 base_url 自动推断 deepseek / openai
    capabilities: ModelCapabilities = field(default_factory=ModelCapabilities)
    connect_timeout: float = 10.0
    read_timeout: float = 30.0                 # 流式下同时约束首包超时与分片间空闲超时

```

> **自动推断规则**：`LLM_MODELS` 中若未显式写 `"provider"`，当 `base_url` 包含 `deepseek.com` 时推断为 `"deepseek"`，包含 `openai.com` 时推断为 `"openai"`，其余中转/兼容服务默认 `"openai_compat"`。老配置文件零改动即可生效。

### 2. 标准化请求、响应与事件（`app/core/llm/types.py`）

```python
from dataclasses import dataclass, field
from typing import Any, Literal

@dataclass(frozen=True)
class ToolCallData:
    id: str
    name: str
    raw_arguments: str               # 保留原始 JSON 字符串，供 skybot 软失败校验与自纠回喂

@dataclass(frozen=True)
class LLMRequest:
    messages: list[dict[str, Any]]   # 强制纯 dict 列表，杜绝 SDK 对象混入
    tools: list[dict[str, Any]] | None = None
    temperature: float | None = None
    max_tokens: int | None = None

@dataclass(frozen=True)
class LLMResponse:
    content: str
    tool_calls: list[ToolCallData] = field(default_factory=list)
    reasoning_content: str | None = None
    finish_reason: str = "stop"

# --- 流式标准事件（向上游 skybot 吐出，与 SSE 协议解耦） ---

@dataclass(frozen=True)
class TextDeltaEvent:
    type: Literal["text_delta"] = "text_delta"
    text: str = ""

@dataclass(frozen=True)
class ReasoningDeltaEvent:           # 预留给推理模型，当前可忽略或后续映射为 trace
    type: Literal["reasoning_delta"] = "reasoning_delta"
    text: str = ""

@dataclass(frozen=True)
class ToolCallsReadyEvent:           # 分片在 Provider 内按 index 组装完毕后一次性吐出
    type: Literal["tool_calls_ready"] = "tool_calls_ready"
    tool_calls: list[ToolCallData] = field(default_factory=list)

@dataclass(frozen=True)
class StreamDoneEvent:
    type: Literal["done"] = "done"
    finish_reason: str = "stop"

LLMStreamEvent = (
    TextDeltaEvent | ReasoningDeltaEvent | ToolCallsReadyEvent | StreamDoneEvent
)

```

### 3. Provider 抽象与工厂（`base.py` & `registry.py`）

```python
from abc import ABC, abstractmethod
from collections.abc import Iterator

class BaseLLMProvider(ABC):
    provider_name: str

    @abstractmethod
    def generate(self, request: LLMRequest, profile: ModelProfile) -> LLMResponse:
        """非流式调用：内置超时、重试与异常归一化。"""

    @abstractmethod
    def stream(self, request: LLMRequest, profile: ModelProfile) -> Iterator[LLMStreamEvent]:
        """流式调用：首包产出前允许重试；产出首个事件后中断则抛 LLMStreamInterruptedError。
        调用方 close()（客户端断连）时，finally 必须关闭上游流。"""

# registry.py
def get_provider(profile: ModelProfile) -> BaseLLMProvider:
    """按 profile.provider 返回对应 Provider 实例（内部按 (provider, base_url, api_key, timeouts) 缓存客户端）。"""

```

**厂商钩子设计（在 `OpenAICompatibleProvider` 中预留）**：

* `_build_payload(request, profile, stream) -> dict`：由子类处理参数差异。例如：
* `OpenAIProvider`：对 `o1`/`o3`/`gpt-5` 等推理模型将 `max_tokens` 转为 `max_completion_tokens` 并剔除不兼容的 `temperature`；若 `profile.capabilities.tool_calling` 为 `False` 则不传 `tools`。
* `DeepSeekProvider`：对 `deepseek-reasoner` 剔除不支持的采样参数；解析响应与分片中的 `reasoning_content` 转为 `ReasoningDeltaEvent`。


* `_normalize_error(exc, profile, emitted_any) -> LLMError`：统一将 `openai.APIStatusError`、`APITimeoutError`、`APIConnectionError` 等转为标准 `LLMError`。

### 4. 统一异常体系与协议映射（`app/core/llm/errors.py`）

```python
class LLMError(Exception):
    def __init__(
        self,
        *,
        code: str,                   # 稳定机器可读错误码
        user_message: str,           # 面向前端的友好中文提示（绝不含密钥与内部堆栈）
        detail: str = "",            # 仅写服务端 warning 日志
        retryable: bool = False,     # 是否允许自动重试
        http_status: int = 502,      # 非流式 /chat 映射的 HTTP 状态码
        provider: str = "",
        upstream_status: int | None = None,
    ): ...

```

| 异常子类 | `code` | `retryable` | `/chat` HTTP 码 | 典型上游原因 | 面向前端的 `user_message` |
| --- | --- | --- | --- | --- | --- |
| `LLMTimeoutError` | `llm_timeout` | 是（仅首包前） | 504 | 连接超时 / 首包超时 | 模型响应超时，请稍后重试或切换其他模型。 |
| `LLMRateLimitError` | `llm_rate_limit` | 是 | 429 | HTTP 429 速率限制 | 当前模型请求过于频繁，请稍后再试。 |
| `LLMServiceUnavailableError` | `llm_unavailable` | 是 | 503 | HTTP 500/502/503/504、连接断开 | 模型服务暂时不可用，请稍后重试或切换模型。 |
| `LLMAuthError` | `llm_auth_failed` | 否 | 502 | HTTP 401/403、Key 无效或余额不足 | 模型服务认证失败，请检查后端模型配置。 |
| `LLMContextLengthError` | `llm_context_exceeded` | 否 | 400 | 上下文 Token 超限 | 当前对话过长，已超出模型上下文上限，请新建会话。 |
| `LLMInvalidRequestError` | `llm_invalid_request` | 否 | 400 | HTTP 400、参数或工具不被该模型支持 | 当前模型不支持此次请求参数，请尝试切换模型。 |
| `LLMStreamInterruptedError` | `llm_stream_interrupted` | 否 | 502 | 已产出正文后断连或分片空闲超时 | 回复生成中途中断，已显示的内容已保留，可直接重试。 |

**SSE 事件契约保持向后兼容**：
`skybot.stream_chat()` 捕获 `LLMError` 后发出：

```json
{"type": "error", "code": "llm_timeout", "message": "模型响应超时，请稍后重试或切换其他模型。", "retryable": true}

```

现有 `app/web/app.js` 读取 `payload.message` 无需任何修改即可正常展示友好文案，同时 P1 新界面可利用 `code` 和 `retryable` 渲染“一键重试”或“切换模型”按钮。

### 5. 超时与重试规则（`app/core/llm/retry.py`）

1. **关闭 SDK 隐式重试**：构造 `OpenAI(api_key=..., base_url=..., max_retries=0, timeout=httpx.Timeout(connect=..., read=..., write=10.0, pool=10.0))`。
2. **重试参数**：默认 `max_retries = 2`（最多尝试 3 次），指数退避 `delay = min(0.8 * (2 ** attempt) + random.uniform(0, 0.4), 5.0)`；若上游返回 `Retry-After` 响应头，在不超过 5 秒的前提下优先采纳。
3. **流式首包前重试守卫（核心红线）**：
* 在 `stream()` 循环内维护布尔标志 `emitted_any = False`。
* 仅当 `emitted_any is False` 且捕获的 `LLMError.retryable is True` 时，关闭失败的流、执行退避休眠并重新发起请求。
* 一旦 `yield` 了任意一个 `TextDeltaEvent`、`ReasoningDeltaEvent` 或 `ToolCallsReadyEvent`，立即将 `emitted_any = True`；此后若发生任何读取超时或断流，**严禁重试**，直接抛出 `LLMStreamInterruptedError`。
* `GeneratorExit`（客户端断开连接）必须直接穿透并触发 `finally` 关闭上游流，绝不能被当作异常捕获重试。



---

## 四、关键分歧点的 A/B 方案对比

### 分歧 1：重试与超时控制的归属

| 维度 | 方案 A：禁用 SDK 内置重试，自研重试守卫 + `httpx.Timeout`（推荐） | 方案 B：直接复用 OpenAI SDK 内置重试 / 引入 LiteLLM |
| --- | --- | --- |
| **流式安全性** | 精确控制“首包前重试、首包后禁重试”，杜绝内容重复拼接 | SDK 内置重试无法感知业务事件边界，日志与错误文案不透明 |
| **多厂商一致性** | 未来接 Anthropic / Gemini 时共用同一套 `retry.py` 策略 | 每个厂商 SDK 重试行为各异，容易出现体验漂移 |
| **学习与面试价值** | **高**。流式首包重试边界、抖动退避、双阶段超时均是高分架构设计点 | 低。核心工程细节被第三方黑盒隐藏 |
| **代码成本** | 需多写约 80 行 `retry.py` 及对应单测 | 几乎零代码 |

**判断**：选 **方案 A**。

### 分歧 2：流式 `tool_calls` 分片组装的归属

| 维度 | 方案 A：下沉至 `OpenAICompatibleProvider`，吐出 `ToolCallsReadyEvent`（推荐） | 方案 B：保留在 `skybot.py._consume_stream_once()` 中拼接 |
| --- | --- | --- |
| **职责边界** | `skybot.py` 只管“收到完整工具调用 → 校验分发 → 回喂”，彻底剥离 `piece.index` 等协议细节 | OpenAI 流式协议泄漏在 Agent 内核中，接入非 OpenAI 协议时必须改 Agent |
| **代码简化度** | `skybot.py` 非流式与流式的历史回写逻辑可以统一成纯 `dict`，删掉 SDK 对象兼容分支 | 两套路径数据结构持续割裂（`dict` 与 `ChatCompletionMessage` 混存）

 |
| **改动成本** | 需将 `skybot.py` 中约 35 行分片合并代码迁移到 `openai_compat.py`，并调整 `test_stream.py` 的 Mock 层 | 零迁移成本 |

**判断**：选 **方案 A**。

### 分歧 3：`GET /models` 是否在 P0 立即暴露 `capabilities`

| 维度 | 方案 A：P0-Step 1 保持返回 `{id, label}`，P0-Step 2 按需扩展 `provider`/`capabilities`（推荐） | 方案 B：P0 立即在 `GET /models` 返回完整元数据 |
| --- | --- | --- |
| **测试兼容性** | 现有 `tests/test_models.py` 第 153 行强断言 `set(data["models"][0]) == {"id", "label"}`，分步推进可先保全部旧测试零改动通过

 | 会立即触发 `test_models.py` 断言失败，需同步修改测试契约 |
| **前端配合** | 当前 `app/web/app.js` 只消费 `id` 和 `label`，P1 新 UI 设计稿尚未敲定需要展示哪些能力标签

 | 提前暴露的字段可能与 P1 最终 UI 需求不完全匹配 |

**判断**：选 **方案 A**。后端 `ModelProfile` 先在内部补齐 `provider` 与 `capabilities`，待 P1 界面稿确认后再决定 `GET /models` 对外透出哪些展示字段。

---

## 五、风险、代价与现有代码衔接注意点

以下四点是对照真实源码审计出的关键衔接风险，供落地架构师（白珑/GPT）拆解任务时重点把关：

1. **既有测试的 Monkeypatch 注入点保护**
当前 `test_knowledge_retrieval.py`、`test_session_persistence.py`、`test_tool_validation.py`、`test_stream.py`、`test_ui.py` 均通过直接替换 `skybot_module.chat_with_tools` / `skybot_module.chat_with_tools_stream` 注入假 LLM，而 `test_models.py` 通过替换 `llm.client_for` 注入假客户端。
**缓解**：P0-Step 1 在 `app/core/llm/__init__.py` 中保留 `client_for`、`chat_with_tools`、`chat_with_tools_stream` 的兼容层（或将 `Skybot` 默认通过 `Provider` 调用，同时提供清晰的 `FakeProvider` 注入点），避免一次性改崩 5 套验收脚本。


2. **多轮工具循环的累积耗时与 `MAX_TOOL_ITERATIONS**`
`skybot.py` 允许单次提问最多跑 `MAX_TOOL_ITERATIONS = 3` 轮工具循环。若每轮 LLM 调用触发 2 次重试，极端情况下单次请求耗时可能拉长。
**缓解**：单次调用默认 `max_retries=2` 且单次退避上限 5 秒；同时在日志中记录 `attempt` 与 `provider`，方便定位是哪一轮触发了重试。


3. **非流式工具调用参数 JSON 畸形保持软失败**
现有 `skybot.py` 在 `json.loads` 失败时会向模型回喂一条提示修正参数的 `role="tool"` 消息。因此 `ToolCallData` 刻意保留 `raw_arguments: str`，**不在 Provider 内做 `json.loads` 强校验**，把参数校验与自纠闭环完整留给 `skybot.py` 与 `app/tools/validation.py`。


4. **不支持工具调用的模型防呆**
当用户切换到 `capabilities.tool_calling == False` 的模型（如早期推理模型）时，Provider 在 `_build_payload` 中不传 `tools` 字段，避免上游直接报 HTTP 400；同时可在日志中记录降级提示。

---

## 六、推荐结论与交接路线

建议按 **两步接力** 交付给落地架构师（白珑/GPT）与执行工程师（蓝汐/DeepSeek），确保每一步都有明确的测试绿灯门槛：

1. **P0-Step 1：建立 `app/core/llm/` 抽象层与超时/重试/错误归一化**
* 升级 `app/core/models.py`（向后兼容增加 `provider`、`capabilities`、超时配置）。
* 落地 `app/core/llm/`（`types.py`、`errors.py`、`retry.py`、`base.py`、`registry.py`、`providers/openai_compat.py`、`openai.py`、`deepseek.py`）。
* 重构 `app/agents/skybot.py` 消费标准 `LLMResponse` / `LLMStreamEvent`，消除 SDK 对象混入 `messages`；`app/main.py` 的 `/chat` 接入 `LLMError` 映射，`/chat/stream` 透出结构化 `error` 事件。
* **验收门槛**：原有全部测试脚本（`test_models.py`、`test_stream.py`、`test_tool_validation.py`、`test_session_persistence.py`、`test_knowledge_retrieval.py`、`test_ui.py`）全绿。




2. **P0-Step 2：补齐 Provider 容错专项测试与双厂商实测**
* 新增 `tests/test_llm_provider.py`，覆盖：DeepSeek 与 OpenAI 参数差异、401/429/503/上下文超限错误映射、首包前重试成功、首包后断流严禁重试、客户端断连穿透关闭上游流、禁用 `tool_calling` 模型自动剥离 `tools`。
* 有第二家真实 API Key 时，跑通 DeepSeek + OpenAI 真实切换与流式工具调用联调。



这份设计稿已与你当前代码完全对齐，可以直接转交白珑（GPT）对照真实代码把关并拆解给蓝汐（DeepSeek）执行。如果白珑在对照现有测试夹具或路由细节时提出具体修改意见，随时带回来我们一起微调。