"""DS-2 工程舱右栏监控引擎：改动 & Diff + 单文件回滚 + 任务树（Run → Task → Dispatch）+ 工具审计。"""

from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from app.projects.worktrees import get_head_commit, is_git_repo, list_worktrees
from app.tools.workspace import resolve_sandbox_path

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
_SAFE_PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_SENSITIVE_KEY_RE = re.compile(r"(key|token|secret|password|passwd|auth|credential|cookie)", re.I)
_SECRET_VALUE_RE = re.compile(
    r"(sk-[A-Za-z0-9]{12,}|ghp_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z\-_]{16,}|AKIA[0-9A-Z]{16})"
)

MonitorTaskStatus = Literal["planned", "in-progress", "waiting", "needs-you", "done", "canceled"]
AuditCategory = Literal["shell", "file", "mcp", "handoff", "other"]


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _default_projects_data_dir() -> Path:
    env_dir = os.environ.get("SKYBOT_PROJECTS_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir)
    return _PROJECT_ROOT / "data" / "projects"


def normalize_task_status(raw: str | None) -> MonitorTaskStatus:
    val = (raw or "").strip().lower()
    if val in ("planned", "pending", "todo", "queued"):
        return "planned"
    if val in ("in-progress", "in_progress", "running", "active", "aligning"):
        return "in-progress"
    if val in ("waiting", "blocked", "paused"):
        return "waiting"
    if val in ("needs-you", "needs_you", "awaiting_confirm", "reviewing", "unread"):
        return "needs-you"
    if val in ("done", "completed", "approved"):
        return "done"
    if val in ("canceled", "cancelled", "failed", "rejected", "archived", "error"):
        return "canceled"
    return "planned"


def categorize_tool_name(tool_name: str) -> AuditCategory:
    low = (tool_name or "").strip().lower()
    if low in ("ws_run_command", "codex:shell", "run_command", "bash", "shell") or any(
        kw in low for kw in ("shell", "command", "bash", "terminal", "exec")
    ):
        return "shell"
    if low in ("ws_list_files", "ws_read_file", "ws_write_file") or any(
        kw in low for kw in ("file", "read_file", "write_file", "list_dir", "edit")
    ):
        return "file"
    if low in ("local_handoff", "local_ask_owner", "dispatch_task", "propose_bot"):
        return "handoff"
    if low.startswith(("mcp:", "mcp__", "local_cli:")) or "mcp" in low:
        return "mcp"
    return "other"


def sanitize_audit_value(val: Any, *, depth: int = 0) -> Any:
    """递归脱敏工具审计入参，严禁在审计日志中留存明文密钥/Token。"""
    if depth > 4:
        return "…"
    if val is None or isinstance(val, (bool, int, float)):
        return val
    if isinstance(val, str):
        redacted = _SECRET_VALUE_RE.sub("***REDACTED***", val)
        return redacted[:400] + ("…" if len(redacted) > 400 else "")
    if isinstance(val, dict):
        out: dict[str, Any] = {}
        for idx, (k, v) in enumerate(val.items()):
            if idx >= 30:
                out["_truncated"] = f"+{len(val) - 30} keys"
                break
            key_str = str(k)
            if _SENSITIVE_KEY_RE.search(key_str):
                out[key_str] = "***REDACTED***"
            else:
                out[key_str] = sanitize_audit_value(v, depth=depth + 1)
        return out
    if isinstance(val, (list, tuple)):
        items = [sanitize_audit_value(item, depth=depth + 1) for item in val[:20]]
        if len(val) > 20:
            items.append(f"…(+{len(val) - 20})")
        return items
    return str(val)[:300]


def _atomic_write_json(path: Path, payload: Any) -> None:
    resolved = path.expanduser().resolve()
    resolved.parent.mkdir(parents=True, exist_ok=True)
    tmp_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(resolved.parent),
            prefix=f".{resolved.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            json.dump(payload, tmp, ensure_ascii=False, indent=2)
            tmp.write("\n")
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp_name = tmp.name
        os.replace(tmp_name, resolved)
        tmp_name = None
    finally:
        if tmp_name and os.path.exists(tmp_name):
            try:
                os.remove(tmp_name)
            except OSError:
                pass


def _is_sensitive_rel(rel_path: str) -> bool:
    parts = [p.lower() for p in Path(rel_path).parts if p not in ("", ".")]
    return any(p == ".git" or p == ".env" or p.startswith(".env.") for p in parts)


def _run_git_raw(cwd: str, args: list[str], *, timeout: int = 15) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-c", "core.quotePath=false", "-C", cwd, *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def _resolve_target_git_root(workspace_root: str, worktree_path: str | None = None) -> str:
    base_real = os.path.realpath(workspace_root)
    if not worktree_path or not str(worktree_path).strip():
        return base_real
    wt_real = os.path.realpath(str(worktree_path).strip())
    if os.path.normcase(wt_real) == os.path.normcase(base_real):
        return wt_real
    info = list_worktrees(base_real)
    for wt in info.get("worktrees") or []:
        cand = os.path.realpath(str(wt.get("path") or ""))
        if cand and os.path.normcase(cand) == os.path.normcase(wt_real):
            return wt_real
    raise ValueError(f"非法的 worktree 路径：不属于当前项目工作区（{worktree_path!r}）")


def _count_diff_lines(diff_text: str) -> tuple[int, int]:
    ins = 0
    dels = 0
    for ln in diff_text.splitlines():
        if ln.startswith(("+++ ", "--- ", "@@ ", "diff --git", "index ")):
            continue
        if ln.startswith("+"):
            ins += 1
        elif ln.startswith("-"):
            dels += 1
    return ins, dels


def _build_untracked_preview(target_root: str, rel_posix: str, max_lines: int = 220) -> tuple[int, str, bool]:
    try:
        full = resolve_sandbox_path(target_root, rel_posix)
        if not full.is_file():
            return 0, "", False
        raw_bytes = full.read_bytes()
    except Exception:
        return 0, "", False

    if b"\x00" in raw_bytes[:2048]:
        return 0, f"--- /dev/null\n+++ b/{rel_posix}\n@@ -0,0 +1,1 @@\n+[Binary file ({len(raw_bytes)} bytes)]", False

    text = raw_bytes.decode("utf-8", errors="replace")
    lines = text.splitlines()
    total = len(lines)
    truncated = total > max_lines
    shown = lines[:max_lines]
    header = f"--- /dev/null\n+++ b/{rel_posix}\n@@ -0,0 +1,{max(1, len(shown))} @@"
    body = "\n".join(f"+{ln}" for ln in shown)
    if truncated:
        body += f"\n+...（共 {total} 行，仅展示前 {max_lines} 行）"
    return total, f"{header}\n{body}" if body else header, truncated


def collect_project_diff(
    workspace_root: str,
    *,
    worktree_path: str | None = None,
    max_diff_chars: int = 24000,
) -> dict[str, Any]:
    """扫描项目 Git 工作区改动，返回分色文件列表（added/modified/deleted）与 unified diff。"""
    target_root = _resolve_target_git_root(workspace_root, worktree_path)
    if not is_git_repo(target_root):
        return {
            "is_git_repo": False,
            "workspace_path": target_root,
            "branch": None,
            "summary": {"added": 0, "modified": 0, "deleted": 0, "insertions": 0, "deletions": 0},
            "files": [],
            "note": "当前目录不是 Git 仓库",
        }

    br_proc = _run_git_raw(target_root, ["rev-parse", "--abbrev-ref", "HEAD"], timeout=6)
    branch = br_proc.stdout.strip() if br_proc.returncode == 0 and br_proc.stdout.strip() != "HEAD" else None
    has_head = get_head_commit(target_root) is not None

    st_proc = _run_git_raw(target_root, ["status", "--porcelain=v1", "-uall"], timeout=12)
    if st_proc.returncode != 0:
        raise RuntimeError(st_proc.stderr.strip() or "读取 Git 改动状态失败")

    files_out: list[dict[str, Any]] = []
    seen_paths: set[str] = set()
    budget = max(2000, int(max_diff_chars))
    added_cnt = 0
    modified_cnt = 0
    deleted_cnt = 0
    total_ins = 0
    total_del = 0

    for raw_line in st_proc.stdout.splitlines():
        if len(raw_line) < 4:
            continue
        code = raw_line[:2]
        raw_path = raw_line[3:].strip()
        if " -> " in raw_path:
            raw_path = raw_path.split(" -> ", 1)[1].strip()
        if raw_path.startswith('"') and raw_path.endswith('"') and len(raw_path) >= 2:
            raw_path = raw_path[1:-1]
        rel_posix = raw_path.replace("\\", "/").lstrip("./")
        if not rel_posix or rel_posix.endswith("/") or rel_posix in seen_paths:
            continue
        if _is_sensitive_rel(rel_posix):
            continue
        seen_paths.add(rel_posix)

        is_untracked = code == "??"
        if is_untracked or "A" in code:
            status = "added"
            added_cnt += 1
        elif "D" in code:
            status = "deleted"
            deleted_cnt += 1
        else:
            status = "modified"
            modified_cnt += 1

        ins = 0
        dels = 0
        diff_text = ""
        truncated = False

        if is_untracked:
            ins, diff_text, truncated = _build_untracked_preview(target_root, rel_posix)
        else:
            diff_args = (
                ["diff", "--no-color", "--no-ext-diff", "-U3", "HEAD", "--", rel_posix]
                if has_head
                else ["diff", "--cached", "--no-color", "--no-ext-diff", "-U3", "--", rel_posix]
            )
            d_proc = _run_git_raw(target_root, diff_args, timeout=10)
            diff_text = d_proc.stdout if d_proc.returncode == 0 else ""
            if not diff_text and status == "modified":
                d2 = _run_git_raw(target_root, ["diff", "--no-color", "--no-ext-diff", "-U3", "--", rel_posix], timeout=8)
                diff_text = d2.stdout if d2.returncode == 0 else ""
            ins, dels = _count_diff_lines(diff_text)

        total_ins += ins
        total_del += dels

        if len(diff_text) > budget:
            diff_text = diff_text[:budget] + "\n...（diff 过长已截断）"
            truncated = True
        budget = max(400, budget - min(budget - 400, len(diff_text)))

        files_out.append(
            {
                "path": rel_posix,
                "status": status,
                "insertions": ins,
                "deletions": dels,
                "diff": diff_text,
                "truncated": truncated,
            }
        )

    return {
        "is_git_repo": True,
        "workspace_path": target_root,
        "branch": branch,
        "summary": {
            "added": added_cnt,
            "modified": modified_cnt,
            "deleted": deleted_cnt,
            "insertions": total_ins,
            "deletions": total_del,
        },
        "files": files_out,
        "note": None,
    }


def revert_project_file(
    workspace_root: str,
    rel_path: str,
    *,
    worktree_path: str | None = None,
) -> dict[str, Any]:
    """受路径沙箱与 .env 安全红线保护的单文件一键回滚。"""
    target_root = _resolve_target_git_root(workspace_root, worktree_path)
    target_file = resolve_sandbox_path(target_root, rel_path)
    root_path = Path(os.path.realpath(target_root))
    rel_posix = target_file.relative_to(root_path).as_posix()
    if not rel_posix or rel_posix == ".":
        raise ValueError("不能对工作区根目录执行单文件回滚")

    if not is_git_repo(target_root):
        raise ValueError("当前目录不是 Git 仓库，无法执行单文件回滚")

    tracked_proc = _run_git_raw(target_root, ["ls-files", "--error-unmatch", "--", rel_posix], timeout=6)
    is_tracked = tracked_proc.returncode == 0
    has_head = get_head_commit(target_root) is not None

    if is_tracked:
        if has_head:
            restore_proc = _run_git_raw(
                target_root,
                ["restore", "--staged", "--worktree", "--source=HEAD", "--", rel_posix],
                timeout=12,
            )
            if restore_proc.returncode != 0:
                _run_git_raw(target_root, ["reset", "-q", "HEAD", "--", rel_posix], timeout=8)
                co_proc = _run_git_raw(target_root, ["checkout", "HEAD", "--", rel_posix], timeout=12)
                if co_proc.returncode != 0:
                    raise RuntimeError(co_proc.stderr.strip() or restore_proc.stderr.strip() or "文件回滚失败")
            return {"reverted": True, "path": rel_posix, "action": "restored"}
        _run_git_raw(target_root, ["reset", "-q", "--", rel_posix], timeout=8)
        if target_file.is_file():
            target_file.unlink()
        return {"reverted": True, "path": rel_posix, "action": "removed_untracked"}

    if target_file.is_file():
        target_file.unlink()
        return {"reverted": True, "path": rel_posix, "action": "removed_untracked"}

    raise ValueError(f"文件 {rel_posix!r} 没有可回滚的改动")


class ProjectMonitorStore:
    """按 project_id 隔离持久化任务运行树（task_runs.json）与工具审计日志（audit_log.jsonl）。"""

    def __init__(self, base_dir: Path | None = None):
        self._explicit_base_dir = Path(base_dir) if base_dir is not None else None
        self._lock = threading.Lock()

    @property
    def base_dir(self) -> Path:
        return self._explicit_base_dir if self._explicit_base_dir is not None else _default_projects_data_dir()

    @staticmethod
    def _validate_project_id(project_id: str) -> str:
        clean = str(project_id or "").strip()
        if not _SAFE_PROJECT_ID_RE.match(clean):
            raise ValueError(f"非法的项目 ID：{project_id!r}")
        return clean

    def _project_dir(self, project_id: str) -> Path:
        pid = self._validate_project_id(project_id)
        return self.base_dir / pid

    def _audit_path(self, project_id: str) -> Path:
        return self._project_dir(project_id) / "audit_log.jsonl"

    def _runs_path(self, project_id: str) -> Path:
        return self._project_dir(project_id) / "task_runs.json"

    def _read_runs_locked(self, project_id: str) -> list[dict[str, Any]]:
        path = self._runs_path(project_id)
        if not path.exists():
            return []
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return []
        if isinstance(data, dict) and isinstance(data.get("runs"), list):
            return [r for r in data["runs"] if isinstance(r, dict) and r.get("run_id")]
        return []

    def _write_runs_locked(self, project_id: str, runs: list[dict[str, Any]]) -> None:
        _atomic_write_json(self._runs_path(project_id), {"runs": runs[-50:]})

    def record_audit_event(
        self,
        project_id: str | None,
        *,
        tool_name: str,
        category: AuditCategory | None = None,
        bot_id: str | None = None,
        session_id: str | None = None,
        group_id: str | None = None,
        args: Any = None,
        exit_code: int | None = None,
        status: Literal["ok", "error", "rejected", "blocked"] = "ok",
        duration_ms: int | None = None,
        summary: str | None = None,
    ) -> dict[str, Any] | None:
        if not project_id or not str(project_id).strip():
            return None
        pid = self._validate_project_id(project_id)
        entry = {
            "id": f"aud_{uuid.uuid4().hex[:10]}",
            "timestamp": _utc_now(),
            "project_id": pid,
            "bot_id": bot_id,
            "session_id": session_id,
            "group_id": group_id,
            "tool_name": str(tool_name or "unknown"),
            "category": category or categorize_tool_name(str(tool_name or "")),
            "args": sanitize_audit_value(args if args is not None else {}),
            "exit_code": exit_code,
            "status": status,
            "duration_ms": duration_ms,
            "summary": sanitize_audit_value(str(summary or "")[:300]) if summary else "",
        }
        path = self._audit_path(pid)
        with self._lock:
            path.parent.mkdir(parents=True, exist_ok=True)
            lines: list[str] = []
            if path.exists():
                try:
                    lines = [ln for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]
                except OSError:
                    lines = []
            lines.append(json.dumps(entry, ensure_ascii=False))
            if len(lines) > 200:
                lines = lines[-200:]
            tmp_name: str | None = None
            try:
                with tempfile.NamedTemporaryFile(
                    mode="w",
                    encoding="utf-8",
                    dir=str(path.parent),
                    prefix=f".{path.name}.",
                    suffix=".tmp",
                    delete=False,
                ) as tmp:
                    tmp.write("\n".join(lines) + "\n")
                    tmp.flush()
                    os.fsync(tmp.fileno())
                    tmp_name = tmp.name
                os.replace(tmp_name, path)
                tmp_name = None
            finally:
                if tmp_name and os.path.exists(tmp_name):
                    try:
                        os.remove(tmp_name)
                    except OSError:
                        pass
        return entry

    def get_project_audit(
        self,
        project_id: str,
        *,
        category: str | None = None,
        limit: int = 80,
    ) -> dict[str, Any]:
        pid = self._validate_project_id(project_id)
        path = self._audit_path(pid)
        counts: dict[str, int] = {"all": 0, "shell": 0, "file": 0, "mcp": 0, "handoff": 0, "other": 0}
        events: list[dict[str, Any]] = []
        with self._lock:
            if path.exists():
                try:
                    raw_lines = path.read_text(encoding="utf-8").splitlines()
                except OSError:
                    raw_lines = []
                for ln in reversed(raw_lines):
                    if not ln.strip():
                        continue
                    try:
                        ev = json.loads(ln)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(ev, dict):
                        continue
                    cat = str(ev.get("category") or "other")
                    if cat not in counts:
                        cat = "other"
                    counts["all"] += 1
                    counts[cat] += 1
                    if category and category != "all" and cat != category:
                        continue
                    if len(events) < max(1, min(200, int(limit))):
                        events.append(ev)
        return {"project_id": pid, "counts": counts, "events": events}

    def record_run_start(
        self,
        project_id: str | None,
        *,
        run_id: str,
        title: str,
        kind: Literal["chat", "group"] = "chat",
        bot_id: str | None = None,
        session_id: str | None = None,
        group_id: str | None = None,
    ) -> None:
        if not project_id or not str(project_id).strip():
            return
        pid = self._validate_project_id(project_id)
        now = _utc_now()
        with self._lock:
            runs = self._read_runs_locked(pid)
            existing = next((r for r in runs if r.get("run_id") == run_id), None)
            if existing is None:
                runs.append(
                    {
                        "run_id": run_id,
                        "source": "run",
                        "kind": kind,
                        "title": (title or "工程执行")[:120],
                        "status": "in-progress",
                        "bot_id": bot_id,
                        "session_id": session_id,
                        "group_id": group_id,
                        "created_at": now,
                        "updated_at": now,
                        "dispatches": [],
                    }
                )
            else:
                existing["status"] = "in-progress"
                existing["updated_at"] = now
            self._write_runs_locked(pid, runs)

    def upsert_dispatch(
        self,
        project_id: str | None,
        *,
        run_id: str,
        dispatch_id: str,
        bot_id: str | None,
        bot_name: str | None = None,
        title: str,
        status: str = "in-progress",
        depends_on: list[str] | None = None,
        blocked_count: int = 0,
        detail: str | None = None,
    ) -> None:
        if not project_id or not str(project_id).strip():
            return
        pid = self._validate_project_id(project_id)
        now = _utc_now()
        norm_status = normalize_task_status(status)
        with self._lock:
            runs = self._read_runs_locked(pid)
            run = next((r for r in runs if r.get("run_id") == run_id), None)
            if run is None:
                run = {
                    "run_id": run_id,
                    "source": "run",
                    "kind": "chat",
                    "title": (title or "工程执行")[:120],
                    "status": norm_status,
                    "bot_id": bot_id,
                    "session_id": None,
                    "group_id": None,
                    "created_at": now,
                    "updated_at": now,
                    "dispatches": [],
                }
                runs.append(run)
            dispatches = run.setdefault("dispatches", [])
            item = next((d for d in dispatches if d.get("id") == dispatch_id), None)
            if item is None:
                dispatches.append(
                    {
                        "id": dispatch_id,
                        "bot_id": bot_id,
                        "bot_name": bot_name or bot_id,
                        "title": (title or "任务执行")[:120],
                        "status": norm_status,
                        "depends_on": list(depends_on or []),
                        "blocked_count": int(blocked_count),
                        "detail": (detail or "")[:200],
                        "updated_at": now,
                    }
                )
            else:
                item["status"] = norm_status
                if depends_on is not None:
                    item["depends_on"] = list(depends_on)
                if detail is not None:
                    item["detail"] = detail[:200]
                item["blocked_count"] = int(blocked_count)
                item["updated_at"] = now
            run["updated_at"] = now
            self._write_runs_locked(pid, runs)

    def record_run_finish(
        self,
        project_id: str | None,
        *,
        run_id: str,
        status: str = "done",
        detail: str | None = None,
    ) -> None:
        if not project_id or not str(project_id).strip():
            return
        pid = self._validate_project_id(project_id)
        now = _utc_now()
        norm_status = normalize_task_status(status)
        with self._lock:
            runs = self._read_runs_locked(pid)
            run = next((r for r in runs if r.get("run_id") == run_id), None)
            if run is None:
                return
            run["status"] = norm_status
            run["updated_at"] = now
            if detail:
                run["detail"] = detail[:200]
            self._write_runs_locked(pid, runs)

    def get_project_tasks(
        self,
        project_id: str,
        *,
        goal_store=None,
        inbox_store=None,
    ) -> dict[str, Any]:
        """聚合 Goal DAG + Live Runs + 项目收件箱事项，产出统一 Run → Task → Dispatch 六态任务树。"""
        pid = self._validate_project_id(project_id)
        unified_runs: list[dict[str, Any]] = []

        # 1. Goals (/goal DAG 任务)
        if goal_store is not None:
            try:
                goals, _ = goal_store.list_goals(project_id=pid)
            except Exception:
                goals = []
            for g in goals:
                dispatches: list[dict[str, Any]] = []
                for t in g.get("tasks") or []:
                    dispatches.append(
                        {
                            "id": str(t.get("id") or ""),
                            "bot_id": g.get("bot_id"),
                            "bot_name": g.get("bot_id"),
                            "title": str(t.get("title") or t.get("id") or "子任务"),
                            "status": normalize_task_status(t.get("status")),
                            "depends_on": list(t.get("depends_on") or []),
                            "blocked_count": int(t.get("blocked_count") or 0),
                            "detail": str(t.get("detail") or t.get("evidence") or "")[:200],
                            "updated_at": str(g.get("updated_at") or ""),
                        }
                    )
                unified_runs.append(
                    {
                        "run_id": str(g.get("id") or ""),
                        "source": "goal",
                        "kind": "goal",
                        "title": f"Goal · {g.get('title') or g.get('id')}",
                        "status": normalize_task_status(g.get("stage")),
                        "bot_id": g.get("bot_id"),
                        "session_id": g.get("session_id"),
                        "group_id": None,
                        "created_at": str(g.get("created_at") or ""),
                        "updated_at": str(g.get("updated_at") or ""),
                        "dispatches": dispatches,
                    }
                )

        # 2. Live Run -> Dispatch
        with self._lock:
            disk_runs = self._read_runs_locked(pid)
        for r in reversed(disk_runs):
            unified_runs.append(
                {
                    "run_id": r["run_id"],
                    "source": "run",
                    "kind": r.get("kind") or "chat",
                    "title": r.get("title") or r["run_id"],
                    "status": normalize_task_status(r.get("status")),
                    "bot_id": r.get("bot_id"),
                    "session_id": r.get("session_id"),
                    "group_id": r.get("group_id"),
                    "created_at": r.get("created_at") or "",
                    "updated_at": r.get("updated_at") or "",
                    "dispatches": [
                        {
                            "id": str(d.get("id") or ""),
                            "bot_id": d.get("bot_id"),
                            "bot_name": d.get("bot_name") or d.get("bot_id"),
                            "title": str(d.get("title") or "派单单元"),
                            "status": normalize_task_status(d.get("status")),
                            "depends_on": list(d.get("depends_on") or []),
                            "blocked_count": int(d.get("blocked_count") or 0),
                            "detail": str(d.get("detail") or ""),
                            "updated_at": str(d.get("updated_at") or ""),
                        }
                        for d in (r.get("dispatches") or [])
                    ],
                }
            )

        # 3. Inbox 任务 / 待审批（未在 goals 重复展示）
        if inbox_store is not None:
            try:
                inbox_items = [
                    it
                    for it in inbox_store.list_items()
                    if it.get("project_id") == pid and it.get("status") != "archived"
                ]
            except Exception:
                inbox_items = []
            if inbox_items:
                unified_runs.append(
                    {
                        "run_id": f"inbox-{pid}",
                        "source": "inbox",
                        "kind": "inbox",
                        "title": "项目收件箱与派发队列",
                        "status": (
                            "needs-you"
                            if any(it.get("status") == "needs_you" for it in inbox_items)
                            else "in-progress"
                        ),
                        "bot_id": None,
                        "session_id": None,
                        "group_id": None,
                        "created_at": inbox_items[0].get("created_at") or "",
                        "updated_at": inbox_items[0].get("updated_at") or "",
                        "dispatches": [
                            {
                                "id": str(it.get("id") or ""),
                                "bot_id": it.get("bot_id"),
                                "bot_name": it.get("bot_name") or it.get("bot_id"),
                                "title": str(it.get("title") or "待处理事项"),
                                "status": normalize_task_status(it.get("status")),
                                "depends_on": [],
                                "blocked_count": 0,
                                "detail": str(it.get("body") or "")[:180],
                                "updated_at": str(it.get("updated_at") or ""),
                            }
                            for it in inbox_items[:20]
                        ],
                    }
                )

        summary: dict[str, int] = {
            "total": 0,
            "planned": 0,
            "in-progress": 0,
            "waiting": 0,
            "needs-you": 0,
            "done": 0,
            "canceled": 0,
        }
        for run in unified_runs:
            nodes = run.get("dispatches") or [run]
            for node in nodes:
                st = normalize_task_status(node.get("status"))
                summary["total"] += 1
                summary[st] += 1

        unified_runs.sort(key=lambda r: str(r.get("updated_at") or ""), reverse=True)
        return {"project_id": pid, "summary": summary, "runs": unified_runs}


project_monitor_store = ProjectMonitorStore()
