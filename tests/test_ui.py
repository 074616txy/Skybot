"""阶段四 · 最小 Web UI 验收脚本（纯标准库，不依赖 pytest）

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_ui.py

覆盖：
    1. /ui 与 /ui/ 都能拿到聊天页面
    2. /ui/static 下的 js / css 可访问，且页面确实引用了它们
    3. GET / 健康检查保持原样
    4. POST /chat 行为不变（用假 LLM，不联网）
    5. 前端静态检查：回答用 textContent 渲染、有 localStorage 会话复用、有错误提示
    6. 静态资源不能越出目录
"""

import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app.agents.skybot as skybot_module
from fastapi.testclient import TestClient
from app.main import WEB_DIR, app
from tests._llm_doubles import install_provider

PASSED: list[str] = []

logging.getLogger().setLevel(logging.WARNING)


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


client = TestClient(app)


def test_ui_pages():
    for path in ("/ui", "/ui/"):
        r = client.get(path)
        check(f"{path} 返回 200", r.status_code == 200, r.text[:120])
        check(f"{path} 是 HTML", "text/html" in r.headers.get("content-type", ""), r.headers.get("content-type"))
        body = r.text
        check(f"{path} 是聊天页面", "Skybot" in body and 'id="messages"' in body)
        check(f"{path} 引入样式", "/ui/static/style.css" in body)
        check(f"{path} 引入脚本", "/ui/static/app.js" in body)
        # 页面里不应该出现内联脚本，避免以后有人把逻辑写进 HTML 绕过 CSP
        check(f"{path} 没有内联 script 内容", "<script>" not in body)


def test_static_assets():
    js = client.get("/ui/static/app.js")
    check("app.js 可访问", js.status_code == 200)
    check("app.js 是 JS", "javascript" in js.headers.get("content-type", ""), js.headers.get("content-type"))

    css = client.get("/ui/static/style.css")
    check("style.css 可访问", css.status_code == 200)
    check("style.css 是 CSS", "text/css" in css.headers.get("content-type", ""), css.headers.get("content-type"))

    html = client.get("/ui").text
    check("页面引用的是真实存在的文件", (WEB_DIR / "app.js").exists() and (WEB_DIR / "style.css").exists())

    # 静态资源目录只该有这三样东西，别把后端的东西顺手放进来
    names = sorted(p.name for p in WEB_DIR.iterdir() if p.is_file())
    check("静态目录内容干净", names == ["app.js", "index.html", "style.css"], str(names))


def test_frontend_contract():
    """前端源码的静态检查——没有浏览器时，这些是能自动守住的约束。"""
    js = client.get("/ui/static/app.js").text

    check("会话 ID 存在 localStorage", "localStorage" in js and "skybot.session_id" in js)
    check("会话 ID 有生成逻辑", "randomUUID" in js)
    check("刷新后复用 session_id", "getItem" in js and "setItem" in js)
    check("请求打到同源 /chat/stream", 'fetch("/chat/stream"' in js)
    check("请求带 session_id", "session_id: sessionId" in js)
    check("提交时禁用输入", "disabled = busy" in js or "disabled=busy" in js)
    check("有提交中提示", "思考中" in js)
    check("有错误提示", "请求失败" in js and "error-bubble" in js)
    check("回答用 textContent 渲染", "bubble.textContent = answerText" in js)
    # 流式读取：必须用 reader + TextDecoder，才能处理跨网络分块和 UTF-8 半边字符
    check("用 ReadableStream 读取", "getReader" in js and "read()" in js)
    check("用 TextDecoder 解码", "TextDecoder" in js and '{ stream: true }' in js)
    check("按空行切 SSE 帧", "takeFrame" in js and "\\r?\\n\\r?\\n" in js)
    check("解析 event/data 行", 'indexOf("event:")' in js and 'indexOf("data:")' in js)
    # 安全底线：整个前端不允许用 innerHTML 拼模型内容（注释里提到这个词不算）
    check("没有 innerHTML 赋值", ".innerHTML" not in js.replace(".innerHTML 拼", "").replace("不用 innerHTML", ""))
    check("会把来源路径收集出来", "collectSources" in js and "来源：" in js)
    check("会渲染工具轨迹", "工具轨迹" in js and "item.type === \"tool_call\"" in js)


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
    r = client.get("/ui/static/../main.py")
    check("静态目录不能越界读后端文件", r.status_code in (404, 403, 400), str(r.status_code))
    r2 = client.get("/ui/static/%2e%2e/main.py")
    check("编码后的越界也被挡", r2.status_code in (404, 403, 400), str(r2.status_code))
    r3 = client.get("/ui/static/nope.js")
    check("不存在的静态文件 404", r3.status_code == 404)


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
