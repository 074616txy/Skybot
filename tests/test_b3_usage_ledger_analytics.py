"""B3-1 离线验收脚本：用量与成本账本多维聚合、5 维交叉筛选、单次调用明细、CSV 导出与设置页前端静态契约。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b3_usage_ledger_analytics.py
"""

from __future__ import annotations

import atexit
import csv
import io
import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b3-1-env-")
atexit.register(_ISOLATED_TMP.cleanup)
for _env_key, _filename in (
    ("SKYBOT_VAULT_PATH", "secrets.json"),
    ("SKYBOT_SETTINGS_PATH", "settings.json"),
    ("SKYBOT_USAGE_LEDGER_PATH", "usage_ledger.jsonl"),
    ("SKYBOT_MODEL_FEEDBACK_PATH", "model_feedback.jsonl"),
    ("SKYBOT_CAPABILITY_OVERRIDE_PATH", "model_capabilities_override.json"),
):
    os.environ.setdefault(_env_key, str(Path(_ISOLATED_TMP.name) / _filename))

from fastapi.testclient import TestClient  # noqa: E402

import app.main as main_module  # noqa: E402
from app.core.usage_ledger import usage_ledger  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def main() -> int:
    ledger_path = usage_ledger.storage_path
    orig_content = ledger_path.read_text(encoding="utf-8") if ledger_path.is_file() else None
    now = datetime.now(timezone.utc).replace(hour=10, minute=0, second=0, microsecond=0)

    sample_entries = [
        # 本周期（今天 / 昨天）
        {
            "call_id": "call_cur_1",
            "timestamp": _iso(now),
            "bot_id": "bot",
            "session_id": "s-cur-1",
            "project_id": "skybot-workspace",
            "agent_id": "claude",
            "model_id": "claude-sonnet-4-5",
            "channel": "local_cli",
            "reasoning_effort": "high",
            "status": "ok",
            "duration_ms": 2000,
            "input_tokens": 1000,
            "output_tokens": 200,
            "reasoning_tokens": 50,
            "cache_read_tokens": 600,
            "cache_write_tokens": 100,
            "estimated_cost_usd": 0.0,
        },
        {
            "call_id": "call_cur_2",
            "timestamp": _iso(now - timedelta(days=1)),
            "bot_id": "designer",
            "session_id": "s-cur-2",
            "project_id": None,
            "agent_id": "deepseek",
            "model_id": "deepseek-chat",
            "channel": "api",
            "reasoning_effort": None,
            "status": "ok",
            "duration_ms": 1000,
            "input_tokens": 2000,
            "output_tokens": 400,
            "reasoning_tokens": 0,
            "cache_read_tokens": 1000,
            "cache_write_tokens": 0,
            "estimated_cost_usd": 0.00125,
        },
        {
            "call_id": "call_cur_3",
            "timestamp": _iso(now - timedelta(hours=2)),
            "bot_id": "=INJECT_TEST",
            "session_id": "s-cur-1",
            "project_id": "skybot-workspace",
            "agent_id": "openai",
            "model_id": "gpt-5",
            "channel": "api",
            "reasoning_effort": "medium",
            "status": "error",
            "error_code": "upstream_timeout",
            "duration_ms": 500,
            "input_tokens": 500,
            "output_tokens": 0,
            "reasoning_tokens": 0,
            "cache_read_tokens": 0,
            "cache_write_tokens": 0,
            "estimated_cost_usd": 0.0005,
        },
        # 上一周期（9 天前，用于环比测试）
        {
            "call_id": "call_prev_1",
            "timestamp": _iso(now - timedelta(days=9)),
            "bot_id": "bot",
            "session_id": "s-prev-1",
            "project_id": "skybot-workspace",
            "agent_id": "deepseek",
            "model_id": "deepseek-chat",
            "channel": "api",
            "status": "ok",
            "duration_ms": 1000,
            "input_tokens": 1000,
            "output_tokens": 100,
            "reasoning_tokens": 0,
            "cache_read_tokens": 200,
            "cache_write_tokens": 0,
            "estimated_cost_usd": 0.0004,
        },
    ]

    try:
        ledger_path.parent.mkdir(parents=True, exist_ok=True)
        ledger_path.write_text(
            "\n".join(json.dumps(item, ensure_ascii=False) for item in sample_entries) + "\n",
            encoding="utf-8",
        )

        client = TestClient(main_module.app)

        print("\n=== 1. /api/usage/stats KPI、上周期环比与按日趋势 ===")
        r_stats = client.get("/api/usage/stats", params={"days": 7, "channel": "all", "group_by": "model"})
        check("GET /api/usage/stats 返回 200", r_stats.status_code == 200, r_stats.text)
        st = r_stats.json()
        # 本周期 total_tokens: (1000+200+50) + (2000+400) + 500 = 4150
        check(
            "KPI 总 token、调用次数、缓存命中率与成本统计准确",
            st["summary"]["total_tokens"] == 4150
            and st["summary"]["call_count"] == 3
            and st["summary"]["ok_count"] == 2
            and st["summary"]["error_count"] == 1
            and st["summary"]["cache_read_tokens"] == 1600
            and abs(st["summary"]["estimated_cost_usd"] - 0.00175) < 1e-6,
            str(st["summary"]),
        )
        check(
            "上一周期同比数据与 deltas 正确计算",
            st["previous_summary"]["total_tokens"] == 1100
            and st["deltas"]["total_tokens_pct"] is not None
            and st["deltas"]["total_tokens_pct"] > 0,
            str(st["deltas"]),
        )
        check(
            "按日趋势包含 7 天且携带 by_type / by_bot / by_model",
            len(st["trend"]) == 7
            and any(pt["by_type"]["cache_read"] > 0 and pt["by_model"].get("deepseek-chat", 0) > 0 for pt in st["trend"]),
            str(st["trend"]),
        )

        print("\n=== 2. 5 维分摊与多条件交叉筛选 ===")
        for dim in ("bot", "model", "account", "project", "session"):
            r_dim = client.get("/api/usage/stats", params={"days": 7, "group_by": dim})
            check(f"group_by={dim} 返回非空分摊列表", r_dim.status_code == 200 and len(r_dim.json()["breakdown"]) >= 2, f"dim={dim}")

        r_cli = client.get("/api/usage/stats", params={"days": 7, "channel": "local_cli", "group_by": "account"})
        check(
            "channel=local_cli 仅筛选本机订阅调用（cost=0）",
            r_cli.status_code == 200
            and r_cli.json()["summary"]["call_count"] == 1
            and r_cli.json()["summary"]["estimated_cost_usd"] == 0.0,
            str(r_cli.json()["summary"]),
        )

        r_cross = client.get(
            "/api/usage/stats",
            params={"days": 7, "channel": "api", "model_id": "deepseek-chat"},
        )
        check(
            "API 通道 + model_id 交叉筛选精准命中 1 条",
            r_cross.status_code == 200
            and r_cross.json()["summary"]["call_count"] == 1
            and r_cross.json()["summary"]["total_tokens"] == 2400,
            str(r_cross.json()["summary"]),
        )

        print("\n=== 3. 单次调用明细与防公式注入 CSV 导出 ===")
        r_calls = client.get("/api/usage/calls", params={"days": 7, "limit": 2, "offset": 0})
        check("GET /api/usage/calls 返回 200 且按时间倒序分页", r_calls.status_code == 200 and r_calls.json()["total"] == 3 and len(r_calls.json()["calls"]) == 2)
        first_call = r_calls.json()["calls"][0]
        check(
            "倒序第1条为最新 call_cur_1 且含 output_tps / cache_hit_rate",
            first_call["call_id"] == "call_cur_1" and first_call["output_tps"] == 125.0 and first_call["cache_hit_rate"] == 60.0,
            str(first_call),
        )

        r_csv = client.get("/api/usage/export.csv", params={"days": 7})
        check("GET /api/usage/export.csv 返回 200 text/csv", r_csv.status_code == 200 and "text/csv" in r_csv.headers.get("content-type", ""))
        csv_text = r_csv.content.decode("utf-8-sig")
        rows = list(csv.reader(io.StringIO(csv_text)))
        check("CSV 包含表头与 3 条本周期明细且对 '=' 开头字段做防公式注入", len(rows) == 4 and any("'=INJECT_TEST" in cell for row in rows[1:] for cell in row), str(rows))

        print("\n=== 4. 前端用量页静态契约与安全扫描 ===")
        usage_page = (ROOT / "app" / "web" / "src" / "components" / "UsageCostPage.tsx").read_text(encoding="utf-8")
        settings_page = (ROOT / "app" / "web" / "src" / "components" / "SettingsPage.tsx").read_text(encoding="utf-8")

        check("SettingsPage 挂载 UsageCostPage 至 billing 标签页", "case 'billing': return <UsageCostPage />" in settings_page and "用量与成本" in settings_page)
        check(
            "UsageCostPage 含 5 维分摊、趋势切换、图例显隐、详情抽屉与 CSV 导出",
            all(
                tok in usage_page
                for tok in (
                    "data-usage-filters",
                    "data-usage-kpis",
                    "data-usage-trend-chart",
                    "data-usage-breakdown",
                    "data-usage-calls",
                    "data-usage-call-drawer",
                    "data-usage-export-csv",
                    "缓存命中率",
                    "本机订阅账号",
                    "API Key 通道",
                )
            ),
        )

        unsafe_hits = [
            str(p)
            for p in (ROOT / "app" / "web" / "src").rglob("*.ts*")
            if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8")
            or ".innerHTML" in p.read_text(encoding="utf-8")
        ]
        check("前端源码零 dangerouslySetInnerHTML / .innerHTML", not unsafe_hits, str(unsafe_hits))

        print(f"\nALL PASSED: {len(PASSED)}/{len(PASSED)} checks")
        return 0
    finally:
        if orig_content is None:
            if ledger_path.is_file():
                ledger_path.unlink()
        else:
            ledger_path.write_text(orig_content, encoding="utf-8")


if __name__ == "__main__":
    raise SystemExit(main())
