# app/core/context_compact.py
# =====================================================
# B2-3：真实上下文统计与 /compact 压缩概括引擎
# =====================================================

from __future__ import annotations

import math
import re
from datetime import datetime, timezone
from typing import Any

DEFAULT_CONTEXT_WINDOW = 128_000


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def estimate_tokens(text: str | None) -> int:
    """轻量确定性 token 估算（中文/全角约 1.5 字符 1 token，ASCII 约 4 字符 1 token）。"""
    if not text:
        return 0
    cjk_or_wide = 0
    other = 0
    for ch in text:
        if ord(ch) > 127:
            cjk_or_wide += 1
        else:
            other += 1
    est = math.ceil(cjk_or_wide / 1.5) + math.ceil(other / 4.0)
    return max(1, int(est))


def estimate_messages_tokens(
    messages: list[dict[str, Any]],
    system_prompt: str | None = None,
) -> int:
    """估算当前会话消息列表 + 系统提示词占用的上下文 token 数。"""
    total = estimate_tokens(system_prompt)
    for msg in messages:
        if not isinstance(msg, dict):
            continue
        content = msg.get("content")
        total += 6  # role / 结构分隔固定开销
        if isinstance(content, str) and content:
            total += estimate_tokens(content)
    return total


def get_model_context_limit(model_id: str | None, provider: str | None = None) -> int:
    """结合内置能力表与模型命名规则返回真实上下文窗口上限。"""
    clean_model = (model_id or "").strip().lower()
    clean_provider = (provider or "").strip().lower()

    if clean_model:
        from app.core.model_recommender import MODEL_CAPABILITY_TABLE

        for tag in MODEL_CAPABILITY_TABLE:
            if tag.model_id.lower() == clean_model:
                return int(tag.context_window)
        for tag in MODEL_CAPABILITY_TABLE:
            tid = tag.model_id.lower()
            if clean_model.startswith(tid) or tid in clean_model:
                return int(tag.context_window)

    hint = f"{clean_model} {clean_provider}".strip()
    if "gemini" in hint:
        return 1_000_000
    if any(k in hint for k in ("claude", "anthropic", "gpt-5", "o3", "o4", "codex")):
        return 200_000
    if "deepseek" in hint:
        return 128_000
    return DEFAULT_CONTEXT_WINDOW


def _read_usage_int(usage: Any, key: str) -> int:
    if usage is None:
        return 0
    if isinstance(usage, dict):
        val = usage.get(key)
    else:
        val = getattr(usage, key, 0)
    try:
        return max(0, int(val or 0))
    except (TypeError, ValueError):
        return 0


def build_context_metrics(
    *,
    messages: list[dict[str, Any]],
    system_prompt: str | None,
    model_id: str | None,
    provider: str | None = None,
    usage: Any = None,
) -> dict[str, int]:
    """生成供 SSE done 事件下发的真实上下文占用与缓存命中字段。"""
    limit_tokens = get_model_context_limit(model_id, provider)
    input_tokens = _read_usage_int(usage, "input_tokens")
    output_tokens = _read_usage_int(usage, "output_tokens")
    cache_read = _read_usage_int(usage, "cache_read_tokens")
    cache_write = _read_usage_int(usage, "cache_write_tokens")

    if input_tokens > 0:
        used_tokens = input_tokens + output_tokens
        uncached_input = max(0, input_tokens - cache_read - cache_write)
    else:
        used_tokens = estimate_messages_tokens(messages, system_prompt)
        cache_read = 0
        cache_write = 0
        uncached_input = used_tokens

    return {
        "context_used_tokens": used_tokens,
        "context_limit_tokens": limit_tokens,
        "cache_read_tokens": cache_read,
        "cache_write_tokens": cache_write,
        "uncached_input_tokens": uncached_input,
    }


def _clean_line_for_summary(text: str, max_chars: int = 96) -> str:
    stripped = text.strip()
    if stripped.startswith("【上下文已压缩】"):
        idx = stripped.find("核心摘要：")
        if idx >= 0:
            stripped = stripped[idx + len("核心摘要：") :].strip()
    collapsed = re.sub(r"\s+", " ", stripped)
    if len(collapsed) > max_chars:
        return collapsed[: max_chars - 1].rstrip() + "…"
    return collapsed


def _summarize_messages_offline(head: list[dict[str, Any]], *, max_chars: int = 580) -> str:
    """确定性提炼被压缩片段的关键需求与进展（不额外发起阻塞式 LLM 请求）。"""
    if not head:
        return "（无前置历史需要压缩）"

    bullets: list[str] = []
    # 优先保留首尾及最近关键用户诉求与助手结论，避免长历史摘要膨胀
    selected_indices: list[int] = []
    if len(head) <= 8:
        selected_indices = list(range(len(head)))
    else:
        selected_indices = [0, 1, *range(max(2, len(head) - 6), len(head))]

    seen: set[int] = set()
    for idx in selected_indices:
        if idx in seen:
            continue
        seen.add(idx)
        msg = head[idx]
        role = msg.get("role")
        raw_content = str(msg.get("content") or "").strip()
        if not raw_content:
            continue
        snippet = _clean_line_for_summary(raw_content, max_chars=84)
        if not snippet:
            continue
        prefix = "用户" if role == "user" else "助手"
        bullets.append(f"- {prefix}：{snippet}")

    if not bullets:
        return f"- 已概括 {len(head)} 条历史对话内容"

    text = "\n".join(bullets)
    if len(text) > max_chars:
        text = text[: max_chars - 1].rstrip() + "…"
    return text


def compact_session_messages(
    messages: list[dict[str, Any]],
    *,
    keep_recent: int = 4,
    reason: str = "manual",
    model_id: str | None = None,
    provider: str | None = None,
) -> dict[str, Any]:
    """将早期会话历史概括压缩为一条带 compact_meta 的摘要记录，并保留最近 N 条原文。"""
    limit_tokens = get_model_context_limit(model_id, provider)
    clean_msgs = [dict(m) for m in messages if isinstance(m, dict)]
    if not clean_msgs:
        return {
            "before_tokens": 0,
            "after_tokens": 0,
            "freed_tokens": 0,
            "context_used_tokens": 0,
            "context_limit_tokens": limit_tokens,
            "compacted_count": 0,
            "kept_count": 0,
            "summary": "",
            "reason": reason,
            "messages": [],
        }

    before_tokens = estimate_messages_tokens(clean_msgs)
    safe_keep = max(0, min(int(keep_recent), len(clean_msgs) - 1)) if len(clean_msgs) > 1 else 0
    if safe_keep > 0 and len(clean_msgs) > safe_keep:
        head = clean_msgs[:-safe_keep]
        tail = clean_msgs[-safe_keep:]
    else:
        head = list(clean_msgs)
        tail = []

    summary_body = _summarize_messages_offline(head)
    mode_label = "自动触发压缩" if reason == "auto" else "手动 /compact 压缩"
    # 先用占位文案估算压缩后大小，再算出准确 freed_tokens 写入最终正文
    draft_content = f"【上下文已压缩】{mode_label} · 已压缩 {len(head)} 条历史。\n\n核心摘要：\n{summary_body}"
    est_after = estimate_messages_tokens([{"role": "assistant", "content": draft_content}, *tail])
    freed_tokens = max(0, before_tokens - est_after)

    final_content = (
        f"【上下文已压缩】{mode_label} · 已概括 {len(head)} 条历史消息，"
        f"腾出约 {freed_tokens} tokens（{before_tokens} → {est_after}）。\n\n"
        f"核心摘要：\n{summary_body}"
    )
    after_tokens = estimate_messages_tokens([{"role": "assistant", "content": final_content}, *tail])
    freed_tokens = max(0, before_tokens - after_tokens)

    compact_msg: dict[str, Any] = {
        "role": "assistant",
        "content": final_content,
        "compact_meta": {
            "before_tokens": before_tokens,
            "after_tokens": after_tokens,
            "freed_tokens": freed_tokens,
            "compacted_count": len(head),
            "kept_count": len(tail),
            "reason": reason,
            "summary": summary_body,
            "compacted_at": _utc_now(),
        },
    }
    compacted_messages = [compact_msg, *tail]
    return {
        "before_tokens": before_tokens,
        "after_tokens": after_tokens,
        "freed_tokens": freed_tokens,
        "context_used_tokens": after_tokens,
        "context_limit_tokens": limit_tokens,
        "compacted_count": len(head),
        "kept_count": len(tail),
        "summary": summary_body,
        "reason": reason,
        "messages": compacted_messages,
    }
