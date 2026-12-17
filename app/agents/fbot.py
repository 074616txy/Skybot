"""Managed agents. Register future cc/dsh adapters only after verifying their CLI."""
import asyncio
import os
import re
import subprocess
import threading
from uuid import uuid4

from . import local_cli
from ..core.approvals import approval_manager


AGENTS = {
    "native": (("read_only", "ask", "full_access"), "Studio 仅开放受管只读工具，权限受项目和 Bot 限制。"),
    "codex": (("read_only", "full_access"), "exec JSONL 无交互审批，按同一目录和权限续接。"),
    "agy": (("ask", "full_access"), "ACP 仅回传 CLI 发起的审批，无严格只读保证，每轮新建 ACP 会话。"),
}
CLI_TIMEOUT = 600
WINDOWS = os.name == "nt"


def agents():
    rows = []
    for name, (modes, note) in AGENTS.items():
        native = name == "native"
        exe = None if native else local_cli.resolve_executable(name)
        version = None
        if exe:
            try:
                result = subprocess.run([exe, "--version"], capture_output=True, timeout=5,
                                        encoding="utf-8", errors="replace", check=True)
                match = re.search(r"\b\d+\.\d+\.\d+\b", result.stdout)
                if match:
                    version = match.group()
            except (OSError, subprocess.SubprocessError):
                pass
        installed = native or bool(exe)
        if not installed:
            note = "unavailable：未安装或未找到可执行文件。"
        elif exe and not version:
            note = "版本探测失败。" + note
        rows.append(dict(id=name, installed=installed, version=version, status_message=note,
                         capabilities=dict(stream=installed, resume=installed and name != "agy",
                                           cwd=installed, permissions=list(modes) if installed else [],
                                           interactive_approval=installed and "ask" in modes)))
    return {"agents": rows}


def error(code, message, retryable=False):
    return dict(type="error", code=code, message=message, retryable=retryable)


def cli_error(message):
    if re.search(r"not logged|not authenticated|authentication failed|log[ -]?in|sign[ -]?in|unauth|auth.*required|401|未登录", message, re.I):
        return error("not_logged_in", "请先通过本机 CLI 登录后重试。")
    if re.search(r"timed? ?out|TimeoutExpired|超时", message, re.I):
        return error("timeout", "CLI 执行超时。", True)
    if re.search(r"unexpected argument|unknown flag|unsupported", message, re.I):
        return error("unsupported", "此 CLI 版本不支持请求的参数或模式。")
    return error("cli_failed", "CLI 启动或执行失败，未收到完整回答。", True)


def stop_tree(proc):
    if proc.poll() is not None:
        return
    if WINDOWS:
        try:
            taskkill = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "taskkill.exe")
            subprocess.run([taskkill, "/PID", str(proc.pid), "/T", "/F"],
                           capture_output=True, timeout=5, check=True)
            proc.wait(timeout=2)
            return
        except (OSError, subprocess.SubprocessError):
            pass
    if proc.poll() is None:
        proc.kill()
        proc.wait(timeout=3)


_active = {}
_lock = threading.Lock()


class Run:
    """Only the HTTP consumer may claim completion. Cancellation can interrupt blocked next()."""
    def __init__(self):
        self.id = uuid4().hex
        self.proc = self.pending = self.reason = None
        self.timer = None
        self.stop_lock = threading.Lock()

    def start(self):
        self.loop = asyncio.get_running_loop()
        self.scope = None
        with _lock:
            _active[self.id] = self

    def attach(self, proc):
        with _lock:
            self.proc = proc
            if self.id in _active:
                self.timer = threading.Timer(CLI_TIMEOUT, cancel, (self.id, "timeout"))
                self.timer.daemon = True
                self.timer.start()
                return
        self.stop()
        raise InterruptedError()

    def stop(self):
        with self.stop_lock:
            if self.timer:
                self.timer.cancel()
            if self.pending:
                approval_manager.cancel(self.pending)
            if self.proc:
                stop_tree(self.proc)
                self.proc = None

    def finish(self):
        with _lock:
            _active.pop(self.id, None)
            return self.reason


def cancel(run_id, reason="cancelled"):
    with _lock:
        run = _active.pop(run_id, None)
        if run is None:
            return False
        run.reason = reason
        if run.scope:
            run.loop.call_soon_threadsafe(run.scope.cancel)
    run.stop()
    return True


def external(req, bot_id, root, ceiling, history, run):
    name = req.agent_type
    mode = req.permission_mode or "read_only"
    if mode not in AGENTS[name][0]:
        yield error("unsupported", f"{name} 不支持 {mode}。{AGENTS[name][1]}")
        return
    if (mode == "full_access" and ceiling != "full_access") or (mode == "ask" and ceiling == "own"):
        yield error("unsupported", "空间、项目或 Bot 权限上限不允许此模式。")
        return
    cwd = str(root or local_cli._PROJECT_ROOT)
    previous = history.get_messages()
    config = dict(agent_type=name, cwd=cwd, permission_mode=mode)
    last = (previous[-2].get("turn_config") or {}) if len(previous) >= 2 else {}
    same = all(last.get(k) == v for k, v in config.items())
    thread = last.get("thread_id") if same and name == "codex" else None
    if not re.fullmatch(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", str(thread)):
        thread = None
    # Do not send native persona or messages from other agents to a CLI.
    recent = []
    if not thread:
        for i in range(len(previous) - 2, -1, -2):
            prior = previous[i].get("turn_config") or {}
            if any(prior.get(k) != v for k, v in config.items()):
                break
            recent = previous[i:i + 2] + recent
            if len(recent) >= 6:
                break
    stream = local_cli.stream_local_cli_chat(
        agent_id=name, question=req.question, history=recent, user_context=req.user_context,
        system_prompt=req.prompt_envelope, bot_id=bot_id, workspace_root=cwd,
        workspace_mode=req.workspace_mode, permission_mode=mode, session_id=req.session_id,
        approval_manager=approval_manager, managed_run=run, resume_id=thread)
    try:
        for event in stream:
            if event["type"] == "error":
                yield event if event.get("code") == "unavailable" else cli_error(event["message"])
                return
            if event["type"] == "done":
                if name == "codex":
                    config["thread_id"] = event.get("thread_id") or thread
                history.add_user(req.question, turn_config=config)
                history.add_assistant(event["answer"])
            yield event
    finally:
        stream.close()
