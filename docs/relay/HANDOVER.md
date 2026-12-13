# Skybot 工单交接

项目根目录为 D:\Develop\UnSky-Agent\skybot-agent。

- 当前工单为 WO-01：v1 收尾 Provider Step 2
- 初始状态为待提交阶段一方案
- 当前状态为「WO-01 阶段二已交付，待验收」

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
