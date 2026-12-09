"""OpenAI 协议族的共享基类（按设计稿 app/core/llm/providers/openai_compat.py）。

OpenAI、DeepSeek 都走 Chat Completions 协议，公共部分放在这里：
  · 请求参数组装（_build_payload，1F 由厂商子类覆盖）；
  · 非流式调用与 SDK 响应 -> LLMResponse 的标准映射（1B）；
  · 流式 tool_calls 按 index 分片组装（1C）；
  · 异常归一化（_normalize_error，1D）。

1B 只接管非流式；流式仍走 app/core/llm/__init__.py 的兼容门面。
"""

from __future__ import annotations

import time
from collections.abc import Iterator
from typing import TYPE_CHECKING, Any

import httpx
import openai

from app.core.llm.base import BaseLLMProvider
from app.core.llm.errors import (
    LLMAuthError,
    LLMContextLengthError,
    LLMError,
    LLMInvalidRequestError,
    LLMRateLimitError,
    LLMServiceUnavailableError,
    LLMStreamInterruptedError,
    LLMTimeoutError,
)
from app.core.llm.retry import DEFAULT_RETRY_POLICY, RetryPolicy
from app.core.llm.types import (
    LLMRequest,
    LLMResponse,
    LLMStreamEvent,
    LLMUsage,
    ReasoningDeltaEvent,
    StreamDoneEvent,
    TextDeltaEvent,
    ToolCallData,
    ToolCallsReadyEvent,
)
from app.core.usage_ledger import estimate_cost_usd, usage_ledger

if TYPE_CHECKING:
    from app.core.models import ModelProfile


class OpenAICompatibleProvider(BaseLLMProvider):
    provider_name = "openai_compat"
    # 测试可替换成零延迟策略
    retry_policy: RetryPolicy = DEFAULT_RETRY_POLICY

    def generate(self, request: LLMRequest, profile: "ModelProfile") -> LLMResponse:
        """非流式调用：调用上游并把 SDK 响应收敛成标准 LLMResponse。

        重试只发生在整次调用失败、且 Agent 允许静默重试时；
        失败响应没有对外产出，所以这里不涉及“已输出”红线。
        """
        client = self._client_for(profile)
        payload = self._build_payload(request, profile, stream=False)
        started = time.perf_counter()
        attempt = 0
        while True:
            try:
                response = client.chat.completions.create(**payload)
                llm_resp = self._to_llm_response(response)
                self._record_ledger(
                    request,
                    profile,
                    status="ok",
                    started=started,
                    usage=llm_resp.usage,
                )
                return llm_resp
            except Exception as exc:  # noqa: BLE001 - 交给 _normalize_error 归类
                error = self._normalize_error(exc, profile, emitted_any=False)
                if not getattr(request, "allow_retry", True) or not self.retry_policy.should_retry(error, attempt):
                    self._record_ledger(
                        request,
                        profile,
                        status="error",
                        started=started,
                        error_code=getattr(error, "code", None),
                    )
                    raise error from exc
                delay = self.retry_policy.delay_for(attempt, self._retry_after(exc))
                attempt += 1
                time.sleep(delay)

    def stream(
        self, request: LLMRequest, profile: "ModelProfile"
    ) -> Iterator[LLMStreamEvent]:
        """流式调用：按 index 组装工具分片，产出归一化事件。

        事件顺序：文本 / 推理增量按到达顺序即时产出；
        工具分片全部收齐后一次产出 ToolCallsReadyEvent；
        最后产出 StreamDoneEvent。

        - 重复的非空 ID 取最后一次（沿用现行行为）；
        - ToolCallData 保留 raw_arguments，不做 json.loads 强校验；
        - 推理内容只走 ReasoningDeltaEvent，不并入文本。
        - 重试红线：本次流一旦产出过任何事件，就不再重试；
          Agent 跨回合的“已输出文字 / trace”通过 request.allow_retry 传入。
        - 用 try/finally 关闭上游流：正常结束、异常、客户端断连都会释放连接。
        """
        client = self._client_for(profile)
        payload = self._build_payload(request, profile, stream=True)
        started = time.perf_counter()
        attempt = 0
        while True:
            stream = None
            emitted_any = False
            last_usage: LLMUsage | None = None
            try:
                stream = client.chat.completions.create(**payload, stream=True)
                calls: dict[int, dict[str, str]] = {}
                finish_reason = "stop"
                for chunk in stream:
                    chunk_usage = self._extract_usage(chunk)
                    if chunk_usage is not None:
                        last_usage = chunk_usage

                    if not getattr(chunk, "choices", None):
                        continue
                    choice = chunk.choices[0]
                    if getattr(choice, "finish_reason", None):
                        finish_reason = choice.finish_reason

                    delta = getattr(choice, "delta", None)
                    if delta is None:
                        continue

                    reasoning = getattr(delta, "reasoning_content", None)
                    if reasoning:
                        emitted_any = True
                        yield ReasoningDeltaEvent(text=reasoning)

                    content = getattr(delta, "content", None)
                    if content:
                        emitted_any = True
                        yield TextDeltaEvent(text=content)

                    for piece in getattr(delta, "tool_calls", None) or []:
                        self._merge_tool_piece(calls, piece)

                if calls:
                    emitted_any = True
                    yield ToolCallsReadyEvent(
                        tool_calls=[
                            ToolCallData(
                                id=slot["id"],
                                name=slot["name"],
                                raw_arguments=slot["arguments"],
                            )
                            for _, slot in sorted(calls.items())
                        ]
                    )
                self._record_ledger(
                    request,
                    profile,
                    status="ok",
                    started=started,
                    usage=last_usage,
                )
                emitted_any = True
                yield StreamDoneEvent(finish_reason=finish_reason or "stop", usage=last_usage)
                return
            except Exception as exc:  # noqa: BLE001 - 统一映射后再决定是否重试
                error = self._normalize_error(
                    exc, profile, emitted_any=emitted_any
                )
                can_retry = (
                    not emitted_any
                    and getattr(request, "allow_retry", True)
                    and self.retry_policy.should_retry(error, attempt)
                )
                if not can_retry:
                    self._record_ledger(
                        request,
                        profile,
                        status="error",
                        started=started,
                        usage=last_usage,
                        error_code=getattr(error, "code", None),
                    )
                    raise error from exc
                delay = self.retry_policy.delay_for(attempt, self._retry_after(exc))
                attempt += 1
                # 先关闭失败的上游流（finally），退避后再发起新请求
                time.sleep(delay)
            finally:
                close = getattr(stream, "close", None)
                if callable(close):
                    close()

    @staticmethod
    def _retry_after(exc: BaseException) -> float | None:
        """读取上游 Retry-After（秒）；解析不了就返回 None 走指数退避。"""
        response = getattr(exc, "response", None)
        headers = getattr(response, "headers", None)
        if not headers:
            return None
        raw = headers.get("retry-after")
        if raw is None:
            return None
        try:
            return float(raw)
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _merge_tool_piece(calls: dict[int, dict[str, str]], piece: Any) -> None:
        """把一个工具分片合并进按 index 分组的槽位。

        name / arguments 是增量，累加；
        ID 重复出现时以最后一次非空值为准（现有测试与线上行为都依赖这一点）。
        """
        index = getattr(piece, "index", 0)
        slot = calls.setdefault(index, {"id": "", "name": "", "arguments": ""})
        piece_id = getattr(piece, "id", None)
        if piece_id:
            slot["id"] = piece_id
        function = getattr(piece, "function", None)
        if function is None:
            return
        name = getattr(function, "name", None)
        if name:
            slot["name"] += name
        arguments = getattr(function, "arguments", None)
        if arguments:
            slot["arguments"] += arguments

    # ---------- 内部步骤 ----------

    def _client_for(self, profile: "ModelProfile") -> Any:
        """从 registry 取客户端：超时与连接池按档案区分，测试替换 registry.create_client。"""
        from app.core.llm import registry

        return registry.create_client(profile)

    def _build_payload(
        self, request: LLMRequest, profile: "ModelProfile", *, stream: bool
    ) -> dict[str, Any]:
        """组装上游请求参数；1F 由厂商子类覆盖差异。"""
        payload: dict[str, Any] = {
            "model": profile.model,
            "messages": request.messages,
        }
        # 不支持工具的档案不传 tools，避免上游直接报 400
        supports_tools = getattr(profile.capabilities, "tool_calling", True)
        if request.tools and supports_tools:
            payload["tools"] = request.tools
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.max_tokens is not None:
            payload["max_tokens"] = request.max_tokens
        return payload

    @staticmethod
    def _uget(obj: Any, key: str) -> Any:
        if obj is None:
            return None
        if isinstance(obj, dict):
            return obj.get(key)
        return getattr(obj, key, None)

    @classmethod
    def _extract_usage(cls, obj: Any) -> LLMUsage | None:
        raw = cls._uget(obj, "usage")
        if raw is None:
            return None
        try:
            in_tok = int(cls._uget(raw, "prompt_tokens") or cls._uget(raw, "input_tokens") or 0)
            out_tok = int(cls._uget(raw, "completion_tokens") or cls._uget(raw, "output_tokens") or 0)
            comp_details = cls._uget(raw, "completion_tokens_details")
            rs_tok = int(cls._uget(comp_details, "reasoning_tokens") or cls._uget(raw, "reasoning_tokens") or 0)
            prompt_details = cls._uget(raw, "prompt_tokens_details")
            cr_tok = int(
                cls._uget(prompt_details, "cached_tokens")
                or cls._uget(raw, "prompt_cache_hit_tokens")
                or cls._uget(raw, "cache_read_tokens")
                or 0
            )
            cw_tok = int(
                cls._uget(raw, "cache_creation_input_tokens")
                or cls._uget(raw, "cache_write_tokens")
                or 0
            )
            return LLMUsage(
                input_tokens=max(0, in_tok),
                output_tokens=max(0, out_tok),
                reasoning_tokens=max(0, rs_tok),
                cache_read_tokens=max(0, cr_tok),
                cache_write_tokens=max(0, cw_tok),
            )
        except (TypeError, ValueError):
            return None

    def _record_ledger(
        self,
        request: LLMRequest,
        profile: "ModelProfile",
        *,
        status: str,
        started: float,
        usage: LLMUsage | None = None,
        error_code: str | None = None,
    ) -> None:
        tele = getattr(request, "telemetry", None) or {}
        if not isinstance(tele, dict):
            tele = {}
        dur_ms = int(round((time.perf_counter() - started) * 1000))
        u = usage or LLMUsage()
        model_key = str(getattr(profile, "id", None) or getattr(profile, "model", None) or "default")
        upstream_model = str(getattr(profile, "model", None) or model_key)
        cost = estimate_cost_usd(
            channel="api",
            model_id=upstream_model,
            input_tokens=u.input_tokens,
            output_tokens=u.output_tokens,
            reasoning_tokens=u.reasoning_tokens,
            cache_read_tokens=u.cache_read_tokens,
        )
        usage_ledger.record(
            channel="api",
            agent_id=str(getattr(profile, "provider", None) or self.provider_name),
            model_id=model_key,
            bot_id=tele.get("bot_id"),
            session_id=tele.get("session_id"),
            project_id=tele.get("project_id"),
            workspace_mode=tele.get("workspace_mode"),
            reasoning_effort=getattr(request, "reasoning_effort", None),
            status="error" if status == "error" else "ok",
            duration_ms=dur_ms,
            input_tokens=u.input_tokens,
            output_tokens=u.output_tokens,
            reasoning_tokens=u.reasoning_tokens,
            cache_read_tokens=u.cache_read_tokens,
            cache_write_tokens=u.cache_write_tokens,
            estimated_cost_usd=cost,
            error_code=error_code,
        )

    def _to_llm_response(self, response: Any) -> LLMResponse:
        """SDK 响应 -> LLMResponse。

        reasoning_content 单独放进 LLMResponse 的对应字段：
        不并入 content，也不回写历史，保证正文与后续消息干净。
        """
        choice = response.choices[0]
        message = choice.message
        tool_calls = [
            ToolCallData(
                id=getattr(call, "id", "") or "",
                name=getattr(getattr(call, "function", None), "name", "") or "",
                # 保留上游原文，参数校验与自纠仍由 Agent 负责
                raw_arguments=(
                    getattr(getattr(call, "function", None), "arguments", "") or ""
                ),
            )
            for call in (getattr(message, "tool_calls", None) or [])
        ]
        return LLMResponse(
            content=getattr(message, "content", None) or "",
            tool_calls=tool_calls,
            reasoning_content=getattr(message, "reasoning_content", None),
            finish_reason=getattr(choice, "finish_reason", None) or "stop",
            usage=self._extract_usage(response),
        )

    def _normalize_error(
        self, exc: BaseException, profile: "ModelProfile", *, emitted_any: bool = False
    ) -> BaseException:
        """把 SDK / httpx 异常映射成统一 LLMError。

        - 已经吐过内容的中断不能再伪装成“可重试”，统一成 LLMStreamInterruptedError；
        - user_message 只写面向用户的中文，不包含密钥、地址和堆栈；
        - 原始异常信息只进 detail，供服务端日志使用。
        """
        if isinstance(exc, LLMError):
            return exc

        status = getattr(getattr(exc, "response", None), "status_code", None)
        detail = f"{type(exc).__name__}: {exc}"
        common = {
            "detail": detail,
            "provider": getattr(profile, "provider", ""),
            "upstream_status": status,
        }

        if emitted_any:
            return LLMStreamInterruptedError(**common)

        if isinstance(exc, (openai.APITimeoutError, httpx.TimeoutException)):
            return LLMTimeoutError(**common)
        if isinstance(exc, openai.APIConnectionError):
            return LLMServiceUnavailableError(**common)
        if isinstance(exc, openai.APIStatusError):
            if status in (401, 403):
                return LLMAuthError(**common)
            if status == 429:
                return LLMRateLimitError(**common)
            if status == 400:
                body = str(getattr(exc, "body", "") or "")
                text = f"{exc} {body}".lower()
                if any(
                    marker in text
                    for marker in (
                        "context_length",
                        "maximum context",
                        "too many tokens",
                        "上下文",
                        "token 上限",
                    )
                ):
                    return LLMContextLengthError(**common)
                return LLMInvalidRequestError(**common)
            if status is not None and status >= 500:
                return LLMServiceUnavailableError(**common)
            return LLMInvalidRequestError(**common)

        return LLMError(
            code="llm_error",
            user_message="模型调用失败，请稍后重试。",
            **common,
        )
