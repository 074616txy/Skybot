import logging
import os
from pathlib import Path

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parents[2]

# 加载 .env 中的环境变量，显式指定项目 .env 并覆盖残留系统环境变量
load_dotenv(dotenv_path=_PROJECT_ROOT / ".env", override=True)

logger = logging.getLogger(__name__)


def _env_float(name: str, default: float) -> float:
    """读浮点环境变量；没写或写坏都退回默认值，不让服务起不来。"""
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw)
    except ValueError:
        logger.warning(f"[配置] {name} 不是合法数字：{raw!r}，使用默认值 {default}")
        return default
    if value < 0:
        logger.warning(f"[配置] {name} 不能为负：{value}，使用默认值 {default}")
        return default
    return value


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw)
    except ValueError:
        logger.warning(f"[配置] {name} 不是合法整数：{raw!r}，使用默认值 {default}")
        return default
    if value < 0:
        logger.warning(f"[配置] {name} 不能为负：{value}，使用默认值 {default}")
        return default
    return value


LLM_API_KEY = os.getenv("LLM_API_KEY")
LLM_BASE_URL = os.getenv("LLM_BASE_URL")
LLM_MODEL = os.getenv("LLM_MODEL_ID")

# 可选 OpenAI 独立配置：当 .env 提供 OPENAI_API_KEY 与 OPENAI_MODEL_ID 时自动注册进可选模型表
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
OPENAI_BASE_URL = os.getenv("OPENAI_BASE_URL") or "https://api.openai.com/v1"
OPENAI_MODEL_ID = os.getenv("OPENAI_MODEL_ID")

# 可选模型配置（JSON 数组），每项：
#   {"id": "deepseek-chat", "label": "DeepSeek Chat", "model": "deepseek-chat",
#    "base_url": "https://api.deepseek.com/v1", "api_key": "..."}
# 不填就只有默认档；base_url / api_key 省略时继承上面的 LLM_*。
# 注意：密钥只留在服务端，GET /models 不会返回它。
LLM_MODELS = os.getenv("LLM_MODELS")

# 全局默认超时与重试次数（设计稿 P0-Step 1）：
#   连接超时 + 读取空闲超时（流式下同时约束首包等待与分片间空闲）；
#   重试次数默认 2（最多尝试 3 次）。单个档案可在 ModelProfile 上覆盖。
LLM_CONNECT_TIMEOUT = _env_float("LLM_CONNECT_TIMEOUT", 10.0)
LLM_READ_TIMEOUT = _env_float("LLM_READ_TIMEOUT", 30.0)
LLM_MAX_RETRIES = _env_int("LLM_MAX_RETRIES", 2)

# AIHOT 情报站的 MCP 端点（匿名可读，无需 API Key）
AIHOT_MCP_URL = os.getenv("AIHOT_MCP_URL", "https://aihot.news/api/mcp")

# 本地知识库根目录：放主人的 Markdown / TXT 资料，检索只读。
# 默认是项目下的 data/knowledge/（已被 .gitignore 忽略，用户资料不进库）；
# 想换目录就设环境变量 KNOWLEDGE_DIR。
KNOWLEDGE_DIR = os.getenv("KNOWLEDGE_DIR") or str(_PROJECT_ROOT / "data" / "knowledge")