# Skybot 工单交接

项目根目录为 D:\Develop\UnSky-Agent\skybot-agent。

- 当前工单为 WO-04：P1-C /chat/stream 接入 workspace_mode
- 上一工单 WO-03 已验收结单
- 当前状态为「WO-04 阶段二已交付，待验收」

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

架构验收【通过 · 结单】。据下节复验，存储 41 项通过，覆盖 Windows junction、多线程和多进程争写，普通 symlink 因权限跳过 1 项。Provider 37 项通过，离线套件零回归，变更范围受控。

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

## WO-03 · P1-B 双空间 REST CRUD 与前端契约

### 一、现有路由与配置现状

沿用 docs/project-brief.md 的个人助手与项目团队分工。app/main.py 在 FastAPI(lifespan=_lifespan) 上直接注册路由，依次有 /bots、/projects/{project_id}/bots 和 groups、/api/projects 下的原型、/sessions、/projects（静态操作先于单项目详情）、/groups 等，/chat/stream 后挂 /ui/static，再注册 /ui 与其兜底。新增独立 APIRouter 使用未占用的 /api/p1 前缀，末段静态挂载前仅导入并 include_router 一次。保留 P0、原型及既有重复注册顺序，不改 /chat/stream、前端、旧测试或存储实现。

app/core/config.py 导入时加载 dotenv，KNOWLEDGE_DIR 仅供知识库，未提供双空间根配置。新接口只走 SpaceStore，不回退旧目录，不迁移、不删除。

### 二、路由表与 Schema/错误映射设计

下表相对 /api/p1。B 分别展开为 /flow/bots/{bot_id} 和 /studio/projects/{project_id}/bots/{bot_id}。GET 无请求体，默认成功 200，POST 项目和群为 201。每个方法单独注册并声明 response_model。

| URL | Method 与请求 → 响应 | 存储 |
| --- | --- | --- |
| /flow/bots | GET → IdList，POST BotInit → BotView | list_bots(Space())，ensure_bot 后 read |
| /flow/bots/{bot_id} | GET → BotView，PUT BotUpdate → BotView | BOT |
| /studio/projects | GET → IdList，POST ProjectCreate → ProjectView | list_projects()，write |
| /studio/projects/{project_id} | GET → ProjectView，PUT ProjectUpdate → ProjectView | PROJECT |
| /studio/projects/{project_id}/bots | GET → IdList，POST BotInit → BotView | list_bots(Space(project_id))，ensure_bot 后 read |
| /studio/projects/{project_id}/bots/{bot_id} | GET → BotView，PUT BotUpdate → BotView | BOT |
| /studio/projects/{project_id}/groups | GET → IdList，POST GroupCreate → GroupView | list_groups(project_id)，write |
| /studio/projects/{project_id}/groups/{group_id} | GET → GroupView，PUT GroupUpdate → GroupView | GROUP |
| B/soul | GET → TextView，PUT TextWrite → TextView | SOUL.md |
| B/memory | GET → TextView，PUT TextWrite → TextView | MEMORY.md |
| B/memory/topics | GET → TopicList | list_memory_topics(space, bot_id) |
| B/memory/topics/{topic} | GET → TextView，PUT TextWrite → TextView | memory/{topic}.md |

Pydantic 字段如下，+ 表示展平，? 表示可为 null，字段均必传，拒绝额外输入。ID 和 topic 为 str，按 validate_key 校验，长度 1–64，首位字母或数字，后续可含下划线和连字符，topic 另允 U+3400–9FFF 汉字，禁设备名。name 为非空白 str。Etag 为 SHA-256 小写十六进制 64 位。

- IdList(ids:list[str])，TopicList(topics:list[str])。BotInit(id:str, name:str)。BotFields(name:str, role:str?, provider:Provider, default_model:str?, permission_mode:BotMode)。BotUpdate = BotFields + expected_etag:Etag。BotView = BotFields + id:str, scope:Literal["personal","project"], project_id:str?, etag:Etag。Provider 枚举 any、deepseek、openai、gemini、anthropic、openai_compat。BotMode 枚举 same_as_chat、ask、accept_edits、auto_approve、full_access。读取缺省配置按 role=null、provider=any、default_model=null、permission_mode=ask 投影。
- ProjectFields(name:str, workspace_root:str, permission_mode:StudioPermissionLevel)。ProjectCreate = ProjectFields + project_id:str，服务端写 default_manager_bot=null。ProjectUpdate = ProjectFields + default_manager_bot:str?, expected_etag:Etag。ProjectView = ProjectFields + project_id:str, default_manager_bot:str?, etag:Etag。复用 app/schemas/projects.py 的 own、ask、accept-edits、auto、full-access，仅旧接口用 permission_level。绑定已有绝对目录，按 validate_workspace(Path(workspace_root), workspace_base, data_root=data_root) 取规范路径，拒绝越界、链接及与存储互相包含。
- GroupFields(name:str, bot_ids:list[str])。GroupCreate = GroupFields + group_id:str。GroupUpdate = GroupFields + expected_etag:Etag。GroupView = GroupFields + project_id:str, group_id:str, etag:Etag。先建项目再初始化专属 Bot，随后 PUT 指派管理者或 POST 建群。非空管理者和每个成员由存储在本项目加载并校验 id、scope、project_id，不接受个人或其他项目替代。
- TextView(content:str, etag:Etag)，TextWrite(content:str, expected_etag:Etag?)。正文允许空串，禁止开头 BOM。Bot POST 幂等返回 200，ensure_bot(space, id, name) 仅补缺，初始角色为个人助手，SOUL 为井号、空格、名称及换行，MEMORY 为空，主题目录为空。重复请求不改名、不覆盖。新主题或缺失正文显式传 null 仅创建，已有文件必须携当前版本。

服务端按路径构造 Space、Ref，固定身份字段。详情用 read(ref) 的 value 和 etag。项目和群新建用 write(ref, value, expected_etag=None)，重复报 409。元数据 PUT 先 read 确认存在，保留未公开字段，替换全部可编辑字段。所有更新向 write 传客户端 expected_etag，返回提交值和 write 返回的新 etag，版本字段不落盘。正文直接条件写，目标缺失却传非空版本时 latest_etag=null，按冲突处理。

仅新 Router 用自定义 APIRoute 包裹依赖和处理器，responses 声明顶层 ErrorBody(code:str, message:str)，文案脱敏。先捕获 RequestValidationError → 422 invalid_request（缺字段、类型、枚举、格式），VersionConflictError → 409 ConflictBody(code:Literal["version_conflict"], expected_etag:Etag?, latest_etag:Etag?, message:str)，FileNotFoundError → 404 not_found（详情或父资源缺失）。OwnershipError → 403 ownership_error（含引用不存在或跨项目），UnsafePathError → 400 unsafe_path，二者先于普通业务 ValueError → 400 invalid_value。内部响应校验异常不当作输入错误。冲突后重读合并，禁止盲重试。

### 三、拟建/拟改文件清单与依赖注入方案

拟新增 app/p1_router.py、app/schemas/p1.py、tests/test_p1_api.py、docs/p1-api-contract.md，拟改 app/main.py 和本页。阶段二给紫璃的契约逐条展开所有 Method、URL、请求与响应示例、状态码及 409 恢复流程，本轮不创建。

同步处理器 Depends(get_store)，由 get_data_root 和 get_workspace_base 两个 Depends 提供 Path 与 Path 或根序列。拟默认项目根下 data 和独立的 workspaces，后者必须预先存在，缺失时拒绝服务，不放宽到盘根。仅服务端可配置绝对根，Windows 多根用 os.pathsep 分号分隔，保留各盘符，拒绝空项、UNC、设备路径和相对路径。请求期才构造 SpaceStore(data_root, workspace_base)，先核允许根再按需创建存储根，不在导入时实例化。

### 四、阶段二离线验证与必测负面反例

- 放行后仅离线运行 python -m pytest -q tests/test_p1_api.py。独立 FastAPI 挂 Router，TestClient 请求前用 dependency_overrides 将两个根换为 tmp_path 下隔离目录，预建允许根，结束清理覆盖。禁 dotenv、调度器及联网，不导入 main 或启动其 lifespan。静态 AST 对比 main 挂载位置、旧方法路径和顺序，独立应用核对 OpenAPI 全部 30 个操作、模型和错误码，区分静态回归与实际旧接口执行。
- 覆盖四类资源全流程、两类 Bot 三种正文、中文主题、空文、重复初始化、同名隔离、管理者绑定。验证重复创建、错版与并发同版仅一胜，逐字段断言 409 及原文不变。
- 拒绝穿越、设备名、异盘越界、前缀伪装、junction、存储重叠，验证多根合法路径和外部哨兵。覆盖跨项目及缺失成员和管理者、伪造归属、错误权限、旧字段、缺版本、缺父资源，分别断言 400/403/404/422。路由未匹配的斜杠路径按框架 404 单测。

### 五、评审记录

Skyron 转达架构评审【放行】，准予阶段二施工，返工 0/2 轮。限第三节六文件，main 仅在静态挂载前导入并挂载一次。实现 30 操作，根配置取 SKYBOT_P1_DATA_ROOT、SKYBOT_P1_WORKSPACE_BASE，缺失或非法工作区根须实测 503 和配置指引。局部统一错误，422 顶层 invalid_request 无 detail。紫璃契约覆盖配置、全表、字段枚举、示例、错误与 409 合并。核对 OpenAPI 和 main AST，按 API、存储、Provider 顺序离线隔离复验并记录结果。保护既有改动，不触碰真实数据、凭证、旧业务、旧测试、依赖或前端，不提交推送。

架构验收【通过 · 结单】。30 个 REST 操作与 OpenAPI 及 docs/p1-api-contract.md 对齐，main AST 核对确认既有路由不变。API 19、存储 41、Provider 37 通过，普通 symlink 因 Windows 权限跳过，junction 已验证。范围受控。

### 六、交付记录

新增 app/p1_router.py、app/schemas/p1.py、tests/test_p1_api.py、docs/p1-api-contract.md。app/main.py 仅在 /ui/static 前导入和挂载一次，更新本页。git status -s 如下，skybot-api-layer.txt 为施工前已有，未修改。

```text
 M app/main.py
 M docs/relay/HANDOVER.md
?? app/p1_router.py
?? app/schemas/p1.py
?? docs/p1-api-contract.md
?? skybot-api-layer.txt
?? tests/test_p1_api.py
```

独立 FastAPI 的 OpenAPI 共 30 个操作，逐条核对契约方法、路径、请求模型、成功状态与响应模型及错误 Schema，9 段 JSON 可解析。静态 AST 验证旧路由顺序和挂载位置，剔除新增两条语句后 main 与 HEAD 的 AST 完全相同。TestClient 使用临时根，覆盖默认工作区缺失及非法根 503、无 detail 的 422、跨盘允许根、junction、归属与并发冲突。

Windows 离线禁用 dotenv、第三方 pytest 插件自动加载、缓存和字节码。首轮 API 17 通过，补充请求解析与默认根后 18 通过，再增跨盘用例。三轮均按下表顺序，存储和 Provider 计数一致。最终复验如下。

| 命令 | 通过 | 跳过 | 失败 | 错误 | 耗时 |
| --- | ---: | ---: | ---: | ---: | ---: |
| .venv\Scripts\python -m pytest -q tests/test_p1_api.py | 19 | 0 | 0 | 0 | 2.49s |
| .venv\Scripts\python -m pytest -q tests/test_space_store.py | 41 | 1 | 0 | 0 | 2.75s |
| .venv\Scripts\python -m pytest -q tests/test_llm_provider.py | 37 | 0 | 0 | 0 | 3.11s |

普通 symlink 因 Windows 创建权限跳过，junction 已实测。未启动主应用、运行旧路由或全量测试、前端联调、真实 Provider 请求或 POSIX 验证。未匹配路径和方法仍由框架处理。部署需预建允许根，旧测试挂账及 WO-04 流式接入仍待后续处理。未提交推送。

## WO-04 · P1-C /chat/stream 接入 workspace_mode

### 一、现有 /chat/stream 与 Agent 上下文现状

依 docs/project-brief.md 的「单助手台前、团队幕后」，本单只接单条流的空间上下文。app/schemas/chat.py 的 ChatRequest 已有可空 Literal workspace_mode，mode 另表单聊/群聊。app/main.py:4413 起先 sessions.get_session，再推断模式、解析旧项目和 worktree，分 CLI/API。_resolve_system_prompt 允许请求覆盖，_resolve_permission_mode 读旧 permission_level，均不能直接用于显式 P1。

app/core/session_manager.py:get_session 只按 session_id 缓存，app/memory/session_store.py 按同名 JSON 恢复，load_detail 会读消息。app/agents/skybot.py:239–346 将人设、用户背景、历史拼入 messages，默认加载计算器、知识库、MCP 和附加工具。:624–750 先做硬拦截、审批，再尝试 turn_tool_executor，最后 _execute_tool 调 app/tools/workspace.py:execute_workspace_tool。只改提示词或工具列表无法隔离执行。

### 二、双空间请求语义、隔离与错误设计

- 在 get_session 前按原始 workspace_mode 分支。缺省/null 除拒绝已绑定 P1 的会话外，原样走 P0，包括 default、project_id 推断、覆盖参数、CLI/API、SSE 及原校验错误。仅显式 P1 调用可覆盖的惰性工厂，调用 p1_router.get_store(get_data_root(), get_workspace_base())，不把 Store 直接挂到共用入口。沿用默认根和多根规则。
- Flow 拒绝任何非空 project_id（含空白），空串归 None，必填非空 bot_id。用 Space(None) 和 Ref 逐一 read Kind.BOT、SOUL、MEMORY，即 bot.json、SOUL.md、MEMORY.md。workspace_root=None，权限 own，仅 local_calculate。
- Studio 要求合法非空 project_id。先读 Space(pid) 的 Kind.PROJECT，沿用 SpaceStore._parents/_validate 的归属、管理者引用及项目权限枚举校验。取 validate_workspace(Path(workspace_root), store.workspace_base, data_root=store.data_root) 的规范结果，另拒绝与独立会话目录相互包含。bot_id 缺省/null 才取本项目 default_manager_bot，管理者为空或显式空白 ID 均拒绝。只在该 Space 读同样三文件，任何缺失不初始化、不查个人、其他项目或旧库。
- 每轮冻结空间、有效 ID、三份 Snapshot.value、根和权限。按角色、SOUL、MEMORY 分段形成 system_prompt，空文档保留标题，用户背景独立。模型按 model_id、Bot.default_model、服务端默认顺序解析 API 档并校验 provider 匹配，禁止 CLI 回落。拒绝人设覆盖、worktree、write_scope、local_cli 和 CLI 指定项。绕开旧项目注入、Git、共享 steer、审批授权、编排工具、收件箱及旧项目审计写入。
- Studio 以项目 permission_mode 为上限，Bot 和请求仅可收紧，same_as_chat 继承，Bot 缺档按 ask。统一到 own < ask < accept_edits < auto_approve < full_access（映射 accept-edits、auto、full-access）。新建每请求 Skybot，将根、模式、有效权限及 ID 显式传到 stream_chat、_run_stream_tool_call 和 _execute_tool。P1 跳过 _load_tools 和临时执行器，定义和分发共用白名单。Studio 仅计算器及 ws_list_files、ws_read_file，暂禁写和命令。沿用 core/approvals.py 两道检查，own/ask 对读取也需审批，本单无独立审批通道，拒绝并返回 trace，其他档才开放读。执行前复验工作区及 resolve_sandbox_path，拒绝链接、越界和敏感路径。禁止修改全局工具表、缓存 Agent 或进程 cwd。
- 会话拟在 sessions.store.base_dir 下独立子目录按安全 ID 摘要存归属和历史，独立于 P1 配置，P0 仅查绑定及加锁。沿用 validate_session_id，按文件系统别名归一锁键，拒绝路径链接。两分支共享每 ID 进程内锁及跨进程文件锁，预检至响应关闭全程持有，异常、断连、未开始迭代也释放。同 ID 等待后重验。先只查归属索引、旧 JSON 是否存在和 LRU 占用，旧记录无标记一律 P0，拒绝 P1 接管。已有 P1 先比模式、项目、显式 Bot 和规范 P1 数据根，管理者解析后再核有效 Bot，缺损或冲突拒绝。全部预检通过才原子绑定 (data_root, mode, project_id, effective_bot_id) 并加载隔离历史。请求内 SessionMemory 仅成功 done 发出前原子保存完整轮次，失败保留绑定和旧历史。其他端点不接入该历史，范围限本流。

开流前按 p1_router.P1Route 的顶层 code/message（无 detail）返回。流专用 APIRoute 仅对显式非 null 模式转换校验异常，P0 原样抛回。

| HTTP | code | 条件 |
| --- | --- | --- |
| 422 | invalid_request | 非法 workspace_mode、类型或枚举、缺必填 ID、空 ID、无默认管理者 |
| 400 | invalid_value | Flow 带项目、冲突覆盖项或不兼容模型 |
| 400 | unsafe_path | 非法键、工作区不存在或越界、链接、与存储重叠 |
| 403 | ownership_error | 双向跨空间、跨项目或换 Bot 复用会话，元数据错属、损坏、非法存储权限、管理者悬空引用 |
| 404 | not_found | 项目、直接查找的 Bot 或任一文档缺失，外域同名也不探测 |
| 503 | storage_not_configured | 允许根未配置且默认不可用、配置非法或存储初始化失败，含 Flow |
| 500 | internal_error | 其他内部故障，隐藏路径及敏感信息 |

返回 StreamingResponse 后保持 _sse 的 UTF-8 event/data、响应头、run_id 和有效 bot_id，沿用 status/delta/trace/done。工具拒绝走 trace，Provider 或保存失败终止为 error，保留已发片段，不补 done、不改 HTTP。沿用线程池取事件及 finally 关闭上游。

### 三、拟建/拟改文件清单与最小改动点

- app/main.py 仅流入口局部路由包装、分支和响应清理。app/schemas/chat.py 复用现有字段，仅补流专用组合校验，保持 /chat 不变。
- 新增 app/stream_context.py 负责惰性工厂、预检和不可变上下文，app/stream_session.py 封装上述归属锁和历史。app/agents/skybot.py 仅流式路径增加可选策略及执行前检查，默认逻辑不变。
- 新增 tests/test_p1_chat_stream.py。阶段二补 docs/p1-api-contract.md 供紫璃使用，含请求示例、会话冲突、权限限制、错误和 SSE。沿用现有公开接口，无需改 space_paths.py、space_store.py、p1_router.py、旧测试或依赖。

### 四、阶段二离线验证与必测负面反例

1. 禁用 dotenv、外网和启动副作用，导入前隔离全部存储构造，独立 FastAPI 挂同一流路由，dependency_overrides 注入 tmp_path 工厂和会话目录，Mock Provider。旧库、MCP、CLI 设误调用即失败的桩。缺省/null 对比 P0 入参、旧项目推断、CLI/API、校验和逐帧 SSE，断言 P1 工厂零调用。
2. Flow、Studio 显式及默认管理者分别跑通。个人和两项目放同名 Bot 与不同哨兵，核 Provider 实收角色、SOUL/MEMORY、历史、模型、工具和事件 ID。真实调用计算器与临时工程读文件，捕获执行端根和权限，验证各档、别名、降权及无审批拒绝。
3. 逐行覆盖上表，逐个删除三文件、伪造归属、篡改权限、穿越、junction、根重叠、默认根缺失。断言 JSON 非 SSE、无历史加载或写入、无 Provider 调用。伪造未声明工具、越界读、写、命令、MCP 和请求提权，检查外部哨兵不变。
4. 覆盖旧磁盘和仅缓存会话、重启恢复、P0 双向冲突、Flow/Studio 互换、跨项目、换 Bot、默认管理者变化、并发抢占同 ID 与异 ID 交错。验证断连、上游异常、保存失败的终帧、无残轮及锁释放。仅离线验证，不修旧测试。

### 五、评审记录

Skyron 转达架构评审【放行】，准予阶段二施工，返工 0/2 轮。限第三节及本页八文件，完整落实双空间、P0 兼容、工具与会话隔离。跨进程锁从预检持有至响应关闭，Windows 实测客户端断连、上游异常、未迭代关闭，断言立即释放、同 ID 可复用且临时目录无句柄占用。紫璃契约补三例、禁用字段及 400、各档只读工具行为、P2 审批边界和 HTTP/SSE 分流。临时根 Mock 离线按流、API、存储、Provider 顺序验证，修复后按序复验，记录差异、计数耗时及限制。禁止越界、触碰真实数据和凭证、提交推送。

### 六、交付记录

新增 app/stream_context.py（流入口、惰性配置、空间预检与只读工具策略）、app/stream_session.py（跨进程锁、归属、独立历史及响应清理）、tests/test_p1_chat_stream.py。app/main.py 仅调整流注册，app/schemas/chat.py 补流专用组合校验，app/agents/skybot.py 在流式工具声明和执行处应用策略。补 docs/p1-api-contract.md 三例及联调边界，更新本页。git status -s 如下，skybot-api-layer.txt 为施工前已有，未改。

```text
 M app/agents/skybot.py
 M app/main.py
 M app/schemas/chat.py
 M docs/p1-api-contract.md
 M docs/relay/HANDOVER.md
?? app/stream_context.py
?? app/stream_session.py
?? skybot-api-layer.txt
?? tests/test_p1_chat_stream.py
```

Windows，两轮均按下表从上至下执行，禁用 dotenv、自动加载 pytest 插件、缓存及字节码。首轮流测试缺 CLI 后处理替身，HTTP 读取迭代器提前释放，API 挂载断言发现多一次 include_router。补桩并持有迭代器至主动断连，改用原 app.post 注册并局部设置校验，补阻塞读取、根重叠、默认配置及损坏绑定等测试。计数顺序为通过 / 跳过 / 失败，均无收集或执行错误。

| 命令 | 首轮 | 耗时 | 最终复验 | 耗时 |
| --- | --- | ---: | --- | ---: |
| .venv\Scripts\python -m pytest -q tests/test_p1_chat_stream.py | 60 / 0 / 2 | 122.58s | 68 / 0 / 0 | 35.65s |
| .venv\Scripts\python -m pytest -q tests/test_p1_api.py | 18 / 0 / 1 | 19.11s | 19 / 0 / 0 | 5.83s |
| .venv\Scripts\python -m pytest -q tests/test_space_store.py | 41 / 1 / 0 | 11.14s | 41 / 1 / 0 | 8.68s |
| .venv\Scripts\python -m pytest -q tests/test_llm_provider.py | 37 / 0 / 0 | 23.27s | 37 / 0 / 0 | 25.43s |

独立 FastAPI、临时根和 Mock Provider。AST 提取原 P0 处理函数，隔离旧依赖，缺省/null 在 API 与 CLI 桩下逐字节 SSE 一致，未调用 P1 存储工厂。静态核对移除流注册差异后 main AST 与 HEAD 一致，Skybot.chat 不变。三段新增 JSON 均可解析。双空间实测同名 Bot 上下文、管理者回退、跨域拒绝、并发、权限及临时工程读工具，Windows junction 已覆盖，存储套件普通 symlink 跳过。

Uvicorn 仅监听 127.0.0.1，HTTPX 收到 delta 后断开，正常出片与阻塞读取两种场景均在 1 秒断言窗口内释放。另测上游异常、保存失败和响应未迭代直接 aclose。持有时独立 Python 进程非阻塞抢锁失败，关闭后进程内和独立进程均可立即取锁，同 ID 重发成功，无残轮，临时会话目录可直接删除。阻塞中的同步 Provider 要等本次 next 返回才能关闭生成器，断连后旧线程无权保存历史。

未启动主应用、访问真实数据或上游、前端联调、跑全量及 POSIX 测试，未验证多服务实例实流或恶意并发替换文件。会话锁限本流协作方，P1 历史未接旧会话管理。Studio 写入和命令待 P2，own/ask 缺审批通道时拒绝工程读。旧测试挂账不动，未提交推送。
