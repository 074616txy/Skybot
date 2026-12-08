# Skybot Agent

Skybot v1 是一个面向个人开发者的多智能体 AI 工作站：前端采用暗黑极简 4 栏 React 19 工作台与 3D 活体豆豆眼灵动岛，后端基于 FastAPI 构建多供应商 LLM 抽象、项目空间隔离、多 Bot 协同编排、本地 CLI 代理驱动（含 Antigravity 原生 ACP、Codex、Claude、Gemini、OpenCode）与异步收件箱前哨。

> 核心设计区分：**由项目管理 Bot**——全局「团队成员」池维护所有已注册 Bot 及其个人主聊天；底部「项目空间」管理独立项目，其下属的项目群聊与项目内单聊统一绑定项目 `workspace_path` 并与 Bot 个人主聊天物理隔离。

---

## v1 核心能力总览

| 模块 | 说明 |
| --- | --- |
| **多供应商 LLM 与流式对话** | `POST /chat` 与 `POST /chat/stream`（SSE）；支持 DeepSeek / OpenAI / 兼容中转，连接池按 `(provider, base_url, api_key, timeouts)` 隔离，含分段超时、显式重试、异常脱敏与跨供应商同会话无感切换 |
| **工具系统与轻量 RAG** | 内置 `local_*` 工具（计算器、本地知识检索、项目工作区读写/列举/命令执行、主动请示主人 `local_ask_owner`）+ 外部 `aihot_*` MCP 工具；所有本地工具经 Pydantic `extra="forbid"` 严格校验并输出结构化 `Trace` |
| **权限档位与高危审批流** | 支持 `只读 / 智能护航 / 全自动`；触发写文件或命令执行时挂起生成内联审批卡片，并与顶部灵动岛和收件箱双向联动 |
| **Bot 目录与多会话持久化** | 每个 Bot 拥有独立目录 `data/bots/{bot_id}/`（`bot.json`、`SOUL.md`、`MEMORY.md`、`memory/`），人设读写带版本乐观锁，支持绑定专属厂商或本地 CLI 代理 |
| **项目空间与多 Bot 群聊** | 按 `project_id` 隔离项目文件夹、文件树预览、项目内单聊与多 Bot 群聊；群聊支持群级必有群主（`leader_id`）、`@Bot` 路由、未 `@` 时群主领衔全员跟进、API `local_handoff` 与 CLI `[SKYBOT_HANDOFF]` 接力（最多 3 跳防死循环） |
| **本地 CLI 订阅引擎** | 自动探测本机官方 CLI（`agy`、`claude`、`codex`、`gemini`、`opencode`），其中 Antigravity 通过清洗环境变量并直连官方 `agy acp` JSON-RPC 2.0 流式协议运行 |
| **收件箱 & 3D 灵动岛双层协同** | 灵动岛作为单焦点实时前哨，内置随鼠标追随与自动眨眼的 3D 豆豆眼 IP，遇到审批或 `needs_you` 自动弹窗一次支持 1 秒盲操并可点击空白暂存；收件箱沉淀全量待办、工具参数预览、往返时间线与后台自动唤醒 Bot 续跑 |

---

## 项目结构

```text
skybot-agent
├── app
│   ├── main.py                # FastAPI 主入口（/chat、/models、/bots、/projects、/groups、/inbox、/approvals、/local-agents、/ui）
│   ├── agents
│   │   ├── skybot.py          # API Agent 工具循环与 SSE 事件生成器
│   │   └── local_cli.py       # 本地 CLI 探测与流式适配器（含 agy acp JSON-RPC）
│   ├── bots/store.py          # Bot 目录读写与乐观锁持久化
│   ├── core
│   │   ├── config.py          # .env 加载与超时/重试/模型配置读取
│   │   ├── models.py          # ModelProfile 注册表与 Bot 厂商过滤
│   │   ├── approvals.py       # 高危工具挂起审批与收件箱事件钩子
│   │   ├── session_manager.py # 按 session_id 隔离会话（个人域 / 项目域）
│   │   └── llm/               # 多供应商抽象、连接池、重试策略、错误映射
│   ├── groups/store.py        # 群聊持久化（含群级 leader_id 与消息记录）
│   ├── inbox/store.py         # 收件箱待办、往返时间线与状态机
│   ├── knowledge/             # Markdown/TXT 分块与 jieba + BM25 检索
│   ├── mcp/aihot.py           # 外部 MCP 工具接入
│   ├── memory/                # 短期会话窗口与原子写盘存储
│   ├── orchestration/
│   │   └── group_runner.py    # 多 Bot 群聊双引擎（API+CLI）编排器
│   ├── projects/store.py      # 项目空间管理与目录浏览
│   ├── schemas/               # FastAPI Pydantic 请求/响应契约
│   ├── tools/                 # 计算器、知识检索、工作区工具、主动问主人工具、参数校验
│   └── web/                   # React 19 + TypeScript + Vite 5 + Zustand + Tailwind v4 前端与 dist 产物
├── docs/tasks.md              # Skybot 任务追踪与 v1 封板验收记录
├── tests/                     # 后端与 UI 自动化测试套件
├── start.ps1 / start.bat      # 一键同时启动后端 + 前端（支持单端口托管模式）
└── requirements.txt
```

---

## 环境变量配置

在项目根目录创建 `.env`（**`.env` 与 `data/` 已被 `.gitignore` 忽略，严禁将任何真实密钥提交到仓库**）：

```env
# 默认主力模型（例如 DeepSeek）
LLM_API_KEY=your_deepseek_api_key
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_MODEL_ID=deepseek-chat

# 可选：额外多模型列表（JSON 数组；omit base_url/api_key 时继承 LLM_*）
LLM_MODELS=[{"id":"deepseek-chat","label":"DeepSeek Chat","model":"deepseek-chat"},{"id":"deepseek-reasoner","label":"DeepSeek Reasoner","model":"deepseek-reasoner"}]

# 可选：独立 OpenAI / 兼容中转站配置（同时配置 KEY 与 MODEL_ID 时自动加入模型列表）
OPENAI_API_KEY=your_openai_api_key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL_ID=gpt-4o-mini

# 可选：本地只读知识库目录与外部 MCP 端点
KNOWLEDGE_DIR=data/knowledge
AIHOT_MCP_URL=https://aihot.news/api/mcp
```

> 说明：`app/core/config.py` 使用 `load_dotenv(..., override=True)` 加载项目根目录 `.env`，优先于系统中可能残留的同名全局变量。

---

## 启动方式

### 1. 首次准备

```powershell
# 后端依赖
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt

# 前端依赖（如需开发热更新或重新打包）
cd app\web
npm install
cd ..\..
```

### 2. 一键启动（推荐）

在项目根目录运行：

```powershell
# 开发联动模式：同时启动后端 (8000 --reload) + 前端 Vite (5173) 并自动打开浏览器
.\start.ps1
# 或直接双击根目录 start.bat
```

如果只需要单端口运行（由 8000 后端直接托管构建后的前端页面）：

```powershell
.\start.ps1 -SinglePort        # 如 dist 不存在会自动先执行 npm run build
.\start.ps1 -SinglePort -Build # 强制重新构建前端后再启动
```

默认访问地址：
- 前端开发热更新：`http://127.0.0.1:5173/ui/static/`
- 后端同源访问：`http://127.0.0.1:8000/ui`
- API 接口文档：`http://127.0.0.1:8000/docs`

### 3. 手动分端启动

```powershell
# 终端 A：启动后端
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# 终端 B：启动前端（或运行 npm run build 打包进 dist 由 /ui 托管）
cd app\web
npm run dev -- --host 127.0.0.1 --port 5173
```

---

## 自动化测试与联调验证

在项目根目录运行各专项验收脚本：

```powershell
# Provider 抽象、超时/重试/错误脱敏、双厂商隔离（默认离线零费用）
.\.venv\Scripts\python.exe -X utf8 tests\test_llm_provider.py

# 带 --live 参数：对真实 DeepSeek 与 OpenAI 执行问答、流式工具与跨厂商切换联调
.\.venv\Scripts\python.exe -X utf8 tests\test_llm_provider.py --live

# 核心回归套件
.\.venv\Scripts\python.exe -X utf8 tests\test_models.py
.\.venv\Scripts\python.exe -X utf8 tests\test_stream.py
.\.venv\Scripts\python.exe -X utf8 tests\test_p0_contract.py
.\.venv\Scripts\python.exe -X utf8 tests\test_p1_bots_sessions.py
.\.venv\Scripts\python.exe -X utf8 tests\test_p2_group_orchestration.py
.\.venv\Scripts\python.exe -X utf8 tests\test_inbox_and_island.py
.\.venv\Scripts\python.exe -X utf8 tests\test_local_cli_agents.py
.\.venv\Scripts\python.exe -X utf8 tests\test_projects_isolation.py
.\.venv\Scripts\python.exe -X utf8 tests\test_workspace_approvals.py
.\.venv\Scripts\python.exe -X utf8 tests\test_session_persistence.py
.\.venv\Scripts\python.exe -X utf8 tests\test_knowledge_retrieval.py
.\.venv\Scripts\python.exe -X utf8 tests\test_tool_validation.py
.\.venv\Scripts\python.exe -X utf8 tests\test_ui.py
```

前端类型检查与构建：

```powershell
cd app\web
npx tsc --noEmit
npm run build
```

---

## 核心规划与验收状态

v1 全量任务与验收详情见 [docs/tasks.md](docs/tasks.md)。
