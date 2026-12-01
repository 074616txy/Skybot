# app/tools/calculator.py
# =====================================================
# 【内部工具】本地计算器。
#
# 放在 app/tools/ 而不是 app/mcp/：因为它是"本地 Python 函数"，
# 不通过网络连任何外部服务，属于 Agent 自己的"内部能力"。
# 这正是"内部工具"与"MCP 外部工具"的区别示范。
#
# 一个内部工具 = 三样东西：
#   1. DEFINITIONS：传给 LLM 的工具"说明书"（OpenAI Function Calling 格式）
#   2. execute()：真正干活的 Python 函数
#   3. 一个名字（如 local_calculate），让 LLM 能指认它
# =====================================================

import re

from pydantic import BaseModel, ConfigDict, Field, StrictStr


# 参数模型：真正执行前用 Pydantic 校验一遍（见 app/tools/validation.py）。
#  - StrictStr：数字/布尔不能被"顺手"转成字符串，类型错了就要报错；
#  - min_length=1：空表达式没有意义，直接拒；
#  - extra="forbid"：模型多塞字段（比如 expression 之外又给了 path）一律拒绝。
class CalculateArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expression: StrictStr = Field(
        min_length=1,
        description="要计算的数学表达式，如 '7 * 8'。仅支持 + - * / // % 与括号。",
    )


# 工具名（前缀 local_ 表示"内部/本地工具"，方便 agent 统一分发时分辨来源）
TOOL_NAME = "local_calculate"

# 工具定义：告诉 LLM 这个工具是干嘛的、要传什么参数（JSON Schema 格式）
CALCULATOR_DEFINITION = {
    "type": "function",
    "function": {
        "name": TOOL_NAME,
        "description": (
            "算术计算器，支持四则运算、取整、求余。"
            "当用户想算数学题时调用它。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "expression": {
                    "type": "string",
                    "description": "要计算的数学表达式，如 '7 * 8' 或 '10 + 5'。仅支持 + - * /、取整 //、求余 %。不要包含变量名。",
                }
            },
            "required": ["expression"],
        },
    },
}

# 把本工具的定义暴露给统一注册处（agent 会把所有工具的 DEFINITION 合并传给 LLM）
LOCAL_TOOL_DEFINITIONS = [CALCULATOR_DEFINITION]


def _safe_eval(expr: str):
    """安全地计算一个表达式。

    绝不能用 eval()（会执行任意代码，有安全风险）。
    这里先把表达式里的数字、运算符等"白名单字符"过滤出来，
    只允许 数字 和 + - * / ( ) % // 空格，再交给 Python 计算。
    """
    cleaned = re.sub(r"[^0-9+\-*/().%\s]", "", expr)
    # 用 eval 但只作用于清洗后的、纯数字和运算符的字符串（无任何标识符）
    # 因为已经剔除了字母、下划线等，这里不可能被执行函数/变量名，相对安全。
    # 真实项目建议用 ast 解析或用专门的表达式求值库；此 demo 用白名单清洗即可。
    result = eval(cleaned)  # noqa: S307
    # 尽量返回整数形式（如果是整数结果就不要 .0）
    if isinstance(result, float) and result.is_integer():
        result = int(result)
    return result


def execute(expression: str) -> str:
    """真正执行内部工具的 Python 函数：输入表达式，返回计算结果字符串。"""
    try:
        return str(_safe_eval(expression))
    except Exception as e:
        return f"计算失败：{e}"