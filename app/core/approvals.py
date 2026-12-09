# app/core/approvals.py
# =====================================================
# 树苗阶段 #1：权限拦截策略 + Human-in-the-Loop 审批管理器
#
# 核心设计（对齐 Orca 权限审批机制）：
#   1. 权限判定矩阵（should_require_approval）：
#      - ask（手动审批）：所有工作区工具（读 / 写 / 执行）均需用户确认；
#      - accept_edits（智能护航，默认）：只读放行，写文件与执行命令必须弹窗审批；
#      - auto_approve / full_access（全权放行）：沙箱内自动执行（路径越界与 .env 红线仍拦截）。
#   2. 挂起与恢复（ApprovalManager）：
#      - 工具执行前创建 PendingApproval（带 threading.Event）；
#      - SSE 流先推 approval_required，工作线程在 event.wait(timeout) 挂起；
#      - 前端点击「允许 / 拒绝」调 POST /approvals/{id}，唤醒线程继续流式生成。
# =====================================================

from __future__ import annotations

import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Literal

from app.tools.workspace import ToolRisk, get_tool_risk, is_workspace_tool

ApprovalDecision = Literal["approved", "rejected"]
ApprovalScope = Literal["once", "session"]
ApprovalStatus = Literal["pending", "approved", "rejected", "timeout"]


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def normalize_permission_level(permission_mode: str | None) -> str:
    """将 Studio 5 级水位与传统后端档位统一归一化到规范判定键。"""
    mode = (permission_mode or "accept_edits").strip().lower()
    mapping = {
        "own": "own",
        "readonly": "own",
        "ask": "ask",
        "accept-edits": "accept_edits",
        "accept_edits": "accept_edits",
        "same_as_chat": "accept_edits",
        "auto": "auto_approve",
        "auto_approve": "auto_approve",
        "full-access": "full_access",
        "full_access": "full_access",
        "yolo": "full_access",
    }
    return mapping.get(mode, "accept_edits")


def is_write_or_exec_blocked(
    tool_name: str,
    *,
    workspace_mode: str | None = None,
    permission_mode: str | None = None,
) -> tuple[bool, str]:
    """DS-1 硬权限上限：Flow 随行空间与 Studio own 水位禁止一切代码写盘与高危终端执行。"""
    if not is_workspace_tool(tool_name):
        return False, ""
    risk: ToolRisk = get_tool_risk(tool_name)
    if risk not in ("write", "exec"):
        return False, ""
    ws_mode = (workspace_mode or "").strip().lower()
    if ws_mode == "flow":
        return (
            True,
            f"随行空间（Flow 模式）权限上限拦截：默认只读，禁止 {tool_name} 代码写盘或高危终端执行。如需修改代码请切换至 Studio 工程舱。",
        )
    if normalize_permission_level(permission_mode) == "own":
        return (
            True,
            f"当前权限水位为「仅自身/只读 (own)」，禁止执行 {tool_name}。",
        )
    return False, ""


def should_require_approval(tool_name: str, permission_mode: str | None) -> bool:
    """根据工具风险等级与当前权限档位，判断是否必须暂停等待用户审批。"""
    if not is_workspace_tool(tool_name):
        return False

    risk: ToolRisk = get_tool_risk(tool_name)
    mode = normalize_permission_level(permission_mode)

    if mode in ("auto_approve", "full_access"):
        return False
    if mode in ("ask", "own"):
        # 手动审批 / 只读兜底：不允许未经批准放行写与执行
        return True
    # accept_edits / same_as_chat / 默认智能护航：只读自动放行，写与执行必须审批
    return risk in ("write", "exec")


@dataclass
class PendingApproval:
    id: str
    tool: str
    args: dict[str, Any]
    risk: ToolRisk
    summary: str
    bot_id: str | None = None
    session_id: str | None = None
    project_id: str | None = None
    created_at: str = field(default_factory=_utc_now)
    status: ApprovalStatus = "pending"
    scope: ApprovalScope = "once"
    reason: str = ""
    _event: threading.Event = field(default_factory=threading.Event, repr=False)

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "approval_id": self.id,
            "tool": self.tool,
            "args": self.args,
            "risk": self.risk,
            "summary": self.summary,
            "bot_id": self.bot_id,
            "session_id": self.session_id,
            "project_id": self.project_id,
            "status": self.status,
            "scope": self.scope,
            "reason": self.reason,
            "created_at": self.created_at,
        }


class ApprovalManager:
    """线程安全的审批注册表：连接 SSE 生成器线程与 HTTP 审批接口。"""

    def __init__(self, default_timeout: float = 180.0):
        self.default_timeout = default_timeout
        self._items: dict[str, PendingApproval] = {}
        self._session_allowed_tools: dict[str, set[str]] = {}
        self._lock = threading.Lock()
        self._created_listeners: list[Callable[[PendingApproval], None]] = []
        self._resolved_listeners: list[Callable[[PendingApproval], None]] = []

    def is_session_allowed(self, session_id: str | None, tool_name: str) -> bool:
        """判断该会话是否已授权同类工具「本会话内允许」。"""
        if not session_id or not tool_name:
            return False
        with self._lock:
            return tool_name in self._session_allowed_tools.get(session_id, ())

    def allow_for_session(self, session_id: str | None, tool_name: str) -> None:
        if not session_id or not tool_name:
            return
        with self._lock:
            self._session_allowed_tools.setdefault(session_id, set()).add(tool_name)

    def clear_session_approvals(self, session_id: str) -> None:
        if not session_id:
            return
        with self._lock:
            self._session_allowed_tools.pop(session_id, None)

    def add_listener(
        self,
        *,
        on_created: Callable[[PendingApproval], None] | None = None,
        on_resolved: Callable[[PendingApproval], None] | None = None,
    ) -> None:
        with self._lock:
            if on_created is not None:
                self._created_listeners.append(on_created)
            if on_resolved is not None:
                self._resolved_listeners.append(on_resolved)

    def _emit(self, listeners: list[Callable[[PendingApproval], None]], item: PendingApproval) -> None:
        for cb in listeners:
            try:
                cb(item)
            except Exception:
                # 监听器异常绝不阻断主审批线程
                pass

    def create(
        self,
        *,
        tool: str,
        args: dict[str, Any],
        risk: ToolRisk,
        summary: str,
        bot_id: str | None = None,
        session_id: str | None = None,
        project_id: str | None = None,
    ) -> PendingApproval:
        item = PendingApproval(
            id=f"apr-{uuid.uuid4().hex[:10]}",
            tool=tool,
            args=dict(args),
            risk=risk,
            summary=summary,
            bot_id=bot_id,
            session_id=session_id,
            project_id=project_id,
        )
        with self._lock:
            self._items[item.id] = item
            listeners = list(self._created_listeners)
        self._emit(listeners, item)
        return item

    def wait(self, approval_id: str, timeout: float | None = None) -> ApprovalStatus:
        with self._lock:
            item = self._items.get(approval_id)
        if item is None:
            return "rejected"

        wait_sec = self.default_timeout if timeout is None else timeout
        signaled = item._event.wait(timeout=wait_sec)
        listeners: list[Callable[[PendingApproval], None]] = []
        timed_out = False
        with self._lock:
            if not signaled and item.status == "pending":
                item.status = "timeout"
                item.reason = "审批超时，已自动拒绝"
                timed_out = True
                listeners = list(self._resolved_listeners)
            status = item.status
        if timed_out:
            self._emit(listeners, item)
        return status

    def resolve(
        self,
        approval_id: str,
        decision: ApprovalDecision,
        reason: str = "",
        *,
        scope: ApprovalScope = "once",
    ) -> PendingApproval | None:
        listeners: list[Callable[[PendingApproval], None]] = []
        changed = False
        eff_scope: ApprovalScope = "session" if scope == "session" else "once"
        with self._lock:
            item = self._items.get(approval_id)
            if item is None:
                return None
            if item.status == "pending":
                item.status = decision
                item.scope = eff_scope if decision == "approved" else "once"
                item.reason = reason.strip()
                if decision == "approved" and eff_scope == "session" and item.session_id:
                    self._session_allowed_tools.setdefault(item.session_id, set()).add(item.tool)
                item._event.set()
                changed = True
                listeners = list(self._resolved_listeners)
        if changed:
            self._emit(listeners, item)
        return item

    def cancel(self, approval_id: str, reason: str = "连接已断开，审批已取消") -> None:
        listeners: list[Callable[[PendingApproval], None]] = []
        changed = False
        item: PendingApproval | None = None
        with self._lock:
            item = self._items.get(approval_id)
            if item is not None and item.status == "pending":
                item.status = "rejected"
                item.reason = reason
                item._event.set()
                changed = True
                listeners = list(self._resolved_listeners)
        if changed and item is not None:
            self._emit(listeners, item)

    def list_pending(self) -> list[dict[str, Any]]:
        with self._lock:
            return [
                item.to_public_dict()
                for item in self._items.values()
                if item.status == "pending"
            ]


# 全局单例：供 app/main.py 的 /chat/stream 与 /approvals/{id} 共享
approval_manager = ApprovalManager()
