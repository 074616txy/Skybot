# app/tools/workspace.py
# =====================================================
# 树苗阶段 #1：真实项目工作区工具（受路径沙箱与敏感文件红线保护）
#
# 4 个核心工具（统一 ws_ 前缀）：
#   只读（risk="read"）：
#     · ws_list_files  — 列出项目工作区目录内容
#     · ws_read_file   — 读取项目工作区文本文件
#   高危（risk="write" / "exec"，在 ask / accept_edits 模式下需用户审批）：
#     · ws_write_file  — 在工作区内创建或修改文件（原子写）
#     · ws_run_command — 在工作区目录下执行单条命令（带超时）
#
# 安全防线（永远生效，即使在 full_access 档位也不可绕过）：
#   1. 路径沙箱：os.path.realpath + os.path.commonpath，杜绝 ../ 与符号链接逃逸；
#   2. 敏感文件红线：禁止读写 .env / .env.* / .git/ 内部文件，防止密钥泄露。
# =====================================================

from __future__ import annotations

import os
import subprocess
import tempfile
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from app.tools.validation import ToolOutcome, run_with_validation

ToolRisk = Literal["read", "write", "exec"]

TOOL_LIST_FILES = "ws_list_files"
TOOL_READ_FILE = "ws_read_file"
TOOL_WRITE_FILE = "ws_write_file"
TOOL_RUN_COMMAND = "ws_run_command"

WORKSPACE_TOOL_RISKS: dict[str, ToolRisk] = {
    TOOL_LIST_FILES: "read",
    TOOL_READ_FILE: "read",
    TOOL_WRITE_FILE: "write",
    TOOL_RUN_COMMAND: "exec",
}

_SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", ".idea", "dist"}
_MAX_LIST_ENTRIES = 80
_MAX_READ_CHARS = 16000
_MAX_CMD_OUTPUT_CHARS = 4000
_CMD_TIMEOUT_SECONDS = 15


def _is_sensitive_path(rel_parts: tuple[str, ...]) -> bool:
    """安全红线：禁止读写 .env* 与 .git 内部目录。"""
    for part in rel_parts:
        low = part.lower()
        if low == ".git" or low == ".env" or low.startswith(".env."):
            return True
    return False


def resolve_sandbox_path(workspace_root: str | os.PathLike, rel_path: str) -> Path:
    """将相对路径解析为工作区沙箱内的绝对路径，越界或命中敏感文件直接抛 ValueError。"""
    root_real = os.path.realpath(str(workspace_root))
    if not os.path.isdir(root_real):
        raise ValueError(f"项目工作目录不存在或不可访问：{workspace_root}")

    clean_rel = (rel_path or ".").strip()
    if not clean_rel:
        clean_rel = "."

    # 明确拒绝传入与工作区无关的绝对路径（但允许恰好位于工作区内部的绝对路径）
    candidate = Path(clean_rel)
    if not candidate.is_absolute():
        candidate = Path(root_real) / candidate

    target_real = os.path.realpath(str(candidate))
    try:
        common = os.path.commonpath([os.path.normcase(root_real), os.path.normcase(target_real)])
    except ValueError as e:
        raise ValueError(f"路径跨盘符越界：{rel_path!r}") from e

    if common != os.path.normcase(root_real):
        raise ValueError(f"路径越界：不允许访问项目工作区之外的路径（{rel_path!r}）")

    rel = Path(target_real).relative_to(Path(root_real))
    if _is_sensitive_path(rel.parts):
        raise ValueError(f"安全红线拦截：禁止访问敏感文件或目录（{rel_path!r}）")

    return Path(target_real)


def assert_workspace_root_fence(
    candidate_root: str | os.PathLike,
    project_workspace_root: str | os.PathLike,
    *,
    allowed_worktree_path: str | os.PathLike | None = None,
) -> Path:
    """Studio 目录围栏校验：目标操作目录必须严格位于项目 workspace_root（或当前绑定的 worktree）之内。"""
    cand_real = os.path.realpath(str(candidate_root))
    allowed_bases: list[str] = []
    if project_workspace_root and str(project_workspace_root).strip():
        allowed_bases.append(os.path.realpath(str(project_workspace_root)))
    if allowed_worktree_path and str(allowed_worktree_path).strip():
        allowed_bases.append(os.path.realpath(str(allowed_worktree_path)))

    for base_real in allowed_bases:
        try:
            common = os.path.commonpath([os.path.normcase(base_real), os.path.normcase(cand_real)])
            if common == os.path.normcase(base_real):
                return Path(cand_real)
        except ValueError:
            continue

    raise ValueError(
        f"目录围栏拦截：目标目录 {candidate_root!r} 越出项目工作区 workspace_root 边界"
    )


# ---------- Pydantic 参数校验模型 ----------


class ListFilesArgs(BaseModel):
    path: str = Field(default=".", description="相对于项目根目录的子目录路径，默认 '.'")


class ReadFileArgs(BaseModel):
    path: str = Field(..., min_length=1, description="相对于项目根目录的文件路径")
    start_line: int = Field(default=1, ge=1, description="起始行号（从 1 开始）")
    end_line: int = Field(default=200, ge=1, le=2000, description="结束行号（含）")


class WriteFileArgs(BaseModel):
    path: str = Field(..., min_length=1, description="相对于项目根目录的目标文件路径")
    content: str = Field(..., description="要写入的完整文本内容")


class RunCommandArgs(BaseModel):
    command: str = Field(..., min_length=1, max_length=500, description="要在项目根目录执行的单条命令")


# ---------- 提供给 LLM 的工具定义 ----------

WORKSPACE_TOOL_DEFINITIONS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": TOOL_LIST_FILES,
            "description": "列出当前项目工作区指定目录下的文件和文件夹（只读，受工作区沙箱保护）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "相对项目根目录的子目录路径，例如 '.' 或 'app/tools'",
                    }
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": TOOL_READ_FILE,
            "description": "读取当前项目工作区内的文本文件内容（只读，禁止读取 .env 等敏感文件）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "相对项目根目录的文件路径，例如 'README.md'",
                    },
                    "start_line": {
                        "type": "integer",
                        "description": "起始行号（从 1 开始，默认 1）",
                    },
                    "end_line": {
                        "type": "integer",
                        "description": "结束行号（含，默认 200）",
                    },
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": TOOL_WRITE_FILE,
            "description": "在当前项目工作区内创建或修改文本文件（高危写入操作，受用户权限审批与沙箱保护）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "相对项目根目录的文件路径，例如 'notes/todo.md'",
                    },
                    "content": {
                        "type": "string",
                        "description": "要写入的完整文本内容",
                    },
                },
                "required": ["path", "content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": TOOL_RUN_COMMAND,
            "description": "在当前项目工作区根目录执行一条终端命令（高危操作，受用户权限审批与超时保护）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "command": {
                        "type": "string",
                        "description": "要执行的命令，例如 'git status'",
                    }
                },
                "required": ["command"],
            },
        },
    },
]

WORKSPACE_READONLY_TOOL_DEFINITIONS: list[dict] = [
    item
    for item in WORKSPACE_TOOL_DEFINITIONS
    if WORKSPACE_TOOL_RISKS.get(item.get("function", {}).get("name", "")) == "read"
]


# ---------- 具体执行逻辑 ----------


def _exec_list_files(workspace_root: str, args: ListFilesArgs) -> str:
    target = resolve_sandbox_path(workspace_root, args.path)
    if not target.is_dir():
        raise ValueError(f"目标不是目录：{args.path!r}")

    entries: list[str] = []
    for child in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
        if child.name in _SKIP_DIRS or child.name.lower().startswith(".env"):
            continue
        suffix = "/" if child.is_dir() else f" ({child.stat().st_size} B)"
        entries.append(f"{child.name}{suffix}")
        if len(entries) >= _MAX_LIST_ENTRIES:
            entries.append("...（已截断，仅展示前 80 项）")
            break
    if not entries:
        return f"目录 {args.path!r} 为空。"
    return f"目录 {args.path!r} 内容：\n" + "\n".join(f"- {line}" for line in entries)


def _exec_read_file(workspace_root: str, args: ReadFileArgs) -> str:
    target = resolve_sandbox_path(workspace_root, args.path)
    if not target.is_file():
        raise ValueError(f"文件不存在：{args.path!r}")

    raw = target.read_text(encoding="utf-8", errors="replace")
    lines = raw.splitlines()
    start = max(1, args.start_line)
    end = min(len(lines), max(start, args.end_line))
    selected = lines[start - 1 : end]
    numbered = "\n".join(f"{idx}: {text}" for idx, text in enumerate(selected, start=start))
    if len(numbered) > _MAX_READ_CHARS:
        numbered = numbered[:_MAX_READ_CHARS] + "\n...（内容过长已截断）"
    return f"文件 {args.path}（第 {start}-{end} 行，共 {len(lines)} 行）：\n{numbered}"


def _exec_write_file(workspace_root: str, args: WriteFileArgs) -> str:
    target = resolve_sandbox_path(workspace_root, args.path)
    target.parent.mkdir(parents=True, exist_ok=True)

    tmp_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(target.parent),
            prefix=f".{target.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp.write(args.content)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp_name = tmp.name
        os.replace(tmp_name, target)
        tmp_name = None
    finally:
        if tmp_name and os.path.exists(tmp_name):
            try:
                os.remove(tmp_name)
            except OSError:
                pass

    return f"已成功写入文件：{args.path}（{len(args.content)} 字符）"


def _exec_run_command(workspace_root: str, args: RunCommandArgs) -> str:
    root_real = os.path.realpath(str(workspace_root))
    if not os.path.isdir(root_real):
        raise ValueError(f"项目工作目录不存在：{workspace_root}")

    try:
        proc = subprocess.run(
            args.command,
            shell=True,
            cwd=root_real,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=_CMD_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired:
        raise ValueError(f"命令执行超时（超过 {_CMD_TIMEOUT_SECONDS} 秒）：{args.command}")

    output_parts: list[str] = [f"退出码：{proc.returncode}"]
    if proc.stdout.strip():
        output_parts.append("stdout:\n" + proc.stdout.strip())
    if proc.stderr.strip():
        output_parts.append("stderr:\n" + proc.stderr.strip())
    combined = "\n".join(output_parts)
    if len(combined) > _MAX_CMD_OUTPUT_CHARS:
        combined = combined[:_MAX_CMD_OUTPUT_CHARS] + "\n...（输出过长已截断）"
    return combined


def is_workspace_tool(name: str) -> bool:
    return name in WORKSPACE_TOOL_RISKS


def get_tool_risk(name: str) -> ToolRisk:
    return WORKSPACE_TOOL_RISKS.get(name, "read")


def summarize_tool_action(name: str, args: dict) -> str:
    """生成给人类审批卡片展示的一句话操作摘要。"""
    if name == TOOL_WRITE_FILE:
        path = str(args.get("path") or "")
        size = len(str(args.get("content") or ""))
        return f"写入项目文件 {path}（{size} 字符）"
    if name == TOOL_RUN_COMMAND:
        cmd = str(args.get("command") or "")
        return f"在项目目录执行命令：{cmd}"
    if name == TOOL_READ_FILE:
        return f"读取项目文件：{args.get('path') or ''}"
    if name == TOOL_LIST_FILES:
        return f"查看项目目录：{args.get('path') or '.'}"
    return f"调用工具 {name}"


def execute_workspace_tool(workspace_root: str, name: str, raw_args: dict) -> ToolOutcome:
    """带 Pydantic 校验与异常兜底的工作区工具统一入口。"""
    if name == TOOL_LIST_FILES:
        return run_with_validation(
            tool_name=name,
            model=ListFilesArgs,
            handler=lambda **kw: _exec_list_files(workspace_root, ListFilesArgs(**kw)),
            raw_args=raw_args,
        )
    if name == TOOL_READ_FILE:
        return run_with_validation(
            tool_name=name,
            model=ReadFileArgs,
            handler=lambda **kw: _exec_read_file(workspace_root, ReadFileArgs(**kw)),
            raw_args=raw_args,
        )
    if name == TOOL_WRITE_FILE:
        return run_with_validation(
            tool_name=name,
            model=WriteFileArgs,
            handler=lambda **kw: _exec_write_file(workspace_root, WriteFileArgs(**kw)),
            raw_args=raw_args,
        )
    if name == TOOL_RUN_COMMAND:
        return run_with_validation(
            tool_name=name,
            model=RunCommandArgs,
            handler=lambda **kw: _exec_run_command(workspace_root, RunCommandArgs(**kw)),
            raw_args=raw_args,
        )
    return ToolOutcome(False, f"未注册的工作区工具：{name}")
