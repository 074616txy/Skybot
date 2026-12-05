# Skybot 核心目标对齐书 v0.1

> 本文件是 **AI 协作对齐文档**。任何 AI（同一模型或不同模型）接手本目录时，
> 先读本文件，即可与项目负责人 **skyron** 建立一致的理解，再动代码。
>
> - 负责人：skyron（本科大三，软件工程，就业导向，目标方向 Java 后端 + AI 应用）
> - 编写：DeepSeek Harness 中的 lead agent，与 skyron 逐轮对话确认而成
> - 状态：**v0.1 草案，待 skyron 拍板**
> - 定位：**只定目标与边界，不定具体实现**（实现方案在开工时再定）
> - 现状同步（2026-11-29）：第一节的"现状"已按当前代码与实际任务清单重写；第一至第五项能力均已落地，会话记忆已持久化。

---

## 一、现状（基于真实代码，非设想）

skybot 目前是一个**可用的单助手**：问答、会话隔离、内部工具、外部 MCP 情报、结构化 trace、用户上下文注入、会话记忆持久化均已实现。

| 文件 | 现状 |
| --- | --- |
| `app/main.py` | FastAPI 入口，`GET /` 与 `POST /chat`；会话由 `SessionManager` 按 `session_id` 管理 |
| `app/core/session_manager.py` | 会话注册表：每个 `session_id` 一个 `Skybot`（独立记忆），`max_sessions` 上限内做 LRU 淘汰；创建会话时从磁盘恢复历史 |
| `app/agents/skybot.py` | `Skybot.chat(question, user_context)`：组装 system + 历史 + 新问题 → 工具循环（内部工具 + 外部 MCP 统一分发）→ 返回 `(answer, trace)` |
| `app/core/llm.py` | 封装 OpenAI 客户端，`chat_with_tools(messages, tools)` 支持 `tools=` 与 `tool_calls` |
| `app/memory/session_memory.py` | 会话短期记忆：保留最近 `max_rounds=5` 轮，变化时通过 `on_change` 通知存储层 |
| `app/memory/session_store.py` | 记忆落盘：`data/sessions/<session_id>.json`，临时文件 + `os.replace` 原子写，损坏/不可写时降级并记 warning |
| `app/mcp/aihot.py` | AIHOT 情报（MCP，HTTP 传输） |
| `app/tools/calculator.py` | 内部工具 `local_calculate` |
| `app/tools/knowledge.py` | 内部工具 `local_search_knowledge`：只接受 `query`，返回带来源路径与标题的片段 |
| `app/tools/validation.py` | 本地工具参数契约：Pydantic 模型校验（缺失/类型/多余字段），失败与异常转成可读工具结果并进入 trace |
| `app/web/` | 最小 Web UI：原生 HTML/CSS/JS，由 `GET /ui` 托管，对同源 `/chat` 发请求，展示回答、Trace、来源 |
| `app/knowledge/loader.py` / `retriever.py` | 本地资料检索：只读 `KNOWLEDGE_DIR` 内 Markdown/TXT，按标题+长度切片，jieba + BM25 排序 |
| `app/schemas/chat.py` | `ChatRequest{question, session_id, user_context}` / `ChatResponse{answer, trace}` |

**已知隐患**（记录在案，非当前任务）：
1. ~~记忆挂在全局单例上，多用户串台~~ → 已按 `session_id` 隔离修复。
2. ~~记忆不持久化，进程重启即丢失~~ → 已落盘到 `data/sessions/`。
3. 无鉴权、无限流（对外暴露前必须补）。
4. 磁盘会话文件无自动清理策略；每轮写盘两次；多 worker 并发靠原子替换兜底（详见 README 技术债）。

## 二、核心目标

### 2.1 长期灵魂（不变的定位）

> **skybot 是 skyron 的「个人成长 agent」的执行体。**
> 它不做万能聊天机器人，它的价值是：**把外部信息 / 学习 / 求职这类事，替 skyron 变得更有用**。

判断任何新功能是否该做，先问一句：**它是否让 skybot 更接近"对 skyron 有用"？** 否则不做。

### 2.2 V1 目标（当前阶段）

> **让 skybot 长出第一个真正有用的能力：情报模块（最小版）。**
>
> 即：skybot 能通过 **MCP** 接入 [AIHOT](https://aihot.news) 的情报能力，
> 在用户提问时自主调用工具，取回 AI 行业动态并组织成有用的回答。

### 2.3 明确不做（边界，防止功能膨胀）

- ❌ 不做视频/内容创作工作流（后续模块，非 V1）
- ❌ 不做推送 UI / 移动端（后续）
- ❌ 不做多用户、不做对外产品化（V1 只服务 skyron 一人）
- ❌ 不做本地 MCP Server，不接多个 MCP Server（先跑通一个）
- ❌ 不做“个性化打分 / 每日 Top10 日报”（**这是第二层逻辑，V1 之后**）

## 三、情报模块的边界定义

### 3.1 一句话定位

> 用 MCP 连上 AIHOT，让 skybot **能自己决定去查 AI 情报**，并把查回的结果讲给 skyron 听。

### 3.2 V1 做什么

1. 通过 MCP 连接 `https://aihot.news/api/mcp`（HTTP 传输，非本地 stdio）
2. 发现（`tools/list`）AIHOT 暴露的工具
3. 把工具定义交给 LLM，由 LLM 自主决定何时调用
4. 执行工具调用（`tools/call`），把结果回喂给 LLM
5. 产出最终回答

### 3.3 V1 不做什么

- ❌ 不做"按 skyron 画像重新打分排序"
- ❌ 不做定时任务、不做日报文件
- ❌ 不做记忆持久化（仍用现有内存短期记忆）
  > 注：这是 V1 当时的边界；后续阶段已单独完成记忆持久化，见第一节现状与决策进度。

### 3.4 验收标准（第一版怎么算成了）

> 在 `/chat` 里问一句 **"最近 AI 圈有什么热点"**，
> skybot 能**自主调用 AIHOT 的 MCP 工具**、拿到真实数据、组织成回答 —— 即算通过。

（若它不调工具直接编造答案，则未通过。）

## 四、AIHOT 接入信息

| 项 | 值 |
| --- | --- |
| MCP 地址 | `https://aihot.news/api/mcp` |
| 传输方式 | HTTP（远程服务，非 stdio） |
| REST 备用 | `https://aihot.news/api/v1/agent/latest`、`?window=7d`、`/search?q=`、`/hot`、`/daily` |
| 鉴权 | 匿名可读，无需 API Key |
| 说明文档 | `https://aihot.news/api/v1/agent`（同一会话读一次即可） |
| 开源仓库 | https://github.com/KKKKhazix/AIHOT （MIT） |
| 官方 Skill | https://github.com/KKKKhazix/khazix-skills/blob/main/aihot/SKILL.md |

## 五、当前决策进度

| 决策点 | 结论 | 状态 |
| --- | --- | --- |
| agent 定位 | Personal agent，分模块，核心是个人成长 | ✅ 已定 |
| 第一个模块 | 情报模块（模块 B） | ✅ 已定 |
| 接入方式 | **走 MCP**（而非 REST、而非内部 Function Calling） | ✅ 已定 |
| 实现细节（客户端写法、工具循环） | 已实现：内部工具 `local_` + 外部 MCP `aihot_` 统一分发 | ✅ 已完成 |
| 记忆多用户隔离 | 按 `session_id` 隔离，重启后从磁盘恢复 | ✅ 已完成 |
| 记忆持久化 | 本地 JSON（`data/sessions/`），原子写 + 故障降级 | ✅ 已完成（第一阶段） |
| 本地资料检索 | 只读 Markdown/TXT，jieba + BM25，接入本地工具并引用来源 | ✅ 已完成（第二阶段） |
| 工具参数校验 | 本地工具用 Pydantic 严格校验，错误回给模型并记 trace，/chat 不 500 | ✅ 已完成（第三阶段） |
| 最小 Web UI | 原生 HTML/CSS/JS，`/ui` 托管，同源 `/chat`，复用浏览器 session_id | ✅ 已完成（第四阶段） |
| 流式聊天 | `/chat/stream` 用 SSE 推 delta/trace/done/error，`/chat` 保持 JSON | ✅ 已完成（第五阶段） |
| 多模型切换 | `GET /models` + 可选 `model_id`，按请求选档案；密钥只在服务端 | ✅ 已完成（第六阶段） |
| 第二个模块 | 未定（候选：英语口语 / 成长教练） | ⏳ 待定 |

## 六、给后续 AI 的协作提示

1. **先读本文件，再动代码。** 本文件的边界即你的工作边界。
2. **改动前先看 README 的"学习路线"。** skybot 是 skyron 的**学习型练习项目**，代码要可读、可讲解，不要为了"炫技"堆复杂度。
3. **每加一个能力都要写清楚原理注释。** 这个项目的每个文件都带中文教学式注释，这是刻意为之（skyron 靠注释理解原理），请保持。
4. **遵循现有代码风格**：中文注释、目录分层 `agents / core / memory / schemas`、pydantic 模型校验。
5. **先跑通最小闭环再加功能**：不要一次性写完整套工具系统。
6. **`.env` 不入库**：新增密钥一律走 `.env` + `.gitignore`。
7. **不要擅自扩大范围**：本文件第三节的"不做什么"，是防止功能膨胀的红线。

---

## 附：术语对齐

- **MCP（Model Context Protocol）**：AI 应用与外部工具通信的标准协议（类比 USB），基于 JSON-RPC 2.0，支持 stdio 与 HTTP 传输。
- **MCP Client / Server**：Client 在 AI 应用侧发起连接；Server 暴露 tools / resources / prompts。
- **Function Calling**：另一种加工具的方式，工具定义直接写在代码里传给 LLM 的 `tools=` 参数，不跨进程。
- **AIHOT**：开源 AI 热点聚合站，提供 MCP 与 REST 接口，MIT 协议。