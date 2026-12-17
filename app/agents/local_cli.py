# app/agents/local_cli.py
# =====================================================
# 复刻 Orca「本地已安装 CLI Agent 探测与订阅账号直连引擎」
#
# 核心原理（对齐 D:\Develop\refs\orca 源码）：
#   1. 自动探测：扫描系统 PATH 与常见安装目录，检测本机已安装的官方 CLI
#      （claude / codex / agy / gemini / opencode / opencode2 / copilot / grok）；
#   2. 订阅直连：拉起官方 CLI 子进程时复用本机官方 OAuth 登录态，
#      并按需清洗冲突环境变量，避免误走按量 API Key；
#   3. 结构化协议翻译：把 claude (stream-json) / codex (exec --json) /
#      gemini / opencode 的实时输出统一翻译成 Skybot 标准 SSE 事件
#      （status / delta / trace / done / error）。
# =====================================================

from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Generator

from app.core.context_compact import build_context_metrics
from app.core.usage_ledger import usage_ledger
from app.projects.monitor import project_monitor_store

logger = logging.getLogger(__name__)

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_LOCAL_AGENTS_CONFIG = _PROJECT_ROOT / "data" / "local_agents.json"


@dataclass(frozen=True)
class LocalAgentSpec:
    id: str
    name: str
    command: str
    chat_supported: bool
    default_flags_preview: str
    description: str
    models: tuple[tuple[str, str], ...] = ()


LOCAL_AGENT_CATALOG: tuple[LocalAgentSpec, ...] = (
    LocalAgentSpec(
        id="claude",
        name="Claude",
        command="claude",
        chat_supported=True,
        default_flags_preview="claude --dangerously-skip-permissions",
        description="Anthropic Claude Code（支持官方 Pro/Max 订阅登录态与 stream-json 协议）",
        models=(
            ("claude-sonnet-4-6", "Claude Sonnet 4.6"),
            ("claude-opus-4-6", "Claude Opus 4.6"),
            ("claude-haiku-4-5", "Claude Haiku 4.5"),
        ),
    ),
    LocalAgentSpec(
        id="codex",
        name="Codex",
        command="codex",
        chat_supported=True,
        default_flags_preview="codex --dangerously-bypass-approvals-and-sandbox",
        description="OpenAI Codex CLI（支持官方 ChatGPT Plus/Pro 订阅登录态与 JSONL 流）",
        models=(
            ("gpt-5.4", "GPT-5.4"),
            ("gpt-5.3-codex", "GPT-5.3 Codex"),
            ("o3", "o3"),
            ("gpt-4.1", "GPT-4.1"),
        ),
    ),
    LocalAgentSpec(
        id="agy",
        name="Antigravity",
        command="agy",
        chat_supported=True,
        default_flags_preview="agy acp",
        description="Google Antigravity CLI（原生 ACP JSON-RPC 协议，复用本机 Google 登录态）",
        models=(
            ("gemini-4-neon", "Gemini 4 Neon"),
            ("gemini-4-carbon", "Gemini 4 Carbon"),
            ("gemini-4-hydrogen", "Gemini 4 Hydrogen"),
            ("gemini-pro-orchestrator-neon", "Orchestrator (Neon)"),
            ("gemini-pro-orchestrator", "Orchestrator (Carbon)"),
            ("gemini-pro-orchestrator-argon", "Orchestrator (Argon)"),
            ("claude-opus-5-5", "Claude Opus 5.5"),
            ("claude-sonnet-5-5", "Claude Sonnet 5.5"),
        ),
    ),
    LocalAgentSpec(
        id="gemini",
        name="Gemini CLI",
        command="gemini",
        chat_supported=True,
        default_flags_preview="gemini -p",
        description="Google Gemini CLI（支持 Google 账号本地登录态）",
        models=(
            ("gemini-2.5-pro", "Gemini 2.5 Pro"),
            ("gemini-2.5-flash", "Gemini 2.5 Flash"),
            ("gemini-2.0-flash", "Gemini 2.0 Flash"),
        ),
    ),
    LocalAgentSpec(
        id="opencode",
        name="OpenCode",
        command="opencode",
        chat_supported=True,
        default_flags_preview="opencode run",
        description="OpenCode 本地代理 CLI",
        models=(
            ("deepseek/deepseek-chat", "DeepSeek Chat"),
            ("deepseek/deepseek-reasoner", "DeepSeek Reasoner"),
        ),
    ),
    LocalAgentSpec(
        id="opencode2",
        name="OpenCode 2",
        command="opencode2",
        chat_supported=False,
        default_flags_preview="opencode2",
        description="OpenCode 2 本地代理 CLI",
        models=(("default", "OpenCode 2 Default"),),
    ),
    LocalAgentSpec(
        id="copilot",
        name="GitHub Copilot",
        command="copilot",
        chat_supported=False,
        default_flags_preview="copilot --yolo",
        description="GitHub Copilot CLI",
        models=(
            ("gpt-4.1", "GPT-4.1"),
            ("claude-sonnet-4-6", "Claude Sonnet 4.6"),
        ),
    ),
    LocalAgentSpec(
        id="grok",
        name="Grok",
        command="grok",
        chat_supported=False,
        default_flags_preview="grok --permission-mode bypassPermissions",
        description="xAI Grok CLI",
        models=(
            ("grok-3", "Grok 3"),
            ("grok-3-mini", "Grok 3 Mini"),
        ),
    ),
)

_SPEC_BY_ID: dict[str, LocalAgentSpec] = {spec.id: spec for spec in LOCAL_AGENT_CATALOG}
_CONFIG_LOCK = threading.Lock()


def _extra_search_dirs() -> list[Path]:
    """Windows / macOS / Linux 常见 CLI 安装目录，补充系统 PATH。"""
    home = Path.home()
    dirs = [home / ".local" / "bin"]
    if os.name == "nt":
        appdata = os.environ.get("APPDATA")
        local_appdata = os.environ.get("LOCALAPPDATA")
        if appdata:
            dirs.append(Path(appdata) / "npm")
        if local_appdata:
            dirs.append(Path(local_appdata) / "agy" / "bin")
            dirs.append(Path(local_appdata) / "Programs" / "Microsoft VS Code" / "bin" / "copilot-shim")
    else:
        dirs.extend([Path("/usr/local/bin"), Path("/opt/homebrew/bin")])
    return [d for d in dirs if d.is_dir()]


def resolve_executable(command: str) -> str | None:
    """查找命令的真实可执行文件路径；Windows 上优先 .exe / .cmd / .bat，避开 .ps1 执行策略限制。"""
    if os.name == "nt":
        # 先在 PATH 中优先查找 .exe / .cmd / .bat
        for ext in (".exe", ".cmd", ".bat"):
            hit = shutil.which(command + ext)
            if hit:
                return hit
        # 再检查常见安装目录
        for d in _extra_search_dirs():
            for ext in (".exe", ".cmd", ".bat"):
                cand = d / f"{command}{ext}"
                if cand.is_file():
                    return str(cand)
        return shutil.which(command)

    hit = shutil.which(command)
    if hit:
        return hit
    for d in _extra_search_dirs():
        cand = d / command
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)
    return None


def _read_config(config_path: Path = DEFAULT_LOCAL_AGENTS_CONFIG) -> dict[str, Any]:
    with _CONFIG_LOCK:
        if not config_path.is_file():
            return {
                "default_agent": "codex",
                "default_permission": "accept_edits",
                "enabled": {},
            }
        try:
            data = json.loads(config_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {
                    "default_agent": data.get("default_agent") or "codex",
                    "default_permission": data.get("default_permission") or "accept_edits",
                    "enabled": data.get("enabled") if isinstance(data.get("enabled"), dict) else {},
                }
        except (OSError, json.JSONDecodeError):
            pass
        return {
            "default_agent": "codex",
            "default_permission": "accept_edits",
            "enabled": {},
        }


def update_local_agents_config(
    patch: dict[str, Any],
    config_path: Path = DEFAULT_LOCAL_AGENTS_CONFIG,
) -> dict[str, Any]:
    current = _read_config(config_path)
    if "default_agent" in patch and patch["default_agent"]:
        current["default_agent"] = str(patch["default_agent"]).strip()
    if "default_permission" in patch and patch["default_permission"]:
        current["default_permission"] = str(patch["default_permission"]).strip()
    if "enabled" in patch and isinstance(patch["enabled"], dict):
        merged = dict(current["enabled"])
        for k, v in patch["enabled"].items():
            if k in _SPEC_BY_ID:
                merged[k] = bool(v)
        current["enabled"] = merged

    with _CONFIG_LOCK:
        config_path.parent.mkdir(parents=True, exist_ok=True)
        config_path.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
    return detect_local_agents(config_path=config_path)


def _detect_cli_login_hint(agent_id: str, installed: bool) -> bool:
    """只检测官方 CLI 的标准本地目录/状态文件是否存在，绝不读取或提取任何凭证内容。"""
    if not installed:
        return False
    home = Path.home()
    try:
        if agent_id == "codex":
            return (home / ".codex" / "auth.json").is_file() or (home / ".codex" / "config.toml").is_file()
        if agent_id == "claude":
            return (home / ".claude.json").is_file() or (home / ".claude").is_dir()
        if agent_id == "agy":
            return (
                (home / ".gemini" / "antigravity").exists()
                or (home / ".antigravity").exists()
                or (home / ".gemini").is_dir()
            )
        if agent_id == "gemini":
            return (home / ".gemini").is_dir()
        if agent_id == "opencode":
            return (home / ".config" / "opencode").is_dir() or (home / ".local" / "share" / "opencode").is_dir()
    except OSError:
        return False
    return False


def detect_local_agents(config_path: Path = DEFAULT_LOCAL_AGENTS_CONFIG) -> dict[str, Any]:
    """扫描本机已安装的官方 CLI Agent，合并用户开关配置返回给前端。"""
    cfg = _read_config(config_path)
    enabled_map: dict[str, bool] = cfg["enabled"]
    agents: list[dict[str, Any]] = []

    for spec in LOCAL_AGENT_CATALOG:
        exe = resolve_executable(spec.command)
        installed = exe is not None
        # 已安装且支持聊天的默认开启，其余默认关闭（用户可随时切换）
        is_enabled = bool(enabled_map.get(spec.id, installed and spec.chat_supported))
        eff_enabled = is_enabled if installed else False
        ready = bool(installed and eff_enabled and spec.chat_supported)
        logged_in = _detect_cli_login_hint(spec.id, installed)
        agents.append(
            {
                "id": spec.id,
                "name": spec.name,
                "command": spec.command,
                "executable_path": exe,
                "installed": installed,
                "chat_supported": spec.chat_supported,
                "enabled": eff_enabled,
                "ready": ready,
                "logged_in": logged_in,
                "billing_note": "本机订阅 · 不耗 API 费",
                "launch_preview": spec.default_flags_preview,
                "description": spec.description,
                "models": [
                    {"id": mid, "label": mlabel, "provider": spec.id}
                    for mid, mlabel in spec.models
                ],
            }
        )

    installed_count = sum(1 for a in agents if a["installed"])
    ready_count = sum(1 for a in agents if a["ready"])
    logged_in_count = sum(1 for a in agents if a["logged_in"])
    return {
        "default_agent": cfg["default_agent"],
        "default_permission": cfg["default_permission"],
        "installed_count": installed_count,
        "ready_count": ready_count,
        "logged_in_count": logged_in_count,
        "agents": agents,
    }


def resolve_effective_default_agent(config_path: Path = DEFAULT_LOCAL_AGENTS_CONFIG) -> str | None:
    """解析当前本机真正可用的默认 CLI 代理 ID；若均不可用返回 None。"""
    info = detect_local_agents(config_path=config_path)
    agents = info.get("agents") or []
    default_id = str(info.get("default_agent") or "").strip()
    if default_id and any(a["id"] == default_id and a.get("ready") for a in agents):
        return default_id
    first_ready = next((a["id"] for a in agents if a.get("ready")), None)
    return str(first_ready) if first_ready else None


def get_local_agent_models(agent_id: str) -> list[dict[str, str]]:
    """返回指定本地 CLI 代理的专属模型列表。"""
    spec = _SPEC_BY_ID.get(agent_id)
    if spec is None:
        return []
    return [{"id": mid, "label": mlabel, "provider": spec.id} for mid, mlabel in spec.models]


def _build_cli_prompt(
    question: str,
    history: list[dict[str, str]],
    system_prompt: str | None,
    user_context: dict | None,
    *,
    include_system_in_prompt: bool,
) -> str:
    """将多轮对话历史与项目上下文整理成发给本地 CLI 的完整提示词。"""
    parts: list[str] = []
    if include_system_in_prompt and system_prompt and system_prompt.strip():
        parts.append(f"[角色设定]\n{system_prompt.strip()}")
    if user_context:
        parts.append(f"[当前上下文]\n{json.dumps(user_context, ensure_ascii=False)}")
    if history:
        recent = history[-6:]
        lines = []
        for m in recent:
            role_label = "用户" if m.get("role") == "user" else "助手"
            lines.append(f"{role_label}：{m.get('content', '')}")
        parts.append("[最近对话历史]\n" + "\n".join(lines))
    parts.append(f"[本轮用户消息]\n{question}")
    return "\n\n".join(parts)


def _build_command_and_env(
    agent_id: str,
    exe: str,
    prompt: str,
    *,
    system_prompt: str | None,
    permission_mode: str | None,
    model_id: str | None = None,
    resume_id: str | None = None,
) -> tuple[list[str], dict[str, str], str | None]:
    """按不同官方 CLI 组装命令行参数、洁净环境变量与可选 stdin 输入。"""
    env = dict(os.environ)
    mode = (permission_mode or "accept_edits").strip().lower()
    full_access = mode in ("auto_approve", "full_access", "auto", "full-access", "yolo")
    clean_model = (model_id or "").strip()
    if clean_model in ("", "default", "auto"):
        clean_model = ""

    if agent_id == "claude":
        # 对齐 Orca withoutRejectedClaudeApiKey：清洗宿主 ANTHROPIC_API_KEY，优先走官方订阅登录态
        env.pop("ANTHROPIC_API_KEY", None)
        cmd = [exe, "-p", "--output-format", "stream-json", "--verbose"]
        if clean_model:
            cmd.extend(["--model", clean_model])
        if full_access:
            cmd.append("--dangerously-skip-permissions")
        if system_prompt and system_prompt.strip():
            cmd.extend(["--append-system-prompt", system_prompt.strip()])
        cmd.append(prompt)
        return cmd, env, None

    if agent_id == "codex":
        # 复用本机 ~/.codex 的官方 ChatGPT Plus/Pro 订阅登录态
        env.pop("OPENAI_API_KEY", None)
        cmd = [exe, "exec", "--json", "--skip-git-repo-check"]
        if clean_model:
            cmd.extend(["-m", clean_model])
        if full_access:
            cmd.append("--dangerously-bypass-approvals-and-sandbox")
        elif mode == "read_only":
            cmd.extend(["--sandbox", "read-only"])
        if resume_id:
            cmd.extend(["resume", resume_id])
        # 用 stdin 传入长 prompt，避免 Windows 命令行长度限制与引号转义问题
        cmd.append("-")
        return cmd, env, prompt

    if agent_id == "gemini":
        cmd = [exe]
        if clean_model:
            cmd.extend(["-m", clean_model])
        cmd.extend(["-p", prompt])
        return cmd, env, None

    if agent_id == "opencode":
        cmd = [exe, "run"]
        if clean_model:
            cmd.extend(["--model", clean_model])
        cmd.append(prompt)
        return cmd, env, None

    raise ValueError(f"本地 CLI 代理 {agent_id!r} 暂不支持结构化聊天模式")


def _sanitize_antigravity_env(base_env: dict[str, str] | None = None) -> dict[str, str]:
    """对齐 Orca antigravity-acp-environment-sanitizer.ts，清洗干扰环境变量并禁用自动更新。"""
    env = dict(os.environ if base_env is None else base_env)
    for key in list(env.keys()):
        upper = key.upper()
        if (
            upper in ("GEMINI_API_KEY", "GCLOUD_PROJECT", "CLOUDSDK_CORE_PROJECT")
            or upper.startswith("GOOGLE_")
            or upper.startswith("AGY_ACP_")
            or (upper == "AGY_CLI_DISABLE_AUTO_UPDATE" and key != "AGY_CLI_DISABLE_AUTO_UPDATE")
        ):
            env.pop(key, None)
    env["AGY_CLI_DISABLE_AUTO_UPDATE"] = "true"
    return env


def _format_acp_error(err: Any) -> str:
    if isinstance(err, dict):
        msg = str(err.get("message") or "").strip()
        data = err.get("data")
        if isinstance(data, dict):
            detail = str(data.get("message") or data.get("details") or "").strip()
            if detail and detail not in msg:
                msg = f"{msg}: {detail}" if msg else detail
        elif isinstance(data, str) and data.strip() and data.strip() not in msg:
            msg = f"{msg}: {data.strip()}" if msg else data.strip()
        if msg:
            return msg
    return str(err or "Antigravity ACP 执行失败")


def _pick_acp_allow_option(options: list[Any], *, allow_any_safe: bool = False) -> str | None:
    for opt in options:
        if not isinstance(opt, dict):
            continue
        opt_meta = opt.get("_meta") if isinstance(opt.get("_meta"), dict) else {}
        if opt_meta.get("agy.security.warning"):
            continue
        kind = str(opt.get("kind") or "").lower()
        if kind in ("allow_once", "allow"):
            oid = str(opt.get("optionId") or "")
            if oid:
                return oid
    if allow_any_safe:
        for opt in options:
            if not isinstance(opt, dict):
                continue
            kind = str(opt.get("kind") or "").lower()
            if kind in ("reject_once", "reject", "cancel", "deny"):
                continue
            oid = str(opt.get("optionId") or "")
            if oid:
                return oid
    return None


def _stream_antigravity_acp_chat(
    *,
    exe: str,
    spec: LocalAgentSpec,
    prompt: str,
    cwd: str,
    permission_mode: str | None,
    model_id: str | None,
    meta: dict[str, Any],
    approval_manager=None,
    skybot_session_id: str | None = None,
    project_id: str | None = None,
    reasoning_effort: str | None = None,
    workspace_mode: str | None = None,
    on_complete=None,
    managed_run=None,
) -> Generator[dict[str, Any], None, None]:
    """通过标准 ACP (Agent Client Protocol) NDJSON JSON-RPC 2.0 驱动本机 `agy acp`。

    严格对齐 Orca 规范：
    1. 仅拉起本机官方 `agy acp` 子进程，绝不读取/提取任何 OAuth 凭证；
    2. 清洗冲突的 `GOOGLE_*` / `GEMINI_API_KEY` / `AGY_ACP_*` 环境变量并设置 `AGY_CLI_DISABLE_AUTO_UPDATE=true`；
    3. 按序执行 `initialize` -> `session/new` -> 可选 `session/set_config_option(model/mode/thought_level)` -> `session/prompt`；
    4. 将 `session/update` 通知流实时翻译为 Skybot 标准 SSE 事件，结束后 `session/close` 并优雅回收子进程。
    """
    trace: list[dict[str, Any]] = []
    answer_parts: list[str] = []
    responding_announced = False
    started = time.perf_counter()

    clean_model = (model_id or "").strip()
    if clean_model.lower() in ("", "auto", "default"):
        clean_model = ""
    ledger_model = clean_model or f"{spec.id}:default"

    def _record(status: str, error_code: str | None = None) -> None:
        dur_ms = int(round((time.perf_counter() - started) * 1000))
        usage_ledger.record(
            channel="local_cli",
            agent_id=spec.id,
            model_id=ledger_model,
            bot_id=meta.get("bot_id"),
            session_id=skybot_session_id,
            project_id=project_id,
            workspace_mode=workspace_mode,
            reasoning_effort=reasoning_effort,
            status="error" if status == "error" else "ok",
            duration_ms=dur_ms,
            estimated_cost_usd=0.0,
            error_code=error_code,
        )
        if project_id:
            try:
                project_monitor_store.record_audit_event(
                    project_id,
                    tool_name=f"local_cli:{spec.id}",
                    category="mcp",
                    bot_id=meta.get("bot_id"),
                    session_id=skybot_session_id,
                    args={"protocol": "acp", "cwd": cwd, "model": clean_model or "default"},
                    exit_code=1 if status == "error" else 0,
                    status="error" if status == "error" else "ok",
                    duration_ms=dur_ms,
                    summary=error_code or f"{spec.name} ACP 执行完成",
                )
            except Exception:
                pass

    init_trace = {
        "type": "tool_call",
        "name": f"local_cli:{spec.id}",
        "args": {
            "protocol": "acp",
            "cwd": cwd,
            "model": clean_model or "default",
            "permission": permission_mode or "accept_edits",
        },
    }
    trace.append(init_trace)
    yield {"type": "trace", "item": init_trace, **meta}

    env = _sanitize_antigravity_env()
    proc: subprocess.Popen[str] | None = None
    stderr_lines: list[str] = []
    next_id = 0
    session_id: str | None = None

    def _send(payload: dict[str, Any]) -> None:
        assert proc is not None and proc.stdin is not None
        proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
        proc.stdin.flush()

    def _next_req_id() -> int:
        nonlocal next_id
        next_id += 1
        return next_id

    def _handle_server_request(msg: dict[str, Any]) -> Generator[dict[str, Any], None, None]:
        req_id = msg.get("id")
        method = str(msg.get("method") or "")
        params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
        if method == "session/request_permission":
            tool_call = params.get("toolCall") if isinstance(params.get("toolCall"), dict) else {}
            tool_call_id = str(tool_call.get("toolCallId") or "")
            options = params.get("options") if isinstance(params.get("options"), list) else []
            # 对齐 Orca antigravity-dialect：interaction_ 问题永不自动放行；有安全警告的不自动放行
            chosen_option_id: str | None = None
            eff_mode = (permission_mode or "accept_edits").strip().lower()
            can_modify = workspace_mode != "flow" and eff_mode not in ("readonly", "own")
            if (
                can_modify
                and eff_mode in ("full_access", "full-access", "auto", "auto_approve", "yolo")
                and not tool_call_id.startswith("interaction_")
            ):
                chosen_option_id = _pick_acp_allow_option(options, allow_any_safe=False)
            elif (
                can_modify
                and not managed_run
                and not tool_call_id.startswith("interaction_")
                and approval_manager is not None
                and approval_manager.is_session_allowed(
                    skybot_session_id,
                    str(tool_call.get("title") or tool_call.get("name") or "agy:action"),
                )
            ):
                chosen_option_id = _pick_acp_allow_option(options, allow_any_safe=True)
            elif can_modify and approval_manager is not None and options:
                tool_title = str(tool_call.get("title") or tool_call.get("name") or "agy:action")
                raw_input = tool_call.get("rawInput") if isinstance(tool_call.get("rawInput"), dict) else {}
                risk = "exec" if any(k in tool_title.lower() for k in ("command", "bash", "shell", "exec", "run")) else "write"
                pending = approval_manager.create(
                    tool=tool_title,
                    args=raw_input,
                    risk=risk,
                    summary=f"Antigravity 请求权限：{tool_title}",
                    bot_id=meta.get("bot_id"),
                    session_id=skybot_session_id,
                    project_id=project_id,
                )
                yield {
                    "type": "approval_required",
                    "approval_id": pending.id,
                    "tool": tool_title,
                    "args": raw_input,
                    "risk": pending.risk,
                    "summary": pending.summary,
                    **meta,
                }
                yield {
                    "type": "status",
                    "phase": "tool_running",
                    "detail": f"等待审批 · {tool_title}",
                    **meta,
                }
                try:
                    decision = approval_manager.wait(pending.id)
                except GeneratorExit:
                    approval_manager.cancel(pending.id)
                    raise
                yield {
                    "type": "approval_resolved",
                    "approval_id": pending.id,
                    "decision": decision,
                    "tool": tool_title,
                    **meta,
                }
                if decision == "approved":
                    chosen_option_id = _pick_acp_allow_option(options, allow_any_safe=not managed_run)

            if chosen_option_id:
                result = {"outcome": {"outcome": "selected", "optionId": chosen_option_id}}
            else:
                result = {"outcome": {"outcome": "cancelled"}}
            _send({"jsonrpc": "2.0", "id": req_id, "result": result})
        else:
            _send({
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Method not supported by Skybot ACP client: {method}"},
            })

    def _wait_response(expected_id: int):
        assert proc is not None and proc.stdout is not None
        for raw_line in proc.stdout:
            line = raw_line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(msg, dict):
                continue
            if "id" in msg and "method" in msg:
                yield from _handle_server_request(msg)
                continue
            if msg.get("id") == expected_id:
                return msg
        raise RuntimeError("Antigravity ACP 进程在返回响应前意外退出")

    try:
        proc = subprocess.Popen(
            [exe, "acp"],
            cwd=cwd,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )

        if managed_run:
            managed_run.attach(proc)

        # 异步消费 stderr，防止管道缓冲区满造成子进程阻塞
        def _drain_stderr() -> None:
            if not proc or not proc.stderr:
                return
            for err_line in proc.stderr:
                cleaned = err_line.strip()
                if cleaned:
                    stderr_lines.append(cleaned)
                    if len(stderr_lines) > 30:
                        del stderr_lines[:-30]

        stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
        stderr_thread.start()

        # 1. ACP initialize 握手
        init_id = _next_req_id()
        _send({
            "jsonrpc": "2.0",
            "id": init_id,
            "method": "initialize",
            "params": {
                "protocolVersion": 1,
                "clientCapabilities": {
                    "fs": {"readTextFile": False, "writeTextFile": False},
                    "terminal": False,
                },
                "clientInfo": {"name": "skybot", "version": "1.0.0"},
            },
        })
        init_resp = yield from _wait_response(init_id)
        if "error" in init_resp:
            _record("error", "acp_init_failed")
            yield {"type": "error", "message": f"Antigravity 初始化失败：{_format_acp_error(init_resp['error'])}", "retryable": True, **meta}
            return

        # 2. session/new 创建临时隔离会话
        new_id = _next_req_id()
        _send({
            "jsonrpc": "2.0",
            "id": new_id,
            "method": "session/new",
            "params": {"cwd": cwd, "mcpServers": []},
        })
        new_resp = yield from _wait_response(new_id)
        if "error" in new_resp:
            _record("error", "acp_session_failed")
            yield {"type": "error", "message": f"Antigravity 创建会话失败：{_format_acp_error(new_resp['error'])}", "retryable": True, **meta}
            return
        new_result = new_resp.get("result") if isinstance(new_resp.get("result"), dict) else {}
        session_id = str(new_result.get("sessionId") or "")
        if not session_id:
            _record("error", "acp_no_session")
            yield {"type": "error", "message": "Antigravity 未返回有效的 sessionId", "retryable": True, **meta}
            return

        # 3. 按需切换模型（优先使用 configOptions 的 model 选项）
        if clean_model:
            cfg_options = new_result.get("configOptions") if isinstance(new_result.get("configOptions"), list) else []
            model_cfg = next(
                (
                    opt for opt in cfg_options
                    if isinstance(opt, dict) and (opt.get("id") == "model" or opt.get("category") == "model")
                ),
                None,
            )
            set_model_id = _next_req_id()
            if model_cfg:
                _send({
                    "jsonrpc": "2.0",
                    "id": set_model_id,
                    "method": "session/set_config_option",
                    "params": {
                        "sessionId": session_id,
                        "configId": str(model_cfg.get("id") or "model"),
                        "value": clean_model,
                    },
                })
            else:
                _send({
                    "jsonrpc": "2.0",
                    "id": set_model_id,
                    "method": "session/set_model",
                    "params": {"sessionId": session_id, "modelId": clean_model},
                })
            set_resp = yield from _wait_response(set_model_id)
            if "error" in set_resp:
                logger.warning(f"[Antigravity ACP] 切换模型 {clean_model!r} 失败，回退默认模型：{set_resp['error']}")

        # 4. 同步权限模式到 ACP mode（包含 Flow readonly 与 Studio 5 级水位）
        acp_mode_map = {
            "ask": "default",
            "readonly": "default",
            "own": "default",
            "accept_edits": "accept-edits",
            "accept-edits": "accept-edits",
            "full_access": "auto",
            "auto": "auto",
            "full-access": "auto",
        }
        target_mode = acp_mode_map.get((permission_mode or "").strip().lower())
        # In managed mode never guess a mode ID or silently accept auto edits.
        if managed_run:
            target_mode = None
            mode_cfg = next((opt for opt in new_result.get("configOptions", [])
                             if opt.get("id") == "mode"), {})
            current = mode_cfg.get("currentValue") or (new_result.get("modes") or {}).get("currentModeId")
            if permission_mode == "ask" and current in ("auto", "accept-edits", "full_access"):
                yield {"type": "error", "message": "unsupported ACP approval mode", **meta}
                return
        if target_mode:
            mode_req_id = _next_req_id()
            _send({
                "jsonrpc": "2.0",
                "id": mode_req_id,
                "method": "session/set_config_option",
                "params": {"sessionId": session_id, "configId": "mode", "value": target_mode},
            })
            yield from _wait_response(mode_req_id)

        # 4b. 可选：若服务端声明了 thought_level / reasoning_effort 配置项，透传思考强度
        clean_effort = (reasoning_effort or "").strip().lower()
        if clean_effort:
            cfg_options = new_result.get("configOptions") if isinstance(new_result.get("configOptions"), list) else []
            effort_cfg = next(
                (
                    opt for opt in cfg_options
                    if isinstance(opt, dict) and (
                        opt.get("id") in ("thought_level", "reasoning_effort", "thinking")
                        or opt.get("category") in ("thought_level", "reasoning")
                    )
                ),
                None,
            )
            if effort_cfg:
                effort_req_id = _next_req_id()
                _send({
                    "jsonrpc": "2.0",
                    "id": effort_req_id,
                    "method": "session/set_config_option",
                    "params": {
                        "sessionId": session_id,
                        "configId": str(effort_cfg.get("id") or "thought_level"),
                        "value": clean_effort,
                    },
                })
                effort_resp = yield from _wait_response(effort_req_id)
                if "error" in effort_resp:
                    logger.debug(f"[Antigravity ACP] 设置思考强度 {clean_effort!r} 未生效：{effort_resp['error']}")

        # 5. 发送 session/prompt 并实时流式读取 session/update 通知
        prompt_id = _next_req_id()
        _send({
            "jsonrpc": "2.0",
            "id": prompt_id,
            "method": "session/prompt",
            "params": {
                "sessionId": session_id,
                "prompt": [{"type": "text", "text": prompt}],
            },
        })

        assert proc.stdout is not None
        prompt_error: str | None = "ACP interrupted" if managed_run else None
        for raw_line in proc.stdout:
            line = raw_line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(msg, dict):
                continue

            # 服务端反向请求（如权限询问）
            if "id" in msg and "method" in msg:
                yield from _handle_server_request(msg)
                continue

            # 流式事件通知
            if msg.get("method") == "session/update":
                params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
                update = params.get("update") if isinstance(params.get("update"), dict) else {}
                u_type = str(update.get("sessionUpdate") or "")

                if u_type == "agent_message_chunk":
                    content = update.get("content") if isinstance(update.get("content"), dict) else {}
                    if content.get("type") == "text" and content.get("text"):
                        text = str(content["text"])
                        if not responding_announced:
                            responding_announced = True
                            yield {"type": "status", "phase": "responding", **meta}
                        answer_parts.append(text)
                        yield {"type": "delta", "text": text, **meta}
                elif u_type == "tool_call":
                    tool_title = str(update.get("title") or update.get("name") or "agy:tool")
                    t_item = {
                        "type": "tool_call",
                        "name": tool_title,
                        "args": update.get("rawInput") if isinstance(update.get("rawInput"), dict) else {},
                    }
                    trace.append(t_item)
                    yield {"type": "status", "phase": "tool_running", "detail": tool_title, **meta}
                    yield {"type": "trace", "item": t_item, **meta}
                elif u_type == "tool_call_update":
                    t_status = str(update.get("status") or "").lower()
                    if t_status in ("completed", "failed", "error"):
                        tool_title = str(update.get("title") or update.get("toolCallId") or "agy:tool")
                        raw_out = update.get("rawOutput")
                        out_preview = (
                            json.dumps(raw_out, ensure_ascii=False)[:300]
                            if isinstance(raw_out, (dict, list))
                            else str(raw_out or t_status)[:300]
                        )
                        t_item = {
                            "type": "tool_result",
                            "name": tool_title,
                            "content": out_preview,
                            "duration_ms": None,
                        }
                        trace.append(t_item)
                        yield {"type": "trace", "item": t_item, **meta}
                        if project_id:
                            try:
                                project_monitor_store.record_audit_event(
                                    project_id,
                                    tool_name=tool_title,
                                    bot_id=meta.get("bot_id"),
                                    session_id=skybot_session_id,
                                    args=update.get("rawInput") if isinstance(update.get("rawInput"), dict) else {},
                                    status="error" if t_status in ("failed", "error") else "ok",
                                    summary=out_preview,
                                )
                            except Exception:
                                pass
                continue

            # 本轮 prompt 完成响应
            if msg.get("id") == prompt_id:
                prompt_error = None
                if managed_run and (msg.get("result") or {}).get("stopReason") != "end_turn":
                    prompt_error = "ACP interrupted"
                if "error" in msg:
                    prompt_error = _format_acp_error(msg["error"])
                break

        # 6. 礼貌关闭临时会话
        if session_id and proc.poll() is None:
            try:
                close_id = _next_req_id()
                _send({"jsonrpc": "2.0", "id": close_id, "method": "session/close", "params": {"sessionId": session_id}})
            except Exception:
                pass

        duration_ms = int(round((time.perf_counter() - started) * 1000))
        final_answer = "".join(answer_parts).strip()

        if managed_run and proc.poll() not in (None, 0):
            prompt_error = prompt_error or "ACP abnormal exit"
        if managed_run and not final_answer and not prompt_error:
            prompt_error = "ACP empty response"
        if prompt_error and (managed_run or not final_answer):
            _record("error", "acp_prompt_failed")
            yield {"type": "error", "message": f"Antigravity 执行失败：{prompt_error}", "retryable": True, **meta}
            return

        if not final_answer and stderr_lines:
            err_tail = " | ".join(stderr_lines[-3:])[:400]
            _record("error", "acp_empty_response")
            yield {"type": "error", "message": f"Antigravity 未返回回答：{err_tail}", "retryable": True, **meta}
            return

        done_trace = {
            "type": "tool_result",
            "name": f"local_cli:{spec.id}",
            "content": f"{spec.name} ACP 执行完成",
            "duration_ms": duration_ms,
        }
        trace.append(done_trace)
        yield {"type": "trace", "item": done_trace, **meta}

        if not final_answer:
            final_answer = f"（{spec.name} 已执行完成，但未返回文本内容。）"
            yield {"type": "delta", "text": final_answer, **meta}

        if callable(on_complete):
            on_complete(final_answer)

        _record("ok")
        ctx_metrics = build_context_metrics(
            messages=[{"role": "user", "content": prompt}, {"role": "assistant", "content": final_answer}],
            system_prompt=None,
            model_id=model_id,
            provider=spec.id,
            usage=None,
        )
        yield {"type": "done", "answer": final_answer, "trace": trace, **ctx_metrics, **meta}

    except GeneratorExit:
        if not managed_run and proc and proc.poll() is None:
            proc.terminate()
        raise
    except Exception as e:
        err_tail = (" | ".join(stderr_lines[-2:]))[:200] if stderr_lines else ""
        detail = f"{type(e).__name__}: {e}" + (f" ({err_tail})" if err_tail else "")
        if not managed_run:
            logger.warning(f"[Antigravity ACP] 调用失败：{detail}")
        _record("error", "acp_exception")
        yield {"type": "error", "message": f"Antigravity ACP 调用失败：{detail}", "retryable": True, **meta}
    finally:
        if managed_run:
            managed_run.stop()
        if proc is not None:
            try:
                if proc.stdin and not proc.stdin.closed:
                    proc.stdin.close()
            except Exception:
                pass
            if proc.poll() is None:
                try:
                    proc.terminate()
                    proc.wait(timeout=3)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass


def stream_local_cli_chat(
    *,
    agent_id: str,
    question: str,
    history: list[dict[str, str]],
    system_prompt: str | None = None,
    user_context: dict | None = None,
    bot_id: str | None = None,
    workspace_root: str | None = None,
    permission_mode: str | None = None,
    model_id: str | None = None,
    approval_manager=None,
    session_id: str | None = None,
    project_id: str | None = None,
    reasoning_effort: str | None = None,
    workspace_mode: str | None = None,
    on_complete=None,
    managed_run=None,
    resume_id=None,
) -> Generator[dict[str, Any], None, None]:
    """驱动本机已安装的官方 CLI，将流式输出实时转换为 Skybot 标准 SSE 事件。"""
    run_id = uuid.uuid4().hex[:12]
    meta = {"run_id": run_id, "bot_id": bot_id}
    spec = _SPEC_BY_ID.get(agent_id)
    eff_ws_mode = (
        workspace_mode
        if workspace_mode in ("flow", "studio")
        else ("studio" if project_id else "flow")
    )
    effective_perm = "readonly" if eff_ws_mode == "flow" and not managed_run else permission_mode
    clean_model = (model_id or "").strip()
    if clean_model.lower() in ("", "auto", "default"):
        clean_model = ""
    ledger_model = clean_model or f"{agent_id}:default"

    def _record_cli(
        status: str,
        *,
        dur_ms: int = 0,
        error_code: str | None = None,
        usage: dict[str, int] | None = None,
    ) -> None:
        u = usage or {}
        usage_ledger.record(
            channel="local_cli",
            agent_id=spec.id if spec else agent_id,
            model_id=ledger_model,
            bot_id=bot_id,
            session_id=session_id,
            project_id=project_id,
            workspace_mode=eff_ws_mode,
            reasoning_effort=reasoning_effort,
            status="error" if status == "error" else "ok",
            duration_ms=dur_ms,
            input_tokens=u.get("input_tokens", 0),
            output_tokens=u.get("output_tokens", 0),
            reasoning_tokens=u.get("reasoning_tokens", 0),
            cache_read_tokens=u.get("cache_read_tokens", 0),
            cache_write_tokens=u.get("cache_write_tokens", 0),
            estimated_cost_usd=0.0,
            error_code=error_code,
        )
        if project_id:
            try:
                project_monitor_store.record_audit_event(
                    project_id,
                    tool_name=f"local_cli:{spec.id}" if spec else f"local_cli:{agent_id}",
                    category="mcp",
                    bot_id=bot_id,
                    session_id=session_id,
                    args={"model": ledger_model, "permission": effective_perm},
                    exit_code=1 if status == "error" else 0,
                    status="error" if status == "error" else "ok",
                    duration_ms=dur_ms,
                    summary=error_code or "本地 CLI 对话执行",
                )
            except Exception:
                pass

    if spec is None:
        _record_cli("error", error_code="unknown_cli_agent")
        yield {"type": "error", "message": f"未知的本地 CLI 代理：{agent_id}", "retryable": False, **meta}
        return

    exe = resolve_executable(spec.command)
    if not exe:
        if managed_run:
            yield {"type": "error", "code": "unavailable", "message": f"本机未找到 {agent_id}，请先安装。",
                   "retryable": False, **meta}
            return
        _record_cli("error", error_code="cli_not_installed")
        yield {
            "type": "error",
            "message": f"本机未检测到 {spec.name}（命令 `{spec.command}` 不在 PATH 中），请先安装并登录。",
            "retryable": False,
            **meta,
        }
        return

    if not spec.chat_supported:
        _record_cli("error", error_code="cli_chat_unsupported")
        yield {
            "type": "error",
            "message": f"{spec.name} 当前仅检测到安装，暂未接入结构化聊天管道（支持 Claude / Codex / Gemini CLI / OpenCode）。",
            "retryable": False,
            **meta,
        }
        return

    yield {"type": "status", "phase": "thinking", **meta}

    prompt = _build_cli_prompt(
        question,
        history,
        system_prompt,
        user_context,
        include_system_in_prompt=(agent_id != "claude"),
    )

    if managed_run and (not workspace_root or not os.path.isdir(workspace_root)):
        yield {"type": "error", "message": "Invalid cwd", **meta}
        return
    cwd = workspace_root if (workspace_root and os.path.isdir(workspace_root)) else str(_PROJECT_ROOT)

    if agent_id == "agy":
        yield from _stream_antigravity_acp_chat(
            exe=exe,
            spec=spec,
            prompt=prompt,
            cwd=cwd,
            permission_mode=effective_perm,
            model_id=model_id,
            meta=meta,
            approval_manager=approval_manager,
            skybot_session_id=session_id,
            project_id=project_id,
            reasoning_effort=reasoning_effort,
            workspace_mode=eff_ws_mode,
            on_complete=on_complete,
            managed_run=managed_run,
        )
        return

    try:
        cmd, env, stdin_text = _build_command_and_env(
            agent_id,
            exe,
            prompt,
            system_prompt=system_prompt,
            permission_mode=effective_perm,
            model_id=model_id,
            resume_id=resume_id,
        )
    except ValueError as e:
        _record_cli("error", error_code="cli_invalid_config")
        yield {"type": "error", "message": str(e), "retryable": False, **meta}
        return

    trace: list[dict[str, Any]] = []
    answer_parts: list[str] = []
    responding_announced = False
    started = time.perf_counter()
    cli_usage: dict[str, int] = {}

    # 记录一条可见的本地 CLI 代理调用轨迹，方便哥哥在界面上直观看到正在驱动哪一个本地 CLI
    init_trace = {
        "type": "tool_call",
        "name": f"local_cli:{spec.id}",
        "args": {"cwd": cwd, "permission": effective_perm or "accept_edits"},
    }
    trace.append(init_trace)
    yield {"type": "trace", "item": init_trace, **meta}

    proc: subprocess.Popen[str] | None = None
    try:
        proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            env=env,
            stdin=subprocess.PIPE if stdin_text is not None else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )

        stderr_tail = []
        completed = False
        if managed_run:
            managed_run.attach(proc)

            def drain():
                for line in proc.stderr:
                    stderr_tail.append(line[-500:])
                    del stderr_tail[:-10]

            stderr_thread = threading.Thread(target=drain, daemon=True)
            stderr_thread.start()

        if stdin_text is not None and proc.stdin is not None:
            proc.stdin.write(stdin_text)
            proc.stdin.close()

        assert proc.stdout is not None
        for raw_line in proc.stdout:
            line = raw_line.rstrip("\r\n")
            if not line:
                continue

            if agent_id == "claude":
                try:
                    ev = json.loads(line)
                except json.JSONDecodeError:
                    continue
                ev_type = ev.get("type")
                if ev_type == "assistant":
                    msg = ev.get("message") or {}
                    for block in msg.get("content") or []:
                        if not isinstance(block, dict):
                            continue
                        btype = block.get("type")
                        if btype == "text" and block.get("text"):
                            text = str(block["text"])
                            if not responding_announced:
                                responding_announced = True
                                yield {"type": "status", "phase": "responding", **meta}
                            answer_parts.append(text)
                            yield {"type": "delta", "text": text, **meta}
                        elif btype == "tool_use":
                            t_item = {
                                "type": "tool_call",
                                "name": str(block.get("name") or "tool"),
                                "args": block.get("input") if isinstance(block.get("input"), dict) else {},
                            }
                            trace.append(t_item)
                            if project_id:
                                try:
                                    project_monitor_store.record_audit_event(
                                        project_id,
                                        tool_name=t_item["name"],
                                        bot_id=bot_id,
                                        session_id=session_id,
                                        args=t_item["args"],
                                        status="ok",
                                        summary=f"Claude 工具调用：{t_item['name']}",
                                    )
                                except Exception:
                                    pass
                            yield {"type": "status", "phase": "tool_running", "detail": t_item["name"], **meta}
                            yield {"type": "trace", "item": t_item, **meta}
                elif ev_type == "result":
                    u = ev.get("usage") if isinstance(ev.get("usage"), dict) else {}
                    if u:
                        cli_usage = {
                            "input_tokens": int(u.get("input_tokens") or 0),
                            "output_tokens": int(u.get("output_tokens") or 0),
                            "cache_read_tokens": int(u.get("cache_read_input_tokens") or 0),
                            "cache_write_tokens": int(u.get("cache_creation_input_tokens") or 0),
                        }
                    if ev.get("result") and not answer_parts:
                        text = str(ev["result"])
                        if not responding_announced:
                            responding_announced = True
                            yield {"type": "status", "phase": "responding", **meta}
                        answer_parts.append(text)
                        yield {"type": "delta", "text": text, **meta}

            elif agent_id == "codex":
                try:
                    ev = json.loads(line)
                except json.JSONDecodeError:
                    continue
                ev_type = ev.get("type")
                item = ev.get("item") if isinstance(ev.get("item"), dict) else {}
                item_type = item.get("type")
                if managed_run and ev_type == "thread.started":
                    meta["thread_id"] = ev.get("thread_id")
                elif managed_run and ev_type == "turn.failed":
                    yield {"type": "error", "message": str(ev.get("error")), **meta}
                    return
                elif ev_type == "item.completed" and item_type == "agent_message":
                    text = str(item.get("text") or "")
                    if text:
                        if not responding_announced:
                            responding_announced = True
                            yield {"type": "status", "phase": "responding", **meta}
                        answer_parts.append(text)
                        yield {"type": "delta", "text": text, **meta}
                elif ev_type == "item.started" and item_type == "command_execution":
                    cmd_str = str(item.get("command") or "")
                    t_item = {"type": "tool_call", "name": "codex:shell", "args": {"command": cmd_str}}
                    trace.append(t_item)
                    yield {"type": "status", "phase": "tool_running", "detail": "codex:shell", **meta}
                    yield {"type": "trace", "item": t_item, **meta}
                elif ev_type == "item.completed" and item_type == "command_execution":
                    out = str(item.get("aggregated_output") or "")[:300]
                    t_item = {"type": "tool_result", "name": "codex:shell", "content": out, "duration_ms": None}
                    trace.append(t_item)
                    if project_id:
                        raw_exit = item.get("exit_code")
                        try:
                            parsed_exit = int(raw_exit) if raw_exit is not None else 0
                        except (TypeError, ValueError):
                            parsed_exit = 0
                        try:
                            project_monitor_store.record_audit_event(
                                project_id,
                                tool_name="codex:shell",
                                category="shell",
                                bot_id=bot_id,
                                session_id=session_id,
                                args={"command": str(item.get("command") or "")},
                                exit_code=parsed_exit,
                                status="error" if parsed_exit != 0 else "ok",
                                summary=out,
                            )
                        except Exception:
                            pass
                    yield {"type": "trace", "item": t_item, **meta}
                elif ev_type == "turn.completed":
                    completed = True
                    u = ev.get("usage") if isinstance(ev.get("usage"), dict) else {}
                    if u:
                        cli_usage = {
                            "input_tokens": int(u.get("input_tokens") or 0),
                            "output_tokens": int(u.get("output_tokens") or 0),
                            "cache_read_tokens": int(u.get("cached_input_tokens") or 0),
                        }
                elif ev_type == "error":
                    err_msg = str(ev.get("message") or "Codex 执行失败")
                    _record_cli(
                        "error",
                        dur_ms=int(round((time.perf_counter() - started) * 1000)),
                        error_code="cli_stream_error",
                        usage=cli_usage,
                    )
                    yield {"type": "error", "message": err_msg, "retryable": True, **meta}
                    return

            else:
                # gemini / opencode 等纯文本流式输出
                if not responding_announced:
                    responding_announced = True
                    yield {"type": "status", "phase": "responding", **meta}
                chunk = line + "\n"
                answer_parts.append(chunk)
                yield {"type": "delta", "text": chunk, **meta}

        if managed_run:
            stderr_thread.join(timeout=1)
            stderr_text = "".join(stderr_tail)
        else:
            stderr_text = proc.stderr.read().strip() if proc.stderr else ""
        returncode = proc.wait(timeout=10)
        duration_ms = int(round((time.perf_counter() - started) * 1000))

        final_answer = "".join(answer_parts).strip()
        if managed_run and (returncode != 0 or not completed or not final_answer):
            _record_cli("error", dur_ms=duration_ms, error_code="cli_incomplete", usage=cli_usage)
            yield {"type": "error", "message": stderr_text or "CLI interrupted", **meta}
            return
        if returncode != 0 and not final_answer:
            err_msg = stderr_text[:400] or f"{spec.name} 异常退出（退出码 {returncode}），请确认本机已完成官方账号登录。"
            _record_cli("error", dur_ms=duration_ms, error_code="cli_nonzero_exit", usage=cli_usage)
            yield {"type": "error", "message": err_msg, "retryable": True, **meta}
            return

        done_trace = {
            "type": "tool_result",
            "name": f"local_cli:{spec.id}",
            "content": f"{spec.name} 执行完成（exit={returncode}）",
            "duration_ms": duration_ms,
        }
        trace.append(done_trace)
        yield {"type": "trace", "item": done_trace, **meta}

        if not final_answer:
            final_answer = f"（{spec.name} 已执行完成，但未返回文本内容。）"
            yield {"type": "delta", "text": final_answer, **meta}

        if callable(on_complete):
            on_complete(final_answer)

        _record_cli("ok", dur_ms=duration_ms, usage=cli_usage)
        ctx_metrics = build_context_metrics(
            messages=[*history, {"role": "user", "content": question}, {"role": "assistant", "content": final_answer}],
            system_prompt=system_prompt,
            model_id=model_id,
            provider=spec.id,
            usage=cli_usage or None,
        )
        yield {"type": "done", "answer": final_answer, "trace": trace, **ctx_metrics, **meta}

    except GeneratorExit:
        if not managed_run and proc and proc.poll() is None:
            proc.terminate()
        raise
    except Exception as e:
        if not managed_run:
            logger.warning(f"[LocalCLI] 启动 {agent_id} 失败：{type(e).__name__}: {e}")
        _record_cli(
            "error",
            dur_ms=int(round((time.perf_counter() - started) * 1000)),
            error_code="cli_exception",
            usage=cli_usage,
        )
        yield {
            "type": "error",
            "message": f"启动本地 {spec.name} 失败：{type(e).__name__}: {e}",
            "retryable": True,
            **meta,
        }
    finally:
        if managed_run:
            managed_run.stop()
        if proc and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=3)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
