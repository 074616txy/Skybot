"""显式重试策略。

1E 才会真正接进调用链；1A 先定义策略本身，保证后续只改一处。
原则：只重试标记为 retryable 的错误，并且有次数和等待上限。
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class RetryPolicy:
    """指数退避的重试参数。"""

    max_attempts: int = 3
    initial_delay: float = 0.5
    max_delay: float = 8.0
    multiplier: float = 2.0

    def delay_for(self, attempt: int) -> float:
        """第 attempt 次失败后要等多少秒（attempt 从 1 开始）。"""
        exponent = max(attempt - 1, 0)
        return min(self.initial_delay * (self.multiplier**exponent), self.max_delay)

    def should_retry(self, error: BaseException, attempt: int) -> bool:
        """这次失败值不值得再试：看错误标记和剩余次数。"""
        return attempt < self.max_attempts and bool(getattr(error, "retryable", False))


DEFAULT_RETRY_POLICY = RetryPolicy()
