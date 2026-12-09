# app/core/session_manager.py
# =====================================================
# 会话注册表：按 session_id 隔离对话记忆。
#
# 为什么需要它？
#   之前 app/main.py 用全局单例 `skybot = Skybot()`，所有用户/请求共用一个 Skybot，
#   从而共用一个 SessionMemory —— A 问的问题 B 能看到，数据"串台"。
#
# 解决思路：每个 session_id 拥有属于自己的 Skybot 实例（含独立 SessionMemory），
#   不同 session_id 之间完全隔离。谁来过就记谁的，按 ID 各自取回。
#
# 何时清理会话？
#   会话是带记忆的，不能无限增长（否则内存泄漏）。这里用一个"有序字典 + 数量上限"：
#   超过 max_sessions 时，淘汰最久没用的会话（LRU，Least Recently Used）。
#
# 与磁盘的关系（记忆持久化后新增）：
#   · 内存里的 Skybot 被 LRU 淘汰，只是"忘了这个人"，磁盘文件不动；
#     下次同一 session_id 再来，会从磁盘恢复历史，对话可以接着聊。
#   · 也就是说：内存是缓存，磁盘才是记忆的家。缓存可以丢，家不能丢。
# =====================================================

import logging
from collections import OrderedDict

from app.agents.skybot import Skybot
from app.memory.session_memory import SessionMemory
from app.memory.session_store import SessionStore

logger = logging.getLogger(__name__)


class SessionManager:
    def __init__(self, max_sessions: int = 100, store: SessionStore | None = None, max_rounds: int = 5):
        # OrderedDict：既能当字典用，又能记住"插入顺序"，LRU 淘汰靠它
        self.max_sessions = max_sessions
        # 每个会话保留几轮记忆（内存裁剪和磁盘恢复共用同一个值）
        self.max_rounds = max_rounds
        # 存储层可注入：线上用默认 data/sessions，测试时传临时目录
        self.store = store if store is not None else SessionStore()
        # key=session_id, value=Skybot 实例
        self._sessions: "OrderedDict[str, Skybot]" = OrderedDict()
        # 记录每个会话归属的 bot_id / project_id / 任务关联元信息，供保存回调写入磁盘
        self._session_bots: dict[str, str | None] = {}
        self._session_projects: dict[str, str | None] = {}
        self._session_titles: dict[str, str | None] = {}
        self._session_kinds: dict[str, str | None] = {}
        self._session_inbox_items: dict[str, str | None] = {}
        self._session_parents: dict[str, str | None] = {}
        self._session_forked_from: dict[str, str | None] = {}
        self._session_worktree_paths: dict[str, str | None] = {}
        self._session_worktree_branches: dict[str, str | None] = {}

    def get_session(
        self,
        session_id: str,
        bot_id: str | None = None,
        project_id: str | None = None,
    ) -> Skybot:
        """取某个会话的 Skybot；若不存在则惰性创建，并做 LRU 淘汰。"""
        if bot_id:
            self._session_bots[session_id] = bot_id
        if project_id:
            self._session_projects[session_id] = project_id

        # 已存在：从队尾"挪到队尾"表示"最近用过"（LRU 关键操作）
        if session_id in self._sessions:
            skybot = self._sessions.pop(session_id)   # 先取出
            self._sessions[session_id] = skybot       # 再插回 = 变成最新
            return skybot

        # 不存在：从磁盘恢复历史（没有文件就是新会话），再造一个独立 Skybot
        skybot = Skybot(memory=self._build_memory(session_id))
        self._sessions[session_id] = skybot

        # 超过上限：淘汰最久没用过的（队首）
        if len(self._sessions) > self.max_sessions:
            evicted_id, _ = self._sessions.popitem(last=False)   # popitem(last=False) 弹队首
            self._session_bots.pop(evicted_id, None)
            self._session_projects.pop(evicted_id, None)
            self._session_titles.pop(evicted_id, None)
            self._session_kinds.pop(evicted_id, None)
            self._session_inbox_items.pop(evicted_id, None)
            self._session_parents.pop(evicted_id, None)
            self._session_forked_from.pop(evicted_id, None)
            self._session_worktree_paths.pop(evicted_id, None)
            self._session_worktree_branches.pop(evicted_id, None)
            # 只淘汰内存实例，磁盘文件保留：下次再来还能恢复（见文件头说明）
            logger.info(f"[会话] LRU 淘汰内存会话 {evicted_id}（磁盘历史保留）")

        return skybot

    def create_task_session(
        self,
        session_id: str,
        *,
        bot_id: str,
        project_id: str | None = None,
        title: str,
        initial_user_message: str = "",
        inbox_item_id: str | None = None,
        parent_session_id: str | None = None,
        persist_initial_user: bool = False,
    ) -> Skybot:
        """为派活任务创建一个独立子会话，写入任务元信息（聊天 ≠ 派活）。"""
        self._session_bots[session_id] = bot_id
        self._session_projects[session_id] = project_id
        self._session_titles[session_id] = title
        self._session_kinds[session_id] = "task"
        self._session_inbox_items[session_id] = inbox_item_id
        self._session_parents[session_id] = parent_session_id

        skybot = self.get_session(session_id, bot_id=bot_id, project_id=project_id)
        initial_msgs: list[dict] = []
        if persist_initial_user and initial_user_message.strip():
            skybot.memory.add_user(initial_user_message.strip())
            initial_msgs = skybot.memory.get_messages()
        self.store.save(
            session_id,
            initial_msgs,
            bot_id=bot_id,
            project_id=project_id,
            title=title,
            session_kind="task",
            inbox_item_id=inbox_item_id,
            parent_session_id=parent_session_id,
            archived=False,
        )
        return skybot

    def _build_memory(self, session_id: str) -> SessionMemory:
        """从磁盘恢复一段历史，并挂上"变了就落盘"的回调。"""
        history = self.store.load(session_id)
        if history:
            logger.info(f"[记忆持久化] 会话 {session_id} 已从磁盘恢复 {len(history)} 条消息")

        # 用默认参数把 session_id 绑进闭包，避免循环里变量被后面改写
        def save(messages: list[dict], sid: str = session_id) -> None:
            self.store.save(
                sid,
                messages,
                bot_id=self._session_bots.get(sid),
                project_id=self._session_projects.get(sid),
                title=self._session_titles.get(sid),
                session_kind=self._session_kinds.get(sid),
                inbox_item_id=self._session_inbox_items.get(sid),
                parent_session_id=self._session_parents.get(sid),
                forked_from_message_id=self._session_forked_from.get(sid),
                worktree_path=self._session_worktree_paths.get(sid),
                worktree_branch=self._session_worktree_branches.get(sid),
            )

        return SessionMemory(
            max_rounds=self.max_rounds,
            initial_messages=history,
            on_change=save,
        )

    def list_sessions(
        self,
        bot_id: str | None = None,
        project_id: str | None = None,
        scope: str | None = None,
        include_archived: bool = False,
    ) -> list[dict]:
        """列出磁盘中持久化的历史会话摘要（按更新时间倒序）。"""
        return self.store.list_sessions(
            bot_id=bot_id,
            project_id=project_id,
            scope=scope,
            include_archived=include_archived,
        )

    def set_session_archived(self, session_id: str, archived: bool) -> bool:
        return self.store.set_archived(session_id, archived)

    def bind_worktree(
        self,
        session_id: str,
        worktree_path: str | None,
        worktree_branch: str | None,
        *,
        bot_id: str | None = None,
        project_id: str | None = None,
    ) -> None:
        self._session_worktree_paths[session_id] = worktree_path
        self._session_worktree_branches[session_id] = worktree_branch
        self.store.update_worktree(
            session_id,
            worktree_path,
            worktree_branch,
            bot_id=bot_id or self._session_bots.get(session_id),
            project_id=project_id or self._session_projects.get(session_id),
        )

    def get_session_worktree(self, session_id: str) -> tuple[str | None, str | None]:
        wt_path = self._session_worktree_paths.get(session_id)
        wt_branch = self._session_worktree_branches.get(session_id)
        if wt_path:
            return wt_path, wt_branch
        try:
            detail = self.store.load_detail(session_id)
        except ValueError:
            detail = None
        if detail and detail.get("worktree_path"):
            wt_path = detail.get("worktree_path")
            wt_branch = detail.get("worktree_branch")
            self._session_worktree_paths[session_id] = wt_path
            self._session_worktree_branches[session_id] = wt_branch
            return wt_path, wt_branch
        return None, None

    def create_forked_session(
        self,
        new_session_id: str,
        *,
        messages: list[dict],
        bot_id: str | None,
        project_id: str | None,
        title: str,
        parent_session_id: str,
        forked_from_message_id: str,
        worktree_path: str | None = None,
        worktree_branch: str | None = None,
    ) -> dict:
        """从父会话指定节点分叉出独立新会话并落盘。"""
        self.store.validate_session_id(new_session_id)
        self._session_bots[new_session_id] = bot_id
        self._session_projects[new_session_id] = project_id
        self._session_titles[new_session_id] = title
        self._session_kinds[new_session_id] = "chat"
        self._session_parents[new_session_id] = parent_session_id
        self._session_forked_from[new_session_id] = forked_from_message_id
        self._session_worktree_paths[new_session_id] = worktree_path
        self._session_worktree_branches[new_session_id] = worktree_branch

        self.store.save(
            new_session_id,
            list(messages),
            bot_id=bot_id,
            project_id=project_id,
            title=title,
            session_kind="chat",
            parent_session_id=parent_session_id,
            forked_from_message_id=forked_from_message_id,
            worktree_path=worktree_path,
            worktree_branch=worktree_branch,
            archived=False,
        )
        self._sessions.pop(new_session_id, None)
        self.get_session(new_session_id, bot_id=bot_id, project_id=project_id)
        return self.get_session_detail(new_session_id)

    def replace_session_messages(self, session_id: str, messages: list[dict]) -> dict:
        """原子替换内存和磁盘上的会话消息（供 B2-2 回退与重跑截断使用）。"""
        self.store.validate_session_id(session_id)
        cleaned = [dict(m) for m in messages]
        if session_id in self._sessions:
            self._sessions[session_id].memory.replace_messages(cleaned)
        else:
            self.store.save(
                session_id,
                cleaned,
                bot_id=self._session_bots.get(session_id),
                project_id=self._session_projects.get(session_id),
                title=self._session_titles.get(session_id),
                session_kind=self._session_kinds.get(session_id),
                inbox_item_id=self._session_inbox_items.get(session_id),
                parent_session_id=self._session_parents.get(session_id),
                forked_from_message_id=self._session_forked_from.get(session_id),
                worktree_path=self._session_worktree_paths.get(session_id),
                worktree_branch=self._session_worktree_branches.get(session_id),
            )
        return self.get_session_detail(session_id)

    def set_session_meta(
        self,
        session_id: str,
        *,
        bot_id: str | None = None,
        project_id: str | None = None,
        title: str | None = None,
    ) -> None:
        """同步会话元信息（供自动化引擎等持久会话初始化可读标题与归属）。"""
        self.store.validate_session_id(session_id)
        if bot_id is not None:
            self._session_bots[session_id] = bot_id
        self._session_projects[session_id] = project_id
        if title is not None:
            self._session_titles[session_id] = title

        detail = self.store.load_detail(session_id)
        if detail is None:
            self.store.save(
                session_id,
                [],
                bot_id=self._session_bots.get(session_id),
                project_id=self._session_projects.get(session_id),
                title=self._session_titles.get(session_id),
                session_kind="chat",
                archived=False,
            )
        else:
            cur_title = detail.get("title")
            cur_bot = detail.get("bot_id")
            cur_proj = detail.get("project_id")
            if (
                (title is not None and cur_title != title)
                or (bot_id is not None and cur_bot != bot_id)
                or cur_proj != project_id
            ):
                self.store.save(
                    session_id,
                    detail.get("messages") or [],
                    bot_id=bot_id if bot_id is not None else cur_bot,
                    project_id=project_id,
                    title=title if title is not None else cur_title,
                    session_kind=detail.get("session_kind") or "chat",
                    inbox_item_id=detail.get("inbox_item_id"),
                    parent_session_id=detail.get("parent_session_id"),
                    forked_from_message_id=detail.get("forked_from_message_id"),
                    worktree_path=detail.get("worktree_path"),
                    worktree_branch=detail.get("worktree_branch"),
                    archived=bool(detail.get("archived")),
                )

    def get_session_detail(self, session_id: str) -> dict:
        """获取单个会话的历史消息（供前端刷新回放）；不存在时返回空消息结构。"""
        self.store.validate_session_id(session_id)
        detail = self.store.load_detail(session_id)
        if detail is not None:
            return detail
        return {
            "session_id": session_id,
            "bot_id": self._session_bots.get(session_id),
            "project_id": self._session_projects.get(session_id),
            "title": self._session_titles.get(session_id) or "新对话",
            "message_count": 0,
            "updated_at": None,
            "session_kind": self._session_kinds.get(session_id) or "chat",
            "inbox_item_id": self._session_inbox_items.get(session_id),
            "parent_session_id": self._session_parents.get(session_id),
            "forked_from_message_id": self._session_forked_from.get(session_id),
            "worktree_path": self._session_worktree_paths.get(session_id),
            "worktree_branch": self._session_worktree_branches.get(session_id),
            "archived": False,
            "messages": [],
        }

    # 可选：测试 / 运维时主动清理某个会话的内存实例（磁盘历史保留）
    def remove_session(self, session_id: str):
        self._sessions.pop(session_id, None)
        self._session_bots.pop(session_id, None)
        self._session_projects.pop(session_id, None)
        self._session_titles.pop(session_id, None)
        self._session_kinds.pop(session_id, None)
        self._session_inbox_items.pop(session_id, None)
        self._session_parents.pop(session_id, None)
        self._session_forked_from.pop(session_id, None)
        self._session_worktree_paths.pop(session_id, None)
        self._session_worktree_branches.pop(session_id, None)

    # 可选：彻底删除某个会话——内存实例和磁盘文件一起清掉
    def delete_session(self, session_id: str) -> bool:
        self.remove_session(session_id)
        return self.store.delete(session_id)

    # 可选：当前会话数量
    def __len__(self) -> int:
        return len(self._sessions)
