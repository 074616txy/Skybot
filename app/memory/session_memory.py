# 会话记忆模块
# 作用：让 Skybot 记住对话上下文，能连续对话。
#
# 原理：LLM 本身无状态，它只看到这一次发给它的 Prompt。
#       "记忆"就是把之前若干轮的对话历史存起来，下次提问前拼进 Prompt 再发给 LLM。
#
# 当前实现：短期会话记忆，只保留最近 max_rounds 轮。
#   内存里仍是这份 messages 列表（快），每次变化后通过 on_change 回调交给 SessionStore
#   落盘（慢 IO 不写进本类）。这样"记什么、留几轮"的逻辑和"怎么存文件"的职责分开。
#
#   为什么要 on_change 回调，而不是在本类里直接 import SessionStore？
#     因为记忆逻辑不该知道存储介质是 JSON、数据库还是别的。
#     本类只管"变了，通知一声"，存哪儿由外部（SessionManager）决定。

class SessionMemory:
    def __init__(self, max_rounds: int = 5, initial_messages: list | None = None, on_change=None):
        # 最多记住多少轮对话
        self.max_rounds = max_rounds
        # 变化通知回调：签名 on_change(messages: list[dict])，可为 None（纯内存模式）
        self._on_change = on_change
        # 消息列表，每条是 {"role": "user"|"assistant", "content": str}
        # initial_messages 用于从磁盘恢复历史；没有就是空记忆（新会话）
        self.messages = list(initial_messages or [])
        # 恢复出来的历史可能超过当前 max_rounds（比如配置从 10 调到 5），
        # 这里按同一套规则先裁一次，保证内存里的份量始终受控。
        self._trim()

    def add_user(
        self,
        content: str,
        *,
        is_steer: bool = False,
        msg_id: str | None = None,
        git_commit: str | None = None,
        turn_config: dict | None = None,
    ):
        entry: dict = {"role": "user", "content": content}
        if is_steer:
            entry["is_steer"] = True
        if msg_id:
            entry["msg_id"] = msg_id
        if git_commit:
            entry["git_commit"] = git_commit
        if isinstance(turn_config, dict) and turn_config:
            entry["turn_config"] = dict(turn_config)
        self.messages.append(entry)
        self._trim()
        self._persist()

    def add_assistant(self, content: str, *, msg_id: str | None = None):
        entry: dict = {"role": "assistant", "content": content}
        if msg_id:
            entry["msg_id"] = msg_id
        self.messages.append(entry)
        self._trim()
        self._persist()

    # 返回完整的消息历史（通常传给 LLM 作为 messages 的一部分）
    def get_messages(self) -> list:
        return list(self.messages)

    # 返回最近几轮的"对话历史文本"，方便拼进 Prompt
    def get_context_text(self) -> str:
        if not self.messages:
            return ""
        lines = []
        for msg in self.messages:
            role = "用户" if msg["role"] == "user" else "Skybot"
            lines.append(f"{role}: {msg['content']}")
        return "\n".join(lines)

    def clear(self):
        self.messages.clear()
        self._persist()

    def replace_messages(self, messages: list[dict]):
        self.messages = list(messages)
        self._trim()
        self._persist()

    # 只保留最近 max_rounds 轮（每轮占 user + assistant 两条）
    def _trim(self):
        max_messages = self.max_rounds * 2
        if len(self.messages) > max_messages:
            self.messages = self.messages[-max_messages:]

    # 通知外部"记忆变了"，把保存动作交给存储层。
    # 传副本（list(...)）是刻意的：存储层即使改动这个列表，也不会反作用到内存状态。
    # 存储层内部已经吞掉异常，所以这里不需要 try/except，保存失败不会打断 /chat。
    def _persist(self):
        if self._on_change is None:
            return
        self._on_change(list(self.messages))
