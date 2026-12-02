"""阶段二 · 本地个人资料检索 验收脚本（纯标准库，不依赖 pytest）

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_knowledge_retrieval.py

覆盖 docs/tasks.md 阶段二的验收点：
    1. 中文 / 英文检索都能命中，并带来源路径与标题
    2. Markdown 按标题切分，长节按长度再切（带重叠）
    3. 无相关结果时返回空，不编造
    4. 文件修改后下一次检索立刻生效
    5. 目录缺失、空文件、坏编码文件、目录外路径都不会导致崩溃或越界
    6. 工具只暴露 query 参数；接入 Skybot 后 trace 里能看到检索调用与结果
"""

import logging
import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.knowledge.loader import MAX_CHUNK_CHARS, KnowledgeLoader
from app.knowledge.retriever import KnowledgeRetriever
from app.tools import knowledge as knowledge_tool
from tests._llm_doubles import install_provider

PASSED: list[str] = []
LOG_RECORDS: list[str] = []


class _Collect(logging.Handler):
    def emit(self, record):
        LOG_RECORDS.append(record.getMessage())


logging.getLogger().addHandler(_Collect())
logging.getLogger().setLevel(logging.INFO)


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


AGENT_MD = """# Skybot 笔记

## 会话记忆

Skybot 的会话记忆保存在 data/sessions 目录，每个 session_id 一个 JSON 文件，
写盘用临时文件加原子替换，服务重启后可以恢复对话。

## 工具系统

内部工具用 local_ 前缀，外部 MCP 工具用 aihot_ 前缀，由 skybot.py 统一分发。

# 部署

## Windows

用 uvicorn app.main:app --reload 启动服务，默认端口 8000。
"""

ENGLISH_TXT = """BM25 ranks documents by keyword frequency and inverse document frequency.
Skybot uses jieba for Chinese tokenization before scoring with rank-bm25.
"""

LONG_MD = "# 长文测试\n\n## 一大段\n\n" + ("这是一段用来测试长度切分的中文内容，包含检索关键词长文标记。" * 40)


def build_kb(root: Path) -> Path:
    (root / "notes").mkdir(parents=True, exist_ok=True)
    (root / "notes" / "agent.md").write_text(AGENT_MD, encoding="utf-8")
    (root / "notes" / "english.txt").write_text(ENGLISH_TXT, encoding="utf-8")
    (root / "long.md").write_text(LONG_MD, encoding="utf-8")
    (root / "empty.md").write_text("   \n\n", encoding="utf-8")
    # GBK 编码 + 非 UTF-8 内容：应被跳过，不影响其他文件
    (root / "broken.md").write_bytes("这是 GBK 编码的文件，检索关键词坏文件。".encode("gbk"))
    (root / "image.png").write_bytes(b"\x89PNG\r\n")
    return root


def test_chinese_and_english(kb: Path):
    retriever = KnowledgeRetriever(kb)
    check("资料目录可用", retriever.available)

    hits = retriever.search("会话记忆保存在哪里")
    check("中文检索有结果", bool(hits))
    top = hits[0]
    check("中文命中正确文件", top.chunk.rel_path == "notes/agent.md", top.chunk.rel_path)
    check("中文命中正确标题", "会话记忆" in top.chunk.title, top.chunk.title)
    check("片段包含关键事实", "data/sessions" in top.chunk.text)

    hits_en = retriever.search("BM25 keyword ranking tokenization")
    check("英文检索有结果", bool(hits_en))
    check("英文命中正确文件", hits_en[0].chunk.rel_path == "notes/english.txt", hits_en[0].chunk.rel_path)

    # 来源路径必须是相对路径、用 / 分隔，方便直接定位
    check(
        "来源是相对路径",
        all(not hit.chunk.rel_path.startswith(("/", "\\")) and ".." not in hit.chunk.rel_path for hit in hits),
    )


def test_heading_split(kb: Path):
    chunks = KnowledgeLoader(kb).load_chunks()
    agent_titles = [c.title for c in chunks if c.rel_path == "notes/agent.md"]
    check(
        "Markdown 按标题切出多节",
        agent_titles.count("Skybot 笔记 > 会话记忆") == 1
        and agent_titles.count("Skybot 笔记 > 工具系统") == 1
        and agent_titles.count("部署 > Windows") == 1,
        str(agent_titles),
    )
    # 二级标题换到一级标题时，栈要正确弹空（部署下面不应还挂着 Skybot 笔记）
    check("标题链没有串级", "Skybot 笔记 > 部署" not in agent_titles)

    txt_titles = [c.title for c in chunks if c.rel_path == "notes/english.txt"]
    check("TXT 用文件名当标题", txt_titles == ["english"], str(txt_titles))

    long_chunks = [c for c in chunks if c.rel_path == "long.md"]
    check("长节被切成多块", len(long_chunks) > 1, f"{len(long_chunks)} 块")
    check("每块不超过上限", all(len(c.text) <= MAX_CHUNK_CHARS for c in long_chunks))
    # 重叠：第一块尾部的内容应在第二块里再出现一段，避免跨块句子丢失
    check("硬切有重叠", long_chunks[0].text[-20:] in long_chunks[1].text[:120])

    check("空文件不产生片段", not any(c.rel_path == "empty.md" for c in chunks))
    check("坏编码文件被跳过", not any(c.rel_path == "broken.md" for c in chunks))
    check("非 md/txt 文件被忽略", not any(c.rel_path.endswith(".png") for c in chunks))


def test_no_result_and_tool_text(kb: Path):
    retriever = KnowledgeRetriever(kb)
    check("无关问题返回空", retriever.search("量子纠缠的退相干时间是多少") == [])

    # 工具层：替换检索器根目录，验证给 LLM 的文本形态
    import app.knowledge.retriever as retriever_module

    original = retriever_module.KNOWLEDGE_DIR
    retriever_module.KNOWLEDGE_DIR = str(kb)
    try:
        text = knowledge_tool.execute("会话记忆")
        check("工具返回带来源路径", "来源：notes/agent.md" in text, text[:120])
        check("工具返回带标题", "标题：" in text)
        check("工具提示需要引用来源", "注明来源路径" in text)

        empty_text = knowledge_tool.execute("量子纠缠的退相干时间")
        check("无结果时明确说没找到", "没有检索到" in empty_text and "不要" in empty_text, empty_text)

        retriever_module.KNOWLEDGE_DIR = str(Path(tempfile.mkdtemp()) / "not-exist")
        missing_text = knowledge_tool.execute("会话记忆")
        check("目录缺失给出配置提示", "不存在" in missing_text and "KNOWLEDGE_DIR" in missing_text, missing_text)

        retriever_module.KNOWLEDGE_DIR = str(kb)
        check("空 query 给出提示", "不能为空" in knowledge_tool.execute("  "))
    finally:
        retriever_module.KNOWLEDGE_DIR = original

    # 工具定义只允许 query，绝不能让模型指定路径（top_k 走代码默认值，不进 schema）
    params = knowledge_tool.KNOWLEDGE_DEFINITION["function"]["parameters"]["properties"]
    check("工具参数只有 query", set(params) == {"query"}, str(set(params)))


def test_file_update(kb: Path):
    retriever = KnowledgeRetriever(kb)
    check("更新前查不到新词", retriever.search("小熊猫") == [])

    target = kb / "notes" / "new.md"
    target.write_text("# 新增\n\n这条资料里有新加的关键词小熊猫。", encoding="utf-8")
    hits = retriever.search("小熊猫")
    check("新增文件下一次检索可见", bool(hits) and hits[0].chunk.rel_path == "notes/new.md")

    (kb / "notes" / "agent.md").write_text("# 改名\n\n会话记忆已经改成别的方案了。", encoding="utf-8")
    hits2 = retriever.search("会话记忆")
    check("修改文件下一次检索生效", "别的方案" in hits2[0].chunk.text, hits2[0].chunk.text)
    target.unlink()


def test_boundaries(kb: Path):
    # 目录不存在
    missing = KnowledgeRetriever(kb / "not-exist")
    check("缺失目录 available 为 False", missing.available is False)
    check("缺失目录检索返回空", missing.search("会话记忆") == [])
    check("缺失目录不抛异常", True)

    # 目录外的文件无论如何都不能被读到
    outside = kb.parent / "outside"
    outside.mkdir(exist_ok=True)
    (outside / "secret.md").write_text("# 机密\n\n只有目录外才有的词 XYZZY。", encoding="utf-8")
    retriever = KnowledgeRetriever(kb)
    check("目录外资料不被检索", retriever.search("XYZZY") == [])

    # 符号链接指到目录外：有权限时应该被挡掉；无权限建链接则跳过这项
    link = kb / "link.md"
    try:
        os.symlink(outside / "secret.md", link)
    except (OSError, NotImplementedError):
        check("跳过符号链接测试（无权限）", True)
    else:
        check("符号链接指向目录外被挡", retriever.search("XYZZY") == [])
        link.unlink()

    # ".." 这类路径参数根本进不了工具（工具只有 query）
    check("工具无 path 参数", "path" not in str(knowledge_tool.KNOWLEDGE_DEFINITION))


def test_skybot_integration(kb: Path):
    """接入 Skybot：模型发起检索 → 分发执行 → 结果回喂 → trace 可见。"""
    import app.knowledge.retriever as retriever_module
    from app.agents.skybot import Skybot

    original = retriever_module.KNOWLEDGE_DIR
    retriever_module.KNOWLEDGE_DIR = str(kb)
    try:
        calls: list[str] = []

        class _Fn:
            def __init__(self, name, arguments):
                self.name = name
                self.arguments = arguments

        class _ToolCall:
            def __init__(self, name, arguments, call_id):
                self.id = call_id
                self.function = _Fn(name, arguments)

        class _Msg:
            def __init__(self, content=None, tool_calls=None):
                self.content = content
                self.tool_calls = tool_calls

        # 第一轮：模型要求检索；第二轮：模型根据结果作答
        import app.agents.skybot as skybot_module

        def fake_chat_with_tools(messages, tools, **kwargs):
            if not calls:
                calls.append("tool")
                return _Msg(
                    tool_calls=[_ToolCall("local_search_knowledge", '{"query": "会话记忆"}', "call_1")]
                )
            calls.append("answer")
            # 断言工具结果确实被回喂进了 messages
            tool_contents = [m.get("content") for m in messages if isinstance(m, dict) and m.get("role") == "tool"]
            assert any("notes/agent.md" in (c or "") for c in tool_contents), "工具结果没有回喂给 LLM"
            return _Msg(content="会话记忆保存在 data/sessions 目录（来源：notes/agent.md）")

        original_provider = skybot_module.get_provider
        skybot_module.get_provider = install_provider(fake_chat_with_tools)
        try:
            skybot = Skybot()
            answer, trace = skybot.chat("skybot 的会话记忆存在哪？")
        finally:
            skybot_module.get_provider = original_provider

        check("工具列表里有知识检索", any(
            t["function"]["name"] == "local_search_knowledge" for t in skybot._load_tools()
        ))
        check("trace 记录工具调用", any(t.get("name") == "local_search_knowledge" and t["type"] == "tool_call" for t in trace), str(trace))
        check("trace 记录工具结果", any(t.get("name") == "local_search_knowledge" and t["type"] == "tool_result" for t in trace))
        check("trace 结果含来源路径", any("notes/agent.md" in (t.get("content") or "") for t in trace))
        check("回答引用了来源", "notes/agent.md" in answer)
        check("工具循环按预期走了两轮", calls == ["tool", "answer"], str(calls))
    finally:
        retriever_module.KNOWLEDGE_DIR = original


def main():
    tmp = Path(tempfile.mkdtemp(prefix="skybot-kb-"))
    try:
        kb = build_kb(tmp / "knowledge")
        test_chinese_and_english(kb)
        test_heading_split(kb)
        test_no_result_and_tool_text(kb)
        test_file_update(kb)
        test_boundaries(kb)
        test_skybot_integration(kb)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
