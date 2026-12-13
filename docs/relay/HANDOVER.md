# Skybot 工单交接

项目根目录为 D:\Develop\UnSky-Agent\skybot-agent。

- 当前工单为 WO-02：P1-A 双空间存储底座与安全围栏
- 初始状态为待提交阶段一方案
- 当前状态为「WO-02 阶段二已交付，待验收」

## 排队顺序

1. WO-02：P1-A 双空间存储底座与安全围栏
2. WO-03：P1-B 双空间 REST CRUD
3. WO-04：P1-C /chat/stream 接入 workspace_mode

## 交接规则

所有工单按 WO-01、WO-02 等编号，在本页按工单和轮次滚动追加方案、评审和交付记录，并同步更新页首状态。

1. 白珑在阶段一只读调研，记录源码依据和施工方案。Skyron 通过调度提示词转达架构评审意见，白珑按原意记录意见、范围及放行或打回结论。未明确放行前不得改动代码。
2. 打回后由白珑修订方案并重新送审。每单最多返工 2 轮，超限、超时或出现分歧时暂停并升级给 Skyron。
3. 明确放行后，白珑仅在批准范围内施工，逐轮追加实际改动、执行命令、测试结果及遗留问题，区分已验证和未验证项，保留历史记录。

## WO-01 · v1 收尾 Provider Step 2

### 一、现状与调用路径

app/core/config.py 提供配置，app/core/models.py 构建 ModelProfile，app/core/llm/registry.py 选择 Provider 并创建客户端。
app/core/llm/providers/ 下 deepseek.py 和 openai.py 复用 openai_compat.py 的流解析、工具拼装和错误映射。
llm/types.py 定义 TextDeltaEvent、ReasoningDeltaEvent、ToolCallsReadyEvent、StreamDoneEvent。失败时抛出 llm/errors.py 中的 LLMError 或子类。
源码默认 LLM_CONNECT_TIMEOUT=10s、LLM_READ_TIMEOUT=30s，档案可覆盖。首包与分片空闲共用读取超时，无独立首包计时器。写入和连接池等待各 10s。
SDK max_retries=0。llm/retry.py 默认 LLM_MAX_RETRIES=2，共最多 3 次尝试。仅允许重试且尚未产出事件的可重试错误可重试。
退避为 0.8s × 2^n（n 从 0 开始）加 0–0.4s 抖动，优先采用数值 Retry-After，单次最多 5s。

### 二、潜在 Bug（静态判断）

- openai_compat.py:119–168 预设 stop。上游未给 finish_reason 就静默结束迭代时，可能把截断的文本或工具参数当成完整结果并发 done。
- models.py:256–269、325 及 app/main.py:1470 无条件保留并选中 default。仅配置 OPENAI_* 或全空时，默认档可能不可用。是否过滤空档及改选默认模型待评审。
- openai_compat.py:396–425 将 SDK APIConnectionError 映射为不可用，首事件前直接抛出的 httpx.ReadError 可能落入通用 llm_error。

### 三、拟改文件

- 扩展 tests/test_llm_provider.py，复用已有脚本流、重试、错误和注册测试，保留已有 --live 入口。
- 新增 scripts/smoke_llm_providers.py，独立命令行运行，pytest 不收集。
- 不改 app/web、业务代码、SSE 或依赖，不引入第三方聚合库。潜在 Bug 仅记录，修复另行评审。

### 四、阶段二验证设计

单测在导入项目之前隔离 dotenv 和真实环境配置，Mock 客户端、Vault、用量写入与 sleep，禁止外网连接，全程无需真实 Key。

1. 双厂商文本。分别向 DeepSeekProvider 和 OpenAIProvider 注入 OpenAI-compatible 多段 delta、空块与结束块，断言文本按序拼接、推理独立、末尾仅一次 StreamDoneEvent 且原因为 stop。
2. 工具分片。注入交错 index、重复 ID、拆开的名称与 JSON 参数，断言只产出一次完整 ToolCallsReadyEvent，按 index 排序、保留最后非空 ID、名称与参数准确，随后 done。
3. 首包与空闲。关闭重试，分别在首次读取和首段文本后注入 ReadTimeout，断言前者 llm_timeout，后者 llm_stream_interrupted 且无 done。
4. 重试边界。Mock 首事件前失败后恢复及持续失败，断言第二次成功或最多调用 3 次、等待 2 次。文本或推理吐出后再断流，断言只调用 1 次，直接抛中断错误，上层只以 error 收尾，无 done。
5. 错误映射。关闭重试，注入 SDK 401、429 和 APIConnectionError，分别断言 llm_auth_failed、llm_rate_limit、llm_unavailable，并单测原始 ReadError 的现有回退行为。
6. GET /models。Mock 配置、清空额外档案和 Vault、逐例重置注册表，用进程内客户端请求无 bot_id 的路由。仅 DeepSeek、仅 OpenAI、双配、全空按现状分别断言 ID 列表 [default]、[default, OA]、[default, OA]、[default]（OA 为模拟 OpenAI ID），默认均为 default，返回项仅含 id、label、provider。

独立冒烟脚本读取项目根目录 .env，支持 --provider deepseek|openai|all，每家真实流式请求各 1 次短问答和 1 次带简单工具定义的调用，检查非空回答、工具名及参数和正常结束。
每次打印模型 ID、首包耗时与总耗时（ms）、事件序列、脱敏输出摘要，禁止打印 Key、请求头或原始异常。

### 五、评审记录

Skyron 通过调度提示词转达架构评审【放行】，准予进入 WO-01 阶段二，返工 0/2 轮。补充要求精简交接，保留证据、定位与风险，不削减验证。

- 先核对工作区、登记评审和施工中状态。仅改第三节两文件和本页，禁止改 app/ 含前端、.env、依赖及其他文件，不提交推送。
- 落实第四节六类纯 Mock 断言。第二节三项分别旁注“按当前基线断言”，另立项修复。隔离并恢复环境、注册表，默认零外网、不依赖 .env，pytest 不触发保留的 --live。
- 独立冒烟按第四节执行，强引导工具调用，未触发明示，缺 Key 输出 SKIPPED（未配置 Key）并继续。禁止人工查看凭证、输出密钥、Authorization 头或敏感原始异常。
- 按专项、全量、真实冒烟顺序运行第六节命令，排查污染与既有失败，不越界。记录改动、git status -s、真实计数、耗时、事件和未验证原因，缺 Key 或断网不得报通过。核验范围与文档，页首更新为已交付待验收。

架构评审【通过，结单】。据第六节，离线专项 37 通过，双厂商真调 4 通过，对照未见新增回归，范围受控。旧测试 1 败 22 错、第二节 3 项风险继续挂账，另单处理。

### 六、阶段二交付记录

- tests/test_llm_provider.py:30–110、941–1046 增加离线隔离和 20 个参数化用例。首次拦截 Windows asyncio 回环导致 11 项失败，允许本机 socketpair 后通过，仍拦截外网及 DNS。
- scripts/smoke_llm_providers.py 新增双厂商流式探测，禁重试和账本写入，按首个有效 SDK 增量计时，摘要不回显任意上游正文。本页登记放行与交付。
- git status -s 相关输出如下。施工前已有 22 M、2 D、8 ??（含 docs/relay/），交付时 23 M、2 D、10 ??。除下列路径外状态一致，-uall 确认两目录各仅一文件。

~~~text
 M tests/test_llm_provider.py
?? docs/relay/
?? scripts/
~~~

按执行顺序记录。pytest 进程禁用 dotenv 自动加载和缓存写入，未修改 .env。计数顺序为通过 / 跳过 / 失败 / 错误。

| 命令 | 结果 | 耗时 |
| --- | --- | --- |
| .venv\Scripts\python -m pytest -q tests/test_llm_provider.py | 37 / 0 / 0 / 0 | 2.94s |
| .venv\Scripts\python -m pytest -q | 89 / 0 / 1 / 22 | 9.72s |
| .venv\Scripts\python scripts/smoke_llm_providers.py --provider all | 4 / 0 / 0 / 0，退出码 0 | 见下表 |
| .venv\Scripts\python -m pytest -q --ignore=tests/test_llm_provider.py | 52 / 0 / 1 / 22 | 7.08s |

三次 pytest 各有 1 条警告（对照组为 AnyIO 的 PytestRemovedIn10Warning）。去掉进程级 dotenv 禁用后专项复跑仍 37 passed，3.01s。

| 模型 / 请求 | TTFT / 总耗时 ms | 事件序列 | 摘要 |
| --- | --- | --- | --- |
| deepseek-chat 问答 | 1251 / 1356 | text_delta*1>done*1 | OK |
| deepseek-chat 工具 | 589 / 634 | tool_calls_ready*1>done*1 | ping(n=7) |
| gpt-6.2-sol 问答 | 2504 / 2516 | text_delta*1>done*1 | OK |
| gpt-6.2-sol 工具 | 6951 / 7185 | tool_calls_ready*1>done*1 | ping(n=7) |

- 对照组复现相同失败和错误，未见专项引入回归。单跑 tests/test_models.py::test_reasoning_content_clean 仍因 mock-a 未注册抛 UnknownModelError。缺 fixture 的 22 项未进入测试体，涉及 test_knowledge_retrieval.py 的 kb ×6、test_models.py 的 client ×8、test_session_persistence.py 和 test_tool_validation.py 的 tmp ×7、×1。超出授权范围，未修复。
- 模拟双家缺 Key 并禁网，两家均输出 SKIPPED（未配置 Key）。真实工具验证限于模型生成调用及参数，未执行外部工具。未触发工具及网络失败分支未做真实故障注入，旧 --live 未运行。
- 第二节的静默 EOF、空 default 和 ReadError 回退已用 Mock 复现，按现状锁定，均待另立项修复。

## WO-02 · P1-A 双空间存储底座与安全围栏

### 一、现状与 Orca 定向参考

- 按 docs/project-brief.md，个人助手与项目团队共享产品入口。app/schemas/chat.py 的可选 bot_id、project_id、model_id 及缺省行为保持原样，不改 P0 会话或全局配置。
- app/bots/store.py 已分 personal/project，但构造会迁移旧目录，resolve_bot 可回退个人，锁限实例。app/projects/store.py、app/groups/store.py 分别使用扁平项目和群组 JSON。仅看目录结构，data 下已有 personal/bots、projects 下的目录和 JSON、旧 bots、groups、sessions。新服务独立注入根目录，不实例化旧 Store，不迁删、不跨域回退。
- Orca 定向依据（相对 D:\Develop\refs\orca，仅取机制，不引入 TS 架构或 IPC）
  1. src/main/bots/bot-home.ts:229–246，assertBotOwnsHome 比对 bot.json 的 id，其他 Bot 占用即拒绝。
  2. 同文件 215–225 行，种子排他创建，生成文件仅在内容变化时更新。
  3. src/main/bots/bot-tools-file.ts:233–238，事务内重读快照，比对 expectedVersion，过期抛 stale()。下述最新 etag 回传由 Skybot 实现。

### 二、目录与数据模型设计

- Flow 在 data/personal/bots/{bot_id}/，Studio 在 data/projects/{project_id}/bots/{bot_id}/。两者均含托管 bot.json、SOUL.md、MEMORY.md、memory/{topic}.md。沿用 id、name、role、scope、project_id、provider、default_model、permission_mode 等并保留未知配置。personal 只许空值 null，project 必须绑定明确项目。按空间列举、读取和写入，缺失即缺失。
- Studio 根 data/projects/{project_id}/ 下 project.json 含 project_id、name、workspace_root、permission_mode、default_manager_bot（可空）；groups/{group_id}/group.json 含 group_id、project_id、name、bot_ids。权限按现有枚举校验，管理者和成员只引用本项目已验证 Bot。新建项目先置空管理者。读写逐级核对元数据与目录身份，损坏、错属、非空无主目录拒绝接管。
- 全部 ID 与 topic 用 fullmatch，ID 为 1–64 位 ASCII 字母数字开头、后续可含 _ 和 -，topic 另允许汉字。拒绝空串、点段、斜杠和反斜杠、冒号等保留字符、尾点空格、设备名（含 CON、NUL、COM1–9、LPT1–9，忽略大小写）及超长值。文件名只从枚举构造。
- 可信 data 根与外部工作区允许根分别注入。workspace_root 必须是已存在绝对目录，禁止盘符相对、UNC、设备路径与 ..，混合斜杠按 Windows 语义统一。逐段 lstat 拒绝符号链接、junction 和其他重解析点（含末端），已有祖先 resolve(strict=True)，新段逐级创建复核。用解析后 Path.relative_to 校验对应根，Windows 统一盘符大小写，拒绝异盘、同前缀兄弟和越界，工作区与 data 不得重叠。每次访问复核，工作区不承载托管写入。

### 三、拟建/拟改文件清单与核心函数/异常签名

仅拟新增以下文件，纯 Python 标准库及离线 pytest。无既有文件改造，REST 留 WO-03，/chat/stream 留 WO-04，不修旧测试。

- app/space_paths.py — validate_key(value: str, *, topic: bool = False) -> str、checked_path(root: Path, parts: tuple[str, ...]) -> Path、validate_workspace(path: Path, allowed: Path) -> Path。越界抛 UnsafePathError(ValueError)。
- app/space_store.py — SpaceStore(data_root: Path, workspace_base: Path)，Space(project_id: str | None)，Ref(space: Space, kind: Kind, bot_id=None, group_id=None, topic=None) 按类型强校验组合。ensure_bot(space, bot_id, name) -> None、list_bots(space) -> list[str]、assert_owner(ref) -> None、read(ref) -> Snapshot、write(ref, value, *, expected_etag: str | None) -> str。Snapshot 含 value、etag。托管 JSON 仅接受校验后的字段，身份不可改。错属抛 OwnershipError，VersionConflictError(ref, expected_etag, latest_etag, message) 暴露同名字段供后续 409。
- 同模块按原始字节 SHA-256 生成各文件 etag，None 仅准新建，已删除则最新值为 None。按规范 data 根共享进程内 RLock，随后对根下固定锁文件加跨进程独占锁（Windows msvcrt，POSIX flock）。所有实例、初始化和读写同序加锁，覆盖复核路径与归属、重读比对、生成内容到替换完成，异常释放。初始化先落元数据，仅补缺失种子，保留空文件与编辑。内容统一 UTF-8 无 BOM，同目录唯一临时文件写入、flush、fsync、关闭、复核后 os.replace，失败清临时文件。仅保证单文件原子性，外部绕锁改写或恶意并发换链不在保证内。
- tests/test_space_store.py — 使用 tmp_path 隔离根与工作区，覆盖下节。

### 四、阶段二验证与必测负面反例

放行后仅离线运行 python -m pytest -q tests/test_space_store.py，禁用 dotenv 自动加载，不访问真实 data。记录平台及跳过项。

1. bot_id="../.env" 及各键非法值均拒绝且无落盘。验证 Windows 盘符大小写等价、混合斜杠、穿越、异盘、前缀伪装、越界工作区、祖先及叶节点 symlink/junction，外部哨兵不变。Windows 实机验证 junction。
2. Flow 与两个项目同名 Bot 物理分离，列举和读取互不可见，删除测试副本后无回退。伪造归属、跨项目成员或管理者均拒绝，旧扁平文件不变。
3. 二次初始化保留编辑和空种子。中文 JSON、正文及主题原子写回无 BOM、无乱码，注入替换失败保留原件且无临时残留。
4. 各类文件旧 etag 被拒并返回最新 etag。多实例线程与多进程同步争写同版本仅一胜，败者取胜者 etag，读者仅见完整版本。并发初始化不覆盖编辑。

### 五、评审记录

Skyron 转达架构评审【放行】，准予阶段二施工，返工 0/2 轮。仅新增第三节三文件并更新本页，保护已有改动，不碰真实数据、凭证、旧业务与测试，不提交推送。落实原方案，新增只读 list_projects、list_groups、list_memory_topics，所有列表过滤锁和隐藏临时文件。支持跨盘多允许根，项目权限对齐 StudioPermissionLevel，Windows 锁与解锁固定 seek(0) 单字节并确保释放。实测 junction 和多进程争写，依次离线验证存储与 Provider，记录调用方式、计数和限制。

### 六、交付记录

- 本轮新增 app/space_paths.py、app/space_store.py、tests/test_space_store.py，更新本页。git status -s 如下，skybot-api-layer.txt 为施工前已有，未触碰。

```text
 M docs/relay/HANDOVER.md
?? app/space_paths.py
?? app/space_store.py
?? skybot-api-layer.txt
?? tests/test_space_store.py
```

- Windows / Python 3.13.13，禁用 dotenv、第三方 pytest 插件自动加载、缓存与字节码写入。存储使用 tmp_path，Provider 离线模拟。按下表顺序执行，补强别名、硬链接及损坏种子检查后同序复验。计数为通过 / 跳过 / 失败 / 错误。

| 命令 | 首轮 | 最终复验 |
| --- | --- | --- |
| .venv\Scripts\python -m pytest -q tests/test_space_store.py | 38 / 1 / 0 / 0，3.41s | 41 / 1 / 0 / 0，2.57s |
| .venv\Scripts\python -m pytest -q tests/test_llm_provider.py | 37 / 0 / 0 / 0，3.04s | 37 / 0 / 0 / 0，3.00s |

- 实机 junction（工作区、Bot 目录、叶节点）均拒绝，哨兵不变。跨盘允许根、盘符大小写与混合分隔符通过。双线程、两个 spawn 进程分别争写相同版本，各一胜一冲突，败者收到胜者 etag，锁文件可清理。普通 symlink 因 Windows 缺创建权限跳过 1 项，未实证。未测 POSIX、恶意并发换链及绕锁外部写入，仅保证协作访问下单文件原子替换。
- 项目 permission_mode 对齐 app/schemas/projects.py 的 StudioPermissionLevel（原字段 permission_level），取 own、ask、accept-edits、auto、full-access。Bot 沿用 same_as_chat、ask、accept_edits、auto_approve、full_access。
- 推荐用 SpaceStore(data_root, workspace_base) 注入单根或根序列。以 s = Space("alpha") 构造 Ref(s, Kind.PROJECT) 或 Ref(s, Kind.GROUP, group_id="team")。按第二节提交完整字典，首次 store.write(ref, payload, expected_etag=None)，项目先置 default_manager_bot 为 None，再 ensure_bot 后指定管理者或添加群成员。更新先 snap = store.read(ref)，再 store.write(ref, {**snap.value, **changes}, expected_etag=snap.etag)。冲突取 latest_etag 并重读合并，不盲重试。
- 未接入 REST 或会话，未迁移旧目录，非空无主目录拒绝接管。未跑全量或真调，WO-01 历史挂账不变。
