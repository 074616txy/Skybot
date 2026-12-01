# app/tools/knowledge.py
# =====================================================
# 【内部工具】本地资料检索（轻量 RAG 的"检索"这一半）。
#
# 和计算器一样，一个内部工具 = 三样东西：
#   1. DEFINITION：给 LLM 看的说明书（OpenAI Function Calling 格式）
#   2. execute()：真正干活
#   3. 一个 local_ 前缀的工具名，方便 agent 统一分发
#
# 设计上的三条硬约束（对应 docs/tasks.md 阶段二）：
#   · 工具只接收查询文本，绝不接收文件路径 —— 路径由服务端配置决定，
#     否则模型（或提示注入）就能让它读任意文件。
#   · 结果必须带来源（相对路径 + 标题），回答才能被核对；
#   · 没检索到就明确说没找到，不拿编造内容凑数。
#
# 返回给 LLM 的是"纯文本 + 结构提示"，不是 JSON：模型读一段带编号的来源清单，
# 比读嵌套 JSON 更容易照着写引用。
# =====================================================

import logging

from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr

from app.knowledge.retriever import default_retriever

logger = logging.getLogger(__name__)

# 默认返回几段：3~5 段通常够回答，再多就是噪声、还会挤占上下文
DEFAULT_TOP_K = 4

# 参数模型：执行前校验（见 app/tools/validation.py）。
#  - 只收 query / top_k；extra="forbid" 是关键防线：
#    模型如果想"顺便"传 path 或 dir 来读别的文件，会在校验阶段被直接拒绝。
#  - top_k 限制 1~10：防止模型传 1000 段把上下文撑爆。
class KnowledgeArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: StrictStr = Field(min_length=1, description="要检索的关键词或短句。")
    top_k: StrictInt = Field(default=DEFAULT_TOP_K, ge=1, le=10, description="返回几段，1~10。")


# 工具名（local_ 前缀 = 内部/本地工具）
TOOL_NAME = "local_search_knowledge"

KNOWLEDGE_DEFINITION = {
    "type": "function",
    "function": {
        "name": TOOL_NAME,
        "description": (
            "在主人的本地资料库（Markdown/TXT 笔记、文档）中按关键词检索相关片段。"
            "凡是可能写在主人笔记里的内容——项目、学习记录、配置、计划、个人资料——回答前都先调用它确认，"
            "不要只凭自己的记忆作答。即使你觉得已经知道答案，也先检索一次作为依据。"
            "它只接受查询文本，不能指定文件路径。"
            "回答时必须引用返回结果里的来源路径；如果返回空结果，就直接说资料里没有找到，不要编造。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "要检索的关键词或短句，用资料里可能出现的词，别写成长篇问题。",
                }
            },
            "required": ["query"],
        },
    },
}

# 暴露给统一注册处，由 skybot 合并进工具列表
LOCAL_TOOL_DEFINITIONS = [KNOWLEDGE_DEFINITION]


def _format_hits(query: str, hits) -> str:
    """把检索结果排成 LLM 好读、也好照抄引用的文本。"""
    lines = [f"本地资料库检索「{query}」共命中 {len(hits)} 段（来源为相对知识库根目录的路径）："]
    for index, hit in enumerate(hits, start=1):
        chunk = hit.chunk
        # 正文统一压成一行，避免超长空行把提示撑散；截断只是兜底，片段本身已限制长度
        snippet = " ".join(chunk.text.split())
        if len(snippet) > 800:
            snippet = snippet[:800] + "…"
        lines.append(
            f"[{index}] 来源：{chunk.rel_path} · 标题：{chunk.title}\n"
            f"    片段：{snippet}"
        )
    lines.append(
        "（回答要求：依据上面的片段作答，并注明来源路径；片段里没有的内容不要补充。"
        "要把片段里的说法和你的常识分开说。）"
    )
    return "\n".join(lines)


def execute(query: str, top_k: int = DEFAULT_TOP_K) -> str:
    """执行检索，返回给 LLM 的文本。

    任何异常都在这里吞掉并转成"没找到"的说明：
    知识库出问题不应该让整轮对话失败（和记忆持久化的降级思路一致）。
    """
    if not isinstance(query, str) or not query.strip():
        return "检索失败：query 不能为空。请给出要查的关键词。"

    try:
        retriever = default_retriever()
        if not retriever.available:
            # 目录不存在是配置问题，不是"没查到"：说清楚，避免主人误以为资料里没有
            return (
                f"本地资料库目录 {retriever.root} 不存在，暂时无法检索。"
                "请告诉主人先在 KNOWLEDGE_DIR 指定的目录里放 Markdown/TXT 资料。"
            )
        hits = retriever.search(query, top_k=top_k)
    except Exception as e:  # noqa: BLE001 - 检索故障不该打断对话
        logger.warning(f"[知识库] 检索出错，按无结果处理：{e}")
        return f"本地资料检索出错（{e}），本轮请说明暂时无法查阅资料，不要编造内容。"

    if not hits:
        # 明确空结果：让模型有据可说"资料里没有"，而不是自由发挥
        return (
            f"本地资料库中没有检索到与「{query}」相关的内容。"
            "请直接告诉主人资料里没找到，不要凭记忆编造，也不要引用不存在的文件。"
        )

    return _format_hits(query, hits)
