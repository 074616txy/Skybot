"""指数退避 + 抖动策略、流式首包前重试守卫（按设计稿 app/core/llm/retry.py）。

设计稿的三条硬规则：
  1. 关闭 SDK 隐式重试，由本模块统一决策（1E 接到客户端上）；
  2. 默认 max_retries = 2（最多尝试 3 次），退避上限 5 秒；
  3. 流式一旦向前端吐出过任意事件，后续断流严禁静默重试。
"""

from __future__ import annotations

import random
from dataclasses import dataclass

from app.core import config
from app.core.llm.errors import LLMError


@dataclass(frozen=True)
class RetryPolicy:
    """重试参数：次数、指数退避、抖动、单次等待上限。"""

    max_retries: int = 2
    base_delay: float = 0.8
    max_delay: float = 5.0
    jitter: float = 0.4

    def delay_for(self, attempt: int, retry_after: float | None = None) -> float:
        """第 attempt 次重试前等多少秒（attempt 从 0 开始）。

        上游给了 Retry-After 且不超过上限时优先采纳。
        """
        if retry_after is not None:
            return max(0.0, min(float(retry_after), self.max_delay))
        backoff = self.base_delay * (2**max(attempt, 0))
        return min(backoff + random.uniform(0, self.jitter), self.max_delay)

    def should_retry(self, error: BaseException, attempt: int) -> bool:
        """只重试标记为 retryable 的错误，且没超过次数。"""
        return attempt < self.max_retries and bool(getattr(error, "retryable", False))


DEFAULT_RETRY_POLICY = RetryPolicy(max_retries=config.LLM_MAX_RETRIES)


class StreamRetryGuard:
    """流式重试守卫。

    调用方（1E 的 Provider.stream）在每次 yield 事件前调用 mark_emitted()；
    之后即使再遇到可重试错误，也不会重试，只能作为中断向上抛。
    """

    def __init__(self, policy: RetryPolicy = DEFAULT_RETRY_POLICY):
        self.policy = policy
        self.attempt = 0
        self.emitted_any = False

    def mark_emitted(self) -> None:
        """已经发过文字 / 推理 / 工具事件，重试红线生效。"""
        self.emitted_any = True

    def can_retry(self, error: BaseException) -> bool:
        return not self.emitted_any and self.policy.should_retry(error, self.attempt)

    def next_delay(self, retry_after: float | None = None) -> float:
        """登记一次重试并返回等待秒数。"""
        delay = self.policy.delay_for(self.attempt, retry_after)
        self.attempt += 1
        return delay
