# WO-03 双空间 API · 紫璃联调手册

## 服务配置

在后端启动前设置进程环境变量。SKYBOT_P1_DATA_ROOT 默认仓库根下 data，必须为可写本地绝对路径，按需创建。SKYBOT_P1_WORKSPACE_BASE 默认仓库根下 workspaces，须事先建立，所有允许根都要有效。Windows 多根用分号，POSIX 用冒号。PowerShell 示例（路径按部署替换）

```powershell
$env:SKYBOT_P1_DATA_ROOT = 'D:\Skybot\state'
$env:SKYBOT_P1_WORKSPACE_BASE = 'D:\Projects;E:\Work'
```

服务端配置不通过请求传递。缺失或非法允许根会让整个 P1 返回 503，包括 Flow。项目绑定已有目录，不负责建目录、克隆或授权。每个 workspace_root 须位于允许根内（可等于根），拒绝相对路径、UNC、设备路径、穿越、链接、junction 及与存储相互包含。服务端返回规范绝对路径。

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
| ProjectCreate | ProjectFields + project_id，初始管理者固定为 null |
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
