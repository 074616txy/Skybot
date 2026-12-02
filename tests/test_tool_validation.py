"""阶段三 · 本地工具参数校验与失败兜底 验收脚本（纯标准库，不依赖 pytest）

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_tool_validation.py

覆盖 docs/tasks.md 当前阶段的验收点：
    1. 合法参数照常执行（计算器、知识检索）
    2. 缺失字段 / 错误类型 / 多余字段在执行前被拒绝
    3. 工具执行异常被兜住，回成 LLM 能读的错误结果
    4. Trace 能区分成功（tool_result）与失败（error）
    5. 无效参数或工具异常不会让 /chat 返回 500
全程用 mock 替换 LLM 与 MCP，不产生网络请求，也不消耗 token。
"""

import json
import logging
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app.agents.skybot as skybot_module
from app.knowledge.loader import KnowledgeLoader
from app.tools import calculator as calculator_tool
from app.tools import knowledge as knowledge_tool
from app.tools.validation import run_with_validation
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


def expect_invalid(model, payload: dict, keyword: str, label: str):
    """模型必须拒绝 payload，且报错信息里能看出是什么毛病。"""
    try:
        model.model_validate(payload)
    except Exception as e:
        check(label, keyword in str(e), str(e)[:200])
    else:
        raise AssertionError(f"[FAIL] {label}：非法参数竟然通过了校验 {payload}")


# ---------- 1. 参数模型本身的校验 ----------


def test_argument_models():
    calc = calculator_tool.CalculateArgs
    check("计算器合法参数", calc.model_validate({"expression": "7 * 8"}).expression == "7 * 8")
    expect_invalid(calc, {}, "expression", "计算器拒绝缺失字段")
    expect_invalid(calc, {"expression": 123}, "string", "计算器拒绝错误类型（数字）")
    expect_invalid(calc, {"expression": None}, "string", "计算器拒绝 null")
    expect_invalid(calc, {"expression": ""}, "at least 1", "计算器拒绝空表达式")
    expect_invalid(calc, {"expression": "1+1", "path": "x"}, "extra", "计算器拒绝多余字段")

    kb = knowledge_tool.KnowledgeArgs
    parsed = kb.model_validate({"query": "会话记忆"})
    check("知识检索默认 top_k", parsed.top_k == knowledge_tool.DEFAULT_TOP_K, str(parsed.top_k))
    check("知识检索合法 top_k", kb.model_validate({"query": "x", "top_k": 2}).top_k == 2)
    expect_invalid(kb, {}, "query", "知识检索拒绝缺失 query")
    expect_invalid(kb, {"query": 42}, "string", "知识检索拒绝错误类型（query 数字）")
    expect_invalid(kb, {"query": "x", "top_k": "abc"}, "int", "知识检索拒绝 top_k 非整数")
    expect_invalid(kb, {"query": "x", "top_k": 99}, "less than or equal to 10", "知识检索拒绝 top_k 越界")
    # 这条最关键：模型想借多余字段指定路径，必须在校验层被拒绝
    expect_invalid(kb, {"query": "x", "path": "../../app/main.py"}, "extra", "知识检索拒绝 path 字段")
    expect_invalid(kb, {"query": "x", "dir": "C:/"}, "extra", "知识检索拒绝 dir 字段")


# ---------- 2. 校验包装层：失败也要给出可读文本 ----------


def test_run_with_validation(tmp: Path):
    tool = "local_fake"

    ok = run_with_validation(
        tool_name=tool,
        model=calculator_tool.CalculateArgs,
        handler=lambda expression: f"算了 {expression}",
        raw_args={"expression": "1+1"},
    )
    check("包装层成功返回 ok=True", ok.ok is True and "算了" in ok.content)

    missing = run_with_validation(
        tool_name=tool,
        model=calculator_tool.CalculateArgs,
        handler=calculator_tool.execute,
        raw_args={},
    )
    check("包装层缺失字段 ok=False", missing.ok is False)
    check("包装层给出中文原因", "缺少必填字段" in missing.content, missing.content)
    check("包装层列出允许参数", "expression" in missing.content and "允许的参数" in missing.content)

    extra = run_with_validation(
        tool_name=tool,
        model=knowledge_tool.KnowledgeArgs,
        handler=knowledge_tool.execute,
        raw_args={"query": "x", "path": "a"},
    )
    check("包装层拒绝多余字段", extra.ok is False and "多余字段" in extra.content, extra.content)

    wrong_type = run_with_validation(
        tool_name=tool,
        model=calculator_tool.CalculateArgs,
        handler=calculator_tool.execute,
        raw_args={"expression": ["1", "2"]},
    )
    check("包装层报类型错误", wrong_type.ok is False and "类型不对" in wrong_type.content, wrong_type.content)

    not_object = run_with_validation(
        tool_name=tool,
        model=calculator_tool.CalculateArgs,
        handler=calculator_tool.execute,
        raw_args=["expression"],  # type: ignore[arg-type]
    )
    check("参数不是对象也被拒", not_object.ok is False and "JSON 对象" in not_object.content)

    LOG_RECORDS.clear()

    def boom(**kwargs):
        raise ZeroDivisionError("division by zero")

    crashed = run_with_validation(
        tool_name=tool,
        model=calculator_tool.CalculateArgs,
        handler=boom,
        raw_args={"expression": "1/0"},
    )
    check("工具抛异常被兜住", crashed.ok is False and "工具执行失败" in crashed.content, crashed.content)
    check("工具抛异常记录 warning", any("执行失败" in m for m in LOG_RECORDS))


# ---------- 3. Skybot 工具循环：trace 与回喂 ----------


class _Fn:
    def __init__(self, name, arguments):
        self.name = name
        self.arguments = arguments


class _ToolCall:
    def __init__(self, name, arguments, call_id="call_1"):
        self.id = call_id
        self.function = _Fn(name, arguments)


class _Msg:
    def __init__(self, content=None, tool_calls=None):
        self.content = content
        self.tool_calls = tool_calls


def run_skybot_script(script, kb_dir=None):
    """用脚本化的假 LLM 跑一轮 chat，返回 (answer, trace, 每轮快照)。"""
    captured: list[list[dict]] = []

    def fake_chat_with_tools(messages, tools, **kwargs):
        # 每次调用都留一份 messages 快照，便于断言"错误说明确实回喂给了模型"
        captured.append([m for m in messages if isinstance(m, dict)])
        if not script:
            return _Msg(content="兜底回答")
        return script.pop(0)

    original_provider = skybot_module.get_provider
    original_tools = skybot_module.aihot_mcp.get_tools_definition
    original_dir = None
    try:
        # 非流式调用已迁到 Provider：替身也同步迁到 get_provider 注入点
        skybot_module.get_provider = install_provider(fake_chat_with_tools)
        # 不联网：MCP 工具定义直接给空列表
        skybot_module.aihot_mcp.get_tools_definition = lambda: []
        if kb_dir is not None:
            import app.knowledge.retriever as retriever_module
            original_dir = retriever_module.KNOWLEDGE_DIR
            retriever_module.KNOWLEDGE_DIR = str(kb_dir)

        skybot = skybot_module.Skybot()
        answer, trace = skybot.chat("测试问题")
        return answer, trace, captured
    finally:
        skybot_module.get_provider = original_provider
        skybot_module.aihot_mcp.get_tools_definition = original_tools
        if original_dir is not None:
            import app.knowledge.retriever as retriever_module
            retriever_module.KNOWLEDGE_DIR = original_dir


def test_skybot_valid_call():
    answer, trace, _ = run_skybot_script([
        _Msg(tool_calls=[_ToolCall("local_calculate", json.dumps({"expression": "7 * 8"}))]),
        _Msg(content="7 × 8 = 56"),
    ])
    types = [t["type"] for t in trace]
    check("正常调用 trace 为 tool_call + tool_result", types == ["tool_call", "tool_result"], str(types))
    check("正常调用结果正确", trace[1]["content"] == "56", str(trace[1]))
    check("正常调用没有 error", all(t["type"] != "error" for t in trace))
    check("正常调用回答返回", answer == "7 × 8 = 56")


def test_skybot_invalid_args_do_not_raise():
    # 缺字段：模型忘了给 expression
    answer, trace, _ = run_skybot_script([
        _Msg(tool_calls=[_ToolCall("local_calculate", "{}")]),
        _Msg(content="抱歉，我重新算一下"),
    ])
    types = [t["type"] for t in trace]
    check("缺字段 trace 记 error", types == ["tool_call", "error"], str(types))
    check("缺字段 error 带工具名", trace[1]["name"] == "local_calculate")
    check("缺字段 error 说明原因", "参数校验失败" in trace[1]["message"] and "expression" in trace[1]["message"])
    check("缺字段后回答仍返回", answer == "抱歉，我重新算一下")

    # 错误类型
    _, trace_bad_type, _ = run_skybot_script([
        _Msg(tool_calls=[_ToolCall("local_calculate", json.dumps({"expression": 42}))]),
        _Msg(content="收到"),
    ])
    check(
        "错误类型 trace 记 error",
        trace_bad_type[1]["type"] == "error" and "类型不对" in trace_bad_type[1]["message"],
        str(trace_bad_type[1]),
    )

    # 多余字段（知识检索想指定路径）
    kb = Path(tempfile.mkdtemp(prefix="kb-tool-"))
    try:
        (kb / "a.md").write_text("# 笔记\n\n会话记忆存在 data/sessions。", encoding="utf-8")
        _, trace_extra, _ = run_skybot_script(
            [
                _Msg(tool_calls=[_ToolCall("local_search_knowledge", json.dumps({"query": "会话记忆", "path": "../../app/main.py"}))]),
                _Msg(content="好的"),
            ],
            kb_dir=kb,
        )
    finally:
        shutil.rmtree(kb, ignore_errors=True)
    check(
        "多余字段 trace 记 error",
        trace_extra[1]["type"] == "error" and "多余字段" in trace_extra[1]["message"],
        str(trace_extra[1]),
    )
    check("多余字段没有被执行", all(t["type"] != "tool_result" for t in trace_extra))


def test_skybot_tool_exception():
    original = calculator_tool.execute
    calculator_tool.execute = lambda expression: (_ for _ in ()).throw(RuntimeError("booom"))
    try:
        answer, trace, _ = run_skybot_script([
            _Msg(tool_calls=[_ToolCall("local_calculate", json.dumps({"expression": "1+1"}))]),
            _Msg(content="工具挂了，我先直接回答"),
        ])
    finally:
        calculator_tool.execute = original

    check("工具异常 trace 记 error", trace[1]["type"] == "error", str(trace))
    check("工具异常说明是执行失败", "工具执行失败" in trace[1]["message"])
    check("工具异常后对话继续", answer == "工具挂了，我先直接回答")


def test_skybot_unknown_and_mcp():
    _, trace_unknown, _ = run_skybot_script([
        _Msg(tool_calls=[_ToolCall("local_nope", "{}")]),
        _Msg(content="换个方式回答"),
    ])
    check("未知工具记 error", trace_unknown[1]["type"] == "error")
    check("未知工具结果可读", "未注册的内部工具" in trace_unknown[1]["message"])

    # 外部 MCP：未加载 → 明确提示且不抛
    skybot = skybot_module.Skybot()
    skybot._tools = []
    skybot._mcp_available = False
    outcome_unavailable = skybot._execute_tool("aihot_get_latest", {})
    check("MCP 不可用返回 ok=False", outcome_unavailable.ok is False)
    check("MCP 不可用说明清楚", "当前不可用" in outcome_unavailable.content, outcome_unavailable.content)

    # 外部 MCP：调用抛异常 → 兜住并转成可读错误
    original_call = skybot_module.aihot_mcp.call_tool

    def boom(name, args):
        raise TimeoutError("mcp timeout")

    skybot_module.aihot_mcp.call_tool = boom
    try:
        skybot._mcp_available = True
        outcome_failed = skybot._execute_tool("aihot_get_latest", {})
    finally:
        skybot_module.aihot_mcp.call_tool = original_call
    check("MCP 抛异常被兜住", outcome_failed.ok is False)
    check("MCP 异常说明清楚", "调用失败" in outcome_failed.content, outcome_failed.content)


def test_skybot_error_message_reaches_model():
    """失败结果必须回喂给模型，否则模型不知道自己错了。"""
    captured_messages: list[list[dict]] = []

    def fake_chat_with_tools(messages, tools, **kwargs):
        captured_messages.append([m for m in messages if isinstance(m, dict)])
        if len(captured_messages) == 1:
            return _Msg(tool_calls=[_ToolCall("local_calculate", "{}")])
        return _Msg(content="我改用正确参数了")

    original_provider = skybot_module.get_provider
    original_tools = skybot_module.aihot_mcp.get_tools_definition
    try:
        skybot_module.get_provider = install_provider(fake_chat_with_tools)
        skybot_module.aihot_mcp.get_tools_definition = lambda: []
        skybot_module.Skybot().chat("算一下")
    finally:
        skybot_module.get_provider = original_provider
        skybot_module.aihot_mcp.get_tools_definition = original_tools

    second_round = captured_messages[1]
    tool_messages = [m for m in second_round if m.get("role") == "tool"]
    check("错误结果回喂给模型", bool(tool_messages), str(second_round[-3:]))
    check(
        "回喂内容是参数校验说明",
        "参数校验失败" in tool_messages[0]["content"],
        tool_messages[0]["content"][:120],
    )


# ---------- 4. 接口层：坏参数也不 500 ----------


def test_chat_endpoint_survives_bad_tool_args():
    from app.main import app

    responses = [
        _Msg(tool_calls=[_ToolCall("local_calculate", json.dumps({"expression": 999}))]),
        _Msg(content="我刚参数传错了，这里是回答"),
    ]

    def fake_chat_with_tools(messages, tools, **kwargs):
        return responses.pop(0) if responses else _Msg(content="结束")

    from fastapi.testclient import TestClient

    original_provider = skybot_module.get_provider
    original_tools = skybot_module.aihot_mcp.get_tools_definition
    try:
        skybot_module.get_provider = install_provider(fake_chat_with_tools)
        skybot_module.aihot_mcp.get_tools_definition = lambda: []
        client = TestClient(app)
        r = client.post("/chat", json={"question": "算一下", "session_id": "tool-validation"})
    finally:
        skybot_module.get_provider = original_provider
        skybot_module.aihot_mcp.get_tools_definition = original_tools

    check("/chat 坏参数仍 200", r.status_code == 200, r.text)
    payload = r.json()
    check("/chat 回答正常返回", payload["answer"] == "我刚参数传错了，这里是回答")
    check("/chat trace 记录 error", any(t["type"] == "error" for t in payload["trace"]), str(payload["trace"]))
    # 清理接口测试写下的会话文件（走默认 data/sessions）
    from app.main import sessions
    sessions.delete_session("tool-validation")


def main():
    tmp = Path(tempfile.mkdtemp(prefix="skybot-tool-"))
    try:
        test_argument_models()
        test_run_with_validation(tmp)
        test_skybot_valid_call()
        test_skybot_invalid_args_do_not_raise()
        test_skybot_tool_exception()
        test_skybot_unknown_and_mcp()
        test_skybot_error_message_reaches_model()
        test_chat_endpoint_survives_bad_tool_args()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
