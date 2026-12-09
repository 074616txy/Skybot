"""B4-3 离线验收脚本：1+1 轻分屏方案 A（单颗全局居中黑曜石灵动岛、32px极简双窗格头、左会话+右文档/右会话、拖拽中缝与双击50/50恢复）。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b4_split_screen.py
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

_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b4-3-env-")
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
from app.projects import ProjectStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def main() -> int:
    # 1. 右栏文档对照所需的项目文件树与单文件只读预览接口（含 .env 安全拦截）
    orig_proj_store = main_module.project_store
    with tempfile.TemporaryDirectory(prefix="skybot-b4-3-files-") as tmpdir:
        tmp = Path(tmpdir)
        ws = tmp / "demo-repo"
        (ws / "src").mkdir(parents=True)
        (ws / "README.md").write_text("# Skybot Split Pane\nScheme A verified.\n", encoding="utf-8")
        (ws / "src" / "app.ts").write_text("export const splitReady = true;\n", encoding="utf-8")
        (ws / ".env").write_text("SECRET_KEY=do-not-leak\n", encoding="utf-8")

        test_proj_store = ProjectStore(tmp / "projects")
        proj = test_proj_store.create_project({
            "id": "split-demo",
            "name": "Split Demo",
            "workspace_path": str(ws),
        })
        main_module.project_store = test_proj_store
        try:
            client = TestClient(main_module.app)

            r_tree = client.get(f"/projects/{proj['id']}/files")
            check(
                "GET /projects/{id}/files 返回项目文件树且自动过滤 .env",
                r_tree.status_code == 200 and ".env" not in r_tree.text and "README.md" in r_tree.text,
                r_tree.text,
            )

            r_readme = client.get(f"/projects/{proj['id']}/file", params={"path": "README.md"})
            check(
                "GET /projects/{id}/file 正常读取右栏对照文档",
                r_readme.status_code == 200 and "Scheme A verified." in r_readme.json()["content"],
                r_readme.text,
            )

            r_env = client.get(f"/projects/{proj['id']}/file", params={"path": ".env"})
            check("GET /projects/{id}/file 严禁读取 .env 并返回 400", r_env.status_code == 400, r_env.text)
        finally:
            main_module.project_store = orig_proj_store

    # 2. 方案 A（单颗全局居中黑曜石灵动岛 + 32px 双窗格头）前端契约与安全红线
    island_tsx = (ROOT / "app" / "web" / "src" / "components" / "chat" / "StatusIsland.tsx").read_text(encoding="utf-8")
    right_pane_tsx = (ROOT / "app" / "web" / "src" / "components" / "chat" / "SplitRightPaneView.tsx").read_text(encoding="utf-8")
    ws_tsx = (ROOT / "app" / "web" / "src" / "components" / "chat" / "ChatWorkspace.tsx").read_text(encoding="utf-8")
    store_ts = (ROOT / "app" / "web" / "src" / "store.ts").read_text(encoding="utf-8")

    check(
        "StatusIsland.tsx 仅渲染单颗 IslandPill 并保留审批前哨与增加分屏按钮/另一栏小胶囊",
        island_tsx.count("<IslandPill") == 1
        and "AUTO_POPPED_KEYS" in island_tsx
        and "data-island-active-sessions" in island_tsx
        and 'data-split-toggle="true"' in island_tsx
        and 'data-island-other-pane-pill="true"' in island_tsx
        and "另一栏 ·" in island_tsx,
    )
    check(
        "SplitRightPaneView.tsx 绝不重复渲染 TopBar 或 IslandPill，包含 32px 窗格头与会话/文档双模式",
        "<TopBar" not in right_pane_tsx
        and "<IslandPill" not in right_pane_tsx
        and 'data-split-pane-header="right"' in right_pane_tsx
        and 'data-split-focus-bar="right"' in right_pane_tsx
        and 'data-split-close="true"' in right_pane_tsx
        and "fetchProjectFiles" in right_pane_tsx
        and "readProjectFileApi" in right_pane_tsx
        and "sendMessage(" in right_pane_tsx,
    )
    check(
        "ChatWorkspace.tsx 支持 Ctrl+\\ 快捷键、左右双栏、拖拽中缝与双击恢复 50/50 及聚焦翡翠微光线",
        "Backslash" in ws_tsx
        and "data-split-workspace=" in ws_tsx
        and 'data-split-pane="left"' in ws_tsx
        and 'data-split-pane="right"' in ws_tsx
        and 'data-split-pane-header="left"' in ws_tsx
        and 'data-split-resizer="true"' in ws_tsx
        and "setSplitLayout({ ratio: 0.5 })" in ws_tsx
        and "secondaryPaneAlert" in ws_tsx
        and "#10B981" in ws_tsx,
    )
    check(
        "store.ts 持久化 splitLayout 状态并支持 toggleSplitScreen 与 focusSplitPane",
        "skybot.split_layout" in store_ts
        and "toggleSplitScreen" in store_ts
        and "focusSplitPane" in store_ts,
    )

    src_dir = ROOT / "app" / "web" / "src"
    unsafe_html_hits = [
        str(p)
        for p in list(src_dir.rglob("*.ts")) + list(src_dir.rglob("*.tsx"))
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8") or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码零 dangerouslySetInnerHTML 与 .innerHTML", len(unsafe_html_hits) == 0, str(unsafe_html_hits))

    print(f"B4-3 SPLIT SCREEN SCHEME A VERIFIED ({len(PASSED)}/{len(PASSED)} checks passed)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
