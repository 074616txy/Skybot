# app/goals/store.py
# =====================================================
# B3-3 目标空间（/goal 编排）持久化存储 + DAG 拓扑 + 活规格同步
#
# 核心能力（对齐交接单 B3-3）：
#   1. 6 阶段可验证交付状态机：
#      aligning -> awaiting_confirm -> running -> needs_you -> reviewing -> done；
#   2. 只读活规格面板后端支撑（outcome / acceptance_criteria / scope / out_of_scope /
#      decisions / open_questions + spec_version 乐观版本锁定）；
#   3. DAG 任务依赖与关键路径计算，明确计算每个阻塞点影响的执行单元数（blocked_count / blocked_total）；
#   4. 随左侧主对话自动增量同步活规格（支持结构化 skybot-goal-sync 块与确定性中文规则提取）。
# =====================================================

from __future__ import annotations

import copy
import json
import logging
import os
import re
import tempfile
import threading
import time
import uuid
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_GOALS_FILE = _PROJECT_ROOT / "data" / "goals" / "goals.json"

_VALID_STAGES = ("aligning", "awaiting_confirm", "running", "needs_you", "reviewing", "done")
_VALID_TASK_STATUSES = ("pending", "running", "blocked", "needs_you", "done", "failed")
_STAGE_WEIGHT = {
    "needs_you": 0,
    "awaiting_confirm": 1,
    "reviewing": 2,
    "running": 3,
    "aligning": 4,
    "done": 5,
}


class GoalStoreError(Exception):
    """目标空间存储异常基类。"""


class GoalNotFoundError(GoalStoreError, LookupError):
    """目标记录不存在。"""


class GoalConflictError(GoalStoreError, ValueError):
    """规格版本或状态冲突。"""


class GoalValidationError(GoalStoreError, ValueError):
    """参数校验失败。"""


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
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

        for attempt in range(5):
            try:
                os.replace(tmp_name, resolved)
                tmp_name = None
                return
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.02 * (attempt + 1))
    finally:
        if tmp_name and os.path.exists(tmp_name):
            try:
                os.remove(tmp_name)
            except OSError:
                pass


def _dedup_str_list(items: list[Any], *, limit: int = 24) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in items:
        s = str(raw or "").strip()
        if not s or s in seen:
            continue
        seen.add(s)
        out.append(s)
        if len(out) >= limit:
            break
    return out


# =====================================================================
# DAG 依赖拓扑、阻塞单元数与关键路径计算
# =====================================================================

def compute_goal_dag_metrics(tasks: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    """清洗 DAG 依赖、计算每个节点的 blocked_count、关键路径 is_critical 及全目标 blocked_total。"""
    normalized: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, raw in enumerate(tasks):
        if not isinstance(raw, dict):
            continue
        tid = str(raw.get("id") or f"t{idx + 1}").strip()
        if not tid or tid in seen_ids:
            tid = f"t{idx + 1}_{uuid.uuid4().hex[:4]}"
        seen_ids.add(tid)
        status = str(raw.get("status") or "pending")
        if status not in _VALID_TASK_STATUSES:
            status = "pending"
        normalized.append({
            "id": tid,
            "title": str(raw.get("title") or f"子任务 {idx + 1}").strip(),
            "status": status,
            "depends_on": [str(d).strip() for d in (raw.get("depends_on") or []) if str(d).strip()],
            "blocked_count": 0,
            "is_critical": False,
            "evidence": str(raw.get("evidence") or ""),
            "artifact_links": _dedup_str_list(list(raw.get("artifact_links") or []), limit=16),
            "verification_result": (
                str(raw["verification_result"]).strip() if raw.get("verification_result") else None
            ),
            "blocking_reason": (
                str(raw["blocking_reason"]).strip() if raw.get("blocking_reason") else None
            ),
        })

    if not normalized:
        return [], 0

    by_id = {t["id"]: t for t in normalized}
    children: dict[str, list[str]] = {t["id"]: [] for t in normalized}
    indegree: dict[str, int] = {t["id"]: 0 for t in normalized}

    for t in normalized:
        valid_deps: list[str] = []
        seen_dep: set[str] = set()
        for dep in t["depends_on"]:
            if dep in by_id and dep != t["id"] and dep not in seen_dep:
                seen_dep.add(dep)
                valid_deps.append(dep)
                children[dep].append(t["id"])
        t["depends_on"] = valid_deps
        indegree[t["id"]] = len(valid_deps)

    # 1. 传递下游未完成集合 -> blocked_count 与 blocked_total
    all_blocked_units: set[str] = set()
    for t in normalized:
        tid = t["id"]
        if t["status"] in ("needs_you", "blocked", "failed"):
            downstream_unfinished: set[str] = set()
            visited: set[str] = {tid}
            q: deque[str] = deque(children[tid])
            while q:
                nxt = q.popleft()
                if nxt in visited:
                    continue
                visited.add(nxt)
                if by_id[nxt]["status"] != "done":
                    downstream_unfinished.add(nxt)
                for ch in children[nxt]:
                    if ch not in visited:
                        q.append(ch)
            t["blocked_count"] = 1 + len(downstream_unfinished)
            all_blocked_units.add(tid)
            all_blocked_units.update(downstream_unfinished)
        else:
            t["blocked_count"] = 0

    # 2. Kahn 拓扑排序计算最长路径（关键路径）
    topo_order: list[str] = []
    q_topo: deque[str] = deque([t["id"] for t in normalized if indegree[t["id"]] == 0])
    indeg_copy = dict(indegree)
    while q_topo:
        cur = q_topo.popleft()
        topo_order.append(cur)
        for ch in children[cur]:
            indeg_copy[ch] -= 1
            if indeg_copy[ch] == 0:
                q_topo.append(ch)

    if len(topo_order) < len(normalized):
        # 存在意外环路时回退按原序标注
        for t in normalized:
            t["is_critical"] = True
        return normalized, len(all_blocked_units)

    dist: dict[str, int] = {tid: 1 for tid in topo_order}
    pred: dict[str, str | None] = {tid: None for tid in topo_order}
    for tid in topo_order:
        deps = by_id[tid]["depends_on"]
        if deps:
            best_dep = max(deps, key=lambda d: dist[d])
            dist[tid] = dist[best_dep] + 1
            pred[tid] = best_dep

    end_node = max(reversed(topo_order), key=lambda tid: dist[tid])
    cur_node: str | None = end_node
    critical_set: set[str] = set()
    while cur_node is not None:
        critical_set.add(cur_node)
        cur_node = pred[cur_node]

    for t in normalized:
        t["is_critical"] = t["id"] in critical_set

    return normalized, len(all_blocked_units)


# =====================================================================
# /goal 初始活规格与对话同步解析器
# =====================================================================

def _strip_goal_command(raw_text: str) -> str:
    text = str(raw_text or "").strip()
    return re.sub(r"^/goal\b\s*", "", text, flags=re.IGNORECASE).strip()


def build_initial_goal_draft(
    goal_text: str,
    *,
    explicit_title: str | None = None,
    recent_messages: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """根据 /goal 目标输入（及多轮转换时的历史消息）构建初始活规格与 3 节点任务依赖 DAG。"""
    clean_goal = _strip_goal_command(goal_text)
    if not clean_goal:
        clean_goal = "围绕当前对话目标梳理可执行规格与验收闭环"

    lines = [ln.strip() for ln in re.split(r"[\r\n]+", clean_goal) if ln.strip()]
    first_clause = re.split(r"[；;。！？!?\n]", lines[0] if lines else clean_goal)[0].strip()
    title = (explicit_title or "").strip() or first_clause or clean_goal
    if len(title) > 42:
        title = title[:42].rstrip() + "…"

    # 提取排除项 / 验收标准 / 范围
    criteria_texts: list[str] = []
    out_of_scope: list[str] = []
    scope: list[str] = []
    decisions: list[str] = []
    open_questions: list[str] = []

    segments = [
        s.strip()
        for s in re.split(r"[；;。\n]+", clean_goal)
        if s.strip()
    ]
    for seg in segments:
        if any(k in seg for k in ("不包含", "暂不做", "先不做", "不做", "排除")):
            out_of_scope.append(seg)
        elif any(k in seg for k in ("验收", "完成条件", "确保", "需要支持", "必须", "通过", "支持", "实现")):
            criteria_texts.append(seg)
        else:
            scope.append(seg)

    if recent_messages:
        for msg in recent_messages[-6:]:
            content = str(msg.get("content") or "").strip()
            if not content:
                continue
            for sent in re.split(r"[；;。\n]+", content):
                s = sent.strip()
                if not s or len(s) > 120:
                    continue
                if any(k in s for k in ("决定", "采用", "拍板", "定为")):
                    decisions.append(s)
                elif any(k in s for k in ("不包含", "暂不做", "先不做")):
                    out_of_scope.append(s)

    if not scope:
        scope = [clean_goal[:160]]
    if not out_of_scope:
        out_of_scope = ["暂不改动超出本目标约定范围的其他独立模块（如需调整请在左侧对话补充）"]
    if len(criteria_texts) < 2:
        criteria_texts = _dedup_str_list(
            criteria_texts
            + [
                f"完成「{title}」核心目标并具备真实可运行结果",
                "关键节点附带可执行产物链接或命令验证结论",
                "待验收阶段逐条确认验收标准全部通过",
            ],
            limit=6,
        )

    criteria = [
        {
            "id": f"c{idx + 1}",
            "text": text,
            "status": "pending",
            "evidence": None,
        }
        for idx, text in enumerate(criteria_texts[:6])
    ]

    initial_tasks = [
        {
            "id": "t1",
            "title": "对齐需求边界、预期结果与验收条件",
            "status": "running",
            "depends_on": [],
            "evidence": "",
            "artifact_links": [],
        },
        {
            "id": "t2",
            "title": f"实施核心交付：{title[:22]}",
            "status": "pending",
            "depends_on": ["t1"],
            "evidence": "",
            "artifact_links": [],
        },
        {
            "id": "t3",
            "title": "对照验收标准逐项校验与归档证据",
            "status": "pending",
            "depends_on": ["t2"],
            "evidence": "",
            "artifact_links": [],
        },
    ]
    tasks_with_metrics, blocked_total = compute_goal_dag_metrics(initial_tasks)

    return {
        "title": title,
        "spec": {
            "outcome": clean_goal,
            "acceptance_criteria": criteria,
            "scope": _dedup_str_list(scope, limit=8),
            "out_of_scope": _dedup_str_list(out_of_scope, limit=8),
            "decisions": _dedup_str_list(decisions, limit=12),
            "open_questions": _dedup_str_list(open_questions, limit=8),
        },
        "tasks": tasks_with_metrics,
        "blocked_total": blocked_total,
    }


def _extract_goal_sync_block(text: str) -> dict[str, Any] | None:
    m = re.search(r"```skybot-goal-sync\s*(\{.*?\})\s*```", str(text or ""), flags=re.DOTALL | re.IGNORECASE)
    if not m:
        return None
    try:
        parsed = json.loads(m.group(1))
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


# =====================================================================
# 持久化仓库 GoalStore
# =====================================================================

class GoalStore:
    """线程安全、原子落盘的目标空间仓库（data/goals/goals.json）。"""

    def __init__(self, storage_path: Path | None = None):
        env_path = os.environ.get("SKYBOT_GOALS_PATH", "").strip()
        if storage_path is not None:
            self.storage_path = Path(storage_path)
        elif env_path:
            self.storage_path = Path(env_path)
        else:
            self.storage_path = DEFAULT_GOALS_FILE
        self._lock = threading.RLock()
        self._items: list[dict[str, Any]] = self._load_from_disk()

    def _load_from_disk(self) -> list[dict[str, Any]]:
        if not self.storage_path.is_file():
            return []
        try:
            raw = json.loads(self.storage_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning(f"[GoalStore] 读取 {self.storage_path} 失败：{exc}")
            return []
        items = raw.get("goals") if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        out: list[dict[str, Any]] = []
        for it in items:
            if isinstance(it, dict) and it.get("id"):
                out.append(self._normalize_record(it))
        return out

    def _save_locked(self) -> None:
        _atomic_write_json(self.storage_path, {"version": 1, "goals": self._items})

    @staticmethod
    def _normalize_record(raw: dict[str, Any]) -> dict[str, Any]:
        rec = copy.deepcopy(raw)
        now = _utc_now()
        stage = str(rec.get("stage") or "aligning")
        if stage not in _VALID_STAGES:
            stage = "aligning"
        rec["stage"] = stage
        rec["spec_version"] = max(1, int(rec.get("spec_version") or 1))
        spec = dict(rec.get("spec") or {})
        raw_criteria = list(spec.get("acceptance_criteria") or [])
        norm_criteria: list[dict[str, Any]] = []
        for idx, c in enumerate(raw_criteria):
            if isinstance(c, str):
                norm_criteria.append({"id": f"c{idx + 1}", "text": c, "status": "pending", "evidence": None})
            elif isinstance(c, dict):
                st = str(c.get("status") or "pending")
                if st not in ("pending", "verified", "failed"):
                    st = "pending"
                norm_criteria.append({
                    "id": str(c.get("id") or f"c{idx + 1}"),
                    "text": str(c.get("text") or "").strip() or f"验收项 {idx + 1}",
                    "status": st,
                    "evidence": (str(c["evidence"]).strip() if c.get("evidence") else None),
                })
        rec["spec"] = {
            "outcome": str(spec.get("outcome") or ""),
            "acceptance_criteria": norm_criteria,
            "scope": _dedup_str_list(list(spec.get("scope") or []), limit=16),
            "out_of_scope": _dedup_str_list(list(spec.get("out_of_scope") or []), limit=16),
            "decisions": _dedup_str_list(list(spec.get("decisions") or []), limit=24),
            "open_questions": _dedup_str_list(list(spec.get("open_questions") or []), limit=16),
        }
        tasks, blocked_total = compute_goal_dag_metrics(list(rec.get("tasks") or []))
        rec["tasks"] = tasks
        rec["blocked_total"] = blocked_total
        rec.setdefault("created_at", now)
        rec.setdefault("updated_at", now)
        return rec

    def _compute_counts_locked(self, items: list[dict[str, Any]]) -> dict[str, int]:
        return {
            "total": len(items),
            "aligning": sum(1 for x in items if x.get("stage") == "aligning"),
            "awaiting_confirm": sum(1 for x in items if x.get("stage") == "awaiting_confirm"),
            "running": sum(1 for x in items if x.get("stage") == "running"),
            "needs_you": sum(1 for x in items if x.get("stage") == "needs_you"),
            "reviewing": sum(1 for x in items if x.get("stage") == "reviewing"),
            "done": sum(1 for x in items if x.get("stage") == "done"),
        }

    def list_goals(
        self,
        *,
        project_id: str | None = None,
        stage: str | None = None,
        session_id: str | None = None,
    ) -> tuple[list[dict[str, Any]], dict[str, int]]:
        with self._lock:
            counts = self._compute_counts_locked(self._items)
            matched: list[dict[str, Any]] = []
            for item in self._items:
                if stage and stage != "all" and item.get("stage") != stage:
                    continue
                if session_id and item.get("session_id") != session_id:
                    continue
                if project_id:
                    if project_id == "__personal__":
                        if item.get("project_id"):
                            continue
                    elif item.get("project_id") != project_id:
                        continue
                matched.append(copy.deepcopy(item))
            matched.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
            matched.sort(key=lambda x: _STAGE_WEIGHT.get(str(x.get("stage") or "aligning"), 9))
            return matched, counts

    def get_goal(self, goal_id: str) -> dict[str, Any] | None:
        with self._lock:
            for item in self._items:
                if item.get("id") == goal_id:
                    return copy.deepcopy(item)
            return None

    def find_by_session_id(self, session_id: str | None) -> dict[str, Any] | None:
        if not session_id:
            return None
        with self._lock:
            matches = [copy.deepcopy(it) for it in self._items if it.get("session_id") == session_id]
            if not matches:
                return None
            matches.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
            return matches[0]

    def create_goal(self, data: dict[str, Any]) -> dict[str, Any]:
        goal_text = str(data.get("goal_text") or "").strip()
        if not goal_text:
            raise GoalValidationError("目标描述不能为空")
        draft = build_initial_goal_draft(
            goal_text,
            explicit_title=data.get("title"),
            recent_messages=data.get("recent_messages"),
        )
        now = _utc_now()
        goal_id = f"goal-{uuid.uuid4().hex[:8]}"
        session_id = (str(data["session_id"]).strip() if data.get("session_id") else None) or goal_id
        project_id = str(data["project_id"]).strip() if data.get("project_id") else None
        bot_id = str(data["bot_id"]).strip() if data.get("bot_id") else None

        record = self._normalize_record({
            "id": goal_id,
            "title": draft["title"],
            "stage": "aligning",
            "spec_version": 1,
            "confirmed_spec_version": None,
            "spec": draft["spec"],
            "tasks": draft["tasks"],
            "session_id": session_id,
            "bot_id": bot_id,
            "project_id": project_id,
            "blocked_total": draft["blocked_total"],
            "needs_you_prompt": None,
            "created_at": now,
            "updated_at": now,
        })
        with self._lock:
            self._items.insert(0, record)
            self._save_locked()
            return copy.deepcopy(record)

    def confirm_goal(self, goal_id: str, *, expected_spec_version: int | None = None) -> dict[str, Any]:
        with self._lock:
            for idx, item in enumerate(self._items):
                if item.get("id") != goal_id:
                    continue
                rec = copy.deepcopy(item)
                cur_ver = int(rec.get("spec_version") or 1)
                if expected_spec_version is not None and int(expected_spec_version) != cur_ver:
                    raise GoalConflictError(
                        f"规格已更新至 v{cur_ver}，请核对最新活规格后再确认启动"
                    )
                rec["confirmed_spec_version"] = cur_ver
                rec["stage"] = "running"
                rec["needs_you_prompt"] = None
                rec["spec"]["open_questions"] = []
                # 将首个满足前置依赖的 pending 任务推进到 running
                done_ids = {t["id"] for t in rec["tasks"] if t["status"] == "done"}
                for t in rec["tasks"]:
                    if t["status"] in ("pending", "needs_you", "blocked") and all(
                        dep in done_ids for dep in (t.get("depends_on") or [])
                    ):
                        t["status"] = "running"
                        t["blocking_reason"] = None
                        break
                rec["updated_at"] = _utc_now()
                rec = self._normalize_record(rec)
                self._items[idx] = rec
                self._save_locked()
                return copy.deepcopy(rec)
        raise GoalNotFoundError(f"Goal {goal_id!r} 不存在")

    def update_goal(self, goal_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            for idx, item in enumerate(self._items):
                if item.get("id") != goal_id:
                    continue
                rec = copy.deepcopy(item)
                spec_changed = False

                if "title" in patch and patch["title"] is not None:
                    clean_title = str(patch["title"]).strip()
                    if not clean_title:
                        raise GoalValidationError("目标标题不能为空")
                    rec["title"] = clean_title

                if "spec" in patch and isinstance(patch["spec"], dict):
                    rec["spec"] = patch["spec"]
                    spec_changed = True

                if "tasks" in patch and isinstance(patch["tasks"], list):
                    rec["tasks"] = patch["tasks"]

                if "needs_you_prompt" in patch:
                    rec["needs_you_prompt"] = patch["needs_you_prompt"]

                # 单任务局部更新（状态/产物/验证证据/阻塞原因）
                task_id = patch.get("task_id")
                if task_id:
                    matched_task = next((t for t in rec["tasks"] if t["id"] == task_id), None)
                    if matched_task is None:
                        raise GoalNotFoundError(f"子任务 {task_id!r} 不存在")
                    if patch.get("task_status") in _VALID_TASK_STATUSES:
                        matched_task["status"] = patch["task_status"]
                    if "task_evidence" in patch and patch["task_evidence"] is not None:
                        matched_task["evidence"] = str(patch["task_evidence"])
                    if "artifact_link" in patch and patch["artifact_link"]:
                        links = list(matched_task.get("artifact_links") or [])
                        links.append(str(patch["artifact_link"]).strip())
                        matched_task["artifact_links"] = _dedup_str_list(links)
                    if "verification_result" in patch and patch["verification_result"] is not None:
                        matched_task["verification_result"] = str(patch["verification_result"])
                    if "blocking_reason" in patch:
                        matched_task["blocking_reason"] = patch["blocking_reason"]

                # 单条验收标准核对
                criterion_id = patch.get("criterion_id")
                if criterion_id:
                    crit = next(
                        (c for c in rec["spec"]["acceptance_criteria"] if c["id"] == criterion_id),
                        None,
                    )
                    if crit is None:
                        raise GoalNotFoundError(f"验收标准 {criterion_id!r} 不存在")
                    if patch.get("criterion_status") in ("pending", "verified", "failed"):
                        crit["status"] = patch["criterion_status"]
                    if "criterion_evidence" in patch and patch["criterion_evidence"] is not None:
                        crit["evidence"] = str(patch["criterion_evidence"]).strip() or None

                # 状态机快捷动作
                action = patch.get("action")
                if action == "request_confirm":
                    rec["stage"] = "awaiting_confirm"
                elif action == "pause_needs_you":
                    rec["stage"] = "needs_you"
                    reason = str(
                        patch.get("needs_you_prompt")
                        or patch.get("blocking_reason")
                        or "涉及范围边界或不可逆决定，等待你拍板确认"
                    ).strip()
                    rec["needs_you_prompt"] = reason
                    if reason not in rec["spec"]["open_questions"]:
                        rec["spec"]["open_questions"].append(reason)
                        spec_changed = True
                    target_t = (
                        next((t for t in rec["tasks"] if t["id"] == task_id), None)
                        if task_id
                        else next((t for t in rec["tasks"] if t["status"] == "running"), None)
                    ) or next((t for t in rec["tasks"] if t["status"] != "done"), None)
                    if target_t is not None:
                        target_t["status"] = "needs_you"
                        target_t["blocking_reason"] = reason
                elif action == "resume_running":
                    reply = str(patch.get("decision_reply") or "").strip()
                    if reply:
                        rec["spec"]["decisions"] = _dedup_str_list(
                            list(rec["spec"]["decisions"]) + [f"拍板决策：{reply}"]
                        )
                        spec_changed = True
                    rec["spec"]["open_questions"] = []
                    rec["needs_you_prompt"] = None
                    rec["stage"] = "running"
                    for t in rec["tasks"]:
                        if t["status"] in ("needs_you", "blocked"):
                            t["status"] = "running"
                            t["blocking_reason"] = None
                            break
                elif action == "enter_review":
                    rec["stage"] = "reviewing"
                    rec["needs_you_prompt"] = None
                elif action == "complete":
                    for t in rec["tasks"]:
                        if t["status"] != "done":
                            t["status"] = "done"
                            if not t.get("verification_result"):
                                t["verification_result"] = "已完成并随 Goal 结项验证"
                    for c in rec["spec"]["acceptance_criteria"]:
                        if c.get("status") == "pending":
                            c["status"] = "verified"
                            if not c.get("evidence"):
                                c["evidence"] = "已对照验收证据确认通过"
                    rec["stage"] = "done"
                    rec["needs_you_prompt"] = None
                elif "stage" in patch and patch["stage"] in _VALID_STAGES:
                    rec["stage"] = patch["stage"]

                if spec_changed:
                    rec["spec_version"] = int(rec.get("spec_version") or 1) + 1
                rec["updated_at"] = _utc_now()
                rec = self._normalize_record(rec)
                self._items[idx] = rec
                self._save_locked()
                return copy.deepcopy(rec)
        raise GoalNotFoundError(f"Goal {goal_id!r} 不存在")

    def sync_from_conversation(
        self,
        goal_id: str,
        *,
        user_message: str = "",
        assistant_message: str = "",
    ) -> dict[str, Any]:
        """根据主对话的最新往来自动同步活规格、未决问题与阶段提示。"""
        with self._lock:
            for idx, item in enumerate(self._items):
                if item.get("id") != goal_id:
                    continue
                rec = copy.deepcopy(item)
                spec = rec["spec"]
                spec_changed = False

                sync_block = _extract_goal_sync_block(assistant_message)
                if sync_block:
                    if isinstance(sync_block.get("outcome"), str) and sync_block["outcome"].strip():
                        new_out = sync_block["outcome"].strip()
                        if new_out != spec["outcome"]:
                            spec["outcome"] = new_out
                            spec_changed = True
                    for list_key in ("scope", "out_of_scope", "decisions", "open_questions"):
                        if isinstance(sync_block.get(list_key), list):
                            merged = _dedup_str_list(list(spec.get(list_key) or []) + list(sync_block[list_key]))
                            if merged != spec.get(list_key):
                                spec[list_key] = merged
                                spec_changed = True
                    if isinstance(sync_block.get("acceptance_criteria"), list):
                        cur_texts = {c["text"] for c in spec["acceptance_criteria"]}
                        for raw_c in sync_block["acceptance_criteria"]:
                            c_text = str(raw_c.get("text") if isinstance(raw_c, dict) else raw_c or "").strip()
                            if c_text and c_text not in cur_texts:
                                spec["acceptance_criteria"].append({
                                    "id": f"c{len(spec['acceptance_criteria']) + 1}",
                                    "text": c_text,
                                    "status": "pending",
                                    "evidence": None,
                                })
                                cur_texts.add(c_text)
                                spec_changed = True
                    if isinstance(sync_block.get("tasks"), list) and sync_block["tasks"]:
                        rec["tasks"] = sync_block["tasks"]
                    if sync_block.get("stage") in _VALID_STAGES:
                        rec["stage"] = sync_block["stage"]
                    if sync_block.get("needs_you_prompt"):
                        rec["needs_you_prompt"] = str(sync_block["needs_you_prompt"]).strip()
                        rec["stage"] = "needs_you"

                # 确定性中文规则提取（兜底无显式 JSON 块的普通回复）
                combined = "\n".join([user_message or "", assistant_message or ""]).strip()
                clean_text = re.sub(r"```skybot-goal-sync.*?```", "", combined, flags=re.DOTALL | re.IGNORECASE)
                for raw_sent in re.split(r"[\r\n。；;]+", clean_text):
                    s = raw_sent.strip(" -*•\t")
                    if len(s) < 4 or len(s) > 120:
                        continue
                    if any(k in s for k in ("决定：", "拍板：", "采用方案", "确定使用")):
                        if s not in spec["decisions"]:
                            spec["decisions"].append(s)
                            spec_changed = True
                    elif any(k in s for k in ("不包含", "暂不做", "先不做")):
                        if s not in spec["out_of_scope"]:
                            spec["out_of_scope"].append(s)
                            spec_changed = True
                    elif any(k in s for k in ("需要你确认", "待确认：", "未决问题：")):
                        if s not in spec["open_questions"]:
                            spec["open_questions"].append(s)
                            spec_changed = True

                # 对齐阶段获得有效助手答复后，推进至「待确认 -> 确认启动」
                if rec["stage"] == "aligning" and len(assistant_message.strip()) >= 8:
                    rec["stage"] = "awaiting_confirm"

                if spec_changed:
                    rec["spec_version"] = int(rec.get("spec_version") or 1) + 1
                rec["updated_at"] = _utc_now()
                rec = self._normalize_record(rec)
                self._items[idx] = rec
                self._save_locked()
                return copy.deepcopy(rec)
        raise GoalNotFoundError(f"Goal {goal_id!r} 不存在")

    def delete_goal(self, goal_id: str) -> bool:
        with self._lock:
            before = len(self._items)
            self._items = [it for it in self._items if it.get("id") != goal_id]
            if len(self._items) == before:
                return False
            self._save_locked()
            return True
