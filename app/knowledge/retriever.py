# app/knowledge/retriever.py
# =====================================================
# 【检索层】用 jieba 分词 + BM25 给片段排序。
#
# 为什么是 BM25 而不是向量检索？
#   BM25 是经典的关键词打分算法，效果稳定、零训练、本地跑、可解释：
#   它能告诉你"命中了哪些词、分怎么来的"。第一版先用它把链路跑通，
#   只有实测发现"问法换了词就搜不到"这类语义问题，才值得升级到 Embedding。
#   本阶段明确不做向量库（详见 docs/tasks.md 的边界）。
#
# BM25 的三个直觉（公式不用背，理解这三件事就够）：
#   1. TF：查询词在片段里出现越多分越高，但有饱和——出现 10 次不会比 3 次高 3 倍；
#   2. IDF：越少见的词越值钱。"的""是"这种到处都是的词几乎不加分；
#   3. 长度归一：长片段天然命中更多词，所以按长度做惩罚，避免长文通吃。
#
# 每次检索都重建索引：文件改了立刻生效，不需要重启进程。
# 资料量还小的时候这点开销可以忽略；资料变大后再谈增量索引或缓存。
# =====================================================

import logging
import re
from dataclasses import dataclass
from pathlib import Path

import jieba
from rank_bm25 import BM25Okapi

from app.core.config import KNOWLEDGE_DIR
from app.knowledge.loader import Chunk, KnowledgeLoader

logger = logging.getLogger(__name__)

# jieba 首次加载会往 stderr 打一行"Building prefix dict..."，关掉免得污染日志
jieba.setLogLevel(logging.WARNING)

# 停用词：这些词几乎每个片段都有，留着只会稀释真正的关键词
# （只收最少必要的一批，避免误杀"本地""资料"这类有信息量的词）
_STOPWORDS = {
    "的", "了", "是", "在", "和", "与", "及", "或", "我", "你", "他", "她", "它",
    "我们", "你们", "他们", "这", "那", "这个", "那个", "一个", "一下", "什么",
    "怎么", "如何", "为什么", "吗", "呢", "吧", "啊", "呀", "的话", "就", "都",
    "也", "还", "有", "没有", "有没", "可以", "能", "会", "要", "请", "帮我",
    "告诉", "问", "问题", "the", "a", "an", "of", "to", "is", "are", "and",
    "or", "in", "on", "for", "with", "what", "how", "why", "do", "does",
}

# 纯符号 / 空白：分词结果里常出现，去掉
_PUNCT_ONLY = re.compile(r"^[\W_]+$", re.UNICODE)


def tokenize(text: str) -> list[str]:
    """把中英文文本切成 BM25 用的词元。

    jieba 的精确模式对中文友好，英文单词会被整体保留；
    统一小写后，英文大小写不影响匹配。
    """
    if not text:
        return []
    tokens: list[str] = []
    for raw in jieba.lcut(text.lower()):
        token = raw.strip()
        if not token or token in _STOPWORDS or _PUNCT_ONLY.match(token):
            continue
        tokens.append(token)
    return tokens


@dataclass
class SearchHit:
    chunk: Chunk
    score: float


class KnowledgeRetriever:
    def __init__(self, root: str | Path | None = None, top_k: int = 5):
        # 不传 root 就用配置里的 KNOWLEDGE_DIR（默认项目下 data/knowledge/）
        self.root = Path(root) if root is not None else Path(KNOWLEDGE_DIR)
        self.top_k = top_k
        self.loader = KnowledgeLoader(self.root)

    @property
    def available(self) -> bool:
        """资料目录是否存在。目录不在时，工具可以直接给出"资料库未配置"的回答。"""
        return self.root.is_dir()

    def search(self, query: str, top_k: int | None = None) -> list[SearchHit]:
        """检索并返回得分最高的片段；没有命中就返回空列表（不编造结果）。"""
        if not isinstance(query, str) or not query.strip():
            return []

        chunks = self.loader.load_chunks()
        if not chunks:
            return []

        query_tokens = tokenize(query)
        if not query_tokens:
            # 整句都是停用词/标点（比如"你好吗"），算不出有效关键词，
            # 与其乱给结果，不如老实返回空
            return []

        # 每个片段的词元 = 标题词元 ×2 + 正文词元。
        # 标题重复一次是刻意的"轻量加权"：标题命中通常比正文某处提及更相关。
        # 过滤掉分词后为空的片段：BM25 遇到空文档会算出除零/NaN，直接不参与打分。
        indexed: list[tuple[Chunk, list[str]]] = []
        for chunk in chunks:
            tokens = tokenize(chunk.title) * 2 + tokenize(chunk.text)
            if tokens:
                indexed.append((chunk, tokens))
        if not indexed:
            return []

        scorer = BM25Okapi([tokens for _, tokens in indexed])
        scores = scorer.get_scores(query_tokens)

        limit = self.top_k if top_k is None else max(1, top_k)
        ranked = sorted(
            (
                SearchHit(chunk=chunk, score=float(score))
                for (chunk, _), score in zip(indexed, scores)
                if score > 0
            ),
            key=lambda hit: hit.score,
            reverse=True,
        )
        return ranked[:limit]


def default_retriever() -> KnowledgeRetriever:
    """给工具层用的默认检索器（每次调用都新读盘，保证看到最新文件）。"""
    return KnowledgeRetriever()
