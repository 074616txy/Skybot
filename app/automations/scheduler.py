# app/automations/scheduler.py
# =====================================================
# B3-2 轻量本机时钟自动化调度器
#
# 核心规则（严格对齐交接单 B3-2）：
#   1. 仅在 Skybot 运行时触发，错过的执行绝不补跑（> live_grace_sec 直接跳至下一周期或暂停）；
#   2. 每次执行续接该自动化专属的持久化会话（auto-{id}）；
#   3. 连续失败 3 次置顶「要处理」并自动推送 high/error 事项到 NavRail 收件箱；
#      后续恢复成功时自动将对应收件箱告警标为 done。
# =====================================================

from __future__ import annotations

import logging
import threading
import time
from datetime import datetime
from typing import Any, Callable

from app.automations.store import (
    AutomationConflictError,
    AutomationNotFoundError,
    AutomationStore,
    format_iso,
    local_tzinfo,
    now_local,
    parse_iso_dt,
)

logger = logging.getLogger(__name__)


class AutomationScheduler:
    """本机轻量定时调度器。"""

    def __init__(
        self,
        store: AutomationStore,
        runner: Callable[[dict[str, Any]], tuple[bool, str]],
        *,
        inbox_store: Any = None,
        poll_interval_sec: float = 15.0,
        live_grace_sec: float = 90.0,
    ):
        self.store = store
        self.runner = runner
        self.inbox_store = inbox_store
        self.poll_interval_sec = max(1.0, float(poll_interval_sec))
        self.live_grace_sec = max(10.0, float(live_grace_sec))

        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._running_lock = threading.Lock()
        self._running_ids: set[str] = set()

    def get_running_ids(self) -> set[str]:
        with self._running_lock:
            return set(self._running_ids)

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(
            target=self._loop,
            name="skybot-automation-scheduler",
            daemon=True,
        )
        self._thread.start()

    def stop(self, timeout: float = 2.0) -> None:
        self._stop_event.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=timeout)
        self._thread = None

    def _loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                self.tick()
            except Exception as exc:
                logger.warning(f"[AutomationScheduler] tick 异常：{type(exc).__name__}: {exc}")
            self._stop_event.wait(self.poll_interval_sec)

    def _sync_inbox_on_result(
        self,
        record: dict[str, Any],
        *,
        escalated: bool,
        recovered: bool,
        error_msg: str | None,
    ) -> dict[str, Any]:
        if self.inbox_store is None:
            return record

        auto_id = str(record["id"])
        existing_inbox_id = record.get("inbox_item_id")

        if escalated or (
            record.get("status") == "needs_attention"
            and int(record.get("consecutive_failures") or 0) >= 3
            and not existing_inbox_id
        ):
            failures = int(record.get("consecutive_failures") or 3)
            try:
                created = self.inbox_store.create_item(
                    kind="error",
                    status="needs_you",
                    priority="high",
                    title=f"自动化连续失败 {failures} 次：{record['name']}",
                    body=(
                        f"定时自动化「{record['name']}」已连续失败 {failures} 次并暂停继续调度，"
                        f"最近报错：{error_msg or record.get('last_error') or '执行失败'}。"
                    ),
                    bot_id=record.get("bot_id"),
                    bot_name=record.get("bot_name"),
                    project_id=record.get("project_id"),
                    project_name=record.get("project_name"),
                    session_id=record.get("session_id"),
                )
                return self.store.update_automation(
                    auto_id,
                    {"inbox_item_id": created["id"]},
                    running_ids=self.get_running_ids(),
                )
            except Exception as exc:
                logger.warning(f"[AutomationScheduler] 同步 Inbox 失败告警异常：{exc}")

        if recovered and existing_inbox_id:
            try:
                self.inbox_store.append_timeline_entry(
                    str(existing_inbox_id),
                    actor="system",
                    actor_name="自动化引擎",
                    text=f"自动化「{record['name']}」已重新运行成功，自动解除「要处理」状态。",
                    status_after="done",
                )
                return self.store.update_automation(
                    auto_id,
                    {"inbox_item_id": None},
                    running_ids=self.get_running_ids(),
                )
            except Exception as exc:
                logger.warning(f"[AutomationScheduler] 关闭 Inbox 告警异常：{exc}")

        return record

    def _execute_record(
        self,
        record: dict[str, Any],
        *,
        trigger: str,
        now: datetime | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        auto_id = str(record["id"])
        with self._running_lock:
            if auto_id in self._running_ids:
                raise AutomationConflictError(f"自动化「{record.get('name') or auto_id}」正在运行中，请稍候")
            self._running_ids.add(auto_id)

        start_dt = now if now is not None else now_local()
        if start_dt.tzinfo is None:
            start_dt = start_dt.replace(tzinfo=local_tzinfo())
        t0 = time.perf_counter()
        ok = False
        summary = ""
        err_msg: str | None = None

        try:
            ok, output = self.runner(record)
            text = str(output or "").strip()
            if ok:
                summary = (text[:600] + "…") if len(text) > 600 else (text or "执行成功")
            else:
                err_msg = text[:400] if text else "自动化执行失败"
                summary = err_msg
        except Exception as exc:
            ok = False
            err_msg = f"{type(exc).__name__}: {exc}"[:400]
            summary = err_msg
        finally:
            with self._running_lock:
                self._running_ids.discard(auto_id)

        elapsed_ms = max(1, int((time.perf_counter() - t0) * 1000))
        end_dt = now if now is not None else now_local()
        if end_dt.tzinfo is None:
            end_dt = end_dt.replace(tzinfo=local_tzinfo())

        updated, run_entry, escalated, recovered = self.store.record_run_result(
            auto_id,
            trigger=trigger,
            ok=ok,
            summary=summary,
            error=err_msg,
            started_at=format_iso(start_dt),
            finished_at=format_iso(end_dt),
            duration_ms=elapsed_ms,
            now=end_dt,
        )
        updated = self._sync_inbox_on_result(
            updated,
            escalated=escalated,
            recovered=recovered,
            error_msg=err_msg,
        )
        return updated, run_entry

    def run_now(self, auto_id: str, *, now: datetime | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
        rec = self.store.get_automation(auto_id, running_ids=self.get_running_ids())
        if rec is None:
            raise AutomationNotFoundError(f"自动化 {auto_id!r} 不存在")
        return self._execute_record(rec, trigger="manual", now=now)

    def tick(self, *, now: datetime | None = None) -> list[dict[str, Any]]:
        ref_now = now if now is not None else now_local()
        if ref_now.tzinfo is None:
            ref_now = ref_now.replace(tzinfo=local_tzinfo())

        self.store.sweep_auto_archive(now=ref_now)
        items, _ = self.store.list_automations(
            status="active",
            include_archived=False,
            running_ids=self.get_running_ids(),
            now=ref_now,
        )

        triggered_runs: list[dict[str, Any]] = []
        for rec in items:
            if not rec.get("enabled") or rec.get("status") != "active":
                continue
            auto_id = str(rec["id"])
            if auto_id in self.get_running_ids():
                continue

            next_iso = rec.get("next_run_at")
            if not next_iso:
                if rec.get("schedule_type") == "cron" and rec.get("cron_expr"):
                    self.store.advance_scheduled_slot(auto_id, now=ref_now)
                continue

            due_dt = parse_iso_dt(str(next_iso))
            if due_dt is None:
                continue

            lag_seconds = (ref_now - due_dt).total_seconds()
            if lag_seconds < 0:
                continue

            # 错过执行不补跑（应用关闭期间过期 > live_grace_sec）
            if lag_seconds > self.live_grace_sec:
                logger.info(
                    f"[AutomationScheduler] {auto_id} 已错过预定时间 {int(lag_seconds)}s，按规则不补跑，直接推进下一周期"
                )
                self.store.advance_scheduled_slot(
                    auto_id,
                    now=ref_now,
                    missed_note="错过预定时间（应用未运行，按规则不补跑）",
                )
                continue

            # 实时到达窗口：先推进 next_run_at 防止并发 tick 重复触发，再运行本轮
            fresh = self.store.advance_scheduled_slot(auto_id, now=ref_now)
            try:
                _, run_entry = self._execute_record(fresh, trigger="scheduled", now=ref_now)
                triggered_runs.append(run_entry)
            except AutomationConflictError:
                continue

        return triggered_runs
