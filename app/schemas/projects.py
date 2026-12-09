"""项目空间（由项目管理 Bot）Schema。"""

from typing import Literal, Optional

from pydantic import BaseModel, Field

StudioPermissionLevel = Literal["own", "ask", "accept-edits", "auto", "full-access"]


class ProjectRecord(BaseModel):
    id: str
    name: str
    workspace_path: Optional[str] = None
    description: str = ""
    permission_level: StudioPermissionLevel = "accept-edits"
    created_at: str
    updated_at: str


class ProjectListResponse(BaseModel):
    projects: list[ProjectRecord]


class ProjectCreateRequest(BaseModel):
    id: Optional[str] = None
    name: str = Field(..., min_length=1, max_length=64)
    workspace_path: Optional[str] = Field(default=None, max_length=512)
    description: str = Field(default="", max_length=512)
    permission_level: StudioPermissionLevel = "accept-edits"


class ProjectUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=64)
    workspace_path: Optional[str] = Field(default=None, max_length=512)
    description: Optional[str] = Field(default=None, max_length=512)
    permission_level: Optional[StudioPermissionLevel] = None


class ProjectDefaultsResponse(BaseModel):
    default_parent_dir: str
    platform_label: str


class PickFolderRequest(BaseModel):
    initial_dir: Optional[str] = None
    title: str = "选择文件夹"


class PickFolderResponse(BaseModel):
    path: Optional[str] = None
    name: Optional[str] = None


class ProjectCreateNewRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    parent_dir: Optional[str] = Field(default=None, max_length=512)
    init_git: bool = True


class ProjectCloneRequest(BaseModel):
    url: str = Field(..., min_length=1, max_length=512)
    parent_dir: Optional[str] = Field(default=None, max_length=512)
    name: Optional[str] = Field(default=None, max_length=64)

