"""B2-2 项目 Git Worktree 管理与代码回退引擎（Windows 兼容 + .env 安全隔离）。"""

from __future__ import annotations

import os
import re
import subprocess
import uuid
from pathlib import Path

_BRANCH_RE = re.compile(r"^[A-Za-z0-9._/-]{1,80}$")
_COMMIT_RE = re.compile(r"^[0-9a-fA-F]{7,40}$")


class WorktreeDirtyError(RuntimeError):
    """目标 worktree 存在未提交改动，Git 拒绝无强制删除。"""


def _run_git(cwd: str, args: list[str], *, timeout: int = 15) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-C", cwd, *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def is_git_repo(path: str | None) -> bool:
    if not path or not os.path.isdir(path):
        return False
    try:
        proc = _run_git(path, ["rev-parse", "--is-inside-work-tree"], timeout=5)
        return proc.returncode == 0 and proc.stdout.strip().lower() == "true"
    except Exception:
        return False


def get_head_commit(path: str | None) -> str | None:
    if not path or not os.path.isdir(path):
        return None
    try:
        proc = _run_git(path, ["rev-parse", "HEAD"], timeout=5)
        if proc.returncode == 0:
            val = proc.stdout.strip()
            return val or None
    except Exception:
        pass
    return None


def is_worktree_dirty(path: str) -> bool:
    if not path or not os.path.isdir(path):
        return False
    try:
        proc = _run_git(path, ["status", "--porcelain"], timeout=8)
        return proc.returncode == 0 and bool(proc.stdout.strip())
    except Exception:
        return False


def list_worktrees(repo_path: str | None) -> dict:
    if not repo_path or not is_git_repo(repo_path):
        return {
            "is_git_repo": False,
            "workspace_path": os.path.normpath(repo_path) if repo_path else None,
            "current_branch": None,
            "worktrees": [],
        }

    norm_repo = os.path.normpath(repo_path)
    proc = _run_git(norm_repo, ["worktree", "list", "--porcelain"], timeout=10)
    if proc.returncode != 0:
        return {
            "is_git_repo": False,
            "workspace_path": norm_repo,
            "current_branch": None,
            "worktrees": [],
        }

    entries: list[dict] = []
    cur: dict | None = None
    for raw_line in proc.stdout.splitlines():
        line = raw_line.strip()
        if not line:
            if cur is not None:
                entries.append(cur)
                cur = None
            continue
        if line.startswith("worktree "):
            if cur is not None:
                entries.append(cur)
            raw_p = line[len("worktree "):].strip()
            cur = {
                "path": os.path.normpath(raw_p),
                "branch": None,
                "head": None,
                "is_main": len(entries) == 0,
                "dirty": False,
            }
        elif cur is not None:
            if line.startswith("HEAD "):
                cur["head"] = line[len("HEAD "):].strip() or None
            elif line.startswith("branch "):
                ref = line[len("branch "):].strip()
                if ref.startswith("refs/heads/"):
                    ref = ref[len("refs/heads/"):]
                cur["branch"] = ref or None
    if cur is not None:
        entries.append(cur)

    for wt in entries:
        wt["dirty"] = is_worktree_dirty(wt["path"]) if os.path.isdir(wt["path"]) else False

    current_branch = entries[0]["branch"] if entries else None
    if not current_branch:
        br_proc = _run_git(norm_repo, ["rev-parse", "--abbrev-ref", "HEAD"], timeout=5)
        if br_proc.returncode == 0 and br_proc.stdout.strip() != "HEAD":
            current_branch = br_proc.stdout.strip()

    return {
        "is_git_repo": True,
        "workspace_path": norm_repo,
        "current_branch": current_branch,
        "worktrees": entries,
    }


def _validate_branch_name(branch_name: str) -> str:
    clean = branch_name.strip()
    if (
        not _BRANCH_RE.match(clean)
        or ".." in clean
        or clean.startswith(("/", "-"))
        or clean.endswith(("/", ".lock"))
    ):
        raise ValueError(f"非法的 Git 分支名：{branch_name!r}")
    return clean


def create_worktree(
    repo_path: str,
    *,
    branch_name: str | None = None,
    base_ref: str | None = None,
    session_id: str | None = None,
) -> dict:
    if not repo_path or not is_git_repo(repo_path):
        raise ValueError("当前项目目录不是有效的 Git 仓库，无法创建 Worktree")
    if not get_head_commit(repo_path):
        raise ValueError("当前 Git 仓库尚未有任何提交记录，请先提交初始版本后再创建 Worktree")

    raw_branch = (branch_name or "").strip() or f"skybot/wt-{(session_id or uuid.uuid4().hex)[:12]}"
    branch = _validate_branch_name(raw_branch)

    repo_res = Path(repo_path).resolve()
    safe_slug = re.sub(r"[^A-Za-z0-9._-]+", "-", branch).strip("-._")[:48] or "wt"
    base_wt_dir = repo_res.parent / ".skybot-worktrees" / repo_res.name
    base_wt_dir.mkdir(parents=True, exist_ok=True)
    target = base_wt_dir / safe_slug
    if target.exists():
        target = base_wt_dir / f"{safe_slug}-{uuid.uuid4().hex[:6]}"

    show_ref = _run_git(str(repo_res), ["show-ref", "--verify", "--quiet", f"refs/heads/{branch}"])
    if show_ref.returncode == 0:
        cmd = ["worktree", "add", str(target), branch]
    else:
        cmd = ["worktree", "add", "-b", branch, str(target)]
        if base_ref and base_ref.strip():
            cmd.append(base_ref.strip())

    proc = _run_git(str(repo_res), cmd, timeout=30)
    if proc.returncode != 0:
        detail = proc.stderr.strip() or proc.stdout.strip() or f"exit {proc.returncode}"
        raise RuntimeError(f"创建 worktree 失败：{detail}")

    norm_target = os.path.normpath(str(target))
    return {
        "path": norm_target,
        "branch": branch,
        "head": get_head_commit(norm_target),
        "is_main": False,
        "dirty": False,
    }


def remove_worktree(repo_path: str, worktree_path: str, *, force: bool = False) -> dict:
    if not repo_path or not is_git_repo(repo_path):
        raise ValueError("项目目录不是有效的 Git 仓库")

    info = list_worktrees(repo_path)
    want = os.path.normcase(os.path.abspath(worktree_path))
    matched = next(
        (
            wt
            for wt in info["worktrees"]
            if os.path.normcase(os.path.abspath(wt["path"])) == want
        ),
        None,
    )
    if matched is None:
        raise ValueError(f"未找到对应的 worktree：{worktree_path}")
    if matched.get("is_main"):
        raise ValueError("不能删除主仓库工作区目录")

    target_path = matched["path"]
    if not force and is_worktree_dirty(target_path):
        raise WorktreeDirtyError(
            "该 worktree 存在未提交改动，Git 已拒绝删除以防止代码丢失。请先提交或清理改动，或取消勾选「同时删除此 worktree」。"
        )

    args = ["worktree", "remove"]
    if force:
        args.append("--force")
    args.append(target_path)

    proc = _run_git(repo_path, args, timeout=20)
    if proc.returncode != 0:
        detail = proc.stderr.strip() or proc.stdout.strip() or f"exit {proc.returncode}"
        low = detail.lower()
        if any(k in low for k in ("modified", "untracked", "dirty", "contains")):
            raise WorktreeDirtyError(
                f"Git 拒绝删除未干净的 worktree：{detail}"
            )
        raise RuntimeError(f"删除 worktree 失败：{detail}")

    _run_git(repo_path, ["worktree", "prune"], timeout=10)
    return {"deleted": True, "path": target_path}


def rollback_git_workspace(workspace_path: str, *, target_commit: str | None = None) -> dict:
    if not workspace_path or not is_git_repo(workspace_path):
        raise ValueError("当前目录不是 Git 仓库，无法执行代码回退")
    if not get_head_commit(workspace_path):
        raise ValueError("当前 Git 仓库尚无提交记录，无法回退代码")

    ref = "HEAD"
    if target_commit and target_commit.strip():
        clean_commit = target_commit.strip()
        if not _COMMIT_RE.match(clean_commit):
            raise ValueError(f"非法的提交哈希：{target_commit!r}")
        verify = _run_git(workspace_path, ["rev-parse", "--verify", f"{clean_commit}^{{commit}}"], timeout=8)
        if verify.returncode != 0:
            raise ValueError(f"目标提交不存在：{clean_commit}")
        ref = clean_commit

    reset_proc = _run_git(workspace_path, ["reset", "--hard", ref], timeout=20)
    if reset_proc.returncode != 0:
        detail = reset_proc.stderr.strip() or reset_proc.stdout.strip() or "git reset 失败"
        raise RuntimeError(f"代码回退失败：{detail}")

    # 清理未跟踪文件时保留任何 .env* 敏感文件，遵守安全红线
    clean_proc = _run_git(workspace_path, ["clean", "-fd", "-e", ".env", "-e", ".env.*"], timeout=20)
    if clean_proc.returncode != 0:
        detail = clean_proc.stderr.strip() or clean_proc.stdout.strip() or "git clean 失败"
        raise RuntimeError(f"清理未跟踪文件失败：{detail}")

    return {
        "rolled_back_to": get_head_commit(workspace_path),
        "workspace_path": os.path.normpath(workspace_path),
    }
