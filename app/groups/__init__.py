"""群聊存储层（DS-1：data/projects/{project_id}/groups/{group_id}.json 物理隔离）。"""

from app.groups.store import (
    DEFAULT_GROUP_ID,
    DEFAULT_GROUPS_DIR,
    DEFAULT_PROJECTS_DATA_DIR,
    GroupAlreadyExistsError,
    GroupNotFoundError,
    GroupStore,
    GroupStoreError,
    InvalidGroupIdError,
)

__all__ = [
    "DEFAULT_GROUP_ID",
    "DEFAULT_GROUPS_DIR",
    "DEFAULT_PROJECTS_DATA_DIR",
    "GroupAlreadyExistsError",
    "GroupNotFoundError",
    "GroupStore",
    "GroupStoreError",
    "InvalidGroupIdError",
]
