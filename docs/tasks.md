# Skybot 任务清单与 v1 封板记录

更新日期：2026-12-08。**Skybot v1 已正式完成封板验收**（对应 `V1-1 ～ V1-11` 全部收口交付），后续功能进入 v2 阶段按版本迭代。

---

## 一、v1 封板验收总表（V1-1 ～ V1-11）

| 编号 | 模块 / 任务 | 状态 | 交付内容与验收结论 |
| --- | --- | --- | --- |
| **V1-1** | 后端 `.env` 与多厂商密钥配置 | ✅ 已完成 | 本地 `.env` 已补齐 `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL_ID` / `LLM_MODELS` 与 `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL_ID`（`gpt-6.2-sol`）；[config.py](../app/core/config.py) 启用 `override=True` 防止系统残留环境变量覆盖 `.env`，[models.py](../app/core/models.py) 自动注册 `OPENAI_*` 且 `GET /models` 对外严格脱敏。 |
| **V1-2** | P0 单聊流式闭环与工具生态 | ✅ 已验收 | `POST /chat` 与 `POST /chat/stream`（SSE）；内置 `local_calculate`、本地知识检索 `local_search_knowledge`（jieba + BM25）、外部 `aihot_*` MCP 工具及 Pydantic 严格参数校验与结构化 `Trace`。 |
| **V1-3** | P1 Bot 目录、人设隔离与多会话 | ✅ 已验收 | `data/bots/{bot_id}/` 目录化管理（`bot.json` / `SOUL.md` / `MEMORY.md` / `memory/`），人设读写乐观锁（409 冲突保护）、按 Bot 绑定厂商/模型过滤及个人主聊天 vs 项目内单聊物理隔离。 |
| **V1-4** | P2 多 Bot 群聊（由项目管理 Bot） | ✅ 已验收 | 项目空间归属管理、群级必有群主（`leader_id`）、`@Bot` 路由、未 `@` 时群主领衔全员依次跟进、双引擎驱动（API + 本地 CLI）、`local_handoff` / `[SKYBOT_HANDOFF]` 接力（3 跳防死循环）及单焦点 3D 灵动岛群聊视图。 |
| **V1-5** | 工作区权限档位与高危审批卡片 | ✅ 已验收 | 支持 `readonly` / `accept_edits` / `yolo` 三档权限；读写工作区文件与执行命令时通过 `ApprovalManager` 挂起生成消息流审批卡，并双向同步收件箱与顶部灵动岛。 |
| **V1-6** | 项目文件树预览与项目初始化 | ✅ 已验收 | 支持导入本地目录、新建项目、远程克隆，以及右侧抽屉实时文件树浏览与只读源码预览。 |
| **V1-7** | Bot 详情配置与本地 CLI 设置页 | ✅ 已验收 | 支持 Bot 基础信息、`SOUL.md` / `MEMORY.md` 编辑、绑定模型厂商或本地 CLI 代理（`claude` / `codex` / `agy` / `gemini` / `opencode`）与开关配置。 |
| **V1-8** | 异步收件箱 & 3D 活体豆豆眼灵动岛 | ✅ 已验收 | 持久化 `InboxStore` 与主动问主人通道（`local_ask_owner` / `[SKYBOT_ASK_OWNER]`），主人回应后自动转 `in_progress` 并在后台唤醒原 Bot/群聊续跑；顶部 3D 豆豆眼灵动岛实现鼠标追随、自然眨眼、自动弹窗一次及点击空白暂存收起闭环。 |
| **V1-9** | Antigravity (`agy acp`) 原生接入 | ✅ 已验收 | 对齐 Orca 启动规范与环境清洗，直连 `agy.exe acp` NDJSON JSON-RPC 2.0 流式协议、模型目录同步及 `session/request_permission` 审批联动，不碰 OAuth token。 |
| **V1-10** | Provider Step 2 双供应商补测与真实联调 | ✅ 已完成 | 补全 `403 INSUFFICIENT_BALANCE` 归类为 `llm_quota_exceeded`；在 [tests/test_llm_provider.py](../tests/test_llm_provider.py) 新增自动发现、连接池隔离、跨端切换离线单测及 `--live` 真实联调模式，实测 DeepSeek (`default`) 与 OpenAI (`gpt-6.2-sol`) 真实 `/chat`、`/chat/stream` 工具调用与同会话切换记忆召回全部通过。 |
| **V1-11** | 一键启动脚本、README 与 v1 封板 | ✅ 已完成 | 新增根目录 `start.ps1` / `start.bat`（支持双进程开发联动与 `-SinglePort` 单端口托管及子进程树清理），同步更新 [README.md](../README.md) 与本任务清单，正式完成 Skybot v1 封板。 |

---

## 二、V1-10 双供应商联调实测摘要（2026-12-08）

测试命令：`.\.venv\Scripts\python.exe -X utf8 tests\test_llm_provider.py --live`

1. **离线专项（84 项）**：覆盖分段超时、401/403/429/503/超时/上下文超限映射与脱敏、首包前显式重试与首包后禁重试、OpenAI / DeepSeek 参数钩子、`OPENAI_*` 自动注册与双厂商客户端隔离。
2. **真实双供应商联调（+16 项，共 100 项）**：
   - DeepSeek (`default`) 真实 `POST /chat` 与 `POST /chat/stream` + `local_calculate` 工具调用（`13 * 17 = 221`）均通过；
   - OpenAI (`gpt-6.2-sol`) 真实 `POST /chat` 与 `POST /chat/stream` + `local_calculate` 工具调用（`19 * 23 = 437`）均通过；
   - 跨供应商同会话切换：先用 DeepSeek 写入暗号 `SKYBOT-V1-ALPHA`，同 `session_id` 切换至 OpenAI (`gpt-6.2-sol`) 成功原样召回暗号，且全部响应正文不含任何密钥片段。

---

## 三、P0～P2 演进里程碑归档

1. **2026-12-01（P0 基线）**：FastAPI 最小对话闭环 → 工具循环与结构化 `Trace` → 会话磁盘持久化 → `jieba + BM25` 本地资料库检索 → Pydantic 工具参数校验 → SSE 流式输出 → 多模型配置切换 → `Provider` 抽象 1A–1F。
2. **2026-12-07（种子期收官）**：React 19 暗黑 4 栏工作台与黑曜石灵动岛上线 → P1 Bot 目录与多会话 → 本地 CLI 代理探测 → 工作区工具与审批流 → 项目空间物理隔离 → P2 多 Bot 群聊与 `@` / `local_handoff` 编排。
3. **2026-12-08（树苗期推进与 v1 封板）**：Antigravity 原生 `agy acp` 接入 → 持久化收件箱与 Bot 主动请示续跑闭环 → 3D 活体豆豆眼灵动岛升级 → 群聊双引擎/群级群主/单焦点灵动岛打通 → `V1-1` / `V1-10` / `V1-11` 收口封板。

---

## 四、v2 后续迭代候选

1. **Bot 专属工具与连接器开关持久化**：将右侧抽屉「工具 / 连接器」选项卡绑定到 `data/bots/{bot_id}/bot.json`，实现不同 Bot 的精细工具权限矩阵。
2. **思考深度（Effort）真实透传**：把 `Off / Low / Med / High / Max` 档位持久化并透传给 `agy acp`（`thought_level`）与支持推理档位的模型。
3. **自定义 Bot 头像上传**：对接 `OrbAvatar3D` 预留头像槽位，支持自定义头像展示与动态状态叠加。
4. **灵动岛与收件箱细节打磨**：随版本迭代微调交互反馈与跨设备状态体验。
