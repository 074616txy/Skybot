"""B2-2 离线验收脚本：对话分叉 (Fork)、重跑/回退 (Rerun/Rollback) 与 Git Worktree 并行隔离。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b2_fork_rollback_worktree.py
"""

from __future__ import annotations

import atexit
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# 隔离仓库外用户目录 ~/.skybot，避免污染真实配置
_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b2-fork-env-")
atexit.register(_ISOLATED_TMP.cleanup)
for _env_key, _filename in (
    ("SKYBOT_VAULT_PATH", "secrets.json"),
    ("SKYBOT_SETTINGS_PATH", "settings.json"),
    ("SKYBOT_USAGE_LEDGER_PATH", "usage_ledger.jsonl"),
    ("SKYBOT_MODEL_FEEDBACK_PATH", "model_feedback.jsonl"),
    ("SKYBOT_CAPABILITY_OVERRIDE_PATH", "model_capabilities_override.json"),
):
    os.environ.setdefault(_env_key, str(Path(_ISOLATED_TMP.name) / _filename))

from fastapi.testclient import TestClient  # noqa: E402

import app.agents.skybot as skybot_module  # noqa: E402
import app.main as main_module  # noqa: E402
from app.bots.store import BotStore  # noqa: E402
from app.core.llm.types import (  # noqa: E402
    StreamDoneEvent,
    TextDeltaEvent,
    ToolCallData,
    ToolCallsReadyEvent,
)
from app.core.session_manager import SessionManager  # noqa: E402
from app.memory.session_store import SessionStore  # noqa: E402
from app.projects.store import ProjectStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def _git(cwd: Path, *args: str) -> str:
    proc = subprocess.run(
        ["git", "-C", str(cwd), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=True,
    )
    return proc.stdout.strip()


def _init_temp_git_repo(repo_dir: Path) -> str:
    repo_dir.mkdir(parents=True, exist_ok=True)
    _git(repo_dir, "init")
    _git(repo_dir, "config", "user.email", "test@skybot.local")
    _git(repo_dir, "config", "user.name", "Skybot Test")
    (repo_dir / ".gitignore").write_text(".env\n.env.*\n", encoding="utf-8")
    (repo_dir / "README.md").write_text("v1\n", encoding="utf-8")
    (repo_dir / ".env").write_text("API_KEY=keep-me-safe\n", encoding="utf-8")
    _git(repo_dir, "add", ".gitignore", "README.md")
    _git(repo_dir, "commit", "-m", "init repo")
    return _git(repo_dir, "rev-parse", "HEAD")


def _cleanup_worktree_parent(repo_dir: Path) -> None:
    wt_root = repo_dir.resolve().parent / ".skybot-worktrees" / repo_dir.resolve().name
    if wt_root.exists():
        shutil.rmtree(wt_root, ignore_errors=True)


def test_project_worktrees_and_chat_isolation() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-b2-wt-") as tmp:
        tmp_path = Path(tmp)
        repo_dir = tmp_path / "demo-repo"
        non_git_dir = tmp_path / "plain-dir"
        non_git_dir.mkdir()
        _init_temp_git_repo(repo_dir)

        orig_sessions = main_module.sessions
        orig_projects = main_module.project_store
        orig_bots = main_module.bot_store
        orig_provider = skybot_module.get_provider
        orig_mcp = skybot_module.aihot_mcp.get_tools_definition

        try:
            main_module.sessions = SessionManager(store=SessionStore(base_dir=tmp_path / "sessions"))
            main_module.project_store = ProjectStore(base_dir=tmp_path / "projects")
            main_module.bot_store = BotStore(base_dir=tmp_path / "bots")
            skybot_module.aihot_mcp.get_tools_definition = lambda: []
            client = TestClient(main_module.app)

            proj_git = client.post(
                "/projects",
                json={"id": "proj-git", "name": "Git 测试库", "workspace_path": str(repo_dir)},
            ).json()
            client.post(
                "/projects",
                json={"id": "proj-plain", "name": "普通文件夹", "workspace_path": str(non_git_dir)},
            )

            # 1. 非 Git 目录状态探测与建 worktree 拒绝
            r_plain = client.get("/api/projects/proj-plain/worktrees")
            check("非 Git 项目返回 is_git_repo=False", r_plain.status_code == 200 and r_plain.json()["is_git_repo"] is False)
            r_plain_create = client.post("/api/projects/proj-plain/worktrees", json={"branch_name": "feat/nope"})
            check("非 Git 项目创建 worktree 返回 400", r_plain_create.status_code == 400)

            # 2. Git 项目 worktree 增删及未提交脏目录保护
            r_list0 = client.get(f"/api/projects/{proj_git['id']}/worktrees")
            check("Git 项目列出主 worktree", r_list0.status_code == 200 and r_list0.json()["is_git_repo"] is True and len(r_list0.json()["worktrees"]) == 1)

            r_create = client.post(
                f"/api/projects/{proj_git['id']}/worktrees",
                json={"branch_name": "feat/wt-api-test"},
            )
            check("POST 创建 worktree 返回 201", r_create.status_code == 201, r_create.text)
            wt_info = r_create.json()
            wt_path = Path(wt_info["path"])
            check("新 worktree 目录存在且位于主仓库外", wt_path.is_dir() and repo_dir.resolve() not in wt_path.resolve().parents)

            # 写入未跟踪文件制造 dirty 状态 -> 拒绝删除 409
            dirty_file = wt_path / "uncommitted.txt"
            dirty_file.write_text("wip", encoding="utf-8")
            r_del_dirty = client.delete(
                f"/api/projects/{proj_git['id']}/worktrees",
                params={"path": str(wt_path)},
            )
            check("存在未提交改动时删除 worktree 返回 409", r_del_dirty.status_code == 409, r_del_dirty.text)
            check("拒绝删除后 worktree 目录仍保留", wt_path.is_dir())

            dirty_file.unlink()
            r_del_clean = client.delete(
                f"/api/projects/{proj_git['id']}/worktrees",
                params={"path": str(wt_path)},
            )
            check("清理改动后删除 worktree 成功", r_del_clean.status_code == 200 and r_del_clean.json()["deleted"] is True, r_del_clean.text)

            # 3. 聊天首条消息带 worktree_mode="new" 自动检出并隔离工具文件写入
            class _WriteToolProvider:
                def __init__(self) -> None:
                    self.turn = 0

                def generate(self, request, profile):
                    raise NotImplementedError

                def stream(self, request, profile):
                    self.turn += 1
                    if self.turn == 1:
                        return [
                            ToolCallsReadyEvent(
                                tool_calls=[
                                    ToolCallData(
                                        id="call_wt_write",
                                        name="ws_write_file",
                                        raw_arguments=json.dumps({"path": "wt_only.txt", "content": "isolated"}, ensure_ascii=False),
                                    )
                                ]
                            ),
                            StreamDoneEvent(),
                        ]
                    return [TextDeltaEvent(text="已在隔离 worktree 写入文件"), StreamDoneEvent()]

            skybot_module.get_provider = lambda profile: _WriteToolProvider()
            r_chat = client.post(
                "/chat/stream",
                json={
                    "question": "在独立 worktree 里创建 wt_only.txt",
                    "session_id": "s-wt-iso",
                    "bot_id": "bot",
                    "project_id": "proj-git",
                    "permission_mode": "full_access",
                    "worktree_mode": "new",
                    "worktree_branch": "feat/chat-iso",
                },
            )
            check("带 worktree_mode=new 开聊返回 200", r_chat.status_code == 200, r_chat.text)

            detail = client.get("/sessions/s-wt-iso/messages").json()
            bound_wt = detail.get("worktree_path")
            check(
                "会话持久化 worktree_path 与 worktree_branch",
                bool(bound_wt) and detail.get("worktree_branch") == "feat/chat-iso",
                str(detail),
            )
            check(
                "工具文件写入落在 worktree 目录而不污染主仓库",
                (Path(bound_wt) / "wt_only.txt").is_file() and not (repo_dir / "wt_only.txt").exists(),
            )

            # 删会话勾选 delete_worktree=true：worktree 有未提交改动 -> 409 且保留会话
            r_del_sess_dirty = client.delete("/sessions/s-wt-iso", params={"delete_worktree": "true"})
            check("删会话同时删脏 worktree 被 409 拦截", r_del_sess_dirty.status_code == 409, r_del_sess_dirty.text)
            check("409 拦截后会话仍然保留", len(client.get("/sessions/s-wt-iso/messages").json()["messages"]) == 2)

            # 清理改动后再次删除 -> 会话与 worktree 同步清除
            (Path(bound_wt) / "wt_only.txt").unlink()
            r_del_sess_ok = client.delete("/sessions/s-wt-iso", params={"delete_worktree": "true"})
            check(
                "worktree 干净后删会话连带清除 worktree",
                r_del_sess_ok.status_code == 200
                and r_del_sess_ok.json()["deleted"] is True
                and r_del_sess_ok.json()["worktree_deleted"] is True
                and not Path(bound_wt).exists(),
                r_del_sess_ok.text,
            )
        finally:
            _cleanup_worktree_parent(repo_dir)
            skybot_module.get_provider = orig_provider
            skybot_module.aihot_mcp.get_tools_definition = orig_mcp
            main_module.sessions = orig_sessions
            main_module.project_store = orig_projects
            main_module.bot_store = orig_bots


def test_fork_and_rollback_flows() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-b2-rb-") as tmp:
        tmp_path = Path(tmp)
        repo_dir = tmp_path / "rb-repo"
        plain_dir = tmp_path / "rb-plain"
        plain_dir.mkdir()
        c0 = _init_temp_git_repo(repo_dir)

        orig_sessions = main_module.sessions
        orig_projects = main_module.project_store
        orig_bots = main_module.bot_store
        try:
            main_module.sessions = SessionManager(store=SessionStore(base_dir=tmp_path / "sessions"))
            main_module.project_store = ProjectStore(base_dir=tmp_path / "projects")
            main_module.bot_store = BotStore(base_dir=tmp_path / "bots")
            client = TestClient(main_module.app)

            client.post("/projects", json={"id": "p-rb-git", "name": "Git 回退库", "workspace_path": str(repo_dir)})
            client.post("/projects", json={"id": "p-rb-plain", "name": "非Git回退库", "workspace_path": str(plain_dir)})

            # 预置两轮对话（含 git_commit 与 turn_config）
            main_module.sessions.store.save(
                "s-parent-rb",
                [
                    {"role": "user", "content": "第一轮需求", "git_commit": c0, "turn_config": {"model": "mock-a", "reasoning_effort": "high"}},
                    {"role": "assistant", "content": "第一轮答复"},
                    {"role": "user", "content": "第二轮改代码", "git_commit": c0, "turn_config": {"model": "mock-b"}},
                    {"role": "assistant", "content": "已改 README 并创建新文件"},
                ],
                bot_id="bot",
                project_id="p-rb-git",
                title="原始排查会话",
            )

            # 1. 分叉（Fork）：从第 1 轮助手回复（index=1）开新会话
            r_fork = client.post(
                "/api/sessions/s-parent-rb/fork",
                json={"message_index": 1, "initial_prompt": "换轻方案试一下"},
            )
            check("POST /fork 返回 201", r_fork.status_code == 201, r_fork.text)
            fork_data = r_fork.json()
            fork_sid = fork_data["session"]["session_id"]
            check(
                "分叉只继承指定节点之前 2 条历史且绑定 parent_session_id",
                fork_data["inherited_count"] == 2
                and len(fork_data["messages"]) == 2
                and fork_data["parent_session_id"] == "s-parent-rb"
                and fork_data["session"]["parent_session_id"] == "s-parent-rb"
                and bool(fork_data["forked_from_message_id"]),
                str(fork_data),
            )
            check("分叉后父会话完整保留 4 条历史", len(client.get("/sessions/s-parent-rb/messages").json()["messages"]) == 4)

            # 模拟第二轮改动了工作区与未跟踪文件
            (repo_dir / "README.md").write_text("v2-dirty\n", encoding="utf-8")
            (repo_dir / "temp_gen.py").write_text("print(1)\n", encoding="utf-8")

            # 2. 仅回退对话
            r_rb_conv = client.post(
                f"/api/sessions/{fork_sid}/rollback",
                json={"message_index": 0, "scope": "conversation"},
            )
            check(
                "仅回退对话截断消息并保留工作区改动",
                r_rb_conv.status_code == 200
                and r_rb_conv.json()["kept_count"] == 0
                and r_rb_conv.json()["restored_text"] == "第一轮需求"
                and r_rb_conv.json()["restored_turn_config"]["model"] == "mock-a"
                and r_rb_conv.json()["code_rolled_back"] is False
                and (repo_dir / "README.md").read_text(encoding="utf-8") == "v2-dirty\n",
                r_rb_conv.text,
            )

            # 3. 父会话回退「对话与代码全回退」至第二轮（index=2）
            r_rb_both = client.post(
                "/api/sessions/s-parent-rb/rollback",
                json={"message_index": 2, "scope": "both"},
            )
            check(
                "对话与代码全回退成功还原文件、清理未跟踪文件并保护 .env",
                r_rb_both.status_code == 200
                and r_rb_both.json()["kept_count"] == 2
                and r_rb_both.json()["restored_text"] == "第二轮改代码"
                and r_rb_both.json()["code_rolled_back"] is True
                and (repo_dir / "README.md").read_text(encoding="utf-8") == "v1\n"
                and not (repo_dir / "temp_gen.py").exists()
                and (repo_dir / ".env").read_text(encoding="utf-8") == "API_KEY=keep-me-safe\n",
                r_rb_both.text,
            )

            # 4. 非 Git 目录尝试回退代码应被 400 拒绝
            main_module.sessions.store.save(
                "s-plain-rb",
                [{"role": "user", "content": "问题"}, {"role": "assistant", "content": "回答"}],
                bot_id="bot",
                project_id="p-rb-plain",
            )
            r_non_git_code = client.post(
                "/api/sessions/s-plain-rb/rollback",
                json={"message_index": 0, "scope": "code"},
            )
            check("非 Git 目录回退代码返回 400", r_non_git_code.status_code == 400, r_non_git_code.text)
        finally:
            _cleanup_worktree_parent(repo_dir)
            main_module.sessions = orig_sessions
            main_module.project_store = orig_projects
            main_module.bot_store = orig_bots


def test_frontend_b2_2_contracts_and_bundle() -> None:
    src_dir = main_module.WEB_DIR / "src"
    modals_ts = (src_dir / "components" / "chat" / "SessionOpsModals.tsx").read_text(encoding="utf-8")
    msg_stream = (src_dir / "components" / "chat" / "MessageStream.tsx").read_text(encoding="utf-8")
    composer = (src_dir / "components" / "chat" / "ChatComposer.tsx").read_text(encoding="utf-8")
    workspace = (src_dir / "components" / "chat" / "ChatWorkspace.tsx").read_text(encoding="utf-8")
    sidebar = (src_dir / "components" / "SecondarySidebar.tsx").read_text(encoding="utf-8")
    store_ts = (src_dir / "stores" / "chatStreamStore.ts").read_text(encoding="utf-8")
    api_ts = (src_dir / "api" / "skybotApi.ts").read_text(encoding="utf-8")

    for marker in ('data-fork-modal="true"', 'data-rollback-modal="true"', 'data-delete-worktree-modal="true"', 'data-delete-worktree-checkbox="true"'):
        check(f"SessionOpsModals.tsx 包含 {marker!r}", marker in modals_ts)

    for marker in ('data-msg-more="true"', 'data-action-fork="true"', 'data-action-rerun="true"', 'data-action-rollback="true"', "从这里开新会话", "重新运行（丢弃后续）"):
        check(f"MessageStream.tsx 包含 {marker!r}", marker in msg_stream)

    check("ChatComposer.tsx 保留 setInput(draftRequest.text) 契约并包含 Worktree 选择条", "setInput(draftRequest.text)" in composer and 'data-worktree-bar="true"' in composer and 'data-worktree-toggle="true"' in composer)
    check("ChatWorkspace.tsx 包含源自父会话跳转与 Worktree 徽标", 'data-fork-origin-banner="true"' in workspace and 'data-session-worktree-badge="true"' in workspace)
    check("SecondarySidebar.tsx 支持分叉子会话挂接与删会话 worktree 弹窗", "data-fork-child=" in sidebar and "DeleteSessionWorktreeModal" in sidebar)
    check("chatStreamStore.ts 保留 model_id: selectedModel 并导出分叉回退工作流", "model_id: selectedModel" in store_ts and "forkSession" in store_ts and "rollbackSession" in store_ts and "rerunFromMessage" in store_ts and "loadProjectWorktrees" in store_ts)
    check("skybotApi.ts 封装 /fork、/rollback 与 /worktrees", "/fork" in api_ts and "/rollback" in api_ts and "/worktrees" in api_ts and "delete_worktree=true" in api_ts)

    unsafe_files = [
        str(p.relative_to(main_module.WEB_DIR))
        for p in src_dir.rglob("*.ts*")
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8")
        or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码无 dangerouslySetInnerHTML / innerHTML", not unsafe_files, str(unsafe_files))

    check("dist 构建产物目录存在", main_module.DIST_DIR.is_dir(), str(main_module.DIST_DIR))
    client = TestClient(main_module.app)
    html = client.get("/ui").text
    js_match = re.search(r'src="(/ui/static/[^"]+\.js)"', html)
    check("入口 HTML 引入 JS 包", js_match is not None)
    bundle_js = client.get(js_match.group(1)).text
    for marker in ("从这里开新会话", "重新运行（丢弃后续）", "同时删除此 worktree", "对话与代码全回退"):
        check(f"前端构建包包含 B2-2 文案 {marker!r}", marker in bundle_js)


def main() -> None:
    test_project_worktrees_and_chat_isolation()
    test_fork_and_rollback_flows()
    test_frontend_b2_2_contracts_and_bundle()
    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
