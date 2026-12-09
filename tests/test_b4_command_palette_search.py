"""B4-2 离线验收脚本：全局 Ctrl/Cmd+K 命令面板（会话优先级/工作台命令）与历史对话正文全文检索（空格 AND + 双引号精确短语 + 项目分组高亮）。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b4_command_palette_search.py
"""

from __future__ import annotations

import atexit
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b4-2-env-")
atexit.register(_ISOLATED_TMP.cleanup)
os.environ.setdefault("SKYBOT_DISABLE_SCHEDULER", "1")
os.environ.setdefault("SKYBOT_SKILLS_DIR", str(Path(_ISOLATED_TMP.name) / "skills"))
os.environ.setdefault("SKYBOT_MCP_CONFIG_PATH", str(Path(_ISOLATED_TMP.name) / "mcp_servers.json"))
os.environ.setdefault("SKYBOT_PLUGINS_STATE_PATH", str(Path(_ISOLATED_TMP.name) / "plugins_state.json"))
os.environ.setdefault("SKYBOT_GOALS_PATH", str(Path(_ISOLATED_TMP.name) / "goals.json"))
os.environ.setdefault("SKYBOT_SCHEDULES_PATH", str(Path(_ISOLATED_TMP.name) / "schedules.json"))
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
from app.core.message_search import parse_search_query, search_conversation_messages  # noqa: E402
from app.core.session_manager import SessionManager  # noqa: E402
from app.groups import GroupStore  # noqa: E402
from app.memory.session_store import SessionStore  # noqa: E402
from app.projects import ProjectStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def main() -> int:
    # 1. 查询词解析：空格分词 AND + 英文双引号精确短语 + <2 字符拦截
    check("单字符查询不触发搜索", parse_search_query("a") == [])
    check(
        "空格分词与双引号精确短语混合解析",
        parse_search_query('"obsidian island" status sync') == ["obsidian island", "status", "sync"],
        str(parse_search_query('"obsidian island" status sync')),
    )

    # 2. 多项目持久化会话 + 群聊全文检索
    with tempfile.TemporaryDirectory(prefix="skybot-b4-2-search-") as tmpdir:
        tmp = Path(tmpdir)
        s_store = SessionStore(tmp / "sessions")
        g_store = GroupStore(tmp / "groups")
        p_store = ProjectStore(tmp / "projects")
        p1 = p_store.create_project({"id": "proj-core", "name": "核心网关"})
        p2 = p_store.create_project({"id": "proj-ui", "name": "界面重构"})

        s_store.save(
            "s-core-1",
            [
                {"role": "user", "content": "请检查 obsidian island 的悬浮渲染与权限审批流程"},
                {"role": "assistant", "content": "已确认 island obsidian 倒序写法，并非目标短语"},
            ],
            bot_id="bot-main",
            project_id=p1["id"],
            title="灵动岛排查",
        )
        s_store.save(
            "s-ui-1",
            [
                {"role": "user", "content": "优化 SplitPane 拖拽分栏与 obsidian island 焦距同步"},
            ],
            bot_id="bot-ui",
            project_id=p2["id"],
            title="分屏联动",
        )
        s_store.save(
            "s-personal-1",
            [
                {"role": "assistant", "content": "仅包含 obsidian，没有第二个词"},
            ],
            bot_id="bot-main",
            project_id=None,
            title="个人闲聊",
        )

        # a) 空格分词 AND：同时匹配 obsidian 和 SplitPane，只应命中 s-ui-1
        res_and = search_conversation_messages(
            raw_query="obsidian SplitPane",
            session_store=s_store,
            group_store=g_store,
            project_names={"proj-core": "核心网关", "proj-ui": "界面重构"},
            limit=30,
        )
        check(
            "空格分词 AND 仅返回同时包含所有词项的命中，并正确归入对应项目分组",
            res_and["total"] == 1
            and len(res_and["groups"]) == 1
            and res_and["groups"][0]["project_id"] == "proj-ui"
            and res_and["groups"][0]["hits"][0]["session_id"] == "s-ui-1",
            str(res_and),
        )

        # b) 英文双引号精确短语："obsidian island" 不应命中 "island obsidian"
        res_phrase = search_conversation_messages(
            raw_query='"obsidian island"',
            session_store=s_store,
            group_store=g_store,
            project_names={"proj-core": "核心网关", "proj-ui": "界面重构"},
            limit=30,
        )
        hit_ids = [h["id"] for grp in res_phrase["groups"] for h in grp["hits"]]
        check(
            '英文双引号精确短语 "obsidian island" 精准区分词序且按多项目分组',
            res_phrase["total"] == 2
            and len(res_phrase["groups"]) == 2
            and "session:s-core-1:0" in hit_ids
            and "session:s-core-1:1" not in hit_ids
            and "session:s-ui-1:0" in hit_ids,
            str(res_phrase),
        )

        # 验证 match_spans 切片与原词一一对应
        first_hit = res_phrase["groups"][0]["hits"][0]
        s0, e0 = first_hit["match_spans"][0]
        check(
            "match_spans 切片字符与命中短语严格对齐",
            first_hit["snippet"][s0:e0].lower() == "obsidian island",
            first_hit["snippet"][s0:e0],
        )

        # 3. FastAPI HTTP GET /api/search/messages 联调
        orig_sessions = main_module.sessions
        orig_groups = main_module.group_store
        orig_projects = main_module.project_store

        main_module.sessions = SessionManager(max_sessions=20, store=s_store)
        main_module.group_store = g_store
        main_module.project_store = p_store
        try:
            client = TestClient(main_module.app)

            r_short = client.get("/api/search/messages?q=a")
            check("GET /api/search/messages 单字符返回空结果", r_short.status_code == 200 and r_short.json()["total"] == 0)

            r_http = client.get('/api/search/messages', params={"q": '"obsidian island"', "limit": 10})
            check(
                "GET /api/search/messages 返回 200 及分组高亮数据",
                r_http.status_code == 200 and r_http.json()["total"] == 2 and len(r_http.json()["groups"]) == 2,
                r_http.text,
            )
        finally:
            main_module.sessions = orig_sessions
            main_module.group_store = orig_groups
            main_module.project_store = orig_projects

    # 4. 前端 CommandPalette & NavRail & store 静态契约与安全红线
    cp_tsx = (ROOT / "app" / "web" / "src" / "components" / "CommandPalette.tsx").read_text(encoding="utf-8")
    rail_tsx = (ROOT / "app" / "web" / "src" / "components" / "NavRail.tsx").read_text(encoding="utf-8")
    store_ts = (ROOT / "app" / "web" / "src" / "store.ts").read_text(encoding="utf-8")

    check(
        "CommandPalette.tsx 移除 ../data 假数据，接入实时会话排序、工作台命令与全文检索高亮",
        "from '../data'" not in cp_tsx
        and "等你处理" in cp_tsx
        and "运行中" in cp_tsx
        and "最近活跃" in cp_tsx
        and "工作台命令" in cp_tsx
        and "searchMessagesApi" in cp_tsx
        and "renderHighlightedSnippet" in cp_tsx
        and 'data-command-palette="true"' in cp_tsx,
    )
    check(
        "NavRail.tsx 保留 inbox 角标且全局搜索按钮联动命令面板",
        "needs_you" in rail_tsx and "setCommandPaletteOpen(true)" in rail_tsx,
    )
    check(
        "store.ts 包含 commandPaletteOpen 与 B4-3 splitLayout 状态持久化",
        "commandPaletteOpen" in store_ts and "splitLayout" in store_ts and "toggleSplitScreen" in store_ts,
    )

    src_dir = ROOT / "app" / "web" / "src"
    unsafe_html_hits = [
        str(p)
        for p in list(src_dir.rglob("*.ts")) + list(src_dir.rglob("*.tsx"))
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8") or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码零 dangerouslySetInnerHTML 与 .innerHTML", len(unsafe_html_hits) == 0, str(unsafe_html_hits))

    print(f"B4-2 COMMAND PALETTE & SEARCH VERIFIED ({len(PASSED)}/{len(PASSED)} checks passed)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
