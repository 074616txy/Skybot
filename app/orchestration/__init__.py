"""P2 多 Bot 群聊编排引擎（@路由 + local_handoff 接力）。"""

from app.orchestration.group_runner import (
    MAX_HANDOFF_DEPTH,
    resolve_group_members,
    resolve_initial_targets,
    stream_group_chat,
)

__all__ = [
    "MAX_HANDOFF_DEPTH",
    "resolve_group_members",
    "resolve_initial_targets",
    "stream_group_chat",
]
