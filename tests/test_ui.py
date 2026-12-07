"""P0 Web UI 验收脚本（纯标准库，不依赖 pytest）

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_ui.py

覆盖：
    1. /ui、/ui/ 与 SPA 子路由都返回 React 构建页（index.html）
    2. 页面引用的 /ui/static 下的 JS / CSS 构建产物均可访问
    3. GET / 健康检查保持原样
    4. POST /chat 行为不变（用假 LLM，不联网）
    5. React 前端契约静态检查：SSE 流式读取、中断控制、模型接口、无 innerHTML 注入
    6. 静态路径越界不会泄露后端源码，不存在的静态文件返回 404
"""

import logging
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app.agents.skybot as skybot_module
from fastapi.testclient import TestClient
from app.main import DIST_DIR, WEB_DIR, app
from tests._llm_doubles import install_provider

PASSED: list[str] = []

logging.getLogger().setLevel(logging.WARNING)


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


client = TestClient(app)


def test_ui_pages():
    check("React dist 构建目录存在", DIST_DIR.is_dir(), str(DIST_DIR))
    for path in ("/ui", "/ui/", "/ui/chat"):
        r = client.get(path)
        check(f"{path} 返回 200", r.status_code == 200, r.text[:120])
        check(f"{path} 是 HTML", "text/html" in r.headers.get("content-type", ""), r.headers.get("content-type"))
        body = r.text
        check(f"{path} 是 Skybot React 页面", "<title>Skybot</title>" in body and '<div id="root"></div>' in body)
        check(f"{path} 引入构建 JS", "/ui/static/assets/" in body and ".js" in body)
        check(f"{path} 引入构建 CSS", "/ui/static/assets/" in body and ".css" in body)
        # 页面里不应该出现内联脚本，避免绕过 CSP
        check(f"{path} 没有内联 script 内容", "<script>" not in body)


def test_static_assets():
    html = client.get("/ui").text
    js_match = re.search(r'src="(/ui/static/[^"]+\.js)"', html)
    css_match = re.search(r'href="(/ui/static/[^"]+\.css)"', html)
    check("HTML 声明了 JS 入口", js_match is not None, html)
    check("HTML 声明了 CSS 入口", css_match is not None, html)

    js = client.get(js_match.group(1))
    check("构建 JS 可访问", js.status_code == 200, js_match.group(1))
    check("构建 JS MIME 正确", "javascript" in js.headers.get("content-type", ""), js.headers.get("content-type"))

    css = client.get(css_match.group(1))
    check("构建 CSS 可访问", css.status_code == 200, css_match.group(1))
    check("构建 CSS MIME 正确", "text/css" in css.headers.get("content-type", ""), css.headers.get("content-type"))


def test_frontend_contract():
    """React 前端源码静态检查——不依赖浏览器也能守住核心协议与安全底线。"""
    src_dir = WEB_DIR / "src"
    api_ts = (src_dir / "api" / "skybotApi.ts").read_text(encoding="utf-8")
    store_ts = (src_dir / "stores" / "chatStreamStore.ts").read_text(encoding="utf-8")

    check("请求打到同源 /chat/stream", "fetch('/chat/stream'" in api_ts)
    check("拉取同源 /models", "fetch('/models')" in api_ts)
    check("请求带 session_id 与 bot_id", "session_id:" in store_ts and "bot_id:" in store_ts)
    check("支持 AbortController 中断", "new AbortController()" in store_ts and "signal" in api_ts)
    check("用 ReadableStream 读取", "getReader()" in api_ts and "reader.read()" in api_ts)
    check("用 TextDecoder 流式解码", "TextDecoder" in api_ts and "{ stream: true }" in api_ts)
    check("按空行切 SSE 帧", r"\r?\n\r?\n" in api_ts)
    check("解析 status/delta/trace/done/error 事件", all(
        ev in api_ts for ev in ("'status'", "'delta'", "'trace'", "'done'", "'error'")
    ))
    check("支持重试失败消息", "retryLastError" in store_ts and "retryable" in store_ts)

    # 安全底线：React 源码中不允许直接注入原始 HTML
    unsafe_files = [
        str(p.relative_to(WEB_DIR))
        for p in src_dir.rglob("*.ts*")
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8")
        or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码无 dangerouslySetInnerHTML / innerHTML", not unsafe_files, str(unsafe_files))


def test_health_and_chat_unchanged():
    r = client.get("/")
    check("GET / 健康检查仍是 JSON", r.status_code == 200 and r.json() == {"message": "Skybot is running"})

    # 用假 LLM 跑一次 /chat，确认请求/响应结构没被 UI 改动影响
    class _Msg:
        content = "我是假 LLM"
        tool_calls = None

    original_provider = skybot_module.get_provider
    original_tools = skybot_module.aihot_mcp.get_tools_definition
    try:
        skybot_module.get_provider = install_provider(lambda messages, tools, **kwargs: _Msg())
        skybot_module.aihot_mcp.get_tools_definition = lambda: []
        r2 = client.post("/chat", json={"question": "你好", "session_id": "ui-test"})
    finally:
        skybot_module.get_provider = original_provider
        skybot_module.aihot_mcp.get_tools_definition = original_tools

    check("/chat 仍 200", r2.status_code == 200, r2.text)
    data = r2.json()
    check("/chat 仍返回 answer", data["answer"] == "我是假 LLM")
    check("/chat 仍返回 trace 列表", isinstance(data.get("trace"), list))

    # 参数校验行为保持不变：缺 question → 422
    bad = client.post("/chat", json={"session_id": "ui-test"})
    check("/chat 校验仍然生效", bad.status_code == 422, str(bad.status_code))

    from app.main import sessions
    sessions.delete_session("ui-test")


def test_static_traversal_blocked():
    # 注意：/ui/{full_path:path} 是 SPA 兜底路由，规范化后的路径可能返回 index.html，
    # 但绝对不能返回后端源码（app/main.py）。
    r = client.get("/ui/static/../main.py")
    check(
        "静态目录不能越界读后端文件",
        r.status_code in (404, 403, 400) or ("FastAPI(" not in r.text and '<div id="root"></div>' in r.text),
        f"status={r.status_code}",
    )
    r2 = client.get("/ui/static/%2e%2e/main.py")
    check("编码后的越界被挡且不泄露源码", r2.status_code in (404, 403, 400) and "FastAPI(" not in r2.text, str(r2.status_code))
    r3 = client.get("/ui/static/nope.js")
    check("不存在的静态文件 404", r3.status_code == 404, str(r3.status_code))


def main():
    test_ui_pages()
    test_static_assets()
    test_frontend_contract()
    test_health_and_chat_unchanged()
    test_static_traversal_blocked()

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
