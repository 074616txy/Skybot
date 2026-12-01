# app/mcp/aihot.py
# =====================================================
# 【外部工具接入层】AIHOT 情报站，通过 MCP 协议接入。
#
# 为什么放在 app/mcp/ 而不是 app/tools/？
#   MCP 负责"怎么连外部服务"，而 tools 负责"agent 能用哪些能力"，
#   两者是不同的东西。以后还可能有 sqlite、github、搜索引擎等
#   更多 MCP 服务，每个单独一个文件放这里，tools 里不堆这些"连接物"。
#
# 职责：
#   1. 连接 AIHOT 的 MCP 端点（HTTP 传输，非本地 stdio）
#   2. 把 MCP 工具定义 转成 LLM 能懂的 OpenAI Function Calling 格式
#   3. 提供 call_tool() 同步入口，让 agent 能真实调用工具、取回数据
#
# 为什么用 MCP？
#   MCP 是"AI 应用 ↔ 外部工具"的标准协议（类比 USB）。
#   我们不必自己写 AIHOT 的 HTTP 请求，而是当一个 MCP Client，
#   AIHOT 已经实现了 MCP Server，暴露了一堆"情报工具"。
#
# 同步 / 异步的桥接：
#   MCP 客户端是异步的（asyncio）。但 skybot.chat() 是同步函数。
#   这里用一个巧妙的"桥"：在 call_tool() 内部用 asyncio.run() 跑异步逻辑，
#   对外仍是普通同步函数，调用方无感。这是 agent 工程里常用的手段。
# =====================================================

import asyncio
import threading

import httpx2
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from app.core.config import AIHOT_MCP_URL


def _make_client() -> httpx2.AsyncClient:
    """构造一个"直连"的 HTTP 客户端。

    为什么必须直连？
    这套开发的 Windows 机器上设置了系统代理(127.0.0.1:12450)，
    但代理软件没启动。httpx 默认会读取系统代理，导致走到死代理、
    "目标计算机积极拒绝"，所有外网请求失败。
    这里显式传 proxy=None，强制不走代理、直连 AIHOT。

    注意：mcp 库内部用的是 httpx2（httpx2 与 httpx 是两套独立库），
    所以这里必须返回 httpx2.AsyncClient，切勿换成 httpx。
    """
    return httpx2.AsyncClient(proxy=None, trust_env=False)


# ------------------------------------------------------------------
# 同步/异步桥接：MCP 是 asyncio 的，但 skybot.chat() / FastAPI 同步路由是同步的。
# ------------------------------------------------------------------
def _run_sync(coro):
    """在一个可用的 event loop 里执行异步协程，对调用方表现为同步。

    为什么要专门封装而不是直接 asyncio.run()？
    - asyncio.run() 只能在没有 running loop 的地方用。
    - 当前 /chat 是同步路由，FastAPI 会把它丢进线程池执行，
      线程池线程里通常没有 running loop，直接 asyncio.run() 可以。
    - 但若将来某处从 async 上下文（async 路由、或另一个 loop 里）调用本函数，
      asyncio.run() 会直接抛 RuntimeError，且每次新建/销毁 loop 也有开销。
    因此这里做两层处理：
      1. 若调用方不在 running loop 中 → 直接 asyncio.run（干净、最简）。
      2. 若调用方已在 running loop 中 → 另起一个后台线程，在线程里跑
         asyncio.run，避免与正在运行的 loop 冲突（这也是 mcp 常见做法）。

    ⚠️ 局限（不宣称"巧妙"）：这是"同步方法调用异步 MCP"的妥协。
       每次调用都会连接一次 AIHOT（见 _call_tool_async），属于低频工具调用，
       可接受。若未来要高频调用，应把整个链路改成 async 并复用连接。
    """
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        # 没有 running loop → 最简单路径，直接开一个新 loop 执行
        return asyncio.run(coro)

    # 已在 running loop 中 → 新起线程，让线程里独立建 loop 执行，互不干扰
    result_holder = {}

    def _runner():
        result_holder["result"] = asyncio.run(coro)

    thread = threading.Thread(target=_runner)
    thread.start()
    thread.join()
    return result_holder["result"]

# ------------------------------------------------------------------
# 1) 我们暴露给 LLM 的 AIHOT 工具白名单
#
# 刻意只挑几个够用的，而不是把 AIHOT 全部 11 个工具都丢给 LLM。
# 原因：工具越少，LLM 越不容易选错（指令遵循更稳），维护也简单。
# 等以后需要更多，再逐个加上即可。
# ------------------------------------------------------------------
TOOL_WHITELIST = [
    "aihot_get_latest",     # 最近 24h / 7d 的情报精选（验收主工具）
    "aihot_search",         # 按关键词搜索历史情报
    "aihot_get_hot_topics", # 当前热点话题
]


# Smart cache：避免每次对话都重新握手连接 MCP
async def _get_tools() -> list:
    """从 MCP Server 拉取所有工具定义。"""
    client = _make_client()
    async with streamable_http_client(AIHOT_MCP_URL, http_client=client) as (read, write):
        async with ClientSession(read, write) as session:
            result = await session.list_tools()
            return result.tools


# ------------------------------------------------------------------
# 2) 工具定义转换：MCP(JSON Schema) → OpenAI Function Calling
#
# 其实两者都基于 JSON Schema，结构几乎一样，只需对字段做一层映射：
#   MCP Tool:  name / description / input_schema
#   OpenAI:    type=function, function.{name, description, parameters}
# ------------------------------------------------------------------
def _to_openai_function(tool) -> dict:
    return {
        "type": "function",
        "function": {
            "name": tool.name,
            "description": tool.description,
            "parameters": tool.input_schema,  # 直接复用 MCP 的 JSON Schema
        },
    }


def get_tools_definition() -> list:
    """返回传给 LLM 的 tools= 参数（按白名单筛出，并转成 OpenAI 格式）。"""
    # 每次连接拉取工具定义（带一次进程内缓存，降低握手成本）
    if not hasattr(get_tools_definition, "_cache"):
        tools = _run_sync(_get_tools())
        get_tools_definition._cache = tools
    return [
        _to_openai_function(t)
        for t in get_tools_definition._cache
        if t.name in TOOL_WHITELIST
    ]


# ------------------------------------------------------------------
# 3) 执行工具：真正的异步 MCP 调用，包一层同步门面（facade）
# ------------------------------------------------------------------
async def _call_tool_async(name: str, arguments: dict) -> str:
    client = _make_client()
    async with streamable_http_client(AIHOT_MCP_URL, http_client=client) as (read, write):
        async with ClientSession(read, write) as session:
            result = await session.call_tool(name, arguments)
            # AIHOT 的返回是 text 类型的 content，拼成字符串返回
            texts = [c.text for c in result.content if hasattr(c, "text")]
            return "\n".join(texts)


def call_tool(name: str, arguments: dict) -> str:
    """同步入口：执行一个工具调用，返回工具文本结果。"""
    return _run_sync(_call_tool_async(name, arguments))