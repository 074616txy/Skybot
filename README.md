# Skybot Agent

Skybot 是一个基于 FastAPI 的 Agent 骨架，从最小问答闭环逐步长成"能动手做事"的 Agent。

这个项目是作者重新学习 Agent 的练习项目：在最小骨架的基础上，逐步加入工具调用、记忆、上下文等能力，边学边做。**代码带中文教学式注释，靠注释理解原理。**

## 技术栈

- Python / FastAPI / Uvicorn
- OpenAI SDK / DeepSeek LLM
- Pydantic
- MCP（Model Context Protocol）— 接入 AIHOT 情报模块
- jieba / rank-bm25 — 本地资料检索（中文分词 + BM25 排序）

## 当前已成型能力

| 能力 | 说明 |
| --- | --- |
| ✅ 纯问答 | 最小闭环，`POST /chat` |
| ✅ 会话记忆 | 记住最近 5 轮对话，可连续对话 |
| ✅ 内部工具 | 本地工具（如计算器 `local_calculate`），纯 Python 函数，无需外网 |
| ✅ 情报模块（V1） | 外部 MCP 工具，通过 MCP 接入 AIHOT，问"最近 AI 圈有什么热点"等，skybot 自主调工具取真实情报 |
| ✅ 结构化 Trace | `/chat` 返回 `{answer, trace}`，客户端能看到本轮调了哪些工具、传了什么参数、拿回什么结果 |
| ✅ 会话记忆持久化 | 每个会话落盘到 `data/sessions/<session_id>.json`，服务重启后同一 `session_id` 能接着聊；存储故障自动降级为空记忆，不影响 `/chat` |
| ✅ 本地资料检索 | 只读检索 `KNOWLEDGE_DIR`（默认 `data/knowledge/`）里的 Markdown/TXT：jieba 分词 + BM25 排序，回答带来源路径（轻量 RAG，无向量库） |
| ✅ 工具参数校验 | 本地工具用 Pydantic 校验（缺失/类型/多余字段），错误回给模型并记 `error`，`/chat` 不会 500 |
| ✅ 最小 Web UI | `/ui` 提供原生 HTML/CSS/JS 聊天页：发消息、看回答/Trace/来源、浏览器本地复用 `session_id` |
| ✅ 流式聊天（SSE） | `POST /chat/stream` 边生成边推 `delta`/`trace`/`done`/`error`；页面收到就显示，`/chat` 原样保留 |
| ✅ 多模型切换 | `GET /models` 列出可选模型，`/chat` 与 `/chat/stream` 接受可选 `model_id`，页面下拉选择；密钥只在服务端 |

## 工具系统：内部工具 与 外部 MCP 分离

skybot 的工具分成两类，**分层独立、互不耦合**：

| 分类 | 位置 | 前缀 | 作用 | 例子 |
| --- | --- | --- | --- | --- |
| **内部工具** | `app/tools/` | `local_` | 本地 Python 函数，不需联网 | `local_calculate` 计算器、`local_search_knowledge` 资料检索 |
| **外部 MCP 工具** | `app/mcp/` | `aihot_` | 通过 MCP 协议连外部服务 | `aihot_get_latest` 等情报工具 |

它们对 LLM 来说都是普通工具，`skybot.py` 把两类定义**合并**传给 LLM，然后按**工具名前缀**统一分发执行。以后加新工具只需在对应目录加文件 + 加一条前缀规则即可。

### 本地工具的参数契约（Pydantic 校验）

本地工具的参数是**模型生成的 JSON**，不是人写的代码，所以执行前必须过一遍契约：

| 层 | 在哪 | 做什么 |
| --- | --- | --- |
| 声明 | `app/tools/calculator.py` 的 `CalculateArgs`、`app/tools/knowledge.py` 的 `KnowledgeArgs` | 每个工具一个 Pydantic 模型，声明必填字段、类型、取值范围 |
| 守门 | `app/tools/validation.py` 的 `run_with_validation()` | 执行前 `model_validate`，拒绝缺失字段、错误类型、多余字段（`extra="forbid"`） |
| 兜底 | 同上 | 工具自身抛异常也在这里被吞掉，转成可读文本 |
| 回传 | `skybot._execute_tool()` | 成功返回 `ToolOutcome(ok=True, content)`，失败返回 `ok=False` + 给模型看的中文说明 |

三条设计取舍：

1. **类型用严格模式**（`StrictStr` / `StrictInt`）：模型把 `expression` 写成数字 42，不会被悄悄转成 `"42"` 然后算错，而是直接报错拒掉。
2. **多余字段一律拒绝**：知识检索最典型——模型若传 `path` / `dir` 想读别的文件，会在校验阶段被拒，轮不到加载器处理。
3. **错误回给模型而不是抛给用户**：模型看到「参数 expression：缺少必填字段」后，可以自己改参数重试；用户只会看到一句正常回答，`/chat` 不会 500。

Trace 的区分方式：

```json
// 成功
[{"type": "tool_call", "name": "local_calculate", "args": {"expression": "7 * 8"}},
 {"type": "tool_result", "name": "local_calculate", "content": "56"}]

// 失败（参数校验或执行异常）
[{"type": "tool_call", "name": "local_calculate", "args": {}},
 {"type": "error", "name": "local_calculate", "message": "[参数校验失败] ... 缺少必填字段 ..."}]
```

失败时同样会有一条 `role=tool` 的消息回喂给模型，所以模型知道自己错在哪；`tool_result` 只出现在成功调用里，客户端据此区分成功与失败。

## 项目结构

```text
skybot-agent
├── AGENT-ALIGNMENT.md    # 核心目标对齐书（先读它再动代码）
├── app
│   ├── agents
│   │   └── skybot.py     # Agent 主逻辑（统一分发工具循环）
│   ├── core
│   │   ├── config.py     # 读取 .env 配置
│   │   └── llm.py        # LLM 封装（支持 tools= / tool_calls）
│   ├── memory
│   │   ├── session_memory.py  # 会话短期记忆（记什么、留几轮）
│   │   └── session_store.py   # 记忆落盘（怎么存文件、坏了怎么降级）
│   ├── knowledge          # 【知识库层】本地资料检索（只读）
│   │   ├── loader.py      # 读 Markdown/TXT，按标题+长度切片段（带来源）
│   │   └── retriever.py   # jieba 分词 + BM25 排序
│   ├── mcp               # 【外部工具接入层】每个 MCP 服务一个文件
│   │   └── aihot.py      # AIHOT 情报（MCP 协议）
│   ├── tools             # 【内部工具层】本地 Python 函数
│   │   ├── calculator.py # 计算器（demo 内部工具）
│   │   ├── knowledge.py  # 资料检索工具 local_search_knowledge
│   │   └── validation.py # 工具参数校验 + 失败兜底（Pydantic）
│   ├── schemas
│   │   └── chat.py       # 请求 / 响应模型
│   ├── web               # 【最小前端】原生 HTML/CSS/JS，由 /ui 托管
│   │   ├── index.html    # 页面骨架
│   │   ├── style.css     # 气泡、轨迹、来源标签样式
│   │   └── app.js        # 发消息、session_id 复用、渲染回答/Trace/来源
│   └── main.py           # FastAPI 入口
├── data/sessions/        # 会话记忆文件（运行时生成，已 gitignore）
├── data/knowledge/       # 本地资料库默认目录（用户资料，已 gitignore）
├── tests
│   ├── test_session_persistence.py  # 记忆持久化验收脚本
│   ├── test_knowledge_retrieval.py  # 本地资料检索验收脚本
│   ├── test_tool_validation.py      # 工具参数校验与失败兜底验收脚本
│   └── test_ui.py                   # 最小 Web UI 验收脚本
├── .env
└── requirements.txt
```

## 环境变量

在项目根目录创建 `.env`：

```env
LLM_API_KEY=your_api_key
LLM_MODEL_ID=your_model_name
LLM_BASE_URL=https://api.deepseek.com/v1
```

可选模型（多模型切换）用 `LLM_MODELS` 声明，JSON 数组，每项一个 OpenAI 兼容配置：

```env
LLM_MODELS=[{"id":"deepseek-chat","label":"DeepSeek Chat","model":"deepseek-chat","base_url":"https://api.deepseek.com/v1","api_key":"sk-..."},{"id":"qwen","label":"通义千问","model":"qwen-plus","base_url":"https://dashscope.aliyuncs.com/compatible-mode/v1","api_key":"sk-..."}]
```

- `id` 是客户端传的稳定标识，`label` 是页面下拉框里显示的名字；
- `base_url` / `api_key` 可以省略，省略就继承上面的 `LLM_*`（适合"同一个服务换模型名"）；
- 不配 `LLM_MODELS` 时只有默认档；配置写坏了只跳过那一条并记 warning，不会让服务起不来；
- **密钥只留在服务端**：`GET /models` 只返回 `id` 和 `label`。

> `AIHOT_MCP_URL` 有默认值（`https://aihot.news/api/mcp`），一般无需配置。
> `KNOWLEDGE_DIR` 是本地资料根目录，默认 `data/knowledge/`（已在 `.gitignore` 里，用户资料不入库）。
> 想换成别的目录（如 `D:\notes`），在 `.env` 里写 `KNOWLEDGE_DIR=D:\notes` 即可，服务只读不写。
> `.env` 已被 `.gitignore` 忽略，不会提交到 GitHub。

## 启动方式

```bash
pip install -r requirements.txt
uvicorn app.main:app --reload
```

默认地址：`http://127.0.0.1:8000`
聊天界面：`http://127.0.0.1:8000/ui`
接口文档：`http://127.0.0.1:8000/docs` / `/redoc`

## 核心接口

### GET /models

列出可选模型；默认档单独标出。不含服务地址和密钥。

```json
{
  "default": "default",
  "models": [
    {"id": "default", "label": "默认模型"},
    {"id": "deepseek-chat", "label": "DeepSeek Chat"}
  ]
}
```

### POST /chat

请求：

```json
{
  "question": "简单介绍一下你自己",
  "model_id": "deepseek-chat"
}
```

`model_id` 可选：不传就用默认档；传了不存在的 ID 会在生成开始前返回 400。`/chat` 与 `/chat/stream` 都接受这个字段。

响应（含工具轨迹 trace）：

```json
{
  "answer": "7 × 8 = **56**",
  "trace": [
    {"type": "tool_call", "name": "local_calculate", "args": {"expression": "7 * 8"}},
    {"type": "tool_result", "name": "local_calculate", "content": "56"}
  ]
}
```

`trace` 是 agent 本轮的动作轨迹，只在当轮有效，不写入长期记忆。用于：前端展示"agent 为什么这样回答"、调试工具调用。

### POST /chat/stream（流式）

请求体与 `/chat` 完全相同，响应是 `text/event-stream`：

```text
event: delta
data: {"type": "delta", "text": "7 × 8 = 56"}

event: trace
data: {"type": "trace", "item": {"type": "tool_call", "name": "local_calculate", "args": {"expression": "7 * 8"}}}

event: done
data: {"type": "done", "answer": "7 × 8 = 56", "trace": [...]}
```

失败时发 `event: error`，`data.message` 是可读原因；`/chat` 仍按原样返回 JSON。细节见下面的「流式聊天（SSE）」章节。

试试情报模块（外部 MCP 工具）：

```json
{
  "question": "最近 AI 圈有什么热点？"
}
```

试试内部工具（计算器）：

```json
{
  "question": "帮我算一下 7 乘以 8 等于多少？"
}
```

skybot 会在两种工具之间自主选择：计算数学题走内部计算器，查 AI 情报走外部 MCP。

### 会话隔离（按 session_id）

每个请求可带一个 `session_id`：**同一 ID 共享一份记忆，不同 ID 完全隔离**（多用户不串台）。

```json
{
  "question": "我叫小明，记住这个名字",
  "session_id": "user-alice"
}
```

不传时默认 `session_id="default"`（单会话场景）。会话保存在内存中，最多保留 100 个（超过按最近最少使用淘汰）。

### 用户上下文注入（user_context）

客户端可随请求传入一段"当前用户/场景背景信息"，agent 会在回答时参考它（如昵称、偏好、位置）。

```json
{
  "question": "最近有什么值得看的 AI 新品？",
  "session_id": "user-alice",
  "user_context": {
    "nickname": "小明",
    "preference": "喜欢数码产品，常关注新品",
    "location": "上海"
  }
}
```

- 以 `system` 角色注入（背景信息，非用户本轮说的话）。
- **只当轮有效**，不写入会话记忆——每轮由客户端重新携带。
- 典型用法：你的后端（如 UnSky Market Java 服务）从自己的用户表组装这段上下文（画像、价格区间偏好、常用分类等），贴合用户作答。

## 最小 Web UI（第四阶段实现说明）

一句话：**不加前端框架、不加构建工具，FastAPI 直接托管三个静态文件，页面对同源 `/chat` 发请求。**

页面结构（三段式，一屏内不整体滚动）：

```text
┌──────────────────────────────────────────────┐
│ Skybot                       会话 3f2a…c1  [新会话] │  顶部窄栏，固定
├──────────────────────────────────────────────┤
│                        ┌───────────────────┐ │
│                        │ 用户问题（蓝底白字）    │ │  ← 只有这一段滚动
│                        └───────────────────┘ │
│ ┌───────────────────────────────┐            │
│ │ 助手回答（白底，纯文本换行）        │            │
│ │ [来源：projects/skybot.md]      │            │
│ │ ▸ 工具轨迹（2 条）               │            │
│ │    ├ 调用 local_calculate       │            │
│ │    ├ 结果 56                    │            │
│ │    └ 错误 … （失败时红色）         │            │
│ └───────────────────────────────┘            │
├──────────────────────────────────────────────┤
│ [ 输入问题，Enter 发送，Shift+Enter 换行  ]  [发送]  │  底部固定
└──────────────────────────────────────────────┘
```

| 关注点 | 做法 | 为什么 |
| --- | --- | --- |
| 路由 | `GET /` 仍是健康检查 JSON；`GET /ui`、`GET /ui/` 返回页面；`/ui/static/*` 挂静态文件 | `/ui` 与 `/chat` 同源，页面里 `fetch("/chat")` 不用处理跨域；两种写法都直接给页面，避免 307 跳转 |
| 会话复用 | `localStorage["skybot.session_id"]`，没有就 `crypto.randomUUID()` 生成并保存 | 刷新/重开浏览器仍是同一个 `session_id`，服务端记忆能接上；旧浏览器降级为时间戳+随机数 |
| 提交状态 | 发送后禁用输入与按钮、按钮文案变「思考中…」，结束后恢复 | 防止重复提交，同时让人知道请求还在跑 |
| 错误反馈 | `fetch` 失败 / 非 2xx / 非 JSON 都在气泡里显示具体原因，并提示可以重试 | 网络或服务问题不该让人只看到"没反应"；失败后输入框恢复可用 |
| 回答渲染 | 一律 `textContent` 写入，配 CSS `white-space: pre-wrap` | 模型输出可能带 `<script>` 等 HTML，当 HTML 插入就是 XSS；纯文本最安全，换行照样保留 |
| 工具轨迹 | `<details>` 折叠，每条 `tool_call`/`tool_result`/`error` 分色显示：调用带参数 JSON、结果带内容、错误带原因 | 看懂"它为什么这样答"，也方便排查工具失败 |
| 资料来源 | 从 `tool_result` 文本里正则抠出「来源：相对路径」，去重后显示成标签 | 不依赖模型是否在回答里写了引用，只要工具查到了就能看见出处 |
| 布局 | 顶部窄栏（名称 + 会话 ID + 新会话）、中间唯一滚动区、底部固定输入区；`100dvh` + 只有 `.messages` 滚动 | 输入框始终在手边，长对话只滚内容；`dvh` 处理手机地址栏收起时的留白 |
| 移动端 | ≤640px：气泡占满宽度、内边距收紧、会话 ID 只显示前 14 字符（完整值在 `title` 和 localStorage 里） | 窄屏上不浪费横向空间，也不让 ID 把栏撑破 |
| 视觉 | 只做浅色一套：浅灰底 + 白面板 + 一条细线分隔；用户气泡蓝底白字并切右下角、助手气泡切左下角 | 层级靠"底色 + 圆角方向"就能分清，不需要阴影和边框堆叠 |

手工验收步骤：

1. `uvicorn app.main:app --reload`，浏览器打开 `http://127.0.0.1:8000/ui`。
2. 输入「7 乘以 8 等于多少」→ 回答 56，展开「工具轨迹」能看到 `local_calculate` 的调用与结果。
3. 把笔记放进 `data/knowledge/`，问笔记里的内容 → 回答下方出现来源路径标签，轨迹里能看到 `local_search_knowledge`。
4. 刷新页面：右上角会话 ID 不变（`localStorage` 复用），继续提问能接上之前的对话上下文。
5. 停掉后端再发一条 → 气泡显示「请求失败：…」，重新启动后可以直接再发。

自动化验收：

```bash
.venv\Scripts\python.exe -X utf8 tests\test_ui.py
```

覆盖：`/ui` 与 `/ui/` 可访问且引用真实静态文件、`/` 健康检查不变、`/chat` 请求响应结构与参数校验不变、前端源码约束（`textContent` 渲染、无 `innerHTML` 赋值、`localStorage` 复用、来源收集、轨迹渲染、错误提示）、静态目录不能越界读取后端文件。

已知限制（本阶段刻意不做）：无历史消息回放（刷新后界面清空但服务端记忆仍在）、不渲染 Markdown/代码高亮、没有鉴权；语音与更多交互留到后续阶段。（流式输出已在下一节实现。）

## 流式聊天（SSE）

页面和接口都支持流式：文字生成一段就显示一段，工具轨迹边执行边出现，不用等整轮结束。

```text
POST /chat/stream  （请求体与 /chat 完全相同：ChatRequest）
  ← event: delta   {"type":"delta","text":"你"}          文本增量
  ← event: trace   {"type":"trace","item":{...}}         一条工具轨迹（tool_call / tool_result / error）
  ← event: done    {"type":"done","answer":"...","trace":[...]}   成功结束
  ← event: error   {"type":"error","message":"..."}       流中失败（已发送的文字保留）
```

| 关注点 | 做法 | 为什么 |
| --- | --- | --- |
| 传输 | `StreamingResponse` + `text/event-stream`，每帧 `event:` + `data:`（JSON）+ 空行 | 只有服务端单向推送，SSE 就是一条普通 HTTP 长响应；不需要 WebSocket 的握手和重连协议 |
| 中文编码 | 事件先 `json.dumps(ensure_ascii=False)` 再 `encode("utf-8")` | Starlette 对 `str` 用 latin-1 编码，直接 yield 字符串会把中文弄乱 |
| 首段延迟 | 每个 chunk 的 `delta.content` 立刻发出 | 这就是"流式"的全部意义：不让用户盯着空白等整段 |
| 工具调用分片 | 按 `index` 合并 `id` / `name` / `arguments`，收齐后再执行 | 上游会把函数名和 JSON 参数切成多片，各自到达；不合并就拿到半截 JSON |
| 工具执行 | 复用 `_execute_tool`（同样的参数校验、分发、异常兜底） | 流式和非流式必须是同一套规则，否则"换个接口行为就变了" |
| 回喂 | 先写回 `assistant.tool_calls`，再写 `role=tool` 结果，再继续生成 | OpenAI 协议要求 tool 消息必须跟在对应的 tool_calls 之后，顺序错了上游直接报错 |
| 记忆 | 只有成功走完（拿到最终回答）才 `add_user` + `add_assistant` | 失败残片（半句话）进历史后，下一轮会接着"半句话"往下说 |
| 断连 | `finally` 里关闭上游流；`GeneratorExit` 时不写记忆 | 用户关页面后没必要继续烧 token |
| 失败 | 流内异常转成 `error` 事件，不抛断连接 | 连接直接断掉的话，前端只知道"没了"，不知道"为什么没了" |
| 兼容 | `POST /chat` 完全保留（JSON 一次性返回） | 前端用它还是用流式都可以；脚本、测试、第三方调用不受影响 |

前端实现要点（`app/web/app.js`）：

- `fetch("/chat/stream")` 拿 `res.body.getReader()`，用 `TextDecoder(..., {stream:true})` 解码 —— 处理被网络切开的半个 UTF-8 汉字；
- 按空行切帧（兼容 `\r\n`），解析 `event:` / `data:`，一个网络块里可能挤着多帧，也可能一帧跨两块；
- 收到 `delta` 就 `bubble.textContent += text`；收到 `trace` 就把来源标签和折叠轨迹整体重画；`done` 收尾；`error` 保留已显示文字并提示；
- 中途失败 / 提前断流：已显示内容保留，按钮恢复可点。

验收脚本（mock，不联网）：

```bash
.venv\Scripts\python.exe -X utf8 tests\test_stream.py
```

覆盖：首段在流结束前发出（上游只消费一个块时就已 yield）、分片工具调用拼接、工具结果回喂顺序、参数错误事件不中断、流中异常发 error 且不写记忆、客户端断开关闭上游流、SSE 帧格式与中文编码、`/chat` 兼容。

## 多模型切换

页面右上角可以选模型；`/chat` 和 `/chat/stream` 都支持同一个可选字段 `model_id`，不传就用默认档。

| 关注点 | 做法 | 为什么 |
| --- | --- | --- |
| 配置 | 默认档沿用 `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL_ID`；额外档写在 `LLM_MODELS`（JSON 数组，含 id/label/model/base_url/api_key） | 加模型改配置就行，不用改代码；客户端永远拿不到密钥和地址 |
| 列表 | `GET /models` 只返回 `{default, models:[{id,label}]}` | 客户端只需要"有哪些能选"，不需要知道怎么连 |
| 校验时机 | 接口层在建流/调用前把 `model_id` 解析成档案，非法 ID 直接 400 | 流式一旦开始就是 200 + 事件流，再想用 4xx 表达"模型不存在"就来不及了 |
| 一次请求一个档案 | 解析出的 profile 在整轮工具循环里复用 | 避免第一轮用 A 答、调完工具第二轮换 B，前后风格和不存在的上下文对不上 |
| 会话与模型解耦 | 记忆按 `session_id` 存，与模型无关；同一会话随时换 | "换个模型接着问"是正常需求，历史不应该跟着模型走 |
| 客户端缓存 | 页面把选择存进 `localStorage["skybot.model_id"]`，列表里没有时回退默认档 | 刷新后还是上次那个模型；服务端删了某个配置也不会卡住 |
| 兼容 | `model_id` 可选；不传时行为与之前完全一致 | 老脚本、老测试、第三方调用不用改 |

验收脚本（两套 mock 配置，零网络、零真实密钥）：

```bash
.venv\Scripts\python.exe -X utf8 tests\test_models.py
```

覆盖：`GET /models` 不泄漏密钥与地址；`/chat` 按 `model_id` 选到对应上游模型；不传走默认档；非法 ID 400 且未调用模型；工具回合两次调用都用同一模型；同一会话切换到另一模型；`/chat/stream` 选模型且事件契约不变、`done.answer` 与增量一致；前端控件与 `model_id` 传递。

## 学习路线

按顺序逐步加入能力（已完成的标记 ✅）：

1. ✅ 工具注册与调用 → 已拆分为【内部工具 + 外部 MCP】两层，工具循环可用
2. ✅ 短期对话记忆（会话内连续对话）
3. ✅ 会话管理（多轮对话/会话隔离）→ 按 session_id 隔离，每个会话独立记忆
4. ✅ 结构化 Trace → /chat 返回 {answer, trace}，可见本轮工具调用轨迹
5. ✅ 用户上下文注入 → /chat 支持 user_context，客户端可按用户/场景注入背景
6. ✅ 记忆持久化 → 每个会话落盘 `data/sessions/<session_id>.json`，重启可续聊，存储故障降级
7. ✅ 本地资料检索（轻量 RAG）→ jieba + BM25 检索 `KNOWLEDGE_DIR` 里的 Markdown/TXT，回答带来源路径
8. ✅ 工具参数校验与失败兜底 → Pydantic 模型 + `extra="forbid"`，错误回给模型、trace 记 error，`/chat` 不再 500
9. ✅ 最小 Web UI → `/ui` 原生页面，复用浏览器 `session_id`，展示回答、Trace、来源
10. ✅ 流式聊天（SSE）→ `/chat/stream` 推送 delta/trace/done/error，页面边收边显示
11. ✅ 多模型切换 → `GET /models` + 可选 `model_id`，页面下拉选择，密钥只在服务端
12. 更多业务工具 / 更多 MCP 服务（待做）

## 会话记忆持久化（第一阶段实现说明）

一句话：**内存是缓存，磁盘才是记忆的家。** 同一 `session_id` 的对话在服务重启后仍能继续，不同 `session_id` 互不串台，存储坏了也不让 `/chat` 挂。

| 关注点 | 做法 | 为什么 |
| --- | --- | --- |
| 存哪儿 | `data/sessions/<session_id>.json`，一条会话一个文件 | 单机练习项目，JSON 可读、可直接手工排查；不用引入数据库 |
| 谁负责存 | `app/memory/session_store.py` 只做读写与容错；`session_memory.py` 只管"记什么、留几轮" | 记忆裁剪是会话逻辑，文件读写是存储职责，将来换数据库只改 store |
| 何时落盘 | 每条消息进入记忆后，通过 `on_change` 回调交给 store 保存 | 保存动作由记忆变化触发，Agent 不需要知道存储介质 |
| 半截 JSON | 先写同目录临时文件 + `fsync`，再 `os.replace` 原子替换 | 读者只会读到旧文件或新文件；`fsync` 防止断电后"文件在、内容是空的" |
| 目录穿越 | `session_id` 白名单正则 + 路径前缀二次校验 | `session_id` 来自客户端，直接拼路径可被 `../` 写到项目任意位置 |
| 损坏 / 不可写 | 读失败 → 空记忆 + warning；写失败 → 返回 False + warning | 存储故障是次要问题，核心对话必须降级跑通 |
| 会话隔离 | 内存按 `session_id` 一份；磁盘也按 `session_id` 一个文件 | 两层都对得上，重启后不会串台 |
| LRU 淘汰后 | 只淘汰内存实例，磁盘文件保留；再次访问从磁盘恢复 | 内存是缓存，淘汰缓存不等于删数据 |
| 删除会话 | `SessionManager.delete_session(session_id)` 同时清内存和文件 | 明确的"删除"才是真删，LRU 不算 |
| Git | `data/sessions/` 已加入 `.gitignore` | 里面是用户真实对话，属运行时数据 |

验收脚本（不依赖 pytest，纯标准库；已覆盖重启恢复、隔离、文件缺失、损坏 JSON、写入失败、并发原子写、路径穿越、接口降级）：

```bash
.venv\Scripts\python.exe tests\test_session_persistence.py
```

手工验收（真实 LLM，重启服务后再问）：

```bash
# 第一轮：告诉我名字，然后 Ctrl+C 停掉服务，再重新启动
curl -X POST http://127.0.0.1:8000/chat -H "Content-Type: application/json" ^
  -d "{\"question\":\"我叫小明，记住这个名字\",\"session_id\":\"demo\"}"
# 第二轮：新进程里问"我叫什么名字"，应回答小明
```


## 本地资料检索（第二阶段实现说明）

一句话：**轻量 RAG——先把资料切成带出处的片段，再用关键词排序挑几段给 LLM，让它照着答并标出来源。**

链路：

```text
/chat 提问
  → LLM 判断需要查资料 → 调用 local_search_knowledge(query)（只给查询词，不能给路径）
  → KnowledgeLoader：每次检索重新读盘 → 按 Markdown 标题切节 → 过长再按段落/长度切块
  → tokenize：jieba 中文分词 + 英文小写化 + 去停用词
  → BM25 打分排序 → 取前 4 段（带相对路径 + 标题链）
  → 片段文本回喂给 LLM → 回答里按「来源：相对路径」标注依据
  → 同一轮 trace 里能看到 tool_call / tool_result，可复盘它到底查了什么
```

| 关注点 | 做法 | 为什么 |
| --- | --- | --- |
| 读哪些文件 | 只读 `KNOWLEDGE_DIR`（默认 `data/knowledge/`）内的 `.md` / `.txt`，UTF-8 | 本阶段边界：不做 PDF/Word，不接云端 |
| 越界防护 | 路径 `resolve()` 后必须在根目录内，符号链接指到外面也被挡；工具只收 `query`，模型无法指定路径 | 资料是主人的私有内容，读哪儿必须由配置决定，不能由模型或提示注入决定 |
| 切分 | 按 `#` 标题层级切节，标题链（`父 > 子`）作为片段标题；单节超 600 字按空行分段，单段超长则硬切并向后重叠 80 字 | 片段太大挤占上下文，太小会切断上下文；重叠避免跨切点的句子两边都检索不到 |
| 排序 | `jieba` 分词 + `rank-bm25`（BM25Okapi），标题词元重复一次做轻量加权 | 零训练、可解释、本地跑；先验证链路，再决定要不要上向量 |
| 是否缓存 | 不缓存，每次检索重建索引 | 资料改了下一问立刻生效，避免"改了文件却答旧内容" |
| 空结果 | 明确返回"没有检索到"，并在提示里要求模型说没找到 | 检索类需求最怕模型拿常识凑答案 |
| 降级 | 目录缺失 / 单个文件坏编码 / 读取失败都只记 warning，不影响 `/chat` | 和记忆持久化一样的思路：外围能力坏了，核心对话要活着 |

示例（把笔记放进 `data/knowledge/` 后）：

```text
Q: skybot 的会话记忆存在哪个目录？
A: 会话记忆存在 data/sessions 目录，每个 session_id 一个 JSON 文件，重启后能恢复。
   来源：projects/skybot.md · 标题「Skybot 项目笔记 > 会话记忆」
```

验收脚本（固定小型 Markdown/TXT 样本，纯标准库）：

```bash
.venv\Scripts\python.exe -X utf8 tests\test_knowledge_retrieval.py
```

覆盖：中文检索、英文检索、标题切分与长节切分、来源路径与标题、无结果、文件新增/修改即时生效、目录缺失、空文件、坏编码跳过、目录外文件与符号链接拒绝、工具只暴露 `query`、Skybot 工具循环接入与 trace。

检索质量观察（10 条小样本问题，纯检索层）：有答案的 8 题 **top1 8/8、top3 8/8**；2 条无关问题都返回空、不误引资料。已知弱项：只做关键词匹配，同义改写（"记忆存哪" vs "会话记忆保存在哪里"）可能漏；片段固定 600 字无重排（rerank）；资料量大后每次全量重建索引会变慢。

## 已知问题 / 技术债（本期仅记录，不改）

以下是从工具系统修复中识别出的设计债，本期按"先修正确性"原则**暂不改动**，留待后续期逐一处理：

1. **MCP 工具参数仍无校验**：本地工具（计算器、知识检索）已用 Pydantic 严格校验并兜住异常；`aihot_` 走 MCP，参数 Schema 由远端服务定义，目前只在分发层兜异常，没有本地校验。
2. **无超时、无重试**：MCP / LLM 调用若卡住会一直挂着。下一步给 httpx 加 timeout，并考虑对临时网络错误做重试。
3. **MCP 的 httpx2.AsyncClient 未关闭**：`app/mcp/aihot.py` 的 `_make_client()` 每次工具调用都新建一个 `httpx2.AsyncClient` 且未 close，泄漏一个连接池。下一步改为复用或显式关闭。
4. **每个 session 的 Skybot 各自缓存一份工具定义列表**：`_load_tools()` 在实例上缓存 `self._tools`，同一进程里不同 session 会重复拉取/持有同一批 MCP 工具定义，存在冗余。下一步考虑进程级共享缓存。
5. **每轮对话写两次盘**：`add_user` 和 `add_assistant` 各触发一次保存（保证哪一步崩了都不丢已发生的对话），代价是多一半写 IO。后续可合并成"一轮结束存一次"。
6. **磁盘文件没有自动清理**：LRU 只淘汰内存，`data/sessions/` 会随会话数一直增长。后续可加"按最后访问时间清理 N 天前的会话"。
7. **只做了进程内锁 + 跨进程重试**：多 worker（`uvicorn --workers > 1`）同时写同一会话时，靠 `os.replace` 原子性和重试兜底，最坏结果是"后写覆盖先写"，不会损坏文件。真要多人多进程部署需要换数据库或加文件锁。
8. **每次检索全量读盘 + 全量建索引**：资料多到几百篇后每次提问都要重新分词、建 BM25 矩阵，延迟会明显上升。后续可按文件 mtime 做索引缓存，只重算改动过的文件。
9. **只有关键词匹配，没有语义召回**：同义改写、口语化提问可能查不到（例如"记忆存哪" vs "会话记忆保存在哪里"）。是否升级 Embedding 要先用真实问题集测出漏检率再决定。
10. **片段固定长度、无重排**：600 字一刀切，跨标题的上下文会被切开；也没有 rerank 阶段。后续可尝试按语义边界切分 + 小模型 rerank。
11. **UI 不做历史回放**：刷新后页面清空，但服务端仍记得这段会话（同一个 `session_id`），下一句会体现上下文。要做"打开就能看到上次聊到哪"，需要一个"列出会话/读取历史"的接口，本阶段明确不做。另外无 Markdown 渲染、无鉴权。
12. **流式没有续传与心跳**：断流只能重发整条问题，不能从断点续；长时间无输出时也没有 SSE 心跳注释帧，某些代理可能提前掐断。工具执行期间（如检索、MCP）流是静默的，因为工具本身不是流式。前端也没有"停止生成"按钮，只能关页面断开。
13. **多模型没有健康检查**：`LLM_MODELS` 里的地址/密钥配错了，要等真正选中它、发第一条消息才会暴露（表现为上游报错）。后续可加一个"测试连通性"的接口或启动时探活，并在页面上把不可用的模型标灰。

> 详细边界与目标见 [AGENT-ALIGNMENT.md](AGENT-ALIGNMENT.md)。