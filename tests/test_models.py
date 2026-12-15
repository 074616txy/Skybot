"""多模型切换验收脚本（纯标准库 + mock 客户端，不联网、不读真实密钥）

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_models.py

覆盖 docs/tasks.md 本阶段验收点：
    1. GET /models 只暴露 id / label / 默认 ID（不含地址和密钥）
    2. /chat 与 /chat/stream 都能按 model_id 选到对应上游模型
    3. 不传 model_id 时走默认档
    4. 非法 model_id 在生成前返回 400，不泄漏密钥
    5. 同一个工具回合里所有调用都走同一个模型
    6. 同一会话可以换模型继续
    7. 原有 /chat JSON 与 SSE 事件契约不变
"""

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app.core.config as config
import app.core.llm.registry as llm_registry
import app.core.models as models
from app.core.llm.registry import get_provider, reset_providers
from fastapi.testclient import TestClient

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


# ---------- 假客户端：记录每次请求用的上游模型，并返回可预测的回答 ----------

RECORDS: list[dict] = []


class _FakeCompletions:
    @staticmethod
    def _role_of(message):
        """真实工具循环里，assistant 那条消息是 SDK 返回的对象（SimpleNamespace），
        不是 dict —— 测试替身必须同时兼容两种形状，否则这里会 AttributeError。"""
        if isinstance(message, dict):
            return message.get("role")
        return getattr(message, "role", None)

    def create(self, *, model, messages, tools=None, stream=False):
        RECORDS.append({"model": model, "stream": stream})

        # 已经拿到过工具结果 → 给最终回答；否则（第一次）先要调计算器
        has_tool_result = any(self._role_of(m) == "tool" for m in messages)

        if stream:
            return self._stream(model, has_tool_result)
        if not has_tool_result:
            return SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=None,
                            tool_calls=[
                                SimpleNamespace(
                                    id="call_1",
                                    function=SimpleNamespace(
                                        name="local_calculate",
                                        arguments='{"expression": "7 * 8"}',
                                    ),
                                )
                            ],
                        )
                    )
                ]
            )
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=f"{model} 的最终回答", tool_calls=None))]
        )

    def _stream(self, model, has_tool_result):
        def gen():
            if not has_tool_result:
                # 分片工具调用：名字和参数都切开
                yield _chunk(delta_tool=SimpleNamespace(index=0, id="call_s", function=SimpleNamespace(name="local_calc", arguments='{"express')))
                yield _chunk(delta_tool=SimpleNamespace(index=0, id=None, function=SimpleNamespace(name="ulate", arguments='ion": "7 * 8"}')))
                return
            yield _chunk(text=f"{model}")
            yield _chunk(text=" 的流式回答")

        return gen()


def _chunk(text=None, delta_tool=None):
    delta = SimpleNamespace(content=text, tool_calls=[delta_tool] if delta_tool else None)
    return SimpleNamespace(choices=[SimpleNamespace(delta=delta, finish_reason=None)])


class _FakeClient:
    def __init__(self):
        self.chat = SimpleNamespace(completions=_FakeCompletions())


def install_mocks():
    """两套 mock 模型配置 + 假客户端 + 不联网的 MCP 工具列表。"""
    global RECORDS
    RECORDS = []
    config.LLM_MODELS = json.dumps(
        [
            {
                "id": "mock-a",
                "label": "Mock A",
                "model": "mock-a-upstream",
                "base_url": "https://mock-a.invalid/v1",
                "api_key": "sk-mock-aaa",
            },
            {
                "id": "mock-b",
                "label": "Mock B",
                "model": "mock-b-upstream",
                "base_url": "https://mock-b.invalid/v1",
                "api_key": "sk-mock-bbb",
            },
        ]
    )
    models.reset_registry()
    fake = _FakeClient()
    # 1D 起 Provider 从 registry 取客户端；替身也迁到这个注入点
    llm_registry.create_client = lambda profile: fake  # type: ignore[assignment]
    reset_providers()
    # 不联网：MCP 工具定义直接给空列表（否则 Skybot 首次 chat 会去连 AIHOT）
    import app.agents.skybot as skybot_module

    skybot_module.aihot_mcp.get_tools_definition = lambda: []


@pytest.fixture(autouse=True)
def mock_models(monkeypatch, tmp_path):
    from app import main
    import app.agents.skybot as skybot_module
    from app.memory.session_store import SessionStore

    monkeypatch.setattr(main, "sessions", main.SessionManager(store=SessionStore(tmp_path / "sessions")))
    monkeypatch.setattr(config, "LLM_MODELS", None)
    monkeypatch.setattr(llm_registry, "create_client", llm_registry.create_client)
    monkeypatch.setattr(skybot_module.aihot_mcp, "get_tools_definition", lambda: [])
    install_mocks()
    try:
        yield
    finally:
        reset_providers()
        models.reset_registry()


@pytest.fixture
def client():
    from app.main import app
    return TestClient(app)


def parse_sse(raw: str):
    events = []
    for frame in raw.split("\n\n"):
        if not frame.strip():
            continue
        name = None
        data = None
        for line in frame.split("\n"):
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data = json.loads(line[5:].strip())
        if name:
            events.append((name, data))
    return events


# ---------- 1. 模型列表 ----------


def test_models_endpoint(client):
    r = client.get("/models")
    check("GET /models 200", r.status_code == 200)
    data = r.json()
    ids = [m["id"] for m in data["models"]]
    check("默认档在最前", ids[0] == "default", str(ids))
    check("包含两个 mock 配置", {"mock-a", "mock-b"} <= set(ids), str(ids))
    check("default 字段正确", data["default"] == "default")
    check("只暴露 id、label 和 provider（不暴露密钥与地址）", set(data["models"][0]) == {"id", "label", "provider"}, str(data["models"][0]))
    expected_default_label = f"默认模型（{config.LLM_MODEL.strip()}）" if (config.LLM_MODEL or "").strip() else "默认模型"
    check("默认档显示实际模型名", data["models"][0]["label"] == expected_default_label, str(data["models"][0]))

    body = r.text
    check("不泄漏密钥", "sk-mock" not in body)
    check("不泄漏服务地址", "mock-a.invalid" not in body and "mock-b.invalid" not in body)


# ---------- 2. Provider / 能力 / 超时配置 ----------


def test_provider_config():
    """1A 验收：自动识别、旧构造兼容、继承、显式优先、无效降级。"""
    saved = (config.LLM_BASE_URL, config.LLM_MODELS, config.LLM_MODEL, config.LLM_API_KEY)
    try:
        # 默认档按 base_url 解析出的主机名识别
        for base_url, expected in (
            ("https://api.openai.com/v1", "openai"),
            ("https://api.deepseek.com/v1", "deepseek"),
            ("https://llm-relay.example.com/v1", "openai_compat"),
        ):
            config.LLM_BASE_URL = base_url
            config.LLM_MODELS = None
            models.reset_registry()
            profile = models.resolve(None)
            check(
                f"默认档自动识别 {expected}",
                profile.provider == expected,
                str(profile.provider),
            )

        # 旧五字段构造仍然可用，能力/超时自动补默认值
        legacy = models.ModelProfile(
            "legacy", "旧档", "m", "https://api.deepseek.com/v1", "k"
        )
        check(
            "旧五字段构造自动识别厂商",
            legacy.provider == "deepseek",
            str(legacy.provider),
        )
        check("旧构造补上能力默认值", legacy.capabilities.tool_calling is True)
        check(
            "旧构造补上超时默认值",
            legacy.connect_timeout > 0 and legacy.read_timeout > 0,
        )

        # 额外档省略 base_url → 继承默认地址，provider 跟着继承后的地址走
        config.LLM_BASE_URL = "https://api.deepseek.com/v1"
        config.LLM_MODELS = json.dumps([{"id": "inherit", "model": "m"}])
        models.reset_registry()
        inherited = models.resolve("inherit")
        check(
            "额外档继承地址后识别厂商",
            inherited.provider == "deepseek",
            str(inherited.provider),
        )

        # 显式 provider 优先于地址自动识别
        config.LLM_MODELS = json.dumps(
            [{"id": "explicit", "model": "m", "provider": "openai"}]
        )
        models.reset_registry()
        explicit = models.resolve("explicit")
        check(
            "显式 provider 优先",
            explicit.provider == "openai",
            str(explicit.provider),
        )

        # 无效 provider 只降级为自动识别，不丢整条配置
        config.LLM_MODELS = json.dumps(
            [{"id": "bad-provider", "model": "m", "provider": "no-such-provider"}]
        )
        models.reset_registry()
        degraded = models.resolve("bad-provider")
        check(
            "无效 provider 降级为自动识别",
            degraded.provider == "deepseek",
            str(degraded.provider),
        )

        # 工厂按档案返回对应适配器，并复用实例
        provider = get_provider(degraded)
        check(
            "按档案拿到对应 Provider",
            provider.provider_name == "deepseek",
            provider.provider_name,
        )
        check("同档案复用 Provider 实例", get_provider(degraded) is provider)
    finally:
        config.LLM_BASE_URL, config.LLM_MODELS, config.LLM_MODEL, config.LLM_API_KEY = saved
        models.reset_registry()
        reset_providers()


# ---------- 3. reasoning_content 不泄漏 ----------


def test_reasoning_content_clean():
    """1B 验收：reasoning_content 单独存放，不混进正文和历史消息。"""
    import app.agents.skybot as skybot_module
    from app.agents.skybot import Skybot
    from app.core.llm.types import LLMRequest, LLMResponse
    from app.memory.session_memory import SessionMemory

    # 1) Provider 边界：SDK 消息里的 reasoning_content 不并入 content
    class _ReasoningCompletions:
        def create(self, **kwargs):
            message = SimpleNamespace(
                content="干净正文",
                reasoning_content="内部推理：先列式子",
                tool_calls=None,
            )
            return SimpleNamespace(
                choices=[SimpleNamespace(message=message, finish_reason="stop")]
            )

    class _ReasoningClient:
        chat = SimpleNamespace(completions=_ReasoningCompletions())

    saved_create_client = llm_registry.create_client
    llm_registry.create_client = lambda profile: _ReasoningClient()
    reset_providers()
    try:
        profile = models.resolve("mock-a")
        response = get_provider(profile).generate(LLMRequest(messages=[]), profile)
    finally:
        llm_registry.create_client = saved_create_client
        reset_providers()

    check("正文只含 content", response.content == "干净正文", response.content)
    check(
        "思考内容单独存放",
        response.reasoning_content == "内部推理：先列式子",
        str(response.reasoning_content),
    )

    # 2) Agent 边界：历史消息和下一次请求都不带 reasoning_content
    class _ReasoningProvider:
        def __init__(self):
            self.requests = []

        def generate(self, request, profile):
            self.requests.append(request)
            return LLMResponse(content="干净答案", reasoning_content="内部推理：别写进历史")

    provider = _ReasoningProvider()
    original_provider = skybot_module.get_provider
    skybot_module.get_provider = lambda profile: provider
    try:
        skybot = Skybot(memory=SessionMemory(max_rounds=5))
        skybot._tools = []
        skybot._mcp_available = False
        answer, _ = skybot.chat("问题一")
        skybot.chat("问题二")
    finally:
        skybot_module.get_provider = original_provider

    check("答案不含思考", answer == "干净答案" and "内部推理" not in answer, answer)
    history = json.dumps(skybot.memory.get_messages(), ensure_ascii=False)
    check("历史不含思考", "内部推理" not in history, history)
    check(
        "第二次请求消息不含思考",
        all(
            "内部推理" not in json.dumps(r.messages, ensure_ascii=False)
            for r in provider.requests
        ),
    )


# ---------- 4. 非流式选模型 ----------


def test_chat_model_selection(client):
    RECORDS.clear()
    r = client.post("/chat", json={"question": "算一下", "session_id": "models-a", "model_id": "mock-a"})
    check("选 mock-a 请求成功", r.status_code == 200, r.text)
    check("走的是 mock-a 的上游模型", RECORDS and RECORDS[0]["model"] == "mock-a-upstream", str(RECORDS))
    check("回答来自该模型", r.json()["answer"] == "mock-a-upstream 的最终回答")
    check("工具轨迹仍完整", [t["type"] for t in r.json()["trace"]] == ["tool_call", "tool_result"], str(r.json()["trace"]))
    check("工具结果正确", r.json()["trace"][1]["content"] == "56")
    check("两次调用都用 mock-a（工具回合不换模型）", [x["model"] for x in RECORDS] == ["mock-a-upstream", "mock-a-upstream"], str(RECORDS))


def test_chat_default_model(client):
    RECORDS.clear()
    r = client.post("/chat", json={"question": "算一下", "session_id": "models-default"})
    check("不传 model_id 成功", r.status_code == 200)
    check("走默认档的上游模型", RECORDS[0]["model"] == (config.LLM_MODEL or ""), str(RECORDS[0]))


def test_chat_invalid_model(client):
    RECORDS.clear()
    r = client.post("/chat", json={"question": "算一下", "session_id": "models-bad", "model_id": "nope"})
    check("非法 model_id 返回 400", r.status_code == 400, str(r.status_code))
    check("错误信息说清原因", "未知的模型" in r.text, r.text[:160])
    check("生成前就失败（没有调用模型）", RECORDS == [], str(RECORDS))
    check("错误里没有密钥", "sk-mock" not in r.text)


# ---------- 5. 换模型继续同一会话 ----------


def test_switch_model_same_session(client):
    RECORDS.clear()
    first = client.post("/chat", json={"question": "先说 A", "session_id": "models-switch", "model_id": "mock-a"})
    second = client.post("/chat", json={"question": "再换 B", "session_id": "models-switch", "model_id": "mock-b"})
    check("同会话换模型都成功", first.status_code == 200 and second.status_code == 200)
    models_used = [x["model"] for x in RECORDS if x["model"].startswith("mock-")]
    # 第一次请求两轮都是 A，第二次请求两轮都是 B
    check("两次分别走 A 和 B", models_used == ["mock-a-upstream", "mock-a-upstream", "mock-b-upstream", "mock-b-upstream"], str(models_used))
    check("换模型后回答来自 B", second.json()["answer"] == "mock-b-upstream 的最终回答")


# ---------- 6. 流式选模型 ----------


def test_stream_model_selection(client):
    RECORDS.clear()
    r = client.post("/chat/stream", json={"question": "算一下", "session_id": "models-stream", "model_id": "mock-b"})
    check("/chat/stream 200", r.status_code == 200)
    check("是事件流", r.headers.get("content-type", "").startswith("text/event-stream"))
    events = parse_sse(r.content.decode("utf-8"))
    names = [e[0] for e in events]
    check("事件类型契约不变", {"delta", "trace", "done"} <= set(names), str(names))
    check("工具轨迹也在流里", any(n == "trace" for n in names))
    deltas = "".join(e[1]["text"] for e in events if e[0] == "delta")
    done = [e[1] for e in events if e[0] == "done"][-1]
    check("文字来自 mock-b", deltas == "mock-b-upstream 的流式回答", deltas)
    check("done.answer 与增量一致", done["answer"] == deltas)
    check("流式工具回合也用 mock-b", [x["model"] for x in RECORDS] == ["mock-b-upstream", "mock-b-upstream"], str(RECORDS))


def test_stream_invalid_model(client):
    RECORDS.clear()
    r = client.post("/chat/stream", json={"question": "算一下", "session_id": "models-stream-bad", "model_id": "nope"})
    check("流式非法 model_id 返回 400", r.status_code == 400, str(r.status_code))
    check("流式错误也是 JSON 说明", "未知的模型" in r.text)
    check("流式非法时没有开始生成", RECORDS == [])


# ---------- 7. 前端接线 ----------


def test_frontend_wiring(client):
    html = client.get("/ui").text
    web_src = Path(__file__).resolve().parents[1] / "app" / "web" / "src"
    api_ts = (web_src / "api" / "skybotApi.ts").read_text(encoding="utf-8")
    store_ts = (web_src / "stores" / "chatStreamStore.ts").read_text(encoding="utf-8")
    check("页面挂载 React 根节点", '<div id="root"></div>' in html)
    check("前端从 /models 取列表", "fetch('/models')" in api_ts)
    check("前端向 /chat/stream 发起流式请求", "fetch('/chat/stream'" in api_ts)
    check("请求带上 model_id", "model_id: selectedModel" in store_ts)
    check("默认模型未选择时传 null 走服务端默认档", "selectedModel: null" in store_ts)
    check("拉取模型列表失败有错误态兜底", "modelsError: true" in store_ts)


def main():
    install_mocks()
    from app.main import app, sessions

    client = TestClient(app)
    try:
        test_models_endpoint(client)
        test_provider_config()
        test_reasoning_content_clean()
        test_chat_model_selection(client)
        test_chat_default_model(client)
        test_chat_invalid_model(client)
        test_switch_model_same_session(client)
        test_stream_model_selection(client)
        test_stream_invalid_model(client)
        test_frontend_wiring(client)
    finally:
        for sid in ("models-a", "models-default", "models-bad", "models-switch", "models-stream", "models-stream-bad"):
            sessions.delete_session(sid)

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
