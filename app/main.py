import logging
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from app.core import models
from app.core.llm.errors import LLMError
from app.core.session_manager import SessionManager
from app.schemas.chat import ChatRequest, ChatResponse

logger = logging.getLogger(__name__)

# FastAPI 入口：把 Skybot 暴露成 HTTP 接口，同时托管最小 Web UI。

app = FastAPI(title="Skybot Agent")

# 会话管理器：按 session_id 隔离记忆。
# 之前用全局单例 skybot=Skybot()，所有请求共享一份记忆（串台）。
# 现在每个 session_id 拥有自己的 Skybot，互不干扰。
sessions = SessionManager(max_sessions=100)

# 前端静态文件目录（原生 HTML/CSS/JS，无构建步骤）
WEB_DIR = Path(__file__).resolve().parent / "web"


@app.get("/")
def root():
    # 健康检查：保持原样，自动化 / 部署探活都靠它
    return {"message": "Skybot is running"}


@app.get("/models")
def list_models():
    """可选模型列表：只给 id 和显示名，默认档单独标出来。

    关键：不返回 base_url / api_key —— 密钥只留在服务端。
    """
    return {"default": models.DEFAULT_MODEL_ID, "models": models.public_models()}


def _resolve_profile(model_id: str | None):
    """把请求里的 model_id 换成服务端配置；非法 ID 在生成开始前就报 400。

    为什么在接口层拦？流式一旦开始（已是 200 + event-stream）就没法再优雅地
    用 4xx 表达"模型不存在"了，所以必须在建流之前校验。
    """
    try:
        return models.resolve(model_id)
    except models.UnknownModelError:
        raise HTTPException(
            status_code=400,
            detail=f"未知的模型 ID：{model_id}。可选值见 GET /models。",
        )


@app.post("/chat", response_model=ChatResponse)
def chat(request: ChatRequest):
    # 按客户端传来的 session_id 取对应会话（不存在则自动创建）
    skybot = sessions.get_session(request.session_id)
    # 模型在这一步确定：非法 ID 直接 400，不会调用模型
    profile = _resolve_profile(request.model_id)
    # chat() 现在返回 (answer, trace)：回答 + 本轮工具轨迹
    # 把客户端注入的 user_context 透传下去，供 agent 参考当前用户/场景背景
    try:
        answer, trace = skybot.chat(
            question=request.question,
            user_context=request.user_context,
            profile=profile,
            # P0：人设兜底 + bot 归属透传（P1 起 bot_id 用于定位 data/bots/{bot_id}/）
            system_prompt=request.system_prompt,
            bot_id=request.bot_id,
        )
    except LLMError as e:
        # 统一错误体系 -> HTTP 状态码；只回 user_message，不泄漏上游堆栈和密钥
        logger.warning(f"[chat] 模型调用失败：{e.code} {e.detail}")
        raise HTTPException(status_code=e.http_status, detail=e.user_message)

    return ChatResponse(answer=answer, trace=trace)


# ---------- 流式对话（SSE） ----------
# 为什么用 SSE 而不是 WebSocket？
#   这里只有"服务端单向往客户端推"，SSE 就是一条普通 HTTP 长响应，
#   用 fetch 读取流即可，不需要握手、心跳、重连协议；失败也能用普通 HTTP 状态码表达。

def _sse(event: dict) -> str:
    """把一个事件字典编码成一帧 SSE。

    SSE 的格式是：event: <类型>\n data: <一行 JSON>\n\n（空行代表一帧结束）。
    数据里如果出现换行会把帧切坏，所以统一用 JSON（json.dumps 默认会转义换行）。
    """
    import json

    event_type = event.get("type", "message")
    return f"event: {event_type}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n"


_STREAM_END = object()


def _next_event(stream):
    """在线程里取下一个 Agent 事件；StopIteration 不能跨线程传播，用哨兵代替。"""
    try:
        return next(stream)
    except StopIteration:
        return _STREAM_END


@app.post("/chat/stream")
def chat_stream(request: ChatRequest):
    """流式聊天：同一套 ChatRequest，事件流回传 status / delta / trace / done / error。

    与非流式的区别只有"怎么交付"：
      · 文本增量到达就发，用户能先看到开头；
      · 工具轨迹边执行边发，不用等整轮结束；
      · 带 bot_id 的请求额外下发 status 状态机（thinking / responding / tool_running），
        供前端灵动岛显示当前阶段；
      · 只有完整成功才写会话记忆（见 skybot.stream_chat），失败残片不进历史。
    """
    skybot = sessions.get_session(request.session_id)
    # 同样在建流之前校验模型：非法 ID 直接 400 JSON，而不是流里发一个 error 事件
    profile = _resolve_profile(request.model_id)

    async def events():
        # 每取一个事件就交给线程池执行，避免同步生成器卡住事件循环；
        # finally 里显式关闭 Agent 生成器：HTTP 客户端断开时把 GeneratorExit
        # 一路传给 Provider，再关闭上游模型流，不让请求在后台白跑。
        stream = skybot.stream_chat(
            question=request.question,
            user_context=request.user_context,
            profile=profile,
            # P0：/chat/stream 与 /chat 透传同一组新字段，两条路径行为一致
            system_prompt=request.system_prompt,
            bot_id=request.bot_id,
        )
        try:
            while True:
                event = await run_in_threadpool(_next_event, stream)
                if event is _STREAM_END:
                    break
                # yield 字节而不是 str：Starlette 用 latin-1 编码 str，
                # 中文会乱码，所以统一由 json.dumps(ensure_ascii=False) + 这里的编码处理。
                yield _sse(event).encode("utf-8")
        finally:
            close = getattr(stream, "close", None)
            if callable(close):
                close()

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={
            # 不要缓存：流式内容每次都不一样
            "Cache-Control": "no-cache",
            # 关掉 nginx 之类的代理缓冲，否则事件会被攒着一起发
            "X-Accel-Buffering": "no",
        },
    )


# ---------- 最小 Web UI ----------
# 只挂在 /ui 下，和 /chat 同源：页面里的 fetch("/chat") 不需要处理跨域，
# 也不需要任何代理配置。

# Vite 构建产物在 app/web/dist/；静态资源（JS/CSS/assets）挂在 /ui/static
DIST_DIR = WEB_DIR / "dist"
_USE_DIST = DIST_DIR.is_dir()

if _USE_DIST:
    # 新 React 栈：挂 dist 目录，SPA 兜底用 /ui 路由返回 index.html
    app.mount("/ui/static", StaticFiles(directory=DIST_DIR), name="ui-static")
else:
    # 降级：旧原生文件（dist 不存在时）
    app.mount("/ui/static", StaticFiles(directory=WEB_DIR), name="ui-static")


def _ui_page() -> FileResponse:
    if _USE_DIST:
        return FileResponse(DIST_DIR / "index.html", media_type="text/html; charset=utf-8")
    return FileResponse(WEB_DIR / "index.html", media_type="text/html; charset=utf-8")


@app.get("/ui", include_in_schema=False)
def ui() -> FileResponse:
    return _ui_page()


@app.get("/ui/", include_in_schema=False)
def ui_with_slash() -> FileResponse:
    return _ui_page()


# SPA 兜底：/ui/* 路径（前端路由）都返回 index.html
@app.get("/ui/{full_path:path}", include_in_schema=False)
def ui_spa(full_path: str) -> FileResponse:
    return _ui_page()


# 直接运行本文件时，从这里启动服务
# 注意：开 reload 时必须传 "模块:app" 字符串，而不是已建好的 app 对象
if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)
