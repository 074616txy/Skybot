# Skybot Agent 接口契约（P0 现行版）

> 前后端共用的唯一接口约定。前端只按本文档对接，后端改动必须同步更新它。
> P0 原则：**只做增量**。事件名（`delta` / `trace` / `done` / `error`）与所有旧字段一个不改，
> 新增字段全部可选，旧请求体（只传 `question`）行为与 P0 之前完全一致。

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

## 4. P1 / P2 预留协议（**仅声明结构，当前未实现**）

### 4.1 Bot 数据目录

```
data/bots/{bot_id}/
├── SOUL.md       # 人设与说话风格（P1 取代请求里的 system_prompt 兜底）
├── MEMORY.md     # 该 bot 的长期记忆（人工可读的一行一条）
└── bot.json      # 元信息：显示名、模式、默认模型、权限档位等
```

- `bot_id` 为路径可见字符（字母、数字、`-`、`_`），服务端必须做路径校验，拒绝 `..` 之类的逃逸。
- P0 阶段：`bot_id` 只回显在事件元信息里；请求里的 `system_prompt` 是唯一的人设入口，留空回退内置 `SYSTEM_PROMPT`。
- P1 阶段：`SOUL.md` 提供人设，请求里的 `system_prompt` 作为覆盖项（仍遵守"留空即回退"）。

### 4.2 SSE 预留事件（P0 不下发，前端可先按未知事件忽略）

```jsonc
// handoff：任务移交给另一个 bot
{ "type": "handoff", "from_bot": "skybot", "to_bot": "assistant-pm",
  "reason": "需要产品排期", "run_id": "…", "bot_id": "skybot" }

// approval_required：需要用户批准（对应 permission_mode = "ask" / "accept_edits"）
{ "type": "approval_required", "action": "write_file", "write_scope": "app/",
  "paths": ["app/main.py"], "run_id": "…", "bot_id": "skybot" }

// file_diff：文件改动预览（P2 文件编辑）
{ "type": "file_diff", "path": "app/main.py", "change": "modify",
  "diff": "@@ -1,3 +1,4 @@\n…", "run_id": "…", "bot_id": "skybot" }
```

兼容要求：前端遇到不认识的事件类型必须安全忽略，不得中断渲染。
