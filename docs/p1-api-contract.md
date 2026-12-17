# P1 双空间与工作台 API · 紫璃联调手册

## WO-05 公共设置与用量

以下路径均以 `/api/p1` 为前缀，供可信本机客户端使用。文件位于 P1 数据根的 settings 子目录。沿用 P1 的 {code,message} 错误，字段校验失败 422 invalid_request，存储配置不可用 503 storage_not_configured。

- GET /settings 首读初始化 global.json。PUT /settings 接受全量或部分对象并返回完整对象，字典递归合并，数组整体替换。默认如下，workspace_base 为运行时允许根按系统路径分隔符拼接的字符串，回传时忽略。配置仅作为偏好，不授予工作区权限。

```json
{
  "shell": {"active_space":"flow","last_flow_session_id":null,"last_studio_session_id":null,"pinned_nav_items":["search","chat","tasks","library"],"show_nav_badges":true,"dnd_mode":false},
  "agents": {"default_agent":"skylo","default_model":"gemini-4","auto_update":true,"strict_selected_model":false,"items":[]},
  "plugins": {"connectors":{},"skills":{},"custom_plugins":[]},
  "appearance": {"theme":"one-dark","follow_system":false,"language":"zh","font_size":"standard","reduced_motion":false,"show_dynamic_island":true,"sound_enabled":true},
  "spaces": {"flow":{},"studio":{"permission_mode":"ask","workspace_base":"…"}}
}
```

agents.items 元素为 {id,enabled,thinking,weight}，后三项默认 true、false、0。connectors 和 skills 为布尔字典，custom_plugins 为对象列表。flow 和 studio 可保存其他 JSON 偏好。language 支持 zh/en/ja，font_size 支持 standard/large/xlarge，permission_mode 同 Studio 项目。

- GET /settings/providers 返回数组。POST /settings/providers 接受 {id,name,base_url,api_key,models,enabled}，后两项默认 [] 和 true，201 返回单项，重复 ID 为 409 provider_exists。PUT /settings/providers/{provider_id} 局部更新并返回单项，ID 不可更改。省略密钥或回传当前掩码保留原值，更改端点必须同时提交新密钥。DELETE 同路径返回 {"deleted":true}，不存在返回 404。providers.json 存储明文，须限制本机访问和备份权限。响应只展示 sk-**** 后接末四位，短密钥仅展示 ****。此列表不改动聊天模型注册表。
- POST /settings/providers/scan 接受 {base_url,api_key}，仅向指定 HTTP(S) 基址追加 /models 发起 Bearer GET，不接受 URL 凭据、查询或片段，不跟随跳转。请只提交可信端点，优先 HTTPS。返回 {"models":["model-id"]}，超时 504 scan_timeout，异常状态或无效响应 502 scan_failed。
- GET /usage?range=7d 返回 200，顶层为 items、summary、daily_series、recent_calls、by_agent。range 默认 7d，支持 1d/7d/30d/90d，按 UTC 含今天。summary 含 total_tokens、cache_hit_rate（缓存读取量占输入量，0–1）、estimated_cost（当前固定为 0）、request_count。daily_series 按日期、智能体和模型分组，含 date、agent_id、model_id、total_tokens、request_count，空日两个 ID 为 null。by_agent 按 total_tokens 降序，含 agent_id、total_tokens、share（0–1）。recent_calls 按日志追加逆序取范围内最多 20 条，含 timestamp、agent_id、model_id、total_tokens、input_tokens、cache_read_tokens。无记录时汇总为零，排行与明细为空数组。

上述统计仅计入 P0 和 P1 的 /chat/stream 成功 done 写入 usage_log.jsonl 的记录，每轮一条。沿用完成事件的上下文用量（缺少上游统计时可能为估算，多轮工具调用取末轮），不作为账单。不记录聊天正文，写入失败不影响 SSE。

### 用量账户列表

`items` 独立于调用排行。按 agent_id 合并已启用的设置代理、区间内有调用的代理和已启用的 Provider，同 ID 的本地额度快照覆盖基础项，也可补充新项。即使没有调用，列表也可能非空。

| 字段 | 类型与取值 |
| --- | --- |
| agent_id、name | 字符串，标识和显示名 |
| provider | openai / gemini / anthropic / deepseek / custom |
| billing_type | subscription / payg，基础项中 codex、claude、gemini 为订阅，其余按量 |
| quota_5h_pct、quota_week_pct | 0–100 整数，基础值均为 0，订阅额度来自本地快照 |
| reset_hint、balance_amount、currency | 提示字符串默认空，余额为数字或 null，币种默认 CNY |
| status | active / expired / unavailable，默认 unavailable，不能从 0 推断额度耗尽 |

启用且基址为 `https://api.deepseek.com` 或其 `/v1` 的 Provider 会在查询时请求官方余额（超时参数 3 秒）。取首个余额和币种，按可用性返回 active 或 expired。查询失败时该项为 unavailable、余额 null，仍可返回 200。非法 range 返回 422 invalid_request。

## 第二阶段工作台

下表路径统一加 `/api/p1`。space 为 flow 或 studio。除上传外，请求体为 JSON 对象，拒绝额外模型字段，响应为 JSON。Name 表示含非空白字符的字符串。时间戳为 ISO 8601 字符串。错误见下文公共表，例如 HTTP 400 返回 `{"code":"invalid_value","message":"Invalid resource value."}`。缺少必填参数、模型类型或枚举错误返回 422 invalid_request。

| 方法与路径 | 入参位置 | 成功响应 |
| --- | --- | --- |
| GET /shell-state | 无 | 200 Shell |
| PUT /shell-state | JSON，Shell 任意字段 | 200 完整 Shell |
| GET /search | 查询 q、scope、limit 均可省 | 200 {recent_visits} 或 {results} |
| GET /tasks | 查询 space 必填，status、session_id、message_id 可省 | 200 {items: Task[], counts} |
| POST /tasks | JSON，创建参数 | 201 Task |
| POST /tasks/from-message | JSON，space、session_id、message_id 必填 | 201 Task |
| PATCH /tasks/{task_id} | JSON，space 和更新字段 | 200 Task |
| GET /library | 查询 space 必填，category 可省 | 200 {mounts: Mount[], items: Document[]} |
| POST /library/mounts | JSON，space、path 必填 | 201 Mount |
| POST /library/mounts/{mount_id}/reindex | 查询 space 必填，无请求体 | 200 Mount |
| POST /library/upload | multipart/form-data，表单 space 和单个文件 file 必填 | 201 Document |

### 工作台状态

Shell 平铺上方默认设置中的六个 shell 字段及两个代理字段。active_space 取空间枚举，last_flow_session_id 和 last_studio_session_id 为 Name 或 null。pinned_nav_items 为有序数组，成员可取 search、chat、tasks、library、agents、skills、automations、archive。show_nav_badges、dnd_mode 为布尔值。default_agent_id、default_model 为 Name，与 /settings 的 agents.default_agent、agents.default_model 双向同步。PUT 仅合并显式字段，数组整体替换。例如 `{"active_space":"studio","last_studio_session_id":"alpha-dev-01"}`。偏好不会替代开流参数或创建会话绑定。

### 搜索

q 最长 500 字符。scope 默认 all，可选 flow、studio（限空间）、tasks、library（跨空间限类型）。limit 默认 20，整数 1–200。两种响应的数组元素都含 id、type（session / task / library）、space、title、updated_at。会话的 id 即 session_id，结果不含 message_id 或文件路径。

- q 省略或去首尾空白后为空时返回 recent_visits，附纯文本 snippet（空白折叠后最多 160 字符）。只取会话和 running 任务，按更新时间倒序，最多 min(limit, 10) 条。scope=library 时为空数组。
- 非空时返回 results，附 highlight，文本已 HTML 转义，命中片段以 `<mark>` 标记。检索标题及会话消息、任务描述或资料索引正文，按 BM25 得分、更新时间降序。无匹配返回 `{"results":[]}`。

### 任务与消息关联

列表汇总本地任务、未归档收件箱项和目标，按 updated_at 降序。有 project_id 的来源归 Studio，否则归 Flow。status 查询默认 all，也可取 pending、running、info。**done 只在 all 中可见**，直接筛 done 返回 422。counts 为当前空间筛选前的 pending、running、info 三个整数计数。session_id、message_id 为 Name，按来源精确匹配，单传 message_id 返回 400 invalid_value。

Task 含字符串 id、title、description、created_at、updated_at，以及 space、category（goal / task / approval / report）、status（pending / running / info / done）。cron_expr、source_session_id、source_message_id、reply_text、decision 均可为 null。subtasks 默认 []，每项含 step_id、title、agent_id、agent_name 和 status（pending / running / done / failed）。

- 创建必填 space、title（Name）。description 默认空串，project_id 为 Name 或 null，Flow 禁传非空项目。auto_dispatch 默认 false，创建本地 pending 任务。true 时从同空间 Bot 中按可选项目过滤，再按词条匹配度、是否负责人选取，后台派发并返回收件箱任务，无候选返回 404 not_found。project_id 不随 Task 返回。
- 从消息创建示例为 `{"space":"studio","session_id":"managed","message_id":"managed-0"}`。两个 ID 均为 Name。先查旧会话，未找到再查受管历史。优先用消息 msg_id，缺失时用 `{session_id}-{从零开始的消息序号}`。去首尾空白后的全文作描述，首行前 100 字符作标题。同空间同来源重复请求仍返回 201 和原任务。会话或消息不存在、空间不符返回 404 not_found，空内容返回 400 invalid_value。
- PATCH 必填 space，另传至少一项 status、decision（approved / rejected）、reply_text（Name，最长 2000）、cron_expr。仅 cron_expr 可显式置 null 清除。status 不能与 decision 或 reply_text 同传（422）。decision 仅适用于 approval，有 approval_id 的收件箱项改状态或回复须显式决策，违者 400 invalid_value。示例为 `{"space":"flow","decision":"rejected","reply_text":"请补充依据"}`。目标不存在或空间错误返回 404 not_found。
- 创建和更新均接受 cron_expr，默认 null，最长 120 字符，五段分、时、日、月、周，如 `0 9 * * 1-5`。非法表达式返回 422。此处保存表达式，不创建自动化调度。

### 资料库

Mount 含 id、space、path。Document 含 id、title、category（mount / upload / artifact）、file_path、file_ext（含点的小写扩展名）、size_bytes（整数）、updated_at、agent_id（字符串或 null）。category 查询默认 all，也可取上述三类，只筛 items。响应不含索引正文、分词和摘要哈希。

- 挂载使用服务端已有本地绝对目录，拒绝链接和不安全路径（400 unsafe_path），与数据根相互包含返回 400 invalid_value。同空间重复挂载复用 ID 并重新扫描，仍返回 201。递归跳过点开头的项、链接子目录和不支持的扩展名。重建按原路径保留文档 ID，移除已消失的条目。挂载不存在或空间不符返回 404 not_found。
- 支持 .md、.markdown、.txt（UTF-8，可带 BOM）和 .pdf，每个文件最多 16 MiB。上传文件名不可包含路径分隔符。上传不支持的类型、超限、文本解码失败或 PDF 无法解析返回 400 invalid_value。PDF 缺 pypdf 返回 503 storage_not_configured。artifact 为内部产物类别，无独立上传路由。
- 显式 P1 开流时可在 question 写 `@library:<文档id>`（32 位小写十六进制）。只从当前空间索引取匹配文档，按索引顺序合计截取最多 24000 字符（含标题和 ID），作为本轮参考，引用正文不写入历史。未知或跨空间 ID 忽略。

## 服务配置

在后端启动前设置进程环境变量。SKYBOT_P1_DATA_ROOT 默认仓库根下 data，必须为可写本地绝对路径，按需创建。未设置 SKYBOT_P1_WORKSPACE_BASE 时，首次使用 P1 存储会按需创建仓库根下的 workspaces。显式设置时，所有允许根都必须是已存在的本地绝对目录。Windows 多根用分号，POSIX 用冒号。PowerShell 示例（路径按部署替换）

```powershell
$env:SKYBOT_P1_DATA_ROOT = 'D:\Skybot\state'
$env:SKYBOT_P1_WORKSPACE_BASE = 'D:\Projects;E:\Work'
```

服务端配置不通过请求传递。显式配置为空、非法或根不存在，以及默认根创建失败或与数据目录重叠时，整个 P1（含 Flow）返回 503 storage_not_configured。每个 workspace_root 须位于允许根内（可等于根），拒绝相对路径、UNC、设备路径、穿越、链接、junction、其他重解析点及与数据目录相互包含。服务端返回规范绝对路径。

仅 POST /api/p1/studio/projects 接受可选布尔字段 `auto_create_workspace`。省略或为 false 时只绑定已有目录，PUT 也只绑定已有目录。true 时可在允许根内逐级创建缺失目录，已有目录直接复用，不克隆或授权。该字段不落盘、不返回。非布尔值返回 422 invalid_request，不安全路径或未启用创建时目录缺失返回 400 unsafe_path，创建时的文件系统权限错误返回 503 storage_not_configured。已有项目 ID 返回 409 version_conflict，不为重复请求新建目录。

## WO-03 双空间资源操作

请求与响应均为 application/json，- 表示无请求体。路径参数逐段 URL 编码。下表仅列双空间资源，无删除接口。

| Method | URL | 请求 | 成功响应 |
| --- | --- | --- | --- |
| GET | /api/p1/flow/bots | - | 200 IdList |
| POST | /api/p1/flow/bots | BotInit | 200 BotView |
| GET | /api/p1/flow/bots/{bot_id} | - | 200 BotView |
| PUT | /api/p1/flow/bots/{bot_id} | BotUpdate | 200 BotView |
| GET | /api/p1/flow/bots/{bot_id}/memory/topics | - | 200 TopicList |
| GET | /api/p1/flow/bots/{bot_id}/soul | - | 200 TextView |
| PUT | /api/p1/flow/bots/{bot_id}/soul | TextWrite | 200 TextView |
| GET | /api/p1/flow/bots/{bot_id}/memory | - | 200 TextView |
| PUT | /api/p1/flow/bots/{bot_id}/memory | TextWrite | 200 TextView |
| GET | /api/p1/flow/bots/{bot_id}/memory/topics/{topic} | - | 200 TextView |
| PUT | /api/p1/flow/bots/{bot_id}/memory/topics/{topic} | TextWrite | 200 TextView |
| GET | /api/p1/studio/projects | - | 200 IdList |
| POST | /api/p1/studio/projects | ProjectCreate | 201 ProjectView |
| GET | /api/p1/studio/projects/{project_id} | - | 200 ProjectView |
| PUT | /api/p1/studio/projects/{project_id} | ProjectUpdate | 200 ProjectView |
| GET | /api/p1/studio/projects/{project_id}/bots | - | 200 IdList |
| POST | /api/p1/studio/projects/{project_id}/bots | BotInit | 200 BotView |
| GET | /api/p1/studio/projects/{project_id}/bots/{bot_id} | - | 200 BotView |
| PUT | /api/p1/studio/projects/{project_id}/bots/{bot_id} | BotUpdate | 200 BotView |
| GET | /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory/topics | - | 200 TopicList |
| GET | /api/p1/studio/projects/{project_id}/bots/{bot_id}/soul | - | 200 TextView |
| PUT | /api/p1/studio/projects/{project_id}/bots/{bot_id}/soul | TextWrite | 200 TextView |
| GET | /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory | - | 200 TextView |
| PUT | /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory | TextWrite | 200 TextView |
| GET | /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory/topics/{topic} | - | 200 TextView |
| PUT | /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory/topics/{topic} | TextWrite | 200 TextView |
| GET | /api/p1/studio/projects/{project_id}/groups | - | 200 IdList |
| POST | /api/p1/studio/projects/{project_id}/groups | GroupCreate | 201 GroupView |
| GET | /api/p1/studio/projects/{project_id}/groups/{group_id} | - | 200 GroupView |
| PUT | /api/p1/studio/projects/{project_id}/groups/{group_id} | GroupUpdate | 200 GroupView |

### 双空间资源字段与枚举

除标明可选的字段外，下列资源模型字段必传，拒绝额外请求字段。下文未标类型的标量均为字符串，nullable 允许显式 null。+ 表示字段平铺。name 至少一个非空白字符。id、bot_id、project_id、group_id 和引用键长 1–64，首字符为 ASCII 字母或数字，后续另允下划线、短横线。topic 也允许 U+3400–9FFF 汉字，省略 .md。禁用 Windows 设备名。etag 为当前单文件 SHA-256 小写 64 位十六进制，expected_etag 是客户端编辑前的同一资源版本。不同文件独立取版本。

| 模型或字段组 | 字段和含义 |
| --- | --- |
| IdList / TopicList | ids 为当前集合的 ID 字符串数组，topics 为主题名字符串数组，均按键排序 |
| BotInit | id 为 Bot 键，name 为显示名。首次补齐 bot.json、SOUL.md（一级标题加名称及换行）、空 MEMORY.md 和 memory 目录。重复 POST 仅补缺，保留已有文件 |
| BotFields | name，role 角色描述 nullable，provider 供应商，default_model 默认模型 ID nullable，permission_mode 为 Bot 权限 |
| BotUpdate | BotFields + expected_etag |
| BotView | BotFields + id、scope（personal 或 project）、project_id（个人为 null）、etag |
| ProjectFields | name，workspace_root 工作目录，permission_mode 为 Studio 权限 |
| ProjectCreate | ProjectFields + project_id，可选 auto_create_workspace（布尔，默认 false），初始管理者固定为 null |
| ProjectUpdate | ProjectFields + default_manager_bot（管理者 Bot ID，null 解除绑定）、expected_etag |
| ProjectView | ProjectFields + project_id、default_manager_bot（nullable）、etag |
| GroupFields | name，bot_ids 为本项目 Bot ID 字符串数组 |
| GroupCreate | GroupFields + group_id |
| GroupUpdate | GroupFields + expected_etag |
| GroupView | GroupFields + project_id、group_id、etag |
| TextWrite | content 为无前导 BOM 的正文，允许空串。expected_etag 显式 null 仅用于首次创建，否则传当前版本 |
| TextView | content、etag。soul 对应 SOUL.md，memory 对应 MEMORY.md，主题对应 memory/{topic}.md |

- provider 可取 any、deepseek、openai、gemini、anthropic、openai_compat。
- Bot permission_mode 可取 same_as_chat、ask、accept_edits、auto_approve、full_access。
- Studio permission_mode 复用 StudioPermissionLevel 的 own、ask、accept-edits、auto、full-access。旧字段 permission_level 在 P1 不接受。
- PUT 完整提交可编辑字段，禁止带回只读身份及 etag 原字段。先创建项目，再在该项目初始化专属 Bot，最后绑定管理者或建群。成员与管理者只能引用当前项目已存在的 Bot。同名个人 Bot 和其他项目 Bot 各自独立。

**BE-01** 保持 Flow Bot 接口形状不变。旧个人 bot.json 缺失 scope 或 project_id 时，读取时分别补 personal 和 null，不改原文件，etag 仍取原始字节。GET /api/p1/flow/bots 只返回排序后的 ids，单项归属错误、内容损坏或不安全路径会被跳过。直接读取归属冲突的详情仍为 403 ownership_error。Studio 仍严格要求显式归属。

## 请求与响应示例

示例版本仅示意，实际以服务端返回为准。POST /api/p1/studio/projects 的请求和 201 响应依次为

```json
{"project_id":"alpha","name":"示例","workspace_root":"D:\\Projects\\Alpha","permission_mode":"accept-edits"}
```
```json
{"project_id":"alpha","name":"示例","workspace_root":"D:\\Projects\\Alpha","permission_mode":"accept-edits","default_manager_bot":null,"etag":"1111111111111111111111111111111111111111111111111111111111111111"}
```

POST /api/p1/studio/projects/alpha/bots 的请求和 200 响应依次为

```json
{"id":"sky","name":"天空"}
```
```json
{"id":"sky","name":"天空","scope":"project","project_id":"alpha","role":"个人助手","provider":"any","default_model":null,"permission_mode":"ask","etag":"2222222222222222222222222222222222222222222222222222222222222222"}
```

POST /api/p1/studio/projects/alpha/groups 的请求和 201 响应依次为

```json
{"group_id":"team","name":"研发","bot_ids":["sky"]}
```
```json
{"group_id":"team","name":"研发","bot_ids":["sky"],"project_id":"alpha","etag":"3333333333333333333333333333333333333333333333333333333333333333"}
```

PUT /api/p1/studio/projects/alpha/bots/sky/memory/topics/经历 首次写入和 200 响应依次为

```json
{"content":"第一次联调","expected_etag":null}
```
```json
{"content":"第一次联调","etag":"4444444444444444444444444444444444444444444444444444444444444444"}
```

## 错误与并发编辑

已匹配的 P1 操作统一返回顶层 ErrorBody，code 为程序判断用字符串，message 为脱敏提示。仅 409 version_conflict 的 ConflictBody 还含 expected_etag 和 latest_etag，均为可空版本字符串。未匹配路径或错误 HTTP 方法沿用框架 404/405。

| HTTP | code | 原因 |
| --- | --- | --- |
| 400 | unsafe_path | 非法键、工作目录或越界 |
| 400 | invalid_request | HTTP 请求体无法解析，例如无效的 JSON 字节编码 |
| 400 | invalid_value | 正文带 BOM 等业务值错误 |
| 403 | ownership_error | 引用缺失或归属不符、无主目录、存储内容不合法 |
| 404 | not_found | 读取目标、元数据更新目标或父资源不存在 |
| 409 | version_conflict | 重复创建项目或群、正文重复初建、版本过期或带版本写缺失正文 |
| 422 | invalid_request | 必填字段缺失、类型、枚举、版本格式错误或多余字段，无 detail |
| 500 | internal_error | 内部读写或响应异常 |
| 503 | storage_not_configured | 检查服务端根目录变量、存在性与权限 |

```json
{"code":"version_conflict","message":"stored version changed","expected_etag":"4444444444444444444444444444444444444444444444444444444444444444","latest_etag":"5555555555555555555555555555555555555555555555555555555555555555"}
```

1. 收到 409 version_conflict 保留本地草稿和编辑前快照，GET 同一详情或正文。重复创建时先确认已有资源身份。
2. 对照旧快照、本地修改和最新值合并，重叠修改请用户确认。latest_etag 为 null 且确认正文仍缺失时，可选择按首次创建处理。
3. 用重读所得 etag 作为 expected_etag 提交合并后的完整 PUT，保存响应新版本。再次冲突则重复重读，禁止直接换版本覆盖。

## WO-04 · POST /chat/stream

同一路径接收 JSON。workspace_mode 缺省或 null 保持 P0 的路由行为、旧字段和 SSE，包括按 project_id 推断工程模式。显式 flow 或 studio 才启用以下规则。mode 仍表示 single/group，不用于选择空间。仅此流检查会话双向归属，非流式 /chat 不接入 P1 历史。

### 三种请求

Flow 必须指定个人 Bot。project_id 可缺省、null 或空串，非空（包括空白）返回 400 invalid_value。

```json
{"workspace_mode":"flow","bot_id":"sky","session_id":"flow-sky-01","question":"整理今天的想法"}
```

Studio 指定本项目 Bot。项目必须存在，目录须通过服务端围栏。

```json
{"workspace_mode":"studio","project_id":"alpha","bot_id":"dev","session_id":"alpha-dev-01","question":"列出项目文件"}
```

Studio 省略 bot_id 或传 null 时，只使用 alpha 当前的 default_manager_bot。未设置返回 422。显式空串或纯空白 Bot ID 不触发回退。

```json
{"workspace_mode":"studio","project_id":"alpha","session_id":"alpha-manager-01","question":"总结当前任务"}
```

- 各空间严格读取本域 bot.json、SOUL.md 和 MEMORY.md。允许空正文，不跨域查找。model_id 优先于 Bot 的 default_model，再取服务端默认档，必须与 Bot 绑定的 provider 相符。仅 API 通道，channel_override 可省略、null 或 api。
- **禁止覆盖**。system_prompt、worktree_mode（含 main）、worktree_path、worktree_branch、write_scope、cli_agent_override 的任何非 null 值，以及 channel_override 为 local_cli，均返回 400 invalid_value。格式或枚举本身非法时先返回 422。user_context 只提供本轮背景，不能指定文件根、权限或工具。P1 不接旧 CLI、编排、知识库（工作台显式资料引用见上文）、MCP、共享审批授权或引导队列。
- 每段会话分配独立 session_id，建议使用字母数字开头的短 UUID。缺省沿用 default，容易与既有会话冲突。同一 ID 的流串行处理，绑定数据根、空间、项目和有效 Bot，重启后保持。旧 P0 和 P1 不能互用 ID。切换项目、Bot、默认管理者或空间应换新 ID。中断后原绑定保留，已完成的历史可继续使用。

### stream-bindings 与历史回放

`stream-bindings` 是会话存储下的内部目录，无对应 HTTP 路由。受管 session_id 格式为 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`。开流以规范化 ID 的 SHA-256 为键加锁。首次加载写入 .owner（session、mode、project、bot、root），续聊核对完整归属。P1 遇到旧会话文件或已加载的旧会话、P0 流遇到受管绑定、绑定不符或历史归属损坏均返回 403 ownership_error。

受管流处理 done 时，先原子保存 .history（owner 和 messages），再记录用量并发送 done。此前断开或失败不提交本轮，可能只留下绑定。搜索和从消息创建任务只读取当前数据根下归属一致且有有效消息的受管历史，跳过损坏或不匹配的记录。

旧 `GET /sessions` 和 `GET /sessions/{session_id}/messages` 仍走旧 SessionStore。只有受管历史的 ID 在旧详情接口可能返回 200 和空消息，不能据此判定绑定不存在。当前没有 P1 全量消息回放接口。续聊须保留原空间、项目、有效 Bot 和 session_id，搜索结果不能替代消息列表。

### 权限和工具

Flow 没有外部工程目录，只允许 local_calculate。Studio 以项目为上限，Bot 和请求只能收紧，取表中最靠上的有效档。same_as_chat 或未指定的请求继承，Bot 未存权限按 ask。服务端同时检查声明和实际调用。所有档都禁止 ws_write_file 和 ws_run_command，写入和命令留待 P2 审批。

| Studio 项目档 | 请求或 Bot 对应值 | 此档生效时可以执行 |
| --- | --- | --- |
| own | own（仅请求） | local_calculate，工程读取需要审批，本流无审批通道 |
| ask | ask | local_calculate，工程读取同样拒绝 |
| accept-edits | accept_edits | local_calculate、ws_list_files、ws_read_file |
| auto | auto_approve | 同上，仅允许工程内只读操作 |
| full-access | full_access | 同上，仍禁止写与命令 |

请求也接受左列拼写。读取仅限本项目规范根内相对路径，拒绝越界、链接和敏感路径。

### 前端分流

先判断 HTTP 状态和 Content-Type。显式 P1 开流前失败返回顶层 JSON，例如 `{"code":"ownership_error","message":"Invalid ownership or reference."}`，没有 detail。此时不启动 SSE 解析。无法识别模式的损坏请求体仍走原框架校验。

| HTTP | code | 处理建议 |
| --- | --- | --- |
| 400 | invalid_value | 移除冲突字段、Flow 的项目或不兼容模型 |
| 400 | unsafe_path | 检查 ID、项目根存在性、允许根、存储重叠和路径链接 |
| 403 | ownership_error | 会话冲突请换 ID，归属错误、悬空管理者或存储权限枚举损坏请检查项目 |
| 404 | not_found | 检查项目、指定 Bot 及两份文档是否存在 |
| 422 | invalid_request | 修正类型、枚举、必填项或补齐默认管理者 |
| 500 | internal_error | 服务端预检异常，保留输入 |
| 503 | storage_not_configured | 检查 SKYBOT_P1_DATA_ROOT 和 SKYBOT_P1_WORKSPACE_BASE，Flow 同样需要有效配置 |

HTTP 200 且 text/event-stream 时按 UTF-8 空行切帧，读取 event 和 data JSON。按 run_id、有效 bot_id 关联 status、delta 和 trace。工具拒绝表现为 trace.item.type 为 error，本轮仍可能继续。done 才确认成功。顶层 SSE error 表示本轮失败，展示 message，保留已显示片段，结束加载，不再等待 done，HTTP 状态不会改写。连接提前结束也不能当作成功，重试前先确认是否已收到完整结果。
