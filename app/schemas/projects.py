"""项目空间（由项目管理 Bot）Schema。"""

from typing import Optional

from pydantic import BaseModel, Field


class ProjectRecord(BaseModel):
    id: str
    name: str
    workspace_path: Optional[str] = None
    description: str = ""
    created_at: str
    updated_at: str


class ProjectListResponse(BaseModel):
    projects: list[ProjectRecord]


class ProjectCreateRequest(BaseModel):
    id: Optional[str] = None
    name: str = Field(..., min_length=1, max_length=64)
    workspace_path: Optional[str] = Field(default=None, max_length=512)
    description: str = Field(default="", max_length=512)


class ProjectUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=64)
    workspace_path: Optional[str] = Field(default=None, max_length=512)
    description: Optional[str] = Field(default=None, max_length=512)
