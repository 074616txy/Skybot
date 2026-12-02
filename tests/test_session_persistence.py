"""会话记忆持久化 · 验收脚本（纯标准库，不依赖 pytest）

运行方式（在项目根目录）：
    .venv\\Scripts\\python.exe tests\\test_session_persistence.py

覆盖任务清单第一阶段的验收点：
    1. 重启后恢复（新进程里能读到旧历史）
    2. 不同 session_id 隔离
    3. 文件缺失 → 按新会话处理
    4. JSON 损坏 / 读写失败 → 降级为空记忆或静默失败，接口不挂
    5. 原子写入：并发写不留半截 JSON、不留临时文件
    6. session_id 不能逃出存储目录
    7. /chat 在存储故障下仍返回成功
"""

import json
import logging
import shutil
import sys
import tempfile
import threading
from pathlib import Path

# 允许直接 `python tests/test_session_persistence.py` 时找到 app 包
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.memory.session_memory import SessionMemory
from app.memory.session_store import SessionStore
from tests._llm_doubles import install_provider

# 把 warning 收集起来，断言"降级时确实留了日志"
LOG_RECORDS: list[str] = []


class _Collect(logging.Handler):
    def emit(self, record):
        LOG_RECORDS.append(record.getMessage())


logging.getLogger().addHandler(_Collect())
logging.getLogger().setLevel(logging.INFO)

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


def test_isolation_and_restart(tmp: Path):
    """一个存储目录 = 一个"磁盘"；重建 store/memory 就等于服务重启。"""
    base = tmp / "sessions"
    store = SessionStore(base)

    # 会话 A 记一句话
    mem_a = SessionMemory(max_rounds=5, on_change=lambda msgs: store.save("alice", msgs))
    mem_a.add_user("我叫小明，记住这个名字。")
    mem_a.add_assistant("好的，小明。")

    # 会话 B 说另一句话（隔离验证）
    mem_b = SessionMemory(max_rounds=5, on_change=lambda msgs: store.save("bob", msgs))
    mem_b.add_user("我叫小红。")
    mem_b.add_assistant("收到。")

    # 模拟重启：全新的 store 和 memory，只靠磁盘恢复
    store2 = SessionStore(base)
    restored_a = SessionMemory(max_rounds=5, initial_messages=store2.load("alice"))
    restored_b = SessionMemory(max_rounds=5, initial_messages=store2.load("bob"))

    check("重启后恢复 A 的历史", restored_a.get_messages() == mem_a.get_messages(),
          f"got={restored_a.get_messages()}")
    check("重启后恢复 B 的历史", restored_b.get_messages() == mem_b.get_messages())
    check("A/B 不串台", "小红" not in json.dumps(restored_a.get_messages(), ensure_ascii=False))

    # 缺失文件 = 新会话
    missing = store2.load("carol")
    check("文件缺失返回空历史", missing == [])
    check("文件缺失不报警", not any("carol" in m for m in LOG_RECORDS))


def test_corrupt_file(tmp: Path):
    base = tmp / "corrupt"
    store = SessionStore(base)
    base.mkdir(parents=True, exist_ok=True)
    (base / "broken.json").write_text('{"messages": [{"role": "user", ', encoding="utf-8")

    LOG_RECORDS.clear()
    got = store.load("broken")
    check("损坏 JSON 降级为空记忆", got == [])
    check("损坏 JSON 记录 warning", any("broken" in m for m in LOG_RECORDS))

    # 结构不对（messages 不是 list）也要降级
    (base / "weird.json").write_text('{"messages": "not-a-list"}', encoding="utf-8")
    check("结构错误降级为空记忆", store.load("weird") == [])

    # 非法条目被丢弃，合法条目保留
    (base / "mixed.json").write_text(
        json.dumps({"messages": [
            {"role": "user", "content": "正常"},
            {"role": "system", "content": "不该被持久化的角色"},
            {"role": "user", "content": 123},
            "不是字典",
        ]}, ensure_ascii=False),
        encoding="utf-8",
    )
    check("非法消息被过滤", store.load("mixed") == [{"role": "user", "content": "正常"}])


def test_path_escape(tmp: Path):
    store = SessionStore(tmp / "escape")
    bad_ids = ["../evil", "..", ".", "a/b", "a\\b", "", "x" * 65, "中文会话"]
    for sid in bad_ids:
        try:
            store.save(sid, [{"role": "user", "content": "x"}])
        except Exception as e:  # 存储层应把非法 ID 吞成 False，绝不能把异常抛给 /chat
            raise AssertionError(f"非法 session_id {sid!r} 不应抛异常：{e}")
    check("非法 session_id 读取返回空", store.load("../evil") == [])
    check("非法 session_id 没有写出存储目录", not (tmp / "evil.json").exists())

    # 合法 ID 正常写入
    check("合法 ID 可写", store.save("user-alice_01", [{"role": "user", "content": "hi"}]))
    check("合法 ID 文件落在存储目录", (tmp / "escape" / "user-alice_01.json").exists())


def test_write_failure(tmp: Path):
    # 把 base_dir 指到一个"文件"上，mkdir 必然失败 → 模拟磁盘不可写
    blocker = tmp / "not-a-dir"
    blocker.write_text("x", encoding="utf-8")
    store = SessionStore(blocker)

    LOG_RECORDS.clear()
    ok = store.save("alice", [{"role": "user", "content": "hi"}])
    check("写入失败返回 False 不抛异常", ok is False)
    check("写入失败记录 warning", any("保存会话" in m for m in LOG_RECORDS))

    # 存储挂了，内存记忆照样工作（/chat 还能继续记）
    mem = SessionMemory(max_rounds=5, on_change=lambda msgs: store.save("alice", msgs))
    mem.add_user("我叫小明")
    mem.add_assistant("记住了")
    check("写入失败时内存记忆照常更新", len(mem.get_messages()) == 2)


def test_atomic_concurrent_write(tmp: Path):
    base = tmp / "concurrent"
    store = SessionStore(base)
    payload = [{"role": "user", "content": "内容" * 2000}]  # 够大，更容易暴露半截写入

    errors: list[str] = []

    def writer(n: int):
        for i in range(15):
            if not store.save(f"s{n % 4}", payload + [{"role": "assistant", "content": str(i)}]):
                errors.append(f"writer {n} 写入失败")

    read_errors: list[str] = []

    def reader(n: int):
        # 读和写同时发生：要么读到旧内容、要么读到新内容，绝不能读到半截 JSON
        for _ in range(30):
            msgs = store.load(f"s{n % 4}")
            if not isinstance(msgs, list):
                read_errors.append("load 返回非列表")

    threads = [threading.Thread(target=writer, args=(n,)) for n in range(8)]
    threads += [threading.Thread(target=reader, args=(n,)) for n in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    check("并发写入无失败", not errors, str(errors))
    check("并发读取无异常", not read_errors, str(read_errors))
    files = list(base.glob("*.json"))
    check("并发写后文件数正确", len(files) == 4, f"{[f.name for f in files]}")
    for f in files:
        json.loads(f.read_text(encoding="utf-8"))  # 任何半截 JSON 都会在这里抛异常
    check("并发写后没有半截 JSON", True)
    leftovers = [p.name for p in base.iterdir() if p.name.endswith(".tmp")]
    check("临时文件已清理", leftovers == [], str(leftovers))


def test_lru_eviction_restore(tmp: Path):
    """LRU 淘汰内存实例后，磁盘文件保留，重新访问应能恢复历史。"""
    from app.core.session_manager import SessionManager

    base = tmp / "lru"
    mgr = SessionManager(max_sessions=1, store=SessionStore(base))

    a = mgr.get_session("a")
    a.memory.add_user("A 的秘密")
    a.memory.add_assistant("记下了")

    mgr.get_session("b")  # 上限 1 → A 被淘汰出内存
    check("LRU 淘汰后内存里没有 A", "a" not in mgr._sessions)
    check("LRU 淘汰后磁盘文件仍在", (base / "a.json").exists())

    a2 = mgr.get_session("a")  # 重新访问 → 从磁盘恢复
    check("重新访问恢复 A 的历史", a2.memory.get_messages()[0]["content"] == "A 的秘密")


def test_chat_survives_storage_failure(tmp: Path):
    """接口层验收：存储不可写时 /chat 仍返回 200，且内存记忆照常累加。"""
    from fastapi.testclient import TestClient
    import app.agents.skybot as skybot_module

    # 用假的 LLM 替换真实调用，避免测试依赖网络和 API Key
    class FakeMessage:
        content = "我是假 LLM 的回答"
        tool_calls = None

    original_provider = skybot_module.get_provider
    skybot_module.get_provider = install_provider(
        lambda messages, tools, **kwargs: FakeMessage()
    )
    try:
        import app.main as main_module

        blocker = tmp / "blocked-dir"
        blocker.write_text("x", encoding="utf-8")
        main_module.sessions = main_module.SessionManager(
            max_sessions=10, store=SessionStore(blocker)
        )
        client = TestClient(main_module.app)

        LOG_RECORDS.clear()
        r = client.post("/chat", json={"question": "你好", "session_id": "s1"})
        check("存储故障时 /chat 仍 200", r.status_code == 200, r.text)
        check("存储故障时返回正常回答", r.json()["answer"] == "我是假 LLM 的回答")
        check("存储故障时留下 warning", any("保存会话" in m for m in LOG_RECORDS))

        # 同进程内第二轮应能看到第一轮的记忆（内存仍在）
        r2 = client.post("/chat", json={"question": "我刚才说了什么", "session_id": "s1"})
        check("存储故障不影响同进程多轮", r2.status_code == 200)

        # 正常工作路径：换回可写目录，两个 session 互不串台
        main_module.sessions = main_module.SessionManager(
            max_sessions=10, store=SessionStore(tmp / "ok")
        )
        client.post("/chat", json={"question": "我叫小明", "session_id": "u1"})
        client.post("/chat", json={"question": "我叫小红", "session_id": "u2"})
        saved_u1 = (tmp / "ok" / "u1.json").read_text(encoding="utf-8")
        check("正常写入落盘", "我叫小明" in saved_u1)
        check("会话之间文件隔离", "我叫小红" not in saved_u1)
    finally:
        skybot_module.get_provider = original_provider


def main():
    tmp = Path(tempfile.mkdtemp(prefix="skybot-mem-"))
    try:
        test_isolation_and_restart(tmp)
        test_corrupt_file(tmp)
        test_path_escape(tmp)
        test_write_failure(tmp)
        test_atomic_concurrent_write(tmp)
        test_lru_eviction_restore(tmp)
        test_chat_survives_storage_failure(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
