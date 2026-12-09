# app/automations/store.py
# =====================================================
# B3-2 自动化引擎持久化仓库 + Cron / 自然语言解析器
#
# 核心设计（对齐 Skybot × Mira 第三批 B3-2）：
#   1. 双存储边界：
#      - 全局自动化存入 ~/.skybot/schedules.json（强制 assert_outside_repo 绝不进代码仓库）；
#      - 绑定了有效工作目录的项目自动化存入 <workspace>/.skybot/schedules.json。
#   2. 最短 10 分钟间隔校验（拒绝 * * * * * / */5 * * * * 等高频误触发）。
#   3. 自然语言一键解析（支持每天/工作日/每周/每月/每N分钟/N小时后/明天/具体日期 + 中文数字时间）。
#   4. 生命周期闭环：连续失败 3 次置顶「要处理」（needs_attention），一次性跑完满 1 天或暂停满 14 天自动归档，支持恢复。
# =====================================================

from __future__ import annotations

import calendar
import copy
import json
import logging
import os
import re
import tempfile
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.core.secrets_vault import DEFAULT_SKYBOT_HOME, VaultBoundaryError, assert_outside_repo

logger = logging.getLogger(__name__)

MIN_AUTOMATION_INTERVAL_MINUTES = 10
MAX_RUNS_PER_AUTOMATION = 30
ONCE_COMPLETED_ARCHIVE_DAYS = 1
PAUSED_ARCHIVE_DAYS = 14

_STATUS_ORDER = {
    "needs_attention": 0,
    "active": 1,
    "paused": 2,
    "archived": 3,
}

_MONTH_ALIASES = {
    "JAN": 1, "FEB": 2, "MAR": 3, "APR": 4, "MAY": 5, "JUN": 6,
    "JUL": 7, "AUG": 8, "SEP": 9, "OCT": 10, "NOV": 11, "DEC": 12,
}
_DOW_ALIASES = {
    "SUN": 0, "MON": 1, "TUE": 2, "WED": 3, "THU": 4, "FRI": 5, "SAT": 6,
}

_CN_NUM = {
    "零": 0, "〇": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4,
    "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10,
}
_DOW_CN_MAP = {"日": 0, "天": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6}
_DOW_CN_LABELS = {0: "周日", 1: "周一", 2: "周二", 3: "周三", 4: "周四", 5: "周五", 6: "周六"}


class AutomationStoreError(Exception):
    """自动化存储层异常基类。"""


class AutomationNotFoundError(AutomationStoreError, LookupError):
    """目标自动化任务不存在。"""


class AutomationConflictError(AutomationStoreError, RuntimeError):
    """自动化任务状态冲突（如正在执行中）。"""


class AutomationValidationError(AutomationStoreError, ValueError):
    """自动化调度配置或参数不合法。"""


def local_tzinfo():
    tz = datetime.now().astimezone().tzinfo
    return tz if tz is not None else timezone.utc


def now_local() -> datetime:
    return datetime.now(local_tzinfo())


def format_iso(dt: datetime) -> str:
    aware = dt if dt.tzinfo is not None else dt.replace(tzinfo=local_tzinfo())
    return aware.isoformat(timespec="seconds")


def parse_iso_dt(raw: str | None) -> datetime | None:
    if not raw or not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text:
        return None
    if text.endswith("Z") or text.endswith("z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=local_tzinfo())
    return dt


def _atomic_write_json(path: Path, payload: dict[str, Any], *, enforce_outside_repo: bool = False) -> None:
    resolved = assert_outside_repo(path) if enforce_outside_repo else path.expanduser().resolve()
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


# =====================================================================
# 5 段式 Cron 解析与最短 10 分钟校验
# =====================================================================

def _replace_aliases(token: str, aliases: dict[str, int]) -> str:
    upper = token.upper()
    for name, num in aliases.items():
        upper = re.sub(rf"\b{name}\b", str(num), upper)
    return upper


def _parse_cron_field(
    raw: str,
    *,
    min_val: int,
    max_val: int,
    field_name: str,
    aliases: dict[str, int] | None = None,
    wrap_seven_to_zero: bool = False,
) -> tuple[set[int], bool]:
    token = raw.strip()
    if not token:
        raise AutomationValidationError(f"Cron {field_name} 字段不能为空")
    if aliases:
        token = _replace_aliases(token, aliases)
    if token == "*":
        return set(range(min_val, max_val + 1)), True

    values: set[int] = set()
    for part in token.split(","):
        part = part.strip()
        if not part:
            raise AutomationValidationError(f"Cron {field_name} 字段语法无效：{raw!r}")
        step = 1
        base = part
        if "/" in part:
            pieces = part.split("/")
            if len(pieces) != 2 or not pieces[1].isdigit():
                raise AutomationValidationError(f"Cron {field_name} 步长无效：{part!r}")
            base, step_str = pieces
            step = int(step_str)
            if step <= 0:
                raise AutomationValidationError(f"Cron {field_name} 步长必须大于 0：{part!r}")

        if base == "*":
            lo, hi = min_val, max_val
        elif "-" in base:
            bounds = base.split("-")
            if len(bounds) != 2 or not bounds[0].isdigit() or not bounds[1].isdigit():
                raise AutomationValidationError(f"Cron {field_name} 范围无效：{part!r}")
            lo, hi = int(bounds[0]), int(bounds[1])
            if lo > hi:
                raise AutomationValidationError(f"Cron {field_name} 范围起止倒置：{part!r}")
        else:
            if not base.isdigit():
                raise AutomationValidationError(f"Cron {field_name} 取值无效：{part!r}")
            val = int(base)
            lo = val
            hi = max_val if "/" in part else val

        allowed_hi = max_val + (1 if wrap_seven_to_zero and max_val == 6 else 0)
        if lo < min_val or hi > allowed_hi:
            raise AutomationValidationError(
                f"Cron {field_name} 取值越界（允许 {min_val}..{allowed_hi}）：{part!r}"
            )
        for v in range(lo, hi + 1, step):
            values.add(0 if (wrap_seven_to_zero and v == 7) else v)

    if not values:
        raise AutomationValidationError(f"Cron {field_name} 未匹配任何数值：{raw!r}")
    return values, False


def parse_cron_expression(expr: str) -> tuple[set[int], set[int], set[int], bool, set[int], set[int], bool]:
    parts = [p for p in str(expr or "").strip().split() if p]
    if len(parts) != 5:
        raise AutomationValidationError("Cron 表达式必须包含 5 个字段（分 时 日 月 周），例如：0 9 * * 1-5")
    minutes, _ = _parse_cron_field(parts[0], min_val=0, max_val=59, field_name="分钟")
    hours, _ = _parse_cron_field(parts[1], min_val=0, max_val=23, field_name="小时")
    doms, dom_star = _parse_cron_field(parts[2], min_val=1, max_val=31, field_name="日")
    months, _ = _parse_cron_field(parts[3], min_val=1, max_val=12, field_name="月", aliases=_MONTH_ALIASES)
    dows, dow_star = _parse_cron_field(
        parts[4],
        min_val=0,
        max_val=6,
        field_name="星期",
        aliases=_DOW_ALIASES,
        wrap_seven_to_zero=True,
    )
    return minutes, hours, doms, dom_star, months, dows, dow_star


def _cron_day_matches(
    year: int,
    month: int,
    day: int,
    doms: set[int],
    dom_star: bool,
    dows: set[int],
    dow_star: bool,
) -> bool:
    if dom_star and dow_star:
        return True
    dow = (datetime(year, month, day).weekday() + 1) % 7
    if dom_star:
        return dow in dows
    if dow_star:
        return day in doms
    return (day in doms) or (dow in dows)


def compute_next_cron_run(expr: str, after_dt: datetime | None = None) -> datetime:
    minutes, hours, doms, dom_star, months, dows, dow_star = parse_cron_expression(expr)
    sorted_minutes = sorted(minutes)
    sorted_hours = sorted(hours)

    base = after_dt if after_dt is not None else now_local()
    if base.tzinfo is None:
        base = base.replace(tzinfo=local_tzinfo())
    tz = base.tzinfo
    candidate = (base + timedelta(minutes=1)).replace(second=0, microsecond=0)
    end_year = candidate.year + 4

    year = candidate.year
    month = candidate.month
    day = candidate.day
    hour = candidate.hour
    minute = candidate.minute

    while year <= end_year:
        if month not in months:
            nxt_months = [m for m in sorted(months) if m > month]
            if nxt_months:
                month = nxt_months[0]
            else:
                year += 1
                month = min(months)
            day = 1
            hour = 0
            minute = 0
            continue

        days_in_month = calendar.monthrange(year, month)[1]
        found_day = False
        while day <= days_in_month:
            if _cron_day_matches(year, month, day, doms, dom_star, dows, dow_star):
                found_day = True
                break
            day += 1
            hour = 0
            minute = 0

        if not found_day:
            month += 1
            if month > 12:
                month = 1
                year += 1
            day = 1
            hour = 0
            minute = 0
            continue

        nxt_hours = [h for h in sorted_hours if h >= hour]
        if not nxt_hours:
            day += 1
            hour = 0
            minute = 0
            continue
        if nxt_hours[0] > hour:
            hour = nxt_hours[0]
            minute = 0

        nxt_minutes = [m for m in sorted_minutes if m >= minute]
        if not nxt_minutes:
            hour += 1
            minute = 0
            continue

        minute = nxt_minutes[0]
        return datetime(year, month, day, hour, minute, 0, 0, tzinfo=tz)

    raise AutomationValidationError(f"Cron 表达式在未来 4 年内无可执行日期：{expr!r}")


def validate_cron_min_interval(expr: str, min_minutes: int = MIN_AUTOMATION_INTERVAL_MINUTES) -> str:
    clean_expr = " ".join(str(expr or "").strip().split())
    parse_cron_expression(clean_expr)
    cur = datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc)
    cur = compute_next_cron_run(clean_expr, cur - timedelta(minutes=1))
    min_seconds = min_minutes * 60
    for _ in range(24):
        nxt = compute_next_cron_run(clean_expr, cur)
        if (nxt - cur).total_seconds() < min_seconds:
            raise AutomationValidationError(
                f"自动化最短运行间隔为 {min_minutes} 分钟（当前表达过密：{clean_expr}）"
            )
        cur = nxt
    return clean_expr


def describe_schedule(schedule_type: str, cron_expr: str | None, run_at: str | None) -> str:
    if schedule_type == "once":
        dt = parse_iso_dt(run_at)
        if dt is not None:
            return f"一次性 · {dt.astimezone(local_tzinfo()).strftime('%Y-%m-%d %H:%M')}"
        return "一次性任务"

    clean = " ".join(str(cron_expr or "").strip().split())
    if not clean:
        return "定时任务"
    parts = clean.split()
    if len(parts) != 5:
        return clean
    m_tok, h_tok, dom_tok, mon_tok, dow_tok = parts

    if h_tok == "*" and dom_tok == "*" and mon_tok == "*" and dow_tok == "*":
        if m_tok.startswith("*/") and m_tok[2:].isdigit():
            return f"每 {int(m_tok[2:])} 分钟"
        if m_tok == "0":
            return "每小时整点"

    if m_tok == "0" and h_tok.startswith("*/") and h_tok[2:].isdigit() and dom_tok == "*" and mon_tok == "*" and dow_tok == "*":
        return f"每 {int(h_tok[2:])} 小时整点"

    if m_tok.isdigit() and h_tok.isdigit():
        hhmm = f"{int(h_tok):02d}:{int(m_tok):02d}"
        if dom_tok == "*" and mon_tok == "*":
            if dow_tok == "*":
                return f"每天 {hhmm}"
            if dow_tok in ("1-5", "1,2,3,4,5"):
                return f"工作日 {hhmm}"
            if dow_tok in ("0,6", "6,0"):
                return f"每周末 {hhmm}"
            try:
                _, _, _, _, _, dows, _ = parse_cron_expression(clean)
                names = "、".join(_DOW_CN_LABELS[d] for d in sorted(dows, key=lambda x: 7 if x == 0 else x))
                return f"每{names} {hhmm}"
            except Exception:
                return f"{clean}"
        if dow_tok == "*" and mon_tok == "*" and dom_tok.isdigit():
            return f"每月 {int(dom_tok)} 日 {hhmm}"

    return clean


# =====================================================================
# 自然语言解析器
# =====================================================================

def _parse_cn_int(raw: str) -> int | None:
    s = raw.strip()
    if not s:
        return None
    if s.isdigit():
        return int(s)
    if s in _CN_NUM:
        return _CN_NUM[s]
    if "十" in s:
        parts = s.split("十", 1)
        tens = 1 if parts[0] == "" else _CN_NUM.get(parts[0])
        ones = 0 if parts[1] == "" else _CN_NUM.get(parts[1])
        if tens is not None and ones is not None:
            return tens * 10 + ones
    return None


def _adjust_hour_by_period(hour: int, period: str | None) -> int:
    if not period:
        return hour
    if period in ("下午", "傍晚", "晚上", "夜间", "夜里"):
        if 1 <= hour <= 11:
            return hour + 12
    elif period == "中午":
        if 1 <= hour <= 10:
            return hour + 12
    elif period in ("凌晨", "清晨", "早上", "上午"):
        if hour == 12:
            return 0
    return hour


def _extract_time_hm(text: str) -> tuple[int, int, bool]:
    """返回 (hour, minute, explicit_time_found)。"""
    m_colon = re.search(
        r"(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|夜间|夜里)?\s*(\d{1,2})\s*[:：]\s*(\d{2})",
        text,
    )
    if m_colon:
        h = _adjust_hour_by_period(int(m_colon.group(2)), m_colon.group(1))
        mi = int(m_colon.group(3))
        if 0 <= h <= 23 and 0 <= mi <= 59:
            return h, mi, True

    m_cn = re.search(
        r"(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|夜间|夜里)?\s*(\d{1,2}|[零〇一二两三四五六七八九十]{1,3})\s*[点时](?:\s*(半|整|(?:\d{1,2}|[零〇一二三四五六七八九十]{1,3})\s*分?))?",
        text,
    )
    if m_cn:
        period = m_cn.group(1)
        h_raw = _parse_cn_int(m_cn.group(2))
        if h_raw is not None and 0 <= h_raw <= 23:
            h = _adjust_hour_by_period(h_raw, period)
            mi = 0
            tail = (m_cn.group(3) or "").strip()
            if tail == "半":
                mi = 30
            elif tail and tail != "整":
                mi_parsed = _parse_cn_int(re.sub(r"分$", "", tail))
                if mi_parsed is not None and 0 <= mi_parsed <= 59:
                    mi = mi_parsed
            return h, mi, True

    return 9, 0, False


def parse_natural_language_automation(
    text: str,
    *,
    bots: list[dict[str, Any]],
    projects: list[dict[str, Any]],
    default_project_id: str | None = None,
    default_bot_id: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    raw_text = str(text or "").strip()
    ref_now = now if now is not None else now_local()
    if ref_now.tzinfo is None:
        ref_now = ref_now.replace(tzinfo=local_tzinfo())
    warnings: list[str] = []

    # 1. 解析项目与 Bot 归属
    selected_project_id: str | None = default_project_id
    if "全局" in raw_text:
        selected_project_id = None
    sorted_projects = sorted(projects, key=lambda p: len(str(p.get("name") or "")), reverse=True)
    for proj in sorted_projects:
        pname = str(proj.get("name") or "").strip()
        pid = str(proj.get("id") or "").strip()
        if (pname and pname.lower() in raw_text.lower()) or (pid and pid.lower() in raw_text.lower()):
            selected_project_id = pid
            break

    selected_bot: dict[str, Any] | None = None
    sorted_bots = sorted(bots, key=lambda b: len(str(b.get("name") or "")), reverse=True)
    for bot in sorted_bots:
        bname = str(bot.get("name") or "").strip()
        bid = str(bot.get("id") or "").strip()
        if (bname and bname.lower() in raw_text.lower()) or (bid and len(bid) >= 3 and bid.lower() in raw_text.lower()):
            selected_bot = bot
            break
    if selected_bot is None and default_bot_id:
        selected_bot = next((b for b in bots if b.get("id") == default_bot_id), None)
    if selected_bot is None:
        selected_bot = next((b for b in bots if b.get("is_leader")), None)
    if selected_bot is None:
        selected_bot = next((b for b in bots if b.get("enabled", True)), None)
    if selected_bot is None and bots:
        selected_bot = bots[0]

    bot_id = str(selected_bot.get("id") if selected_bot else "default")
    cli_agent = (
        str(selected_bot["cli_agent"]).strip()
        if selected_bot and selected_bot.get("cli_agent")
        else None
    )
    model_id = (
        str(selected_bot["default_model"]).strip()
        if selected_bot and selected_bot.get("default_model")
        else None
    )
    channel = "local_cli" if cli_agent else "default"

    # 2. 解析调度计划
    schedule_type = "cron"
    cron_expr: str | None = None
    run_at: str | None = None
    hour, minute, has_explicit_time = _extract_time_hm(raw_text)

    # 显式 5 段 Cron
    m_raw_cron = re.search(
        r"(?:^|\s)([*/0-9,-]+\s+[*/0-9,-]+\s+[*/0-9,-]+\s+[*/0-9A-Za-z,-]+\s+[*/0-9A-Za-z,-]+)(?:\s|$)",
        raw_text,
    )
    m_min_after = re.search(r"(\d+)\s*分钟后", raw_text)
    m_hr_after = re.search(r"(\d+)\s*(?:个)?小时后", raw_text)
    m_every_min = re.search(r"每(?:隔)?\s*(\d+)\s*分钟", raw_text)
    m_every_hr = re.search(r"每(?:隔)?\s*(\d+|一|两)?\s*(?:个)?小时", raw_text)
    m_iso_date = re.search(r"(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?", raw_text)
    m_cn_date = re.search(r"(\d{1,2})月(\d{1,2})[日号]", raw_text)
    m_rel_day = re.search(r"(今天|今日|明天|明日|后天)", raw_text)
    m_monthly = re.search(r"每月\s*(\d{1,2})\s*[日号]?", raw_text)
    m_weekly = re.search(r"每(?:个)?(?:周|星期)([一二三四五六日天、,，和\s]+)", raw_text)

    if m_raw_cron:
        try:
            cron_expr = validate_cron_min_interval(m_raw_cron.group(1))
        except AutomationValidationError as exc:
            warnings.append(str(exc))
            cron_expr = "*/10 * * * *"
    elif m_min_after:
        mins = max(1, int(m_min_after.group(1)))
        target = ref_now + timedelta(minutes=mins)
        schedule_type = "once"
        run_at = format_iso(target)
    elif m_hr_after:
        hrs = max(1, int(m_hr_after.group(1)))
        target = ref_now + timedelta(hours=hrs)
        schedule_type = "once"
        run_at = format_iso(target)
    elif m_iso_date:
        yr, mo, dy = int(m_iso_date.group(1)), int(m_iso_date.group(2)), int(m_iso_date.group(3))
        try:
            target = datetime(yr, mo, dy, hour, minute, 0, tzinfo=ref_now.tzinfo)
        except ValueError:
            target = ref_now + timedelta(days=1)
            warnings.append("日期无效，已暂设为明天同一时间")
        schedule_type = "once"
        run_at = format_iso(target)
    elif m_cn_date:
        mo, dy = int(m_cn_date.group(1)), int(m_cn_date.group(2))
        yr = ref_now.year
        try:
            target = datetime(yr, mo, dy, hour, minute, 0, tzinfo=ref_now.tzinfo)
            if target <= ref_now:
                target = datetime(yr + 1, mo, dy, hour, minute, 0, tzinfo=ref_now.tzinfo)
        except ValueError:
            target = ref_now + timedelta(days=1)
            warnings.append("日期无效，已暂设为明天")
        schedule_type = "once"
        run_at = format_iso(target)
    elif m_rel_day:
        tag = m_rel_day.group(1)
        delta_days = 0 if tag in ("今天", "今日") else (1 if tag in ("明天", "明日") else 2)
        day_date = (ref_now + timedelta(days=delta_days)).date()
        target = datetime(day_date.year, day_date.month, day_date.day, hour, minute, 0, tzinfo=ref_now.tzinfo)
        if not has_explicit_time:
            warnings.append("未指定具体时刻，一次性任务已默认设为 09:00")
        elif delta_days == 0 and target <= ref_now:
            warnings.append("指定时间早于当前时刻，请确认或改为明天")
        schedule_type = "once"
        run_at = format_iso(target)
    elif m_every_min:
        interval = int(m_every_min.group(1))
        if interval < MIN_AUTOMATION_INTERVAL_MINUTES:
            warnings.append(f"最短支持 {MIN_AUTOMATION_INTERVAL_MINUTES} 分钟间隔，已自动调整为每 10 分钟")
            interval = MIN_AUTOMATION_INTERVAL_MINUTES
        if interval < 60 and 60 % interval == 0:
            cron_expr = f"*/{interval} * * * *"
        elif interval >= 60:
            hrs = max(1, round(interval / 60))
            cron_expr = f"0 */{hrs} * * *" if hrs > 1 else "0 * * * *"
            warnings.append(f"已将每 {interval} 分钟近似为每 {hrs} 小时整点执行")
        else:
            mins_list = list(range(0, 60, interval))
            if len(mins_list) >= 2 and (60 - mins_list[-1]) < MIN_AUTOMATION_INTERVAL_MINUTES:
                mins_list.pop()
            cron_expr = f"{','.join(str(x) for x in mins_list)} * * * *"
    elif m_every_hr:
        raw_h = (m_every_hr.group(1) or "").strip()
        h_step = 1 if not raw_h else (_parse_cn_int(raw_h) or 1)
        h_step = max(1, min(12, h_step))
        cron_expr = "0 * * * *" if h_step == 1 else f"0 */{h_step} * * *"
    elif re.search(r"每(?:个)?工作日|周一[到至]周五", raw_text):
        cron_expr = f"{minute} {hour} * * 1-5"
    elif re.search(r"每?周末", raw_text):
        cron_expr = f"{minute} {hour} * * 0,6"
    elif m_monthly:
        dom = max(1, min(31, int(m_monthly.group(1))))
        cron_expr = f"{minute} {hour} {dom} * *"
    elif m_weekly:
        chars = m_weekly.group(1)
        dows = sorted({_DOW_CN_MAP[c] for c in chars if c in _DOW_CN_MAP}, key=lambda x: 7 if x == 0 else x)
        if dows:
            dow_str = ",".join(str(d) for d in dows)
            cron_expr = f"{minute} {hour} * * {dow_str}"
        else:
            cron_expr = f"{minute} {hour} * * 1"
    elif re.search(r"每[天日]", raw_text):
        cron_expr = f"{minute} {hour} * * *"
    else:
        cron_expr = f"{minute} {hour} * * *"
        if not has_explicit_time:
            warnings.append("未识别到明确周期，已默认设为每天 09:00，请在保存前核对")

    if schedule_type == "cron" and cron_expr:
        cron_expr = validate_cron_min_interval(cron_expr)
        next_dt = compute_next_cron_run(cron_expr, ref_now)
        next_run_at = format_iso(next_dt)
    else:
        next_run_at = run_at

    # 3. 提取简洁任务名称
    clean_name = raw_text
    strip_patterns = [
        r"^(?:请|麻烦|帮我|帮忙|让\S+?)\s*",
        r"(?:每个?工作日|周一[到至]周五|每?周末|每月\s*\d{1,2}\s*[日号]?|每(?:个)?(?:周|星期)[一二三四五六日天、,，和\s]+|每[天日]|今天|今日|明天|明日|后天|\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?|\d{1,2}月\d{1,2}[日号]|\d+\s*分钟后|\d+\s*(?:个)?小时后|每(?:隔)?\s*\d+\s*分钟|每(?:隔)?\s*(?:\d+|一|两)?\s*(?:个)?小时)",
        r"(?:凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|夜间|夜里)?\s*(?:\d{1,2}\s*[:：]\s*\d{2}|(?:\d{1,2}|[零〇一二两三四五六七八九十]{1,3})\s*[点时](?:\s*(?:半|整|(?:\d{1,2}|[零〇一二三四五六七八九十]{1,3})\s*分?))?)",
        r"(?:发给我|通知我|发到收件箱)\s*$",
    ]
    for pat in strip_patterns:
        clean_name = re.sub(pat, " ", clean_name)
    clean_name = re.sub(r"^[，,。.、:：\s]+|[，,。.、:：\s]+$", "", re.sub(r"\s+", " ", clean_name)).strip()
    if not clean_name:
        clean_name = raw_text[:24]
    if len(clean_name) > 28:
        clean_name = clean_name[:28].rstrip() + "…"

    schedule_label = describe_schedule(schedule_type, cron_expr, run_at)
    return {
        "name": clean_name,
        "prompt": raw_text,
        "schedule_type": schedule_type,
        "cron_expr": cron_expr,
        "run_at": run_at,
        "schedule_label": schedule_label,
        "project_id": selected_project_id,
        "bot_id": bot_id,
        "model_id": model_id,
        "channel": channel,
        "cli_agent": cli_agent,
        "next_run_at": next_run_at,
        "warnings": warnings,
    }


# =====================================================================
# 双存储边界持久化仓库 AutomationStore
# =====================================================================

class AutomationStore:
    """管理全局 ~/.skybot/schedules.json 与工作区 <workspace>/.skybot/schedules.json。"""

    def __init__(
        self,
        global_path: Path | None = None,
        *,
        project_store: Any = None,
        bot_store: Any = None,
    ):
        env_path = os.environ.get("SKYBOT_SCHEDULES_PATH", "").strip()
        if global_path is not None:
            self.global_path = Path(global_path)
        elif env_path:
            self.global_path = Path(env_path)
        else:
            self.global_path = DEFAULT_SKYBOT_HOME / "schedules.json"
        self.project_store = project_store
        self.bot_store = bot_store
        self._lock = threading.RLock()

    def _display_path(self, path: Path, scope: str, project_id: str | None) -> str:
        resolved = path.expanduser().resolve()
        home = Path.home().resolve()
        if scope == "global":
            try:
                rel = resolved.relative_to(home)
                return "~/" + rel.as_posix()
            except ValueError:
                return resolved.as_posix()
        return f"<workspace>/.skybot/schedules.json"

    def _resolve_target(self, project_id: str | None) -> tuple[Path, str, str | None]:
        """根据 project_id 决定落盘边界：有有效 workspace_path 则写入项目工作区，否则写全局。"""
        if project_id and self.project_store is not None:
            try:
                proj = self.project_store.get_project(str(project_id))
            except Exception:
                proj = None
            if proj and proj.get("workspace_path") and str(proj["workspace_path"]).strip():
                ws = Path(str(proj["workspace_path"]).strip()).expanduser().resolve()
                return ws / ".skybot" / "schedules.json", "workspace", str(proj.get("name") or project_id)
        return self.global_path, "global", None

    def _all_storage_targets(self) -> list[tuple[Path, str, str | None, str | None]]:
        """返回 [(path, scope, project_id, project_name), ...]，按规范路径去重。"""
        targets: list[tuple[Path, str, str | None, str | None]] = []
        seen: set[str] = set()

        def _add(p: Path, scope: str, pid: str | None, pname: str | None) -> None:
            key = os.path.normcase(os.path.abspath(str(p.expanduser())))
            if key not in seen:
                seen.add(key)
                targets.append((p, scope, pid, pname))

        _add(self.global_path, "global", None, None)
        if self.project_store is not None:
            try:
                projects = self.project_store.list_projects()
            except Exception:
                projects = []
            for proj in projects:
                ws_raw = proj.get("workspace_path")
                if isinstance(ws_raw, str) and ws_raw.strip():
                    ws_path = Path(ws_raw.strip()).expanduser() / ".skybot" / "schedules.json"
                    _add(
                        ws_path,
                        "workspace",
                        str(proj.get("id") or ""),
                        str(proj.get("name") or proj.get("id") or ""),
                    )
        return targets

    def _read_file_raw(self, path: Path) -> list[dict[str, Any]]:
        if not path.is_file():
            return []
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning(f"[AutomationStore] 读取 {path} 失败：{exc}")
            return []
        if isinstance(raw, dict) and isinstance(raw.get("automations"), list):
            return [copy.deepcopy(x) for x in raw["automations"] if isinstance(x, dict) and x.get("id")]
        if isinstance(raw, list):
            return [copy.deepcopy(x) for x in raw if isinstance(x, dict) and x.get("id")]
        return []

    def _write_file_raw(self, path: Path, records: list[dict[str, Any]], *, scope: str) -> None:
        # 仅保留核心持久化字段，冗余展示字段按读取时动态补全
        _atomic_write_json(
            path,
            {"version": 1, "automations": records},
            enforce_outside_repo=(scope == "global"),
        )

    def _resolve_bot_name(self, bot_id: str | None) -> str | None:
        if not bot_id or self.bot_store is None:
            return None
        try:
            bot = self.bot_store.get_bot(str(bot_id))
            if bot and bot.get("name"):
                return str(bot["name"])
        except Exception:
            pass
        return None

    def _resolve_project_name(self, project_id: str | None) -> str | None:
        if not project_id or self.project_store is None:
            return None
        try:
            proj = self.project_store.get_project(str(project_id))
            if proj and proj.get("name"):
                return str(proj["name"])
        except Exception:
            pass
        return None

    def _hydrate(
        self,
        raw: dict[str, Any],
        *,
        path: Path,
        scope: str,
        running_ids: set[str] | None = None,
    ) -> dict[str, Any]:
        rec = copy.deepcopy(raw)
        rec.setdefault("prompt", "")
        rec.setdefault("schedule_type", "cron")
        rec.setdefault("cron_expr", None)
        rec.setdefault("run_at", None)
        rec["schedule_label"] = describe_schedule(
            str(rec.get("schedule_type") or "cron"),
            rec.get("cron_expr"),
            rec.get("run_at"),
        )
        pid = rec.get("project_id")
        bid = str(rec.get("bot_id") or "default")
        rec["project_name"] = self._resolve_project_name(pid)
        rec["bot_name"] = self._resolve_bot_name(bid) or bid
        rec.setdefault("channel", "default")
        rec.setdefault("enabled", True)
        rec.setdefault("status", "active" if rec["enabled"] else "paused")
        rec.setdefault("consecutive_failures", 0)
        rec.setdefault("runs", [])
        rec["storage_scope"] = scope
        rec["storage_path_display"] = self._display_path(path, scope, pid)
        rec["running"] = bool(running_ids and rec.get("id") in running_ids)
        return rec

    def sweep_auto_archive(self, *, now: datetime | None = None) -> list[str]:
        """自动归档：一次性任务跑完满 1 天，或暂停满 14 天 -> archived。"""
        ref_now = now if now is not None else now_local()
        if ref_now.tzinfo is None:
            ref_now = ref_now.replace(tzinfo=local_tzinfo())
        ref_iso = format_iso(ref_now)
        archived_ids: list[str] = []

        with self._lock:
            for path, scope, _, _ in self._all_storage_targets():
                items = self._read_file_raw(path)
                changed = False
                for rec in items:
                    status = str(rec.get("status") or "active")
                    if status == "archived":
                        continue
                    if rec.get("schedule_type") == "once" and rec.get("completed_at"):
                        comp_dt = parse_iso_dt(rec.get("completed_at"))
                        if comp_dt is not None and (ref_now - comp_dt) >= timedelta(days=ONCE_COMPLETED_ARCHIVE_DAYS):
                            rec["status"] = "archived"
                            rec["enabled"] = False
                            rec["archived_at"] = ref_iso
                            rec["archived_reason"] = "once_completed_1d"
                            rec["updated_at"] = ref_iso
                            archived_ids.append(str(rec["id"]))
                            changed = True
                            continue
                    if status == "paused" and rec.get("paused_at"):
                        paused_dt = parse_iso_dt(rec.get("paused_at"))
                        if paused_dt is not None and (ref_now - paused_dt) >= timedelta(days=PAUSED_ARCHIVE_DAYS):
                            rec["status"] = "archived"
                            rec["enabled"] = False
                            rec["archived_at"] = ref_iso
                            rec["archived_reason"] = "paused_14d"
                            rec["updated_at"] = ref_iso
                            archived_ids.append(str(rec["id"]))
                            changed = True
                if changed:
                    self._write_file_raw(path, items, scope=scope)
        return archived_ids

    def list_automations(
        self,
        *,
        status: str | None = None,
        project_id: str | None = None,
        include_archived: bool = True,
        running_ids: set[str] | None = None,
        now: datetime | None = None,
    ) -> tuple[list[dict[str, Any]], dict[str, int]]:
        with self._lock:
            self.sweep_auto_archive(now=now)
            all_records: list[dict[str, Any]] = []
            for path, scope, _, _ in self._all_storage_targets():
                for item in self._read_file_raw(path):
                    all_records.append(self._hydrate(item, path=path, scope=scope, running_ids=running_ids))

            counts = {
                "total": len(all_records),
                "needs_attention": sum(1 for x in all_records if x.get("status") == "needs_attention"),
                "active": sum(1 for x in all_records if x.get("status") == "active"),
                "paused": sum(1 for x in all_records if x.get("status") == "paused"),
                "archived": sum(1 for x in all_records if x.get("status") == "archived"),
            }

            filtered: list[dict[str, Any]] = []
            for rec in all_records:
                rec_status = str(rec.get("status") or "active")
                if not include_archived and rec_status == "archived":
                    continue
                if status and status != "all" and rec_status != status:
                    continue
                if project_id:
                    if project_id == "__global__":
                        if rec.get("project_id"):
                            continue
                    elif rec.get("project_id") != project_id:
                        continue
                filtered.append(rec)

            # 「要处理」永远置顶，其次运行中 -> 已暂停 -> 已归档，组内按更新时间倒序
            filtered.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
            filtered.sort(key=lambda x: _STATUS_ORDER.get(str(x.get("status") or "active"), 9))
            return filtered, counts

    def _find_record_location_locked(
        self, auto_id: str
    ) -> tuple[Path, str, list[dict[str, Any]], int] | None:
        for path, scope, _, _ in self._all_storage_targets():
            items = self._read_file_raw(path)
            for idx, item in enumerate(items):
                if item.get("id") == auto_id:
                    return path, scope, items, idx
        return None

    def get_automation(self, auto_id: str, *, running_ids: set[str] | None = None) -> dict[str, Any] | None:
        with self._lock:
            found = self._find_record_location_locked(auto_id)
            if found is None:
                return None
            path, scope, items, idx = found
            return self._hydrate(items[idx], path=path, scope=scope, running_ids=running_ids)

    def _validate_and_compute_next(
        self,
        *,
        schedule_type: str,
        cron_expr: str | None,
        run_at: str | None,
        enabled: bool,
        ref_now: datetime,
    ) -> tuple[str | None, str | None, str | None]:
        if schedule_type == "cron":
            if not cron_expr or not str(cron_expr).strip():
                raise AutomationValidationError("重复计划必须填写 5 段式 Cron 表达式")
            clean_cron = validate_cron_min_interval(cron_expr)
            next_at = format_iso(compute_next_cron_run(clean_cron, ref_now)) if enabled else None
            return clean_cron, None, next_at

        if schedule_type == "once":
            dt = parse_iso_dt(run_at)
            if dt is None:
                raise AutomationValidationError("一次性任务必须提供合法的执行时间")
            iso_run_at = format_iso(dt)
            return None, iso_run_at, (iso_run_at if enabled else None)

        raise AutomationValidationError(f"不支持的调度类型：{schedule_type!r}")

    def create_automation(
        self,
        data: dict[str, Any],
        *,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        ref_now = now if now is not None else now_local()
        if ref_now.tzinfo is None:
            ref_now = ref_now.replace(tzinfo=local_tzinfo())
        ref_iso = format_iso(ref_now)

        name = str(data.get("name") or "").strip()
        prompt = str(data.get("prompt") or "").strip()
        if not name or not prompt:
            raise AutomationValidationError("名称与执行指令不能为空")

        schedule_type = str(data.get("schedule_type") or "cron")
        enabled = bool(data.get("enabled", True))
        clean_cron, clean_run_at, next_run_at = self._validate_and_compute_next(
            schedule_type=schedule_type,
            cron_expr=data.get("cron_expr"),
            run_at=data.get("run_at"),
            enabled=enabled,
            ref_now=ref_now,
        )

        project_id = str(data["project_id"]).strip() if data.get("project_id") else None
        bot_id = str(data.get("bot_id") or "").strip() or "default"
        channel = str(data.get("channel") or "default")
        if channel not in ("default", "local_cli", "api"):
            channel = "default"

        auto_id = f"auto-{uuid.uuid4().hex[:8]}"
        session_id = auto_id
        status = "active" if enabled else "paused"

        record: dict[str, Any] = {
            "id": auto_id,
            "name": name,
            "prompt": prompt,
            "schedule_type": schedule_type,
            "cron_expr": clean_cron,
            "run_at": clean_run_at,
            "project_id": project_id,
            "bot_id": bot_id,
            "model_id": (str(data["model_id"]).strip() if data.get("model_id") else None),
            "channel": channel,
            "cli_agent": (str(data["cli_agent"]).strip() if data.get("cli_agent") else None),
            "enabled": enabled,
            "status": status,
            "consecutive_failures": 0,
            "last_error": None,
            "session_id": session_id,
            "next_run_at": next_run_at,
            "last_run_at": None,
            "paused_at": None if enabled else ref_iso,
            "completed_at": None,
            "archived_at": None,
            "archived_reason": None,
            "inbox_item_id": None,
            "runs": [],
            "created_at": ref_iso,
            "updated_at": ref_iso,
        }

        target_path, scope, _ = self._resolve_target(project_id)
        with self._lock:
            existing = self._read_file_raw(target_path)
            existing.insert(0, record)
            self._write_file_raw(target_path, existing, scope=scope)
            return self._hydrate(record, path=target_path, scope=scope)

    def update_automation(
        self,
        auto_id: str,
        patch: dict[str, Any],
        *,
        now: datetime | None = None,
        running_ids: set[str] | None = None,
    ) -> dict[str, Any]:
        ref_now = now if now is not None else now_local()
        if ref_now.tzinfo is None:
            ref_now = ref_now.replace(tzinfo=local_tzinfo())
        ref_iso = format_iso(ref_now)

        with self._lock:
            found = self._find_record_location_locked(auto_id)
            if found is None:
                raise AutomationNotFoundError(f"自动化 {auto_id!r} 不存在")
            old_path, old_scope, old_items, idx = found
            rec = copy.deepcopy(old_items[idx])

            action = patch.get("action")
            if "name" in patch and patch["name"] is not None:
                new_name = str(patch["name"]).strip()
                if not new_name:
                    raise AutomationValidationError("自动化名称不能为空")
                rec["name"] = new_name
            if "prompt" in patch and patch["prompt"] is not None:
                new_prompt = str(patch["prompt"]).strip()
                if not new_prompt:
                    raise AutomationValidationError("执行指令不能为空")
                rec["prompt"] = new_prompt

            for key in ("bot_id", "model_id", "cli_agent"):
                if key in patch:
                    rec[key] = (str(patch[key]).strip() if patch[key] else None)
            if not rec.get("bot_id"):
                rec["bot_id"] = "default"
            if "channel" in patch and patch["channel"] in ("default", "local_cli", "api"):
                rec["channel"] = patch["channel"]
            if "project_id" in patch:
                rec["project_id"] = (str(patch["project_id"]).strip() if patch["project_id"] else None)
            if "inbox_item_id" in patch:
                rec["inbox_item_id"] = patch["inbox_item_id"]

            schedule_touched = any(k in patch for k in ("schedule_type", "cron_expr", "run_at"))
            if "schedule_type" in patch and patch["schedule_type"] is not None:
                rec["schedule_type"] = patch["schedule_type"]
            if "cron_expr" in patch:
                rec["cron_expr"] = patch["cron_expr"]
            if "run_at" in patch:
                rec["run_at"] = patch["run_at"]

            # 生命周期动作处理
            if action == "pause":
                rec["enabled"] = False
                rec["status"] = "paused"
                rec["paused_at"] = ref_iso
                rec["next_run_at"] = None
            elif action in ("resume", "restore", "reset_failures"):
                rec["enabled"] = True
                rec["status"] = "active"
                rec["paused_at"] = None
                rec["archived_at"] = None
                rec["archived_reason"] = None
                if action in ("reset_failures", "restore") or rec.get("consecutive_failures", 0) >= 3:
                    rec["consecutive_failures"] = 0
                    rec["last_error"] = None
                if rec.get("schedule_type") == "once" and rec.get("completed_at"):
                    rec["completed_at"] = None
                schedule_touched = True
            elif action == "archive":
                rec["enabled"] = False
                rec["status"] = "archived"
                rec["archived_at"] = ref_iso
                rec["archived_reason"] = "manual"
                rec["next_run_at"] = None
            else:
                if "enabled" in patch and patch["enabled"] is not None:
                    enabled_val = bool(patch["enabled"])
                    rec["enabled"] = enabled_val
                    if enabled_val:
                        rec["status"] = "active"
                        rec["paused_at"] = None
                        rec["archived_at"] = None
                        rec["archived_reason"] = None
                        rec["consecutive_failures"] = 0
                        rec["last_error"] = None
                        schedule_touched = True
                    elif rec.get("status") not in ("archived", "needs_attention"):
                        rec["status"] = "paused"
                        rec["paused_at"] = ref_iso
                        rec["next_run_at"] = None
                if "status" in patch and patch["status"] is not None:
                    rec["status"] = patch["status"]
                    if rec["status"] == "active":
                        rec["enabled"] = True
                        rec["paused_at"] = None
                        rec["archived_at"] = None
                        rec["archived_reason"] = None
                        schedule_touched = True
                    elif rec["status"] == "paused":
                        rec["enabled"] = False
                        rec["paused_at"] = rec.get("paused_at") or ref_iso
                        rec["next_run_at"] = None
                    elif rec["status"] == "archived":
                        rec["enabled"] = False
                        rec["archived_at"] = rec.get("archived_at") or ref_iso
                        rec["archived_reason"] = rec.get("archived_reason") or "manual"
                        rec["next_run_at"] = None

            if schedule_touched or (rec.get("status") == "active" and rec.get("enabled") and not rec.get("next_run_at")):
                clean_cron, clean_run_at, next_at = self._validate_and_compute_next(
                    schedule_type=str(rec.get("schedule_type") or "cron"),
                    cron_expr=rec.get("cron_expr"),
                    run_at=rec.get("run_at"),
                    enabled=bool(rec.get("enabled")),
                    ref_now=ref_now,
                )
                rec["cron_expr"] = clean_cron
                rec["run_at"] = clean_run_at
                rec["next_run_at"] = next_at

            rec["updated_at"] = ref_iso

            new_path, new_scope, _ = self._resolve_target(rec.get("project_id"))
            same_file = os.path.normcase(os.path.abspath(str(old_path))) == os.path.normcase(
                os.path.abspath(str(new_path))
            )
            if same_file:
                old_items[idx] = rec
                self._write_file_raw(old_path, old_items, scope=old_scope)
            else:
                # 先原子写新目标文件，再从旧文件移除，防止中途失败丢失数据
                new_items = self._read_file_raw(new_path)
                new_items = [x for x in new_items if x.get("id") != auto_id]
                new_items.insert(0, rec)
                self._write_file_raw(new_path, new_items, scope=new_scope)

                old_items.pop(idx)
                self._write_file_raw(old_path, old_items, scope=old_scope)

            return self._hydrate(rec, path=new_path, scope=new_scope, running_ids=running_ids)

    def advance_scheduled_slot(self, auto_id: str, *, now: datetime, missed_note: str | None = None) -> dict[str, Any]:
        """在触发执行前或错过窗口跳过时推进 next_run_at，避免重入或补跑。"""
        ref_iso = format_iso(now)
        with self._lock:
            found = self._find_record_location_locked(auto_id)
            if found is None:
                raise AutomationNotFoundError(f"自动化 {auto_id!r} 不存在")
            path, scope, items, idx = found
            rec = copy.deepcopy(items[idx])
            if rec.get("schedule_type") == "cron" and rec.get("cron_expr"):
                nxt = compute_next_cron_run(str(rec["cron_expr"]), now)
                rec["next_run_at"] = format_iso(nxt)
            else:
                rec["next_run_at"] = None
                if missed_note:
                    rec["enabled"] = False
                    rec["status"] = "paused"
                    rec["paused_at"] = ref_iso
                    rec["last_error"] = missed_note
            rec["updated_at"] = ref_iso
            items[idx] = rec
            self._write_file_raw(path, items, scope=scope)
            return self._hydrate(rec, path=path, scope=scope)

    def record_run_result(
        self,
        auto_id: str,
        *,
        trigger: str,
        ok: bool,
        summary: str,
        error: str | None = None,
        started_at: str,
        finished_at: str,
        duration_ms: int,
        now: datetime | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any], bool, bool]:
        """记录单次运行结果；返回 (record, run_entry, escalated_needs_attention, recovered_from_attention)。"""
        ref_now = now if now is not None else now_local()
        if ref_now.tzinfo is None:
            ref_now = ref_now.replace(tzinfo=local_tzinfo())
        ref_iso = format_iso(ref_now)

        with self._lock:
            found = self._find_record_location_locked(auto_id)
            if found is None:
                raise AutomationNotFoundError(f"自动化 {auto_id!r} 不存在")
            path, scope, items, idx = found
            rec = copy.deepcopy(items[idx])
            prev_status = str(rec.get("status") or "active")

            run_entry = {
                "id": f"run-{uuid.uuid4().hex[:8]}",
                "trigger": trigger,
                "status": "ok" if ok else "error",
                "started_at": started_at,
                "finished_at": finished_at,
                "duration_ms": max(0, int(duration_ms)),
                "summary": summary or ("执行成功" if ok else (error or "执行失败")),
                "error": None if ok else (error or "执行失败"),
                "session_id": str(rec.get("session_id") or auto_id),
            }
            runs = list(rec.get("runs") or [])
            runs.insert(0, run_entry)
            rec["runs"] = runs[:MAX_RUNS_PER_AUTOMATION]
            rec["last_run_at"] = finished_at
            rec["updated_at"] = ref_iso

            escalated = False
            recovered = False

            if ok:
                rec["consecutive_failures"] = 0
                rec["last_error"] = None
                if prev_status == "needs_attention":
                    rec["status"] = "active"
                    rec["enabled"] = True
                    recovered = True
                if rec.get("schedule_type") == "once":
                    rec["completed_at"] = finished_at
                    rec["enabled"] = False
                    rec["status"] = "paused"
                    rec["paused_at"] = rec.get("paused_at") or finished_at
                    rec["next_run_at"] = None
                elif rec.get("status") == "active" and rec.get("cron_expr"):
                    rec["next_run_at"] = format_iso(compute_next_cron_run(str(rec["cron_expr"]), ref_now))
            else:
                failures = int(rec.get("consecutive_failures") or 0) + 1
                rec["consecutive_failures"] = failures
                rec["last_error"] = str(error or summary or "执行失败")[:400]
                if failures >= 3:
                    rec["status"] = "needs_attention"
                    rec["enabled"] = False
                    rec["next_run_at"] = None
                    if prev_status != "needs_attention":
                        escalated = True

            items[idx] = rec
            self._write_file_raw(path, items, scope=scope)
            return self._hydrate(rec, path=path, scope=scope), run_entry, escalated, recovered

    def delete_automation(self, auto_id: str) -> bool:
        with self._lock:
            found = self._find_record_location_locked(auto_id)
            if found is None:
                return False
            path, scope, items, idx = found
            items.pop(idx)
            self._write_file_raw(path, items, scope=scope)
            return True
