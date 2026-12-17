from typing import Literal, Optional

from pydantic import BaseModel

# 定义请求和响应模型：规定 /chat 接口接收什么、返回什么。
# 由 pydantic 自动做参数校验，省去手动抛异常的代码。

class ChatRequest(BaseModel):
    question: str
    agent_type: Literal["native", "codex", "agy"] = "native"
    cwd: str | None = None
    prompt_envelope: str | None = None
    # session_id：用来隔离会话记忆。同一 ID 共享一份记忆，不同 ID 完全隔离。
    # 客户端每次请求带上自己的会话 ID 即可。不给时默认 "default"（单会话场景）。
    session_id: str = "default"
    # user_context：客户端注入的"当前用户/场景背景信息"，如 {"nickname":"小明","preference":"喜欢数码产品"}。
    # 会作为 system 角色拼进本轮 prompt，让 agent 回答时"知道这个用户是谁、在意什么"。
    # 由客户端按用户组装、每轮携带；不写入会话记忆（只当轮有效）。
    user_context: Optional[dict] = None
    # model_id：可选的模型档案 ID（见 GET /models）。不传 = 默认模型。
    # 只传 ID，不能传地址或密钥 —— 具体怎么连由服务端配置决定。
    model_id: Optional[str] = None

    # ------- 以下为对齐 Orca 体系的 P0 标准槽位（全部可选，旧客户端不传即可） -------
    # bot_id：本次对话归属的 bot。P0 只透传到 SSE 事件元信息里（前端靠它区分群聊里的谁）；
    # P1 起用它定位 data/bots/{bot_id}/ 下的人设与记忆。不传 = 沿用全局默认助手。
    bot_id: Optional[str] = None
    # project_id：可选的项目空间 ID。不传 = Bot 个人主聊天域；传了 = 该项目内的专属单聊（与主聊天隔离）。
    project_id: Optional[str] = None
    # mode：单聊 / 群聊。P0 只作为协议槽位透传，路由与 agent 行为暂不区分。
    mode: Literal["single", "group"] = "single"
    # permission_mode：前端请求的权限档位（兼容 Studio 5 级水位与传统后端档位）。
    permission_mode: Optional[
        Literal[
            "read_only",
            "own",
            "same_as_chat",
            "ask",
            "accept_edits",
            "accept-edits",
            "auto",
            "auto_approve",
            "full_access",
            "full-access",
        ]
    ] = None
    # workspace_mode：DS-1 工作空间模式（flow 随行空间硬只读上限 / studio 工程舱）
    workspace_mode: Optional[Literal["flow", "studio"]] = None
    # write_scope：允许改写的目录范围（P2 文件编辑时由后端校验）。P0 仅落协议。
    write_scope: Optional[str] = None
    # system_prompt：P0 的兜底人设；P1 接管 data/bots/{bot_id}/SOUL.md 后作为覆盖项。
    # 留空（None 或全空白）时回退到内置 SYSTEM_PROMPT。
    system_prompt: Optional[str] = None

    # ------- P0-1 v1.1 L3 单会话临时覆盖（互不自动回落） -------
    # channel_override：显式覆盖本轮使用的额度通道（仅从下一条消息生效；None 表示跟随 Bot/全局默认）。
    channel_override: Optional[Literal["local_cli", "api"]] = None
    # cli_agent_override：当 channel_override=="local_cli" 时可指定目标 CLI（如 agy / codex / claude）。
    cli_agent_override: Optional[str] = None
    # reasoning_effort：单会话临时覆盖思考/推理强度（支持时透传给上游推理模型或 ACP）。
    reasoning_effort: Optional[Literal["off", "low", "medium", "high", "max"]] = None
    # is_steer：B2-1 标记本轮是否由用户中途「引导 (Steer)」触发。
    is_steer: bool = False
    # ------- B2-2：Git Worktree 并行隔离参数 -------
    worktree_mode: Optional[Literal["main", "existing", "new"]] = None
    worktree_path: Optional[str] = None
    worktree_branch: Optional[str] = None

    def check_stream_space(self):
        """Only invoked by explicit managed streams. /chat keeps its existing schema."""
        if (self.channel_override == "local_cli" or any(value is not None for value in (
            self.system_prompt, self.write_scope, self.cli_agent_override,
            self.worktree_mode, self.worktree_branch, self.worktree_path,
        ))):
            raise ValueError("managed fields cannot be overridden")
        if self.workspace_mode == "flow" and self.project_id:
            raise ValueError("flow has no project")
        if ((self.workspace_mode == "studio" and not (self.project_id or "").strip())
                or (self.workspace_mode == "flow" and self.bot_id is None)
                or (self.bot_id is not None and not self.bot_id.strip())):
            raise MissingStreamId()


class MissingStreamId(ValueError):
    """A conditional required field was missing or empty."""


# 单条工具调用轨迹。客户端靠它看到 agent 本轮"调用哪个工具、传什么参数、拿回什么结果"。
# type 用 Literal 限定为三种，pydantic 会校验非法值。
class TraceItem(BaseModel):
    type: Literal["tool_call", "tool_result", "error"]
    # tool_call / tool_result 时填工具名
    name: Optional[str] = None
    # tool_call 时填这次传入的参数
    args: Optional[dict] = None
    # tool_result 时填工具返回的结果文本
    content: Optional[str] = None
    # error 时填错误说明
    message: Optional[str] = None
    # duration_ms：工具执行耗时（毫秒）。只在 tool_result / error 上有值，
    # tool_call 为 None —— 工具还没跑，谈不上耗时。旧客户端不读它也不受影响。
    duration_ms: Optional[int] = None


class ChatResponse(BaseModel):
    answer: str
    # 本轮 agent 的动作轨迹（工具调用/结果/错误），默认空列表，保持向后兼容
    # pydantic 会把传入的 dict 自动转成 TraceItem 模型
    trace: list[TraceItem] = []