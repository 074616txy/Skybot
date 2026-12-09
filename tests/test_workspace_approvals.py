"""测试树苗阶段 #1：项目工作区工具沙箱、敏感文件红线与 Human-in-the-Loop 高危审批流。

独立脚本运行：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_workspace_approvals.py
"""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import time
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.agents.skybot import Skybot
from app.core.approvals import ApprovalManager, should_require_approval
from app.core.llm.types import (
    LLMResponse,
    StreamDoneEvent,
    TextDeltaEvent,
    ToolCallData,
    ToolCallsReadyEvent,
)
from app.tools.workspace import (
    TOOL_LIST_FILES,
    TOOL_READ_FILE,
    TOOL_RUN_COMMAND,
    TOOL_WRITE_FILE,
    execute_workspace_tool,
)

passed = 0
failed = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global passed, failed
    if condition:
        passed += 1
        print(f"  [PASS] {name}")
    else:
        failed += 1
        print(f"  [FAIL] {name}" + (f" -> {detail}" if detail else ""))


class FakeApprovalProvider:
    """第一轮要求写文件，第二轮根据 tool 回喂内容输出最终回答。"""

    def __init__(self, target_file: str, content: str):
        self.target_file = target_file
        self.content = content
        self.round = 0

    def stream(self, request, profile):
        self.round += 1
        if self.round == 1:
            yield ToolCallsReadyEvent(
                tool_calls=[
                    ToolCallData(
                        id="call_ws_1",
                        name=TOOL_WRITE_FILE,
                        raw_arguments=json.dumps(
                            {"path": self.target_file, "content": self.content},
                            ensure_ascii=False,
                        ),
                    )
                ]
            )
            yield StreamDoneEvent()
            return

        last_tool_msg = next(
            (m["content"] for m in reversed(request.messages) if m.get("role") == "tool"),
            "",
        )
        reply = f"工具反馈：{last_tool_msg}"
        yield TextDeltaEvent(text=reply)
        yield StreamDoneEvent()

    def generate(self, request, profile):
        self.round += 1
        if self.round == 1:
            return LLMResponse(
                content="",
                tool_calls=[
                    ToolCallData(
                        id="call_ws_sync",
                        name=TOOL_WRITE_FILE,
                        raw_arguments=json.dumps(
                            {"path": self.target_file, "content": self.content},
                            ensure_ascii=False,
                        ),
                    )
                ],
            )
        last_tool_msg = next(
            (m["content"] for m in reversed(request.messages) if m.get("role") == "tool"),
            "",
        )
        return LLMResponse(content=f"同步反馈：{last_tool_msg}", tool_calls=[])


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        ws = Path(tmp) / "demo_proj"
        ws.mkdir()
        (ws / "hello.txt").write_text("line1\nline2\nline3\n", encoding="utf-8")
        (ws / ".env").write_text("SECRET_KEY=top-secret\n", encoding="utf-8")

        print("\n=== 1. 工作区工具与沙箱红线 ===")
        r_list = execute_workspace_tool(str(ws), TOOL_LIST_FILES, {"path": "."})
        check("ws_list_files 正常列出文件且隐藏 .env", r_list.ok and "hello.txt" in r_list.content and ".env" not in r_list.content, r_list.content)

        r_read = execute_workspace_tool(str(ws), TOOL_READ_FILE, {"path": "hello.txt", "start_line": 1, "end_line": 2})
        check("ws_read_file 正常按行读取", r_read.ok and "1: line1" in r_read.content and "2: line2" in r_read.content, r_read.content)

        r_env_read = execute_workspace_tool(str(ws), TOOL_READ_FILE, {"path": ".env"})
        check("安全红线：禁止读取 .env", not r_env_read.ok and "安全红线" in r_env_read.content, r_env_read.content)

        r_env_write = execute_workspace_tool(str(ws), TOOL_WRITE_FILE, {"path": ".env.local", "content": "X=1"})
        check("安全红线：禁止写入 .env.local", not r_env_write.ok and "安全红线" in r_env_write.content, r_env_write.content)

        r_escape = execute_workspace_tool(str(ws), TOOL_WRITE_FILE, {"path": "../escape.txt", "content": "bad"})
        check("路径沙箱：拦截 ../ 越界写入", not r_escape.ok and "越界" in r_escape.content, r_escape.content)

        r_write = execute_workspace_tool(str(ws), TOOL_WRITE_FILE, {"path": "notes/ok.md", "content": "hello skybot"})
        check("ws_write_file 在沙箱内原子写入成功", r_write.ok and (ws / "notes" / "ok.md").read_text(encoding="utf-8") == "hello skybot")

        r_cmd = execute_workspace_tool(str(ws), TOOL_RUN_COMMAND, {"command": "echo skybot-cmd-ok"})
        check("ws_run_command 在工作目录执行命令成功", r_cmd.ok and "skybot-cmd-ok" in r_cmd.content, r_cmd.content)

        print("\n=== 2. 权限矩阵判定 ===")
        check("ask 模式：只读也需审批", should_require_approval(TOOL_READ_FILE, "ask") is True)
        check("ask 模式：写入需审批", should_require_approval(TOOL_WRITE_FILE, "ask") is True)
        check("accept_edits 模式：只读自动放行", should_require_approval(TOOL_READ_FILE, "accept_edits") is False)
        check("accept_edits 模式：写入需审批", should_require_approval(TOOL_WRITE_FILE, "accept_edits") is True)
        check("accept_edits 模式：命令执行需审批", should_require_approval(TOOL_RUN_COMMAND, "accept_edits") is True)
        check("full_access 模式：沙箱内全部放行", should_require_approval(TOOL_WRITE_FILE, "full_access") is False and should_require_approval(TOOL_RUN_COMMAND, "full_access") is False)

        print("\n=== 3. 流式高危审批：允许路径（挂起 -> 批准 -> 落盘） ===")
        mgr = ApprovalManager(default_timeout=5.0)
        provider_ok = FakeApprovalProvider("approved.txt", "已批准写入")
        bot = Skybot()
        events_ok: list[dict] = []

        def auto_approve():
            for _ in range(50):
                pendings = mgr.list_pending()
                if pendings:
                    mgr.resolve(pendings[0]["approval_id"], "approved")
                    return
                time.sleep(0.02)

        t1 = threading.Thread(target=auto_approve, daemon=True)
        t1.start()
        with patch("app.agents.skybot.get_provider", return_value=provider_ok), patch(
            "app.agents.skybot.aihot_mcp.get_tools_definition", return_value=[]
        ):
            for ev in bot.stream_chat(
                question="帮我写入 approved.txt",
                bot_id="bot",
                workspace_root=str(ws),
                permission_mode="accept_edits",
                approval_manager=mgr,
            ):
                events_ok.append(ev)
        t1.join(timeout=2)

        ev_types = [e["type"] for e in events_ok]
        check("事件序列包含 approval_required -> approval_resolved -> done", "approval_required" in ev_types and "approval_resolved" in ev_types and "done" in ev_types, str(ev_types))
        check("批准后目标文件真正落盘", (ws / "approved.txt").is_file() and (ws / "approved.txt").read_text(encoding="utf-8") == "已批准写入")

        print("\n=== 4. 流式高危审批：拒绝路径（挂起 -> 拒绝 -> 不落盘） ===")
        provider_no = FakeApprovalProvider("rejected.txt", "不应该写入")
        bot2 = Skybot()
        events_no: list[dict] = []

        def auto_reject():
            for _ in range(50):
                pendings = mgr.list_pending()
                if pendings:
                    mgr.resolve(pendings[0]["approval_id"], "rejected")
                    return
                time.sleep(0.02)

        t2 = threading.Thread(target=auto_reject, daemon=True)
        t2.start()
        with patch("app.agents.skybot.get_provider", return_value=provider_no), patch(
            "app.agents.skybot.aihot_mcp.get_tools_definition", return_value=[]
        ):
            for ev in bot2.stream_chat(
                question="帮我写入 rejected.txt",
                bot_id="bot",
                workspace_root=str(ws),
                permission_mode="accept_edits",
                approval_manager=mgr,
            ):
                events_no.append(ev)
        t2.join(timeout=2)

        done_no = next((e for e in events_no if e["type"] == "done"), {})
        check("拒绝后文件未被创建", not (ws / "rejected.txt").exists())
        check("拒绝信息已安全回喂给模型", "拒绝" in str(done_no.get("answer", "")), str(done_no))

        print("\n=== 5. 非流式 /chat 自动安全拦截高危工具 ===")
        provider_sync = FakeApprovalProvider("sync_blocked.txt", "blocked")
        bot3 = Skybot()
        with patch("app.agents.skybot.get_provider", return_value=provider_sync), patch(
            "app.agents.skybot.aihot_mcp.get_tools_definition", return_value=[]
        ):
            ans, _ = bot3.chat(
                question="同步写文件",
                bot_id="bot",
                workspace_root=str(ws),
                permission_mode="accept_edits",
            )
        check("非流式接口拦截高危写入且不创建文件", not (ws / "sync_blocked.txt").exists() and "安全拦截" in ans, ans)

    print(f"\n总结：{passed} 通过，{failed} 失败")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
