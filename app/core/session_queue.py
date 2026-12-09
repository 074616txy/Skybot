"""B2-1 线程安全会话指令队列管理器（排队 / 引导 / 插队 / 撤回 / 报错自动暂停防烧费）。"""

from __future__ import annotations

import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Literal

QueueMode = Literal["queue", "steer", "jump"]
QueueAction = Literal["steer", "jump", "recall", "move"]
QueueResumeAction = Literal["resume", "discard"]


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class _SessionQueueBucket:
    items: list[dict] = field(default_factory=list)
    paused: bool = False
    pause_reason: str | None = None


class SessionQueueManager:
    """按 session_id 隔离的线程安全内存队列。

    设计原则：
      1. 每条入队项在入队瞬间锁定 `{model, channel, cli_agent, reasoning_effort}`；
      2. 报错或手动停止后调用 `pause()`，普通排队项绝不会自动继续消耗额度；
      3. 运行中工具回合之间通过 `consume_pending_steers()` 原子取出所有引导项。
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._queues: dict[str, _SessionQueueBucket] = {}

    def _bucket(self, session_id: str) -> _SessionQueueBucket:
        bucket = self._queues.get(session_id)
        if bucket is None:
            bucket = _SessionQueueBucket()
            self._queues[session_id] = bucket
        return bucket

    @staticmethod
    def _snapshot(session_id: str, bucket: _SessionQueueBucket) -> dict:
        return {
            "session_id": session_id,
            "paused": bucket.paused,
            "pause_reason": bucket.pause_reason,
            "items": [dict(item) for item in bucket.items],
        }

    @staticmethod
    def _steer_insert_index(items: list[dict]) -> int:
        idx = 0
        while idx < len(items) and items[idx].get("mode") in ("jump", "steer"):
            idx += 1
        return idx

    def get_state(self, session_id: str) -> dict:
        with self._lock:
            bucket = self._queues.get(session_id)
            if bucket is None:
                return {
                    "session_id": session_id,
                    "paused": False,
                    "pause_reason": None,
                    "items": [],
                }
            return self._snapshot(session_id, bucket)

    def enqueue(
        self,
        session_id: str,
        *,
        content: str,
        model: str | None = None,
        channel: str | None = None,
        cli_agent: str | None = None,
        reasoning_effort: str | None = None,
        mode: QueueMode = "queue",
    ) -> tuple[dict, dict]:
        cleaned = (content or "").strip()
        if not cleaned:
            raise ValueError("排队指令内容不能为空")
        if mode not in ("queue", "steer", "jump"):
            raise ValueError(f"不支持的队列模式: {mode!r}")

        with self._lock:
            bucket = self._bucket(session_id)
            status = "paused" if bucket.paused and mode == "queue" else "queued"
            record = {
                "id": f"q-{uuid.uuid4().hex[:10]}",
                "session_id": session_id,
                "content": cleaned,
                "model": model,
                "channel": channel,
                "cli_agent": cli_agent,
                "reasoning_effort": reasoning_effort,
                "mode": mode,
                "status": status,
                "created_at": _utc_now(),
            }
            if mode == "jump":
                bucket.items.insert(0, record)
            elif mode == "steer":
                insert_at = self._steer_insert_index(bucket.items)
                bucket.items.insert(insert_at, record)
            else:
                bucket.items.append(record)
            return dict(record), self._snapshot(session_id, bucket)

    def apply_action(
        self,
        session_id: str,
        item_id: str,
        *,
        action: QueueAction,
        target_index: int | None = None,
        direction: str | None = None,
    ) -> tuple[dict | None, dict]:
        with self._lock:
            bucket = self._bucket(session_id)
            idx = next((i for i, it in enumerate(bucket.items) if it.get("id") == item_id), -1)
            if idx < 0:
                raise KeyError(f"排队指令 {item_id!r} 不存在")

            if action == "steer":
                item = bucket.items.pop(idx)
                item["mode"] = "steer"
                item["status"] = "queued"
                insert_at = self._steer_insert_index(bucket.items)
                bucket.items.insert(insert_at, item)
                return dict(item), self._snapshot(session_id, bucket)

            if action == "jump":
                item = bucket.items.pop(idx)
                item["mode"] = "jump"
                item["status"] = "queued"
                bucket.items.insert(0, item)
                return dict(item), self._snapshot(session_id, bucket)

            if action == "recall":
                recalled = bucket.items.pop(idx)
                if not bucket.items:
                    bucket.paused = False
                    bucket.pause_reason = None
                return dict(recalled), self._snapshot(session_id, bucket)

            if action == "move":
                total = len(bucket.items)
                if target_index is not None:
                    dest = max(0, min(total - 1, int(target_index)))
                elif direction == "up":
                    dest = max(0, idx - 1)
                elif direction == "down":
                    dest = min(total - 1, idx + 1)
                else:
                    raise ValueError("move 操作必须提供 target_index 或 direction")
                item = bucket.items.pop(idx)
                bucket.items.insert(dest, item)
                return dict(item), self._snapshot(session_id, bucket)

            raise ValueError(f"不支持的队列操作: {action!r}")

    def pause(self, session_id: str, reason: str | None = None) -> dict:
        with self._lock:
            bucket = self._bucket(session_id)
            if not bucket.items:
                bucket.paused = False
                bucket.pause_reason = None
                return self._snapshot(session_id, bucket)

            bucket.paused = True
            bucket.pause_reason = (reason or "").strip() or "上一轮中断或出错，队列已自动暂停"
            for item in bucket.items:
                item["status"] = "paused"
            return self._snapshot(session_id, bucket)

    def resume(self, session_id: str, action: QueueResumeAction) -> tuple[list[dict], dict]:
        if action not in ("resume", "discard"):
            raise ValueError(f"不支持的恢复操作: {action!r}")

        with self._lock:
            bucket = self._bucket(session_id)
            if action == "resume":
                bucket.paused = False
                bucket.pause_reason = None
                for item in bucket.items:
                    item["status"] = "queued"
                return [], self._snapshot(session_id, bucket)

            discarded = [dict(item) for item in bucket.items]
            bucket.items.clear()
            bucket.paused = False
            bucket.pause_reason = None
            return discarded, self._snapshot(session_id, bucket)

    def dequeue(self, session_id: str, *, allow_jump_when_paused: bool = True) -> tuple[dict | None, dict]:
        with self._lock:
            bucket = self._bucket(session_id)
            if not bucket.items:
                bucket.paused = False
                bucket.pause_reason = None
                return None, self._snapshot(session_id, bucket)

            if bucket.paused:
                head = bucket.items[0]
                if allow_jump_when_paused and head.get("mode") == "jump" and head.get("status") == "queued":
                    popped = bucket.items.pop(0)
                    if not bucket.items:
                        bucket.paused = False
                        bucket.pause_reason = None
                    return dict(popped), self._snapshot(session_id, bucket)
                return None, self._snapshot(session_id, bucket)

            pick_idx = next((i for i, it in enumerate(bucket.items) if it.get("mode") == "jump"), -1)
            if pick_idx < 0:
                pick_idx = next((i for i, it in enumerate(bucket.items) if it.get("mode") == "steer"), -1)
            if pick_idx < 0:
                pick_idx = 0

            popped = bucket.items.pop(pick_idx)
            return dict(popped), self._snapshot(session_id, bucket)

    def consume_pending_steers(self, session_id: str) -> list[dict]:
        with self._lock:
            bucket = self._queues.get(session_id)
            if bucket is None or bucket.paused or not bucket.items:
                return []

            steers: list[dict] = []
            remaining: list[dict] = []
            for item in bucket.items:
                if item.get("mode") == "steer" and item.get("status") == "queued":
                    steers.append(dict(item))
                else:
                    remaining.append(item)
            bucket.items = remaining
            return steers

    def clear_session(self, session_id: str) -> None:
        with self._lock:
            self._queues.pop(session_id, None)


session_queue = SessionQueueManager()
