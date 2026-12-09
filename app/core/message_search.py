# app/core/message_search.py
# =====================================================
# B4-2 历史对话正文全文检索引擎
#
# 核心能力（对齐交接单 B4-2）：
#   1. 解析英文双引号精确短语与空格分词 AND 匹配（例如："exact phrase" foo bar）；
#   2. 输入满 2 个字符触发，扫描持久化单聊（SessionStore）与群聊（GroupStore）正文；
#   3. 计算非重叠高亮区间 match_spans（供前端纯 React 切片高亮，零 HTML 拼接）
#      与按 project_id 分组返回的命中摘要。
# =====================================================

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

_QUERY_TOKEN_RE = re.compile(r'"([^"]+)"|(\S+)')


def parse_search_query(raw_q: str) -> list[str]:
    """解析空格分词（AND）与英文双引号精确短语，保序去重返回词项列表。"""
    raw = str(raw_q or "").strip()
    if len(raw) < 2:
        return []

    terms: list[str] = []
    seen: set[str] = set()
    for match in _QUERY_TOKEN_RE.finditer(raw):
        phrase, word = match.group(1), match.group(2)
        tok = phrase if phrase is not None else word
        if tok is None:
            continue
        clean = tok.strip('"').strip()
        if not clean:
            continue
        lowered = clean.lower()
        if lowered not in seen:
            seen.add(lowered)
            terms.append(clean)

    # 若只有单个被引号剥离后不足2字符的串，仍尊重原始有效长度检查
    return terms


def _build_snippet_and_spans(content: str, terms: list[str]) -> tuple[str, list[list[int]]]:
    """提取居中上下文摘要并计算其中所有词项的非重叠高亮字符区间 [start, end]。"""
    text = " ".join(str(content or "").split()).strip()
    if not text:
        return "", []

    lower_text = text.lower()
    first_pos = len(text)
    for term in terms:
        idx = lower_text.find(term.lower())
        if idx >= 0:
            first_pos = min(first_pos, idx)
    if first_pos == len(text):
        first_pos = 0

    start = max(0, first_pos - 36)
    end = min(len(text), start + 150)
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(text) else ""
    snippet_body = text[start:end]
    snippet = f"{prefix}{snippet_body}{suffix}"

    body_lower = snippet_body.lower()
    offset = len(prefix)
    raw_spans: list[tuple[int, int]] = []
    for term in terms:
        t_low = term.lower()
        if not t_low:
            continue
        pos = 0
        while True:
            idx = body_lower.find(t_low, pos)
            if idx < 0:
                break
            raw_spans.append((offset + idx, offset + idx + len(t_low)))
            pos = idx + len(t_low)

    if not raw_spans:
        return snippet, []

    raw_spans.sort(key=lambda pair: (pair[0], -(pair[1] - pair[0])))
    merged: list[list[int]] = []
    for s, e in raw_spans:
        if merged and s < merged[-1][1]:
            if e > merged[-1][1]:
                merged[-1][1] = e
        else:
            merged.append([s, e])
    return snippet, merged


def _scan_session_file(path: Path) -> dict[str, Any] | None:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if isinstance(raw, list):
        return {
            "session_id": path.stem,
            "bot_id": None,
            "project_id": None,
            "title": path.stem,
            "updated_at": "",
            "archived": False,
            "messages": raw,
        }
    if not isinstance(raw, dict):
        return None
    return raw


def _scan_group_file(path: Path) -> dict[str, Any] | None:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(raw, dict) or not raw.get("id"):
        return None
    return raw


def search_conversation_messages(
    *,
    raw_query: str,
    session_store: Any,
    group_store: Any = None,
    bot_names: dict[str, str] | None = None,
    project_names: dict[str, str] | None = None,
    limit: int = 30,
) -> dict[str, Any]:
    """全文检索持久化会话与群聊历史消息正文，按项目工作区分组返回。"""
    clean_q = str(raw_query or "").strip()
    terms = parse_search_query(clean_q)
    if len(clean_q) < 2 or not terms:
        return {"query": clean_q, "terms": [], "total": 0, "groups": []}

    cap = max(1, min(100, int(limit)))
    b_names = bot_names or {}
    p_names = project_names or {}
    terms_lower = [t.lower() for t in terms]

    raw_hits: list[dict[str, Any]] = []

    # 1. 扫描单聊 / 任务会话 JSON
    sess_dir = Path(session_store.base_dir)
    if sess_dir.is_dir():
        for path in sess_dir.glob("*.json"):
            data = _scan_session_file(path)
            if data is None or data.get("archived"):
                continue
            sid = str(data.get("session_id") or path.stem)
            bid = data.get("bot_id")
            pid = data.get("project_id")
            title = str(data.get("title") or sid)
            updated_at = str(data.get("updated_at") or "")
            msgs = data.get("messages")
            if not isinstance(msgs, list):
                continue

            for idx, msg in enumerate(msgs):
                if not isinstance(msg, dict):
                    continue
                content = msg.get("content")
                role = str(msg.get("role") or "user")
                if not isinstance(content, str) or not content.strip():
                    continue
                normalized = " ".join(content.split())
                low = normalized.lower()
                if not all(t in low for t in terms_lower):
                    continue

                snippet, spans = _build_snippet_and_spans(normalized, terms)
                raw_hits.append({
                    "id": f"session:{sid}:{idx}",
                    "source_type": "session",
                    "session_id": sid,
                    "group_id": None,
                    "bot_id": bid,
                    "bot_name": (b_names.get(str(bid), str(bid)) if bid else "个人助手"),
                    "project_id": pid,
                    "project_name": (p_names.get(str(pid), str(pid)) if pid else "个人私信与主聊天"),
                    "title": title,
                    "role": role,
                    "message_index": idx,
                    "snippet": snippet,
                    "match_spans": spans,
                    "updated_at": updated_at,
                })

    # 2. 扫描群聊持久化历史 JSON（兼容 DS-1 按项目物理隔离目录与旧目录）
    if group_store is not None:
        if callable(getattr(group_store, "iter_group_files", None)):
            grp_files = list(group_store.iter_group_files())
        else:
            grp_dir = Path(group_store.base_dir)
            grp_files = list(grp_dir.glob("*.json")) if grp_dir.is_dir() else []
        for path in grp_files:
            gdata = _scan_group_file(path)
            if gdata is None:
                continue
            gid = str(gdata.get("id") or path.stem)
            gname = str(gdata.get("name") or gid)
            pid = gdata.get("project_id")
            updated_at = str(gdata.get("updated_at") or "")
            msgs = gdata.get("messages")
            if not isinstance(msgs, list):
                continue
            for idx, msg in enumerate(msgs):
                if not isinstance(msg, dict):
                    continue
                content = str(msg.get("text") or "").strip()
                if not content:
                    continue
                normalized = " ".join(content.split())
                low = normalized.lower()
                if not all(t in low for t in terms_lower):
                    continue

                snippet, spans = _build_snippet_and_spans(normalized, terms)
                bid = msg.get("bot_id")
                sender_name = str(msg.get("bot_name") or (b_names.get(str(bid), str(bid)) if bid else "群聊"))
                raw_hits.append({
                    "id": f"group:{gid}:{idx}",
                    "source_type": "group",
                    "session_id": None,
                    "group_id": gid,
                    "bot_id": bid,
                    "bot_name": sender_name,
                    "project_id": pid,
                    "project_name": (p_names.get(str(pid), str(pid)) if pid else "团队群聊"),
                    "title": gname,
                    "role": str(msg.get("role") or "assistant"),
                    "message_index": idx,
                    "snippet": snippet,
                    "match_spans": spans,
                    "updated_at": updated_at,
                })

    # 按更新时间倒序裁剪 limit，再按 project_id 分组输出
    raw_hits.sort(key=lambda item: str(item.get("updated_at") or ""), reverse=True)
    clipped = raw_hits[:cap]

    grouped_map: dict[str, dict[str, Any]] = {}
    for hit in clipped:
        key = str(hit.get("project_id") or "__personal__")
        if key not in grouped_map:
            grouped_map[key] = {
                "project_id": hit.get("project_id"),
                "project_name": hit.get("project_name") or "个人私信与主聊天",
                "hits": [],
            }
        grouped_map[key]["hits"].append(hit)

    groups_list = sorted(
        grouped_map.values(),
        key=lambda grp: (grp["project_id"] is None, grp["project_name"]),
    )
    return {
        "query": clean_q,
        "terms": terms,
        "total": len(clipped),
        "groups": groups_list,
    }
