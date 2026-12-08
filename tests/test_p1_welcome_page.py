"""P1-1 离线验收脚本：主脑 / Bot 四层空态欢迎页、项目感知快捷卡与防误触填入。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_p1_welcome_page.py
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

# 若未由外部测试脚手架指定隔离目录，则自动将 ~/.skybot 写入隔离到临时目录，确保不污染本机配置
_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-p1-1-suite-")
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
from app.main import DIST_DIR, WEB_DIR, app  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def test_welcome_component_layers_and_copy() -> None:
    src_dir = WEB_DIR / "src"
    welcome_path = src_dir / "components" / "chat" / "WelcomeEmptyState.tsx"
    composer_path = src_dir / "components" / "chat" / "ChatComposer.tsx"
    stream_path = src_dir / "components" / "chat" / "MessageStream.tsx"
    workspace_path = src_dir / "components" / "chat" / "ChatWorkspace.tsx"
    store_path = src_dir / "stores" / "chatStreamStore.ts"

    check("WelcomeEmptyState.tsx 存在", welcome_path.is_file(), str(welcome_path))
    welcome_ts = welcome_path.read_text(encoding="utf-8")
    composer_ts = composer_path.read_text(encoding="utf-8")
    stream_ts = stream_path.read_text(encoding="utf-8")
    workspace_ts = workspace_path.read_text(encoding="utf-8")
    store_ts = store_path.read_text(encoding="utf-8")

    # 1. 四层信息结构完整
    for marker in (
        'data-welcome-layer="identity"',
        'data-welcome-layer="status-card"',
        'data-welcome-layer="single-owner-promise"',
        'data-welcome-layer="quick-tasks"',
        'data-welcome-layer="bottom-nav"',
    ):
        check(f"包含欢迎页结构标记 {marker}", marker in welcome_ts)

    # 2. 核心大白话文案与交互按钮
    for phrase in (
        "我是 {bot.name}",
        "总控主脑",
        "在使用：",
        "额度：",
        "改设置",
        "推荐：",
        "采用",
        "一件事只交给一个助手，不会多花额度",
        "认识助手",
        "收件箱",
        "知识库",
        "自动化",
        "历史会话",
    ):
        check(f"包含文案/入口 {phrase!r}", phrase in welcome_ts)

    # 3. 个人主聊天四分类 Tab 与项目感知快捷卡
    for tab in ("写代码", "方案文档", "做设计", "分析数据"):
        check(f"包含个人态快捷分类 {tab!r}", f"label: '{tab}'" in welcome_ts)
    for proj_title in ("梳理当前项目目录结构", "排查最近改动与待办"):
        check(f"包含项目态快捷卡 {proj_title!r}", proj_title in welcome_ts)

    # 4. v1.1 增补 4 防误触：点击卡片仅填入，显式发送按钮才直发
    check("WelcomeEmptyState 分离 onFillInput 与 onDirectSend", "onFillInput(card.prompt)" in welcome_ts and "onDirectSend(card.prompt)" in welcome_ts)
    check("包含防误触提示语", "点击卡片仅填入输入框，发出才开始消耗额度" in welcome_ts)
    check("ChatComposer 接收 draftRequest 并只填值聚焦不自动发送", "draftRequest" in composer_ts and "setInput(draftRequest.text)" in composer_ts)

    # 严格核对 draftRequest 的 useEffect 块内部没有调用 onSend(
    draft_effect_match = re.search(
        r"useEffect\(\(\)\s*=>\s*\{[\s\S]*?draftRequest\.id[\s\S]*?\},\s*\[draftRequest\]\)",
        composer_ts,
    )
    check("定位到 ChatComposer draftRequest useEffect", draft_effect_match is not None)
    if draft_effect_match:
        check("draftRequest useEffect 绝不自动触发 onSend", "onSend(" not in draft_effect_match.group(0))

    # 5. 推荐调用与异常静默隐藏 + fallback_mode 不硬推
    check(
        "挂载时拉取 /api/models/recommend",
        "fetchModelRecommendations({ role: 'auto', bot_id: bot.id, limit: 2 })" in welcome_ts,
    )
    check("推荐接口异常仅置 recError 并隐藏推荐条", "setRecError(true)" in welcome_ts and "!recError && recData" in welcome_ts)
    check("fallback_mode 不硬推只列可选", "当前暂无高把握推荐" in welcome_ts)
    check("采纳推荐触发 postModelFeedback", "reason: 'welcome_adopt'" in workspace_ts)

    # 6. 挂载关系与现有契约零破坏
    check("MessageStream 单聊空态挂载 welcomeNode", "welcomeNode" in stream_ts and "hasTopBanner" in stream_ts)
    check("ChatWorkspace 连接 WelcomeEmptyState 与 openSettings('ai')", "WelcomeEmptyState" in workspace_ts and "openSettings('ai')" in workspace_ts)
    check("保留 test_models.py 静态契约 model_id: selectedModel", "model_id: selectedModel" in store_ts)

    # 7. 安全底线：禁止 HTML 注入
    unsafe_files = [
        str(p.relative_to(WEB_DIR))
        for p in src_dir.rglob("*.ts*")
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8")
        or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码无 dangerouslySetInnerHTML / innerHTML", not unsafe_files, str(unsafe_files))


def test_backend_and_dist_bundle() -> None:
    client = TestClient(app)

    r_rec = client.get("/api/models/recommend", params={"role": "auto", "bot_id": "bot", "limit": 2})
    check("GET /api/models/recommend 返回 200", r_rec.status_code == 200, r_rec.text[:200])
    rec_json = r_rec.json()
    for field in ("role", "default_channel", "fallback_mode", "recommended", "available_only", "excluded"):
        check(f"推荐响应包含字段 {field}", field in rec_json)

    r_fb = client.post(
        "/api/models/feedback",
        json={
            "role": rec_json["role"],
            "bot_id": "bot",
            "shown_models": [],
            "selected_model": "gpt-5.4",
            "selected_channel": "api",
            "switched_from": "auto",
            "reason": "welcome_adopt",
        },
    )
    check("POST /api/models/feedback 返回 201", r_fb.status_code == 201, r_fb.text[:200])

    check("dist 构建产物目录存在", DIST_DIR.is_dir(), str(DIST_DIR))
    ui_html = client.get("/ui").text
    js_match = re.search(r'src="(/ui/static/[^"]+\.js)"', ui_html)
    check("构建页面包含 JS 入口", js_match is not None)
    if js_match:
        js_text = client.get(js_match.group(1)).text
        for phrase in ("一件事只交给一个助手，不会多花额度", "点击卡片仅填入输入框，发出才开始消耗额度"):
            check(f"构建产物 JS 包含欢迎页文案 {phrase!r}", phrase in js_text)


if __name__ == "__main__":
    test_welcome_component_layers_and_copy()
    test_backend_and_dist_bundle()
    print(f"PASSED ({len(PASSED)} checks):")
    for item in PASSED:
        print(f"  - {item}")
