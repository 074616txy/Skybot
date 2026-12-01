from typing import Literal, Optional

from pydantic import BaseModel

# 定义请求和响应模型：规定 /chat 接口接收什么、返回什么。
# 由 pydantic 自动做参数校验，省去手动抛异常的代码。

class ChatRequest(BaseModel):
    question: str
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


class ChatResponse(BaseModel):
    answer: str
    # 本轮 agent 的动作轨迹（工具调用/结果/错误），默认空列表，保持向后兼容
    # pydantic 会把传入的 dict 自动转成 TraceItem 模型
    trace: list[TraceItem] = []