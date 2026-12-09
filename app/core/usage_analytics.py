# app/core/usage_analytics.py
# =====================================================
# B3-1：本机用量与成本账本多维分析引擎
#
# 直接消费 ~/.skybot/usage_ledger.jsonl（由 usage_ledger.storage_path 提供，
# 自动尊重测试环境变量 SKYBOT_USAGE_LEDGER_PATH 隔离），零额外 token：
#   · 支持 今天 / 7天 / 30天 / 90天 / 自定义起止日期 + 等长上一周期对比；
#   · 支持按 channel / bot_id / model_id / account / project_id / session_id 交叉筛选；
#   · 输出核心 KPI、按日趋势（by_type / by_bot / by_model）、5 维分摊表；
#   · 支持倒序分页单次调用明细与 UTF-8 BOM 防注入 CSV 导出。
# =====================================================

from __future__ import annotations

import csv
import io
import json
import logging
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Literal

from app.core.usage_ledger import usage_ledger

logger = logging.getLogger(__name__)

UsageGroupBy = Literal["bot", "model", "account", "project", "session"]


def _parse_iso_dt(raw: Any) -> datetime | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    s = raw.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _parse_ymd(raw: str | None) -> date | None:
    if not raw or not raw.strip():
        return None
    try:
        return date.fromisoformat(raw.strip())
    except ValueError:
        return None


def _safe_int(val: Any) -> int:
    try:
        return max(0, int(val or 0))
    except (TypeError, ValueError):
        return 0


def _safe_float(val: Any) -> float:
    try:
        return max(0.0, float(val or 0.0))
    except (TypeError, ValueError):
        return 0.0


def resolve_account(entry: dict[str, Any]) -> tuple[str, str]:
    """将一条账本记录归一化为通道账号键与可读标签。"""
    ch = str(entry.get("channel") or "api").strip().lower()
    agent = str(entry.get("agent_id") or "").strip().lower()
    model = str(entry.get("model_id") or "").strip().lower()

    if ch == "local_cli":
        ag = agent or (model.split(":", 1)[0] if ":" in model else "cli")
        return f"local_cli:{ag}", f"本机订阅 · {ag}"

    prov = "other"
    if agent in ("deepseek", "openai", "anthropic", "gemini"):
        prov = agent
    elif "deepseek" in model:
        prov = "deepseek"
    elif "claude" in model:
        prov = "anthropic"
    elif "gemini" in model:
        prov = "gemini"
    elif model.startswith(("gpt-", "o1", "o3", "o4")):
        prov = "openai"
    elif agent:
        prov = agent
    return f"api:{prov}", f"API · {prov}"


def _read_all_ledger_entries() -> list[dict[str, Any]]:
    path = usage_ledger.storage_path
    if not path.is_file():
        return []
    entries: list[dict[str, Any]] = []
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError as exc:
        logger.warning(f"[UsageAnalytics] 读取用量账本失败：{type(exc).__name__}: {exc}")
        return []
    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict):
            dt = _parse_iso_dt(obj.get("timestamp"))
            if dt is not None:
                obj["_dt"] = dt
                entries.append(obj)
    return entries


def _compute_windows(
    *,
    days: int = 7,
    start_date: str | None = None,
    end_date: str | None = None,
    now_utc: datetime | None = None,
) -> tuple[date, date, date, date]:
    today = (now_utc or datetime.now(timezone.utc)).date()
    parsed_start = _parse_ymd(start_date)
    parsed_end = _parse_ymd(end_date)

    if parsed_start and parsed_end:
        cur_start, cur_end = (parsed_start, parsed_end) if parsed_start <= parsed_end else (parsed_end, parsed_start)
    elif parsed_start:
        cur_start = parsed_start
        cur_end = max(parsed_start, today)
    elif parsed_end:
        span = max(1, min(365, int(days or 7)))
        cur_end = parsed_end
        cur_start = cur_end - timedelta(days=span - 1)
    else:
        span = max(1, min(365, int(days or 7)))
        cur_end = today
        cur_start = cur_end - timedelta(days=span - 1)

    window_days = max(1, (cur_end - cur_start).days + 1)
    prev_end = cur_start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=window_days - 1)
    return cur_start, cur_end, prev_start, prev_end


def _normalize_workspace_mode(entry: dict[str, Any]) -> str:
    """兼容旧版账本记录：缺省或非法的 workspace_mode 统一按 `'flow'` 处理。"""
    raw = str(entry.get("workspace_mode") or "").strip().lower()
    if raw in ("flow", "studio"):
        return raw
    return "flow"


def _matches_filters(
    entry: dict[str, Any],
    *,
    channel: str = "all",
    workspace_mode: str = "all",
    bot_id: str | None = None,
    model_id: str | None = None,
    account: str | None = None,
    project_id: str | None = None,
    session_id: str | None = None,
) -> bool:
    if channel in ("local_cli", "api") and entry.get("channel") != channel:
        return False
    if workspace_mode in ("flow", "studio") and _normalize_workspace_mode(entry) != workspace_mode:
        return False
    if bot_id:
        val = "__none__" if entry.get("bot_id") in (None, "") else str(entry.get("bot_id"))
        if val != bot_id:
            return False
    if model_id and str(entry.get("model_id") or "") != model_id:
        return False
    if account:
        acc_key, _ = resolve_account(entry)
        if acc_key != account:
            return False
    if project_id:
        val = "__personal__" if entry.get("project_id") in (None, "") else str(entry.get("project_id"))
        if val != project_id:
            return False
    if session_id:
        val = "__none__" if entry.get("session_id") in (None, "") else str(entry.get("session_id"))
        if val != session_id:
            return False
    return True


def _in_date_range(dt: datetime, start_d: date, end_d: date) -> bool:
    d = dt.date()
    return start_d <= d <= end_d


def _aggregate_summary(entries: list[dict[str, Any]]) -> dict[str, Any]:
    in_tok = 0
    out_tok = 0
    rs_tok = 0
    cr_tok = 0
    cw_tok = 0
    cost_usd = 0.0
    ok_count = 0
    err_count = 0
    tps_samples: list[float] = []

    for e in entries:
        e_in = _safe_int(e.get("input_tokens"))
        e_out = _safe_int(e.get("output_tokens"))
        e_rs = _safe_int(e.get("reasoning_tokens"))
        e_cr = _safe_int(e.get("cache_read_tokens"))
        e_cw = _safe_int(e.get("cache_write_tokens"))
        dur_ms = _safe_int(e.get("duration_ms"))

        in_tok += e_in
        out_tok += e_out
        rs_tok += e_rs
        cr_tok += e_cr
        cw_tok += e_cw
        cost_usd += _safe_float(e.get("estimated_cost_usd"))
        if e.get("status") == "error":
            err_count += 1
        else:
            ok_count += 1

        gen_tok = e_out + e_rs
        if dur_ms > 0 and gen_tok > 0:
            tps_samples.append(gen_tok / (dur_ms / 1000.0))

    total_tok = in_tok + out_tok + rs_tok
    uncached_in = max(0, in_tok - cr_tok - cw_tok)
    avg_tps = round(sum(tps_samples) / len(tps_samples), 1) if tps_samples else 0.0
    cache_hit_rate = round((cr_tok / in_tok) * 100.0, 1) if in_tok > 0 else 0.0

    return {
        "total_tokens": total_tok,
        "input_tokens": in_tok,
        "output_tokens": out_tok,
        "reasoning_tokens": rs_tok,
        "cache_read_tokens": cr_tok,
        "cache_write_tokens": cw_tok,
        "uncached_input_tokens": uncached_in,
        "call_count": len(entries),
        "ok_count": ok_count,
        "error_count": err_count,
        "avg_output_tps": avg_tps,
        "cache_hit_rate": cache_hit_rate,
        "estimated_cost_usd": round(cost_usd, 6),
    }


def _pct_delta(cur: float, prev: float) -> float | None:
    if prev <= 0:
        return 100.0 if cur > 0 else 0.0
    return round(((cur - prev) / prev) * 100.0, 1)


def _group_identity(
    entry: dict[str, Any],
    group_by: UsageGroupBy,
    *,
    bot_names: dict[str, str],
    project_names: dict[str, str],
    session_titles: dict[str, str],
) -> tuple[str, str, str, str]:
    """返回 (key, label, filter_field, filter_value)。"""
    if group_by == "bot":
        raw_bid = str(entry.get("bot_id") or "").strip()
        f_val = raw_bid or "__none__"
        label = bot_names.get(raw_bid, raw_bid) if raw_bid else "未绑定 Bot"
        return f_val, label, "bot_id", f_val

    if group_by == "model":
        mid = str(entry.get("model_id") or "default").strip() or "default"
        return mid, mid, "model_id", mid

    if group_by == "account":
        acc_key, acc_label = resolve_account(entry)
        return acc_key, acc_label, "account", acc_key

    if group_by == "project":
        raw_pid = str(entry.get("project_id") or "").strip()
        f_val = raw_pid or "__personal__"
        label = project_names.get(raw_pid, raw_pid) if raw_pid else "个人空间"
        return f_val, label, "project_id", f_val

    raw_sid = str(entry.get("session_id") or "").strip()
    f_val = raw_sid or "__none__"
    label = session_titles.get(raw_sid, raw_sid) if raw_sid else "单次调用 / 未记录会话"
    return f_val, label, "session_id", f_val


def get_usage_stats(
    *,
    days: int = 7,
    start_date: str | None = None,
    end_date: str | None = None,
    channel: str = "all",
    workspace_mode: str = "all",
    group_by: UsageGroupBy = "model",
    bot_id: str | None = None,
    model_id: str | None = None,
    account: str | None = None,
    project_id: str | None = None,
    session_id: str | None = None,
    bot_names: dict[str, str] | None = None,
    project_names: dict[str, str] | None = None,
    session_titles: dict[str, str] | None = None,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    b_names = bot_names or {}
    p_names = project_names or {}
    s_titles = session_titles or {}
    eff_channel = channel if channel in ("local_cli", "api") else "all"
    eff_ws_mode = workspace_mode if workspace_mode in ("flow", "studio") else "all"

    cur_start, cur_end, prev_start, prev_end = _compute_windows(
        days=days,
        start_date=start_date,
        end_date=end_date,
        now_utc=now_utc,
    )
    all_entries = _read_all_ledger_entries()
    filtered = [
        e
        for e in all_entries
        if _matches_filters(
            e,
            channel=eff_channel,
            workspace_mode=eff_ws_mode,
            bot_id=bot_id,
            model_id=model_id,
            account=account,
            project_id=project_id,
            session_id=session_id,
        )
    ]

    cur_entries = [e for e in filtered if _in_date_range(e["_dt"], cur_start, cur_end)]
    prev_entries = [e for e in filtered if _in_date_range(e["_dt"], prev_start, prev_end)]

    summary = _aggregate_summary(cur_entries)
    prev_summary = _aggregate_summary(prev_entries)
    deltas = {
        "total_tokens_pct": _pct_delta(summary["total_tokens"], prev_summary["total_tokens"]),
        "call_count_pct": _pct_delta(summary["call_count"], prev_summary["call_count"]),
        "avg_output_tps_pct": _pct_delta(summary["avg_output_tps"], prev_summary["avg_output_tps"]),
        "cache_hit_rate_diff": round(summary["cache_hit_rate"] - prev_summary["cache_hit_rate"], 1),
        "estimated_cost_pct": _pct_delta(summary["estimated_cost_usd"], prev_summary["estimated_cost_usd"]),
    }

    # 按日趋势序列（by_type / by_bot / by_model）
    days_map: dict[str, dict[str, Any]] = {}
    cursor = cur_start
    while cursor <= cur_end:
        d_str = cursor.isoformat()
        days_map[d_str] = {
            "date": d_str,
            "total_tokens": 0,
            "call_count": 0,
            "estimated_cost_usd": 0.0,
            "by_type": {
                "uncached_input": 0,
                "cache_read": 0,
                "cache_write": 0,
                "output": 0,
                "reasoning": 0,
            },
            "by_bot": {},
            "by_model": {},
        }
        cursor += timedelta(days=1)

    for e in cur_entries:
        d_str = e["_dt"].date().isoformat()
        bucket = days_map.get(d_str)
        if bucket is None:
            continue
        e_in = _safe_int(e.get("input_tokens"))
        e_out = _safe_int(e.get("output_tokens"))
        e_rs = _safe_int(e.get("reasoning_tokens"))
        e_cr = _safe_int(e.get("cache_read_tokens"))
        e_cw = _safe_int(e.get("cache_write_tokens"))
        e_uncached = max(0, e_in - e_cr - e_cw)
        e_total = e_in + e_out + e_rs

        bucket["total_tokens"] += e_total
        bucket["call_count"] += 1
        bucket["estimated_cost_usd"] = round(bucket["estimated_cost_usd"] + _safe_float(e.get("estimated_cost_usd")), 6)
        bucket["by_type"]["uncached_input"] += e_uncached
        bucket["by_type"]["cache_read"] += e_cr
        bucket["by_type"]["cache_write"] += e_cw
        bucket["by_type"]["output"] += e_out
        bucket["by_type"]["reasoning"] += e_rs

        raw_bid = str(e.get("bot_id") or "").strip()
        bot_label = b_names.get(raw_bid, raw_bid) if raw_bid else "未绑定 Bot"
        bucket["by_bot"][bot_label] = bucket["by_bot"].get(bot_label, 0) + e_total

        m_label = str(e.get("model_id") or "default").strip() or "default"
        bucket["by_model"][m_label] = bucket["by_model"].get(m_label, 0) + e_total

    # 5 维交叉分摊表
    groups: dict[str, dict[str, Any]] = {}
    for e in cur_entries:
        g_key, g_label, f_field, f_val = _group_identity(
            e,
            group_by,
            bot_names=b_names,
            project_names=p_names,
            session_titles=s_titles,
        )
        slot = groups.get(g_key)
        if slot is None:
            slot = {
                "key": g_key,
                "label": g_label,
                "filter_field": f_field,
                "filter_value": f_val,
                "entries": [],
                "last_active_at": "",
            }
            groups[g_key] = slot
        slot["entries"].append(e)
        ts = str(e.get("timestamp") or "")
        if ts > slot["last_active_at"]:
            slot["last_active_at"] = ts

    grand_total = summary["total_tokens"]
    breakdown: list[dict[str, Any]] = []
    for slot in groups.values():
        agg = _aggregate_summary(slot["entries"])
        share_pct = round((agg["total_tokens"] / grand_total) * 100.0, 1) if grand_total > 0 else 0.0
        breakdown.append(
            {
                "key": slot["key"],
                "label": slot["label"],
                "filter_field": slot["filter_field"],
                "filter_value": slot["filter_value"],
                "share_pct": share_pct,
                "call_count": agg["call_count"],
                "ok_count": agg["ok_count"],
                "error_count": agg["error_count"],
                "total_tokens": agg["total_tokens"],
                "input_tokens": agg["input_tokens"],
                "output_tokens": agg["output_tokens"],
                "reasoning_tokens": agg["reasoning_tokens"],
                "cache_read_tokens": agg["cache_read_tokens"],
                "cache_write_tokens": agg["cache_write_tokens"],
                "cache_hit_rate": agg["cache_hit_rate"],
                "estimated_cost_usd": agg["estimated_cost_usd"],
                "last_active_at": slot["last_active_at"],
            }
        )
    breakdown.sort(key=lambda r: (r["total_tokens"], r["call_count"], r["last_active_at"]), reverse=True)

    return {
        "range": {
            "days": (cur_end - cur_start).days + 1,
            "start_date": cur_start.isoformat(),
            "end_date": cur_end.isoformat(),
            "prev_start_date": prev_start.isoformat(),
            "prev_end_date": prev_end.isoformat(),
        },
        "filters": {
            "channel": eff_channel,
            "workspace_mode": eff_ws_mode,
            "group_by": group_by,
            "bot_id": bot_id,
            "model_id": model_id,
            "account": account,
            "project_id": project_id,
            "session_id": session_id,
        },
        "summary": summary,
        "previous_summary": prev_summary,
        "deltas": deltas,
        "trend": list(days_map.values()),
        "breakdown": breakdown,
    }


def _enrich_call(
    entry: dict[str, Any],
    *,
    bot_names: dict[str, str],
    project_names: dict[str, str],
    session_titles: dict[str, str],
) -> dict[str, Any]:
    e_in = _safe_int(entry.get("input_tokens"))
    e_out = _safe_int(entry.get("output_tokens"))
    e_rs = _safe_int(entry.get("reasoning_tokens"))
    e_cr = _safe_int(entry.get("cache_read_tokens"))
    e_cw = _safe_int(entry.get("cache_write_tokens"))
    dur_ms = _safe_int(entry.get("duration_ms"))
    acc_key, acc_label = resolve_account(entry)
    raw_bid = str(entry.get("bot_id") or "").strip()
    raw_pid = str(entry.get("project_id") or "").strip()
    raw_sid = str(entry.get("session_id") or "").strip()

    gen_tok = e_out + e_rs
    tps = round(gen_tok / (dur_ms / 1000.0), 1) if dur_ms > 0 and gen_tok > 0 else 0.0
    hit_rate = round((e_cr / e_in) * 100.0, 1) if e_in > 0 else 0.0

    return {
        "call_id": entry.get("call_id") or "",
        "timestamp": entry.get("timestamp") or "",
        "bot_id": entry.get("bot_id"),
        "bot_name": bot_names.get(raw_bid, raw_bid) if raw_bid else "未绑定 Bot",
        "session_id": entry.get("session_id"),
        "session_title": session_titles.get(raw_sid, raw_sid) if raw_sid else "",
        "project_id": entry.get("project_id"),
        "project_name": project_names.get(raw_pid, raw_pid) if raw_pid else "个人空间",
        "workspace_mode": _normalize_workspace_mode(entry),
        "agent_id": entry.get("agent_id"),
        "account_key": acc_key,
        "account_label": acc_label,
        "model_id": entry.get("model_id") or "default",
        "channel": entry.get("channel") or "api",
        "reasoning_effort": entry.get("reasoning_effort"),
        "status": entry.get("status") or "ok",
        "error_code": entry.get("error_code"),
        "duration_ms": dur_ms,
        "input_tokens": e_in,
        "output_tokens": e_out,
        "reasoning_tokens": e_rs,
        "cache_read_tokens": e_cr,
        "cache_write_tokens": e_cw,
        "uncached_input_tokens": max(0, e_in - e_cr - e_cw),
        "total_tokens": e_in + e_out + e_rs,
        "output_tps": tps,
        "cache_hit_rate": hit_rate,
        "estimated_cost_usd": round(_safe_float(entry.get("estimated_cost_usd")), 6),
    }


def get_usage_calls(
    *,
    days: int = 7,
    start_date: str | None = None,
    end_date: str | None = None,
    channel: str = "all",
    workspace_mode: str = "all",
    bot_id: str | None = None,
    model_id: str | None = None,
    account: str | None = None,
    project_id: str | None = None,
    session_id: str | None = None,
    limit: int = 50,
    offset: int = 0,
    bot_names: dict[str, str] | None = None,
    project_names: dict[str, str] | None = None,
    session_titles: dict[str, str] | None = None,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    b_names = bot_names or {}
    p_names = project_names or {}
    s_titles = session_titles or {}
    eff_channel = channel if channel in ("local_cli", "api") else "all"
    eff_ws_mode = workspace_mode if workspace_mode in ("flow", "studio") else "all"
    cur_start, cur_end, _, _ = _compute_windows(
        days=days,
        start_date=start_date,
        end_date=end_date,
        now_utc=now_utc,
    )
    matched = [
        e
        for e in _read_all_ledger_entries()
        if _in_date_range(e["_dt"], cur_start, cur_end)
        and _matches_filters(
            e,
            channel=eff_channel,
            workspace_mode=eff_ws_mode,
            bot_id=bot_id,
            model_id=model_id,
            account=account,
            project_id=project_id,
            session_id=session_id,
        )
    ]
    matched.sort(key=lambda x: x["_dt"], reverse=True)
    safe_limit = max(1, min(200, int(limit)))
    safe_offset = max(0, int(offset))
    page = matched[safe_offset : safe_offset + safe_limit]
    return {
        "total": len(matched),
        "limit": safe_limit,
        "offset": safe_offset,
        "calls": [
            _enrich_call(
                e,
                bot_names=b_names,
                project_names=p_names,
                session_titles=s_titles,
            )
            for e in page
        ],
    }


def _safe_csv_cell(val: Any) -> str:
    text = "" if val is None else str(val)
    if text and text[0] in ("=", "+", "-", "@"):
        return "'" + text
    return text


def export_usage_csv(
    *,
    days: int = 7,
    start_date: str | None = None,
    end_date: str | None = None,
    channel: str = "all",
    workspace_mode: str = "all",
    bot_id: str | None = None,
    model_id: str | None = None,
    account: str | None = None,
    project_id: str | None = None,
    session_id: str | None = None,
    bot_names: dict[str, str] | None = None,
    project_names: dict[str, str] | None = None,
    session_titles: dict[str, str] | None = None,
    now_utc: datetime | None = None,
) -> str:
    data = get_usage_calls(
        days=days,
        start_date=start_date,
        end_date=end_date,
        channel=channel,
        workspace_mode=workspace_mode,
        bot_id=bot_id,
        model_id=model_id,
        account=account,
        project_id=project_id,
        session_id=session_id,
        limit=10000,
        offset=0,
        bot_names=bot_names,
        project_names=project_names,
        session_titles=session_titles,
        now_utc=now_utc,
    )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "call_id",
            "timestamp",
            "workspace_mode",
            "channel",
            "account_label",
            "model_id",
            "bot_name",
            "project_name",
            "session_title",
            "status",
            "duration_ms",
            "output_tps",
            "total_tokens",
            "input_tokens",
            "output_tokens",
            "reasoning_tokens",
            "cache_read_tokens",
            "cache_write_tokens",
            "uncached_input_tokens",
            "cache_hit_rate_pct",
            "estimated_cost_usd",
            "reasoning_effort",
            "error_code",
        ]
    )
    for row in data["calls"]:
        writer.writerow(
            [
                _safe_csv_cell(row["call_id"]),
                _safe_csv_cell(row["timestamp"]),
                _safe_csv_cell(row["workspace_mode"]),
                _safe_csv_cell(row["channel"]),
                _safe_csv_cell(row["account_label"]),
                _safe_csv_cell(row["model_id"]),
                _safe_csv_cell(row["bot_name"]),
                _safe_csv_cell(row["project_name"]),
                _safe_csv_cell(row["session_title"] or row["session_id"] or ""),
                _safe_csv_cell(row["status"]),
                row["duration_ms"],
                row["output_tps"],
                row["total_tokens"],
                row["input_tokens"],
                row["output_tokens"],
                row["reasoning_tokens"],
                row["cache_read_tokens"],
                row["cache_write_tokens"],
                row["uncached_input_tokens"],
                row["cache_hit_rate"],
                row["estimated_cost_usd"],
                _safe_csv_cell(row["reasoning_effort"] or ""),
                _safe_csv_cell(row["error_code"] or ""),
            ]
        )
    return "\ufeff" + buf.getvalue()
