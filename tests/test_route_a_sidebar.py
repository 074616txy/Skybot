"""路线 A 离线验收脚本：极简消息流侧边栏、项目筛选胶囊、会话/群聊预览摘要与导航收件箱联动。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_route_a_sidebar.py
"""

from __future__ import annotations

import atexit
import os
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# 隔离仓库外用户目录 ~/.skybot，避免污染真实配置
_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-route-a-env-")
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
from app.bots.store import BotStore  # noqa: E402
from app.core.session_manager import SessionManager  # noqa: E402
from app.groups.store import GroupStore  # noqa: E402
from app.memory.session_store import SessionStore  # noqa: E402
from app.projects.store import ProjectStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def test_backend_last_message_previews() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-route-a-backend-") as tmp:
        tmp_path = Path(tmp)
        orig_bot_store = main_module.bot_store
        orig_sessions = main_module.sessions
        orig_group_store = main_module.group_store
        orig_project_store = main_module.project_store

        try:
            main_module.bot_store = BotStore(base_dir=tmp_path / "bots")
            main_module.sessions = SessionManager(store=SessionStore(base_dir=tmp_path / "sessions"))
            main_module.group_store = GroupStore(base_dir=tmp_path / "groups")
            main_module.project_store = ProjectStore(base_dir=tmp_path / "projects")
            client = TestClient(main_module.app)

            # 1. GET /sessions last_message_preview：空白折叠 + 超 80 字截断
            main_module.sessions.store.save(
                "skybot-bot",
                [
                    {"role": "user", "content": "请检查   第一段\n\n换行问题"},
                    {"role": "assistant", "content": "  多行   空白\n\t已折叠为单空格  "},
                ],
                bot_id="bot",
            )
            long_reply = "测试预览超长文本截断" * 10  # 100 chars > 80
            main_module.sessions.store.save(
                "s-long-preview",
                [
                    {"role": "user", "content": "长输出"},
                    {"role": "assistant", "content": long_reply},
                ],
                bot_id="bot",
            )
            r_sess = client.get("/sessions")
            check("GET /sessions 返回 200", r_sess.status_code == 200, r_sess.text)
            sess_map = {s["session_id"]: s for s in r_sess.json()["sessions"]}

            short_prev = sess_map["skybot-bot"].get("last_message_preview")
            check(
                "GET /sessions 折叠空白符生成 last_message_preview",
                short_prev == "多行 空白 已折叠为单空格",
                repr(short_prev),
            )
            long_prev = sess_map["s-long-preview"].get("last_message_preview")
            check(
                "GET /sessions 超长回复截断至 80 字加省略号",
                isinstance(long_prev, str) and long_prev.endswith("…") and len(long_prev) == 81,
                repr(long_prev),
            )

            # 2. GET /groups last_message_preview：空群为 None，handoff 与文本均生效
            r_grp0 = client.get("/groups")
            check("GET /groups 返回 200", r_grp0.status_code == 200, r_grp0.text)
            groups0 = r_grp0.json()["groups"]
            check("空群聊 last_message_preview 为 None", len(groups0) >= 1 and groups0[0]["last_message_preview"] is None)

            created_grp = client.post("/groups", json={"name": "测试路线A群"}).json()
            gid = created_grp["id"]
            main_module.group_store.append_messages(
                gid,
                [{"id": "h1", "kind": "handoff", "text": "", "from_bot": "bot", "to_bot": "lanxi", "task": "核对预览接口", "time": "12:00"}],
            )
            grp_after_handoff = {g["id"]: g for g in client.get("/groups").json()["groups"]}[gid]
            check(
                "空正文 handoff 群消息生成路由任务预览",
                grp_after_handoff["last_message_preview"] == "bot → lanxi: 核对预览接口",
                repr(grp_after_handoff["last_message_preview"]),
            )

            main_module.group_store.append_messages(
                gid,
                [{"id": "m2", "kind": "bot", "bot_id": "bot", "text": "最终群消息\n  预览成功", "time": "12:01"}],
            )
            grp_after_msg = {g["id"]: g for g in client.get("/groups").json()["groups"]}[gid]
            check(
                "普通群消息覆盖更新 last_message_preview",
                grp_after_msg["last_message_preview"] == "最终群消息 预览成功",
                repr(grp_after_msg["last_message_preview"]),
            )
        finally:
            main_module.bot_store = orig_bot_store
            main_module.sessions = orig_sessions
            main_module.group_store = orig_group_store
            main_module.project_store = orig_project_store


def test_frontend_route_a_contracts_and_bundle() -> None:
    src_dir = main_module.WEB_DIR / "src"
    sidebar_ts = (src_dir / "components" / "SecondarySidebar.tsx").read_text(encoding="utf-8")
    styles_css = (src_dir / "styles.css").read_text(encoding="utf-8")
    rail_ts = (src_dir / "components" / "NavRail.tsx").read_text(encoding="utf-8")
    app_ts = (src_dir / "App.tsx").read_text(encoding="utf-8")

    for marker in (
        "stream-with-project-filters",
        "搜索消息",
        "pickLocalFolderApi",
        "浏览文件夹...",
        "onCollapse",
        "session_kind === 'task'",
        "助手事项",
        'data-sidebar-tabs="true"',
        'data-tab-indicator="true"',
        "data-primary-tab",
        'data-project-subtabs="true"',
        'data-subtab-indicator="true"',
        "data-project-card",
        "data-project-back",
        "animate-page-enter-right",
        "animate-page-enter-left",
        "grid-rows-[1fr]",
    ):
        check(f"SecondarySidebar.tsx 包含 {marker!r}", marker in sidebar_ts)

    for kf in ("skybot-page-enter-right", "skybot-page-enter-left"):
        check(f"styles.css 包含关键帧 {kf!r}", kf in styles_css)

    check("SecondarySidebar.tsx 移除旧版臃肿 TeamSection/ProjectFolder", "TeamSection" not in sidebar_ts and "ProjectFolder" not in sidebar_ts)
    check("NavRail.tsx 包含 inbox 视图与 needs_you 角标", "'inbox'" in rail_ts and "needs_you" in rail_ts)
    check("App.tsx 包含 sidebarCollapsed 状态与展开联动", "sidebarCollapsed" in app_ts and "PanelLeftOpen" in app_ts)

    unsafe_files = [
        str(p.relative_to(main_module.WEB_DIR))
        for p in src_dir.rglob("*.ts*")
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8")
        or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码无 dangerouslySetInnerHTML / innerHTML", not unsafe_files, str(unsafe_files))

    check("dist 构建产物目录存在", main_module.DIST_DIR.is_dir(), str(main_module.DIST_DIR))
    client = TestClient(main_module.app)
    ui_html = client.get("/ui").text
    js_match = re.search(r'src="(/ui/static/[^"]+\.js)"', ui_html)
    css_match = re.search(r'href="(/ui/static/[^"]+\.css)"', ui_html)
    check("构建页面声明 JS 入口", js_match is not None)
    check("构建页面声明 CSS 入口", css_match is not None)
    if js_match:
        js_text = client.get(js_match.group(1)).text
        for phrase in ("搜索消息、助手或项目", "stream-with-project-filters", "展开消息栏", "项目列表", "animate-page-enter-right"):
            check(f"构建产物 JS 包含标记/文案 {phrase!r}", phrase in js_text)
    if css_match:
        css_text = client.get(css_match.group(1)).text
        for phrase in ("skybot-page-enter-right", "skybot-page-enter-left"):
            check(f"构建产物 CSS 包含动画 {phrase!r}", phrase in css_text)


if __name__ == "__main__":
    test_backend_last_message_previews()
    test_frontend_route_a_contracts_and_bundle()
    print(f"PASSED ({len(PASSED)} checks):")
    for item in PASSED:
        print(f"  - {item}")
