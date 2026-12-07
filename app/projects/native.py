# app/projects/native.py
# =====================================================
# 对齐 Orca「添加项目」本地原生能力：
#   1. 弹出系统原生「选择文件夹」对话框（Windows / macOS / Linux）
#   2. 创建新项目：在本地磁盘真实创建文件夹并初始化 Git 仓库
#   3. 从 URL 克隆：执行 git clone 到本地目录
# =====================================================

from __future__ import annotations

import json
import os
import platform
import re
import subprocess
import sys
from pathlib import Path


def default_projects_parent_dir() -> str:
    """对齐 Orca 的 ~/orca/projects，Skybot 默认使用 ~/skybot/projects。"""
    return str(Path.home() / "skybot" / "projects")


def current_platform_label() -> str:
    sys_name = platform.system()
    if sys_name == "Windows":
        return "本地 Windows"
    if sys_name == "Darwin":
        return "本地 macOS"
    return "本地 Linux"


def pick_local_folder(
    initial_dir: str | None = None,
    title: str = "选择文件夹",
) -> str | None:
    """在独立子进程中弹出系统原生文件夹选择框，选完返回绝对路径，取消返回 None。"""
    start_dir = ""
    if initial_dir and os.path.isdir(initial_dir):
        start_dir = os.path.abspath(initial_dir)
    else:
        default_dir = default_projects_parent_dir()
        if os.path.isdir(default_dir):
            start_dir = default_dir
        else:
            start_dir = str(Path.home())

    helper = (
        "import json, sys, tkinter as tk; "
        "from tkinter import filedialog; "
        "root = tk.Tk(); root.withdraw(); "
        "root.attributes('-topmost', True); "
        "root.update(); "
        "path = filedialog.askdirectory(title=sys.argv[1], initialdir=sys.argv[2] or None, mustexist=True); "
        "root.destroy(); "
        "print(json.dumps({'path': path or None}, ensure_ascii=False))"
    )
    proc = subprocess.run(
        [sys.executable, "-c", helper, title, start_dir],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=300,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"无法打开系统文件夹选择器：{proc.stderr.strip() or proc.stdout.strip()}")

    lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
    if not lines:
        return None
    data = json.loads(lines[-1])
    raw_path = data.get("path")
    if not raw_path:
        return None
    return os.path.normpath(str(raw_path))


_SAFE_FOLDER_NAME = re.compile(r'^[^<>:"/\\|?*\x00-\x1f]+$')


def create_new_project_folder(
    name: str,
    parent_dir: str | None = None,
    init_git: bool = True,
) -> Path:
    """真正在磁盘上创建新项目目录，并可选执行 git init。"""
    clean_name = name.strip()
    if not clean_name or clean_name in (".", "..") or not _SAFE_FOLDER_NAME.match(clean_name):
        raise ValueError(f"非法的项目文件夹名称：{name!r}")

    base = Path((parent_dir or "").strip() or default_projects_parent_dir()).expanduser()
    base.mkdir(parents=True, exist_ok=True)
    target = (base / clean_name).resolve()

    # 防止路径穿越跳出父目录
    base_resolved = base.resolve()
    if os.path.normcase(str(target.parent)) != os.path.normcase(str(base_resolved)):
        raise ValueError(f"项目路径越界：{clean_name!r}")
    if target.exists():
        raise ValueError(f"目标文件夹已存在：{target}")

    target.mkdir(parents=True, exist_ok=False)

    if init_git:
        try:
            subprocess.run(
                ["git", "init"],
                cwd=str(target),
                capture_output=True,
                text=True,
                timeout=15,
            )
        except Exception:
            # 没装 git 或初始化失败不影响文件夹创建
            pass

    return target


def derive_repo_name_from_url(url: str) -> str:
    clean = url.strip().rstrip("/")
    tail = clean.split("/")[-1] if "/" in clean else clean.split(":")[-1]
    if tail.endswith(".git"):
        tail = tail[:-4]
    tail = tail.strip()
    if not tail or not _SAFE_FOLDER_NAME.match(tail):
        raise ValueError("无法从仓库 URL 推断合法的项目名，请手动填写目录名")
    return tail


def clone_git_project(
    url: str,
    parent_dir: str | None = None,
    folder_name: str | None = None,
) -> Path:
    """使用系统 git 将远程仓库克隆到本地指定父目录。"""
    clean_url = url.strip()
    if not clean_url or clean_url.startswith("-"):
        raise ValueError("请输入合法的 Git 仓库 URL")

    name = (folder_name or "").strip() or derive_repo_name_from_url(clean_url)
    if name in (".", "..") or not _SAFE_FOLDER_NAME.match(name):
        raise ValueError(f"非法的目标目录名：{name!r}")

    base = Path((parent_dir or "").strip() or default_projects_parent_dir()).expanduser()
    base.mkdir(parents=True, exist_ok=True)
    target = (base / name).resolve()
    if target.exists():
        raise ValueError(f"目标文件夹已存在：{target}")

    try:
        proc = subprocess.run(
            ["git", "clone", "--", clean_url, str(target)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
    except FileNotFoundError as e:
        raise RuntimeError("系统未安装 git，无法克隆仓库") from e
    except subprocess.TimeoutExpired as e:
        raise RuntimeError("克隆仓库超时（超过 180 秒），请检查网络连接") from e

    if proc.returncode != 0:
        err = proc.stderr.strip() or proc.stdout.strip() or f"exit {proc.returncode}"
        raise RuntimeError(f"git clone 失败：{err}")

    return target


_TREE_SKIP_NAMES = {".git", "node_modules", "__pycache__", ".venv", "venv", ".idea"}


def build_project_file_tree(
    workspace_root: str,
    *,
    max_depth: int = 4,
    max_nodes: int = 300,
) -> list[dict]:
    """扫描项目工作区目录，返回前端文件树节点（跳过 .git / .env* / node_modules 等）。"""
    root_path = Path(os.path.realpath(workspace_root))
    if not root_path.is_dir():
        return []

    counter = {"count": 0}

    def walk(dir_path: Path, depth: int) -> list[dict]:
        if depth > max_depth or counter["count"] >= max_nodes:
            return []
        try:
            children = sorted(
                dir_path.iterdir(),
                key=lambda p: (not p.is_dir(), p.name.lower()),
            )
        except OSError:
            return []

        nodes: list[dict] = []
        for entry in children:
            if counter["count"] >= max_nodes:
                break
            low = entry.name.lower()
            if entry.name in _TREE_SKIP_NAMES or low == ".env" or low.startswith(".env."):
                continue
            rel = entry.relative_to(root_path).as_posix()
            counter["count"] += 1
            if entry.is_dir():
                sub = walk(entry, depth + 1) if depth < max_depth else []
                nodes.append(
                    {
                        "name": entry.name,
                        "path": rel,
                        "is_dir": True,
                        "children": sub,
                    }
                )
            else:
                try:
                    size = entry.stat().st_size
                except OSError:
                    size = 0
                nodes.append(
                    {
                        "name": entry.name,
                        "path": rel,
                        "is_dir": False,
                        "size": size,
                    }
                )
        return nodes

    return walk(root_path, 1)

