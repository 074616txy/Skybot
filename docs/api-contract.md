# Skybot Agent 接口契约（P0 + P1 + P2 种子版）

> 前后端共用的唯一接口约定。前端只按本文档对接，后端改动必须同步更新它。
> 兼容原则：**只做增量**。P0/P1 事件名与所有旧字段一个不改，
> 旧请求体（只传 `question`）行为完全一致。

服务地址默认 `http://127.0.0.1:8000`，无鉴权（本地开发）。所有响应 `Content-Type: application/json`，
流式接口为 `text/event-stream`。

---

## 1. P0 现行接口

### 1.1 `GET /models` — 可选模型列表

只暴露 `id` 和显示名，**永不返回 `base_url` / `api_key`**。密钥只留在服务端配置里。

```jsonc
// 200
{
  "default": "default",
  "models": [
    { "id": "default", "label": "默认模型" },
    { "id": "deepseek-chat", "label": "DeepSeek Chat" }
  ]
}
```

### 1.2 `POST /chat` — 非流式对话

请求体（`ChatRequest`，除 `question` 外全部可选）：

```jsonc
{
  "question": "帮我算一下 6*7",          // 必填
  "session_id": "default",               // 会话隔离用，不传 = "default"
  "user_context": { "nickname": "小明" }, // 只当轮有效的用户背景，不写入记忆（可省）
  "model_id": "deepseek-chat",           // 见 GET /models，不传 = 默认档

  // ↓ P0 新增（全部可选，为 Orca 体系预留标准槽位）
  "bot_id": "skybot",                    // 归属的 bot；P0 只用于事件元信息，P1 起定位 data/bots/{bot_id}/
  "mode": "single",                      // "single" | "group"，默认 "single"，P0 不改变路由行为
  "permission_mode": null,               // "same_as_chat" | "ask" | "accept_edits" | "auto_approve" | "full_access"
  "write_scope": null,                   // 允许改写的目录（P2 文件编辑时后端校验），P0 仅落协议
  "system_prompt": null                  // 本轮人设兜底：留空 / 全空白 → 回退内置 SYSTEM_PROMPT
}
```

响应：

```jsonc
// 200
{
  "answer": "6 * 7 = 42",
  "trace": [
    { "type": "tool_call",   "name": "local_calculate", "args": { "expression": "6*7" },
      "content": null, "message": null, "duration_ms": null },
    { "type": "tool_result", "name": "local_calculate", "args": null,
      "content": "42", "message": null, "duration_ms": 0 }
  ]
}
```

- `trace[].type` 只有三种：`tool_call`（调用意图）/ `tool_result`（成功结果）/ `error`（工具错误）。
- `duration_ms`（P0 新增，可空）：工具真实执行耗时（毫秒）。只在 `tool_result` / `error` 上有值，
  `tool_call` 为 `null`——调用意图发出时工具还没跑。
- 错误：模型层失败映射为 HTTP 状态码（如 502），body 为 `{ "detail": "<可读文案>" }`，不含上游堆栈和密钥。

### 1.3 `POST /chat/stream` — 流式对话（SSE）

请求体与 `POST /chat` **完全相同**（同一套 `ChatRequest`）。`model_id` 非法时在建流前返回 400 JSON。

响应 `text/event-stream`，每帧格式：

```
event: <事件类型>
data: <一行 JSON>

```

事件类型与示例（示例省略了实际换行数据，`data` 永远是单行 JSON）：

```jsonc
// ① status —— P0 新增状态机，只在请求带 bot_id 时下发
event: status
data: { "type": "status", "phase": "thinking",     "run_id": "9f2c1a7b4e6d", "bot_id": "skybot" }
data: { "type": "status", "phase": "tool_running", "detail": "local_calculate", "run_id": "9f2c1a7b4e6d", "bot_id": "skybot" }
data: { "type": "status", "phase": "responding",   "run_id": "9f2c1a7b4e6d", "bot_id": "skybot" }

// ② delta —— 文本增量，收到就追加显示（旧结构不变，仅多出 run_id / bot_id）
event: delta
data: { "type": "delta", "text": "6 * 7 ", "run_id": "9f2c1a7b4e6d", "bot_id": "skybot" }

// ③ trace —— 一条工具轨迹，边执行边发（旧结构不变，仅多出 run_id / bot_id）
event: trace
data: { "type": "trace", "item": { "type": "tool_call", "name": "local_calculate",
        "args": { "expression": "6*7" } }, "run_id": "9f2c1a7b4e6d", "bot_id": "skybot" }
event: trace
data: { "type": "trace", "item": { "type": "tool_result", "name": "local_calculate",
        "content": "42", "duration_ms": 0 }, "run_id": "9f2c1a7b4e6d", "bot_id": "skybot" }

// ④ done —— 成功结束，带完整答案和本轮全部轨迹
event: done
data: { "type": "done", "answer": "6 * 7 = 42", "trace": [ /* 同上 trace item 数组 */ ],
        "run_id": "9f2c1a7b4e6d", "bot_id": "skybot" }

// ⑤ error —— 流中失败；已发出的文字保留，可直接重试
event: error
data: { "type": "error", "message": "生成中断：… 已显示的内容保留，可以直接重试。",
        "code": "llm_stream_interrupted", "retryable": false,
        "run_id": "9f2c1a7b4e6d", "bot_id": "skybot" }
```

字段语义：

| 字段 | 出现位置 | 说明 |
| --- | --- | --- |
| `run_id` | 全部事件 | 一次请求一个 12 位十六进制 ID；同一次请求内所有事件一致，用来把碎片拼成一条 run |
| `bot_id` | 全部事件 | 原样回显请求里的 `bot_id`；旧客户端不传则为 `null` |
| `phase` | `status` | `thinking` / `responding` / `tool_running` |
| `detail` | `status.tool_running` | 正在执行的工具名 |
| `code` / `retryable` | `error` | 来源统一错误体系（如 `llm_auth_failed` / `llm_stream_interrupted`） |

兼容红线（实现约束，不要打破）：

1. 事件名只有 `status` / `delta` / `trace` / `done` / `error`，旧事件结构不变。
2. 事件顺序：`thinking` →（`tool_running` → `trace`）* → `responding` → `delta`* → `done`；
   工具循环每轮都能再次出现 `thinking`，`responding` 每轮只在首片正文前发一次。
3. **只有带 `bot_id` 的请求才下发 `status`**。旧客户端（只传 `question`）的事件序列与 P0 之前逐帧一致。
4. `status` 不算"已产出内容"：本次请求一旦发过 `delta` 或 `trace`，后续模型回合禁止静默重试。

---

## 2. 中断规范

前端用 `fetch` + `AbortController` 主动断开，**没有也不需要 `/abort` 接口**：

```ts
const controller = new AbortController();
const resp = await fetch("/chat/stream", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ question, session_id, bot_id }),
  signal: controller.signal,
});

// 用户点"停止" / 组件卸载
controller.abort();
```

后端行为：

- Starlette 把连接断开转换成 `GeneratorExit`，一路传到 `skybot.stream_chat` 的 `finally`，
  关闭上游模型流，不会让请求在后台空跑。
- 被中断的这轮**不写会话记忆**（只有完整成功的一轮才写 `user` + `assistant` 各一条），
  所以中断后重新提问不会带着半句残片继续。
- 前端已渲染的文字保留；不需要额外收尾接口。

---

## 3. 灵动岛状态映射表

前端把 SSE 事件映射成右下角灵动岛（或气泡内状态条）的展示状态：

| 触发事件 | 前端状态 | 建议文案 | 结束条件 |
| --- | --- | --- | --- |
| `status.phase = "thinking"` | `thinking`（思考中，呼吸动画） | 正在思考… | 收到 `delta` / `trace` / `done` / `error` |
| `status.phase = "tool_running"` | `tool_running`（工具执行中） | 正在调用 `detail`（工具名） | 收到下一条 `trace` 或 `done` / `error` |
| `status.phase = "responding"` | `responding`（输出中，亮点跟随文字） | 无（正文已在滚） | 收到 `done` / `error` |
| `done` | `done`（完成，短暂显示后收起） | 完成 | — |
| `error` | `error`（错误态，展示 `message`；`retryable=true` 时给"重试"按钮） | `message` | 用户重试 / 关闭 |

补充约定：

- 没收到任何 `status`（旧客户端或不带 `bot_id`）时，收到首片 `delta` 即视为 `responding`。
- `trace.item.duration_ms` 可用于工具卡片上的耗时标注（`≥ 0`，单位毫秒）。
- `run_id` 用作每次运行的 key：同一次请求的 `status` / `delta` / `trace` / `done` 全部挂在一条 run 下。

---

## 4. P1 现行接口：Bot 目录、按 Bot 绑定模型与历史会话

### 4.1 Bot 数据目录（对齐 Orca `bot-home.ts`）

```
data/bots/{bot_id}/
├── bot.json      # 托管元信息：显示名、角色、头像色、provider、默认模型、权限档位、写边界（原子写）
├── SOUL.md       # 人设与工作方式（种子存在时不覆盖，编辑支持乐观锁）
├── MEMORY.md     # 长期记忆：一行一条事实（种子存在时不覆盖，编辑支持乐观锁）
└── memory/       # 长笔记目录（按主题分文件）
```

安全与一致性约定：
1. `bot_id` 白名单：`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`，拒绝 `..`、斜杠、空串等非法路径。
2. 目录归属校验（`assert_bot_owns_home`）：写入任何文件前先读 `bot.json`，若已记录其他 `id` 则拒绝写入（`409 Conflict`）。
3. 种子永不覆盖：首次启动若 `data/bots/` 为空，仅创建 1 个开放测试种子 Bot（`id: "bot"`, `name: "bot"`, `provider: "any"`），不预置写死角色；`SOUL.md` / `MEMORY.md` 仅在缺失时用独占创建写入，绝不覆盖用户修改。
4. 乐观锁：`GET .../soul` 与 `GET .../memory` 返回 `version`（内容 SHA-256 前 16 位）；`PUT` 可传 `expected_version`，磁盘内容已变化时返回 `409 Conflict`。
5. 人设注入优先级：`POST /chat` 与 `/chat/stream` 按 **请求显式非空 `system_prompt` > `data/bots/{bot_id}/SOUL.md + MEMORY.md` > 内置 `SYSTEM_PROMPT`** 生效。

### 4.2 Bot 管理接口

| 接口 | 说明 |
| --- | --- |
| `GET /bots` | 返回 `{ "bots": [BotRecord, ...] }`；目录为空时自动初始化默认测试 `bot` |
| `POST /bots` | 创建新 Bot（`name` 必填，`id`/`role`/`theme_color`/`provider`/`default_model`/`permission_mode`/`write_scope`/`tagline`/`soul` 可选）；重名 ID 返回 `409` |
| `GET /bots/{bot_id}` | 读取单个 Bot 配置，不存在返回 `404` |
| `PATCH /bots/{bot_id}` | 局部更新 `bot.json` 字段（支持可选 `expected_version`）；不覆盖 `SOUL.md` / `MEMORY.md` |
| `DELETE /bots/{bot_id}` | 删除 Bot 目录（校验归属后移除）；不存在返回 `404` |
| `GET /bots/{bot_id}/soul` | 返回 `{ "bot_id", "content", "version" }` |
| `PUT /bots/{bot_id}/soul` | 请求 `{ "content", "expected_version"? }`，版本冲突返回 `409` |
| `GET /bots/{bot_id}/memory` | 返回 `{ "bot_id", "content", "version" }` |
| `PUT /bots/{bot_id}/memory` | 请求 `{ "content", "expected_version"? }`，版本冲突返回 `409` |

`BotRecord` 字段示例：

```jsonc
{
  "id": "bot",
  "name": "bot",
  "role": "个人助手",
  "theme_color": "#10B981",
  "is_leader": false,
  "provider": "any",             // "any" | "deepseek" | "openai" | "gemini" | "anthropic" | "openai_compat"
  "default_model": null,         // null = 跟随服务端/该厂商默认档
  "permission_mode": "ask",      // "same_as_chat" | "ask" | "accept_edits" | "auto_approve" | "full_access"
  "write_scope": null,
  "enabled": true,
  "tagline": "通用测试助手，可自由编辑人设与记忆。",
  "created_at": "2026-12-07T13:50:00Z",
  "updated_at": "2026-12-07T13:50:00Z",
  "version": "a1b2c3d4e5f60718"
}
```

### 4.3 `GET /models`（P1 增量扩展：按 Bot 绑定模型家族）

- 每条模型增量暴露 `provider` 字段（仍严禁返回 `base_url` / `api_key`）：
  `{ "id": "deepseek-chat", "label": "DeepSeek Chat", "provider": "deepseek" }`
- 支持可选查询参数 `GET /models?bot_id={bot_id}`：
  - 若该 Bot 绑定了具体 `provider`（非 `"any"`），只返回该厂商的模型列表；
  - 额外返回 `"bot_provider"`（当前 Bot 绑定厂商）和 `"provider_unconfigured"`（绑定厂商在服务端暂无已配置模型时为 `true`）。
- `/chat` 与 `/chat/stream` 同步校验：若请求传了 `bot_id` 且该 Bot 锁定了具体 `provider`，显式传入其他厂商的 `model_id` 时在建流前返回 `400`。

### 4.4 历史会话接口

| 接口 | 说明 |
| --- | --- |
| `GET /sessions` | 可选 `?bot_id={bot_id}`；返回 `{ "sessions": [{ "session_id", "bot_id", "title", "message_count", "updated_at" }] }`，按 `updated_at` 倒序 |
| `GET /sessions/{session_id}/messages` | 返回 `{ "session_id", "bot_id", "title", "updated_at", "messages": [{ "role", "content" }] }`；非法 `session_id` 返回 `400` |
| `DELETE /sessions/{session_id}` | 从内存与磁盘删除会话，返回 `{ "deleted": true, "session_id": "..." }` |

---

## 5. P2 现行接口（种子版）：多 Bot 群聊 `@路由` 与 `handoff` 接力

### 5.1 群聊管理接口（`data/groups/{group_id}.json`）

| 接口 | 说明 |
| --- | --- |
| `GET /groups` | 列出群聊摘要；目录为空时自动种子化默认主群聊 `team-main`（`member_ids: []` 表示自动纳入所有已启用 Bot） |
| `POST /groups` | 新建群聊（`name` 必填，`id`、`member_ids` 可选） |
| `GET /groups/{group_id}` | 获取群聊元信息与全部历史消息（含 `user` / `bot` / `handoff` 三类条目，供刷新回放） |
| `PATCH /groups/{group_id}` | 更新群名或成员列表 |
| `DELETE /groups/{group_id}` | 删除群聊（非法 ID 返 `400`，不存在返 `404`） |
| `DELETE /groups/{group_id}/messages` | 清空群聊历史消息 |

### 5.2 `POST /groups/{group_id}/chat/stream` — 群聊多 Bot 流式编排（SSE）

请求体：

```jsonc
{
  "question": "@助手A 帮我规划一下，需要计算可以交给 @助手B",
  "model_id": null,         // 可选：留空时每个 Bot 各自走自己绑定的 provider/default_model
  "user_context": null
}
```

路由与编排规则：
1. **`@路由`**：按出现顺序匹配消息中的 `@Bot名` 或 `@bot_id`（支持同时 `@` 多个 Bot 依次回复）；未 `@` 任何人时默认由群内 `is_leader=true` 的 Bot 响应，若无 Leader 则由首位已启用 Bot 响应。
2. **`handoff` 接力**：群聊模式自动为发言 Bot 注入 `local_handoff(to_bot, task, reason)` 工具；禁止自转、禁止转给群外 Bot，单轮用户触发最多 **3 跳（`MAX_HANDOFF_DEPTH = 3`）** 防死循环。
3. **SSE 事件序列**：
   - `status`：`{ "type": "status", "phase": "thinking|tool_running|responding", "detail"?, "bot_id", "turn_id", "run_id" }`
   - `trace`：`{ "type": "trace", "item": TraceItem, "bot_id", "turn_id", "run_id" }`
   - `delta`：`{ "type": "delta", "text": "...", "bot_id", "turn_id", "run_id" }`
   - `bot_done`：`{ "type": "bot_done", "answer": "...", "trace": [...], "bot_id", "turn_id", "run_id" }`
   - `handoff`：`{ "type": "handoff", "from_bot": "...", "to_bot": "...", "task": "...", "reason": "...", "bot_id": "<to_bot>", "run_id": "..." }`
   - `done`：`{ "type": "done", "turns": 2, "handoffs": 1, "run_id": "..." }`
   - `error`：`{ "type": "error", "message": "...", "code"?, "retryable", "bot_id"?, "turn_id"?, "run_id" }`

---

## 6. 后续预留事件（树苗 / 大树阶段）

```jsonc
// approval_required：高危操作审批卡片（对应 permission_mode = "ask" / "accept_edits"）
{ "type": "approval_required", "action": "write_file", "write_scope": "app/",
  "paths": ["app/main.py"], "run_id": "…", "bot_id": "bot" }

// file_diff：文件改动预览
{ "type": "file_diff", "path": "app/main.py", "change": "modify",
  "diff": "@@ -1,3 +1,4 @@\n…", "run_id": "…", "bot_id": "bot" }
```

兼容要求：前端遇到不认识的事件类型必须安全忽略，不得中断渲染。
