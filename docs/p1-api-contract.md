# WO-03 双空间 API · 紫璃联调手册

## 服务配置

在后端启动前设置进程环境变量。SKYBOT_P1_DATA_ROOT 默认仓库根下 data，必须为可写本地绝对路径，按需创建。未设置 SKYBOT_P1_WORKSPACE_BASE 时，首次使用 P1 存储会按需创建仓库根下的 workspaces。显式设置时，所有允许根都必须是已存在的本地绝对目录。Windows 多根用分号，POSIX 用冒号。PowerShell 示例（路径按部署替换）

```powershell
$env:SKYBOT_P1_DATA_ROOT = 'D:\Skybot\state'
$env:SKYBOT_P1_WORKSPACE_BASE = 'D:\Projects;E:\Work'
```

服务端配置不通过请求传递。显式配置为空、非法或根不存在，以及默认根创建失败或与数据目录重叠时，整个 P1（含 Flow）返回 503 storage_not_configured。每个 workspace_root 须位于允许根内（可等于根），拒绝相对路径、UNC、设备路径、穿越、链接、junction、其他重解析点及与数据目录相互包含。服务端返回规范绝对路径。

仅 POST /api/p1/studio/projects 接受可选布尔字段 `auto_create_workspace`。省略或为 false 时只绑定已有目录，PUT 也只绑定已有目录。true 时可在允许根内逐级创建缺失目录，已有目录直接复用，不克隆或授权。该字段不落盘、不返回。非布尔值返回 422 invalid_request，不安全路径或未启用创建时目录缺失返回 400 unsafe_path，创建时的文件系统权限错误返回 503 storage_not_configured。已有项目 ID 返回 409 version_conflict，不为重复请求新建目录。

## 全部操作

请求与响应均为 application/json，- 表示无请求体。路径参数逐段 URL 编码。仅使用下表前缀，无删除、旧数据回退或聊天行为变更。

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

## 字段与枚举

所有字段必传，拒绝额外请求字段。下文未标类型的标量均为字符串，nullable 允许显式 null。+ 表示字段平铺。name 至少一个非空白字符。id、bot_id、project_id、group_id 和引用键长 1–64，首字符为 ASCII 字母或数字，后续另允下划线、短横线。topic 也允许 U+3400–9FFF 汉字，省略 .md。禁用 Windows 设备名。etag 为当前单文件 SHA-256 小写 64 位十六进制，expected_etag 是客户端编辑前的同一资源版本。不同文件独立取版本。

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

已匹配的 P1 操作统一返回顶层 ErrorBody，code 为程序判断用字符串，message 为脱敏提示。409 的 ConflictBody 还含 expected_etag 和 latest_etag，均为可空版本字符串。未匹配路径或错误 HTTP 方法沿用框架 404/405。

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

1. 收到 409 保留本地草稿和编辑前快照，GET 同一详情或正文。重复创建时先确认已有资源身份。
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
- **禁止覆盖**。system_prompt、worktree_mode（含 main）、worktree_path、worktree_branch、write_scope、cli_agent_override 的任何非 null 值，以及 channel_override 为 local_cli，均返回 400 invalid_value。格式或枚举本身非法时先返回 422。user_context 只提供本轮背景，不能指定文件根、权限或工具。P1 不接旧 CLI、编排、知识库、MCP、共享审批授权或引导队列。
- 每段会话分配独立 session_id，建议使用字母数字开头的短 UUID。缺省沿用 default，容易与既有会话冲突。同一 ID 的流串行处理，绑定数据根、空间、项目和有效 Bot，重启后保持。旧 P0 和 P1 不能互用 ID。切换项目、Bot、默认管理者或空间应换新 ID。中断后原绑定保留，已完成的历史可继续使用。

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
