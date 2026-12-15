"""Per-turn metrics only. Never serialize the raw chat event."""
from collections import Counter, deque
from datetime import date, datetime, timedelta, timezone
from threading import Lock
from typing import Literal

import httpx
from fastapi import APIRouter, Query
from pydantic import BaseModel, Field, TypeAdapter, ValidationError

from .p1_router import P1Route, Store, get_data_root
from .space_paths import checked_path, directory

usage_router = APIRouter(prefix="/api/p1", route_class=P1Route)
_log_lock = Lock()


class Call(BaseModel):
    timestamp: datetime
    agent_id: str
    model_id: str
    total_tokens: int = Field(ge=0)
    input_tokens: int = Field(ge=0)
    cache_read_tokens: int = Field(ge=0)


def record_done(event, bot, model, root=None):
    try:
        if event.get("type") != "done":
            return
        read = event.get("cache_read_tokens", 0)
        inputs = read + event.get("cache_write_tokens", 0) + event.get("uncached_input_tokens", 0)
        call = Call(timestamp=datetime.now(timezone.utc), agent_id=bot or "skybot",
                    model_id=model or "default", total_tokens=event.get("context_used_tokens", 0),
                    input_tokens=inputs, cache_read_tokens=read)
        with _log_lock:
            base = directory(root or get_data_root(), create=True)
            folder = directory(checked_path(base, ("settings",)), create=True)
            with checked_path(folder, ("usage_log.jsonl",)).open("ab") as handle:
                handle.write(call.model_dump_json().encode() + b"\n")
    except Exception:
        # Telemetry must never interrupt or replace a successful SSE response.
        pass


class AgentUsage(BaseModel, extra="forbid", allow_inf_nan=False):
    agent_id: str
    name: str
    provider: Literal["openai", "gemini", "anthropic", "deepseek", "custom"]
    billing_type: Literal["subscription", "payg"]
    quota_5h_pct: int = Field(ge=0, le=100)
    quota_week_pct: int = Field(ge=0, le=100)
    reset_hint: str = ""
    balance_amount: float | None = None
    currency: str = "CNY"
    status: Literal["active", "expired", "unavailable"] = "unavailable"


class Summary(BaseModel):
    total_tokens: int
    request_count: int
    estimated_cost: float
    cache_hit_rate: float


class Day(BaseModel):
    date: date
    agent_id: str | None
    model_id: str | None
    total_tokens: int
    request_count: int


class Share(BaseModel):
    agent_id: str
    total_tokens: int
    share: float


class Usage(BaseModel):
    items: list[AgentUsage]
    summary: Summary
    daily_series: list[Day]
    recent_calls: list[Call]
    by_agent: list[Share]


def account_items(store, agents):
    from .settings_router import load_providers, preferences, settings_file

    brands = {"codex": "openai", "claude": "anthropic", "gemini": "gemini",
              "deepseek": "deepseek", "openai": "openai", "anthropic": "anthropic"}
    names = {i.id: i.id for i in preferences(store).agents.items if i.enabled}
    names.update({key: key for key in agents})
    providers = [p for p in load_providers(settings_file(store, "providers.json")) if p.enabled]
    names.update({p.id: p.name for p in providers})
    items = {}
    for key, name in names.items():
        brand = brands.get(key.lower(), "custom")
        billing = "subscription" if key.lower() in ("codex", "claude", "gemini") else "payg"
        items[key] = AgentUsage(agent_id=key, name=name, provider=brand, billing_type=billing,
                                quota_5h_pct=0, quota_week_pct=0)
    # Only trusted local quota snapshots can supply subscription limits.
    path = settings_file(store, "agent_quotas.json")
    if path.exists():
        for item in TypeAdapter(list[AgentUsage]).validate_json(path.read_bytes()):
            items[item.agent_id] = item
    for provider in providers:
        if provider.base_url not in ("https://api.deepseek.com", "https://api.deepseek.com/v1"):
            continue
        entry = items[provider.id]
        entry.provider, entry.billing_type = "deepseek", "payg"
        try:
            response = httpx.get("https://api.deepseek.com/user/balance", timeout=3,
                                 follow_redirects=False, trust_env=False,
                                 headers={"Authorization": "Bearer " + provider.api_key})
            response.raise_for_status()
            data = response.json()
            balance = data["balance_infos"][0]
            items[provider.id] = AgentUsage.model_validate({
                **entry.model_dump(), "balance_amount": balance["total_balance"],
                "currency": balance["currency"], "status": "active" if data["is_available"] else "expired",
            })
        except (httpx.HTTPError, ValueError, TypeError, KeyError, IndexError):
            entry.status = "unavailable"
            entry.balance_amount = None
    return list(items.values())


@usage_router.get("/usage", response_model=Usage)
def usage(store: Store, period: Literal["1d", "7d", "30d", "90d"] = Query("7d", alias="range")):
    today = datetime.now(timezone.utc).date()
    days = {today - timedelta(days=i): {} for i in reversed(range(int(period[:-1])))}
    agents = Counter()
    recent = deque(maxlen=20)
    total = count = cached = inputs = 0
    path = checked_path(store.data_root, ("settings", "usage_log.jsonl"))
    if path.exists():
        with path.open("rb") as handle:
            for raw in handle:
                try:
                    call = Call.model_validate_json(raw)
                except ValidationError:
                    continue
                day = call.timestamp.astimezone(timezone.utc).date()
                if day not in days:
                    continue
                key = call.agent_id, call.model_id
                row = days[day].setdefault(key, dict(date=day, agent_id=call.agent_id,
                                                     model_id=call.model_id, total_tokens=0, request_count=0))
                row["total_tokens"] += call.total_tokens
                row["request_count"] += 1
                total += call.total_tokens
                count += 1
                cached += call.cache_read_tokens
                inputs += call.input_tokens
                agents[call.agent_id] += call.total_tokens
                recent.appendleft(call)
    series = []
    for day, groups in days.items():
        if groups:
            series.extend(groups.values())
        else:
            series.append(dict(date=day, agent_id=None, model_id=None, total_tokens=0, request_count=0))
    return dict(items=account_items(store, agents),
                summary=dict(total_tokens=total, request_count=count, estimated_cost=0,
                             cache_hit_rate=cached / inputs if inputs else 0),
                daily_series=series, recent_calls=list(recent),
                by_agent=[dict(agent_id=agent, total_tokens=n, share=n / total if total else 0)
                          for agent, n in agents.most_common()])
