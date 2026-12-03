// Shared fake-data types used across the app
export type BotStatus = 'online' | 'busy' | 'coding' | 'standby' | 'idle' | 'offline'

export interface Bot {
  id: string
  name: string
  sign: string
  status: BotStatus
  task: string
  model: string
  dept: string
  role: string
}

export interface Conv {
  id: string
  icon: string
  name: string
  time: string
  botId: string
  unread?: number
}

export interface Tab {
  id: string
  convId: string
  label: string
}

export interface TaskItem {
  id: string
  name: string
  done: boolean
  group: 'needs' | 'coding' | 'testing'
  botId: string
}

export interface ChatMessage {
  role: 'bot' | 'user'
  text: string
  code?: { lang: string; content: string } | null
  trace?: Array<{ type: string; name: string; content: string }> | null
}

export const STATUS_META: Record<BotStatus, { text: string; color: string; cls: string }> = {
  online:  { text: '在线',   color: '#4ade80', cls: 'bg-[#4ade80]' },
  busy:    { text: '忙碌',   color: '#fb923c', cls: 'bg-[#fb923c]' },
  coding:  { text: '编码中', color: '#60a5fa', cls: 'bg-[#60a5fa]' },
  standby: { text: '待机',   color: '#a78bfa', cls: 'bg-[#a78bfa]' },
  idle:    { text: '闲置',   color: '#94a3b8', cls: 'bg-[#94a3b8]' },
  offline: { text: '离线',   color: '#374151', cls: 'bg-[#374151]' },
}

export const BOTS: Bot[] = [
  { id: 'b1', name: 'Bot 甲', sign: '全栈助手 · 擅长调度',  status: 'online',  task: '正在分析代码结构…', model: 'Sonnet 5.5', dept: '协调', role: '协调中枢' },
  { id: 'b2', name: 'Bot 乙', sign: '前端专家 · 界面优化',  status: 'coding',  task: '重构组件样式中',     model: 'Haiku 5.5',  dept: '前端', role: '前端工程师' },
  { id: 'b3', name: 'Bot 丙', sign: '研究员 · 知识检索',    status: 'busy',    task: '搜索相关文献',       model: 'Opus 5.5',   dept: '研究', role: '研究员' },
  { id: 'b4', name: 'Bot 丁', sign: '测试工程师',            status: 'standby', task: '等待任务分配',       model: 'Haiku 5.5',  dept: '测试', role: '测试工程师' },
  { id: 'b5', name: 'Bot 戊', sign: '文档助手',              status: 'offline', task: '—',                 model: 'Sonnet 5.5', dept: '文档', role: '文档助手' },
]

export const CONVS: Conv[] = [
  { id: 'c1', icon: '📁', name: 'Q4 研究项目',   time: '2m ago',  botId: 'b1', unread: 3 },
  { id: 'c2', icon: '💬', name: '网站重设计对话', time: '12m ago', botId: 'b2', unread: 1 },
  { id: 'c3', icon: '📄', name: '数据清洗脚本',   time: '1h ago',  botId: 'b3' },
  { id: 'c4', icon: '💬', name: '头脑风暴会话',   time: '3h ago',  botId: 'b1' },
  { id: 'c5', icon: '📁', name: 'API 重构任务',   time: '昨天',    botId: 'b4', unread: 7 },
]

export const PERM_OPTIONS = [
  { id: 'standard', label: '标准',  desc: '默认权限' },
  { id: 'strict',   label: '严格',  desc: '只读，不可执行' },
  { id: 'trusted',  label: '信任',  desc: '完全权限' },
]

export const MODEL_OPTIONS = [
  { id: 'sonnet55', label: 'Sonnet 5.5', desc: '推荐 · 均衡' },
  { id: 'opus55',   label: 'Opus 5.5',   desc: '最强 · 较慢' },
  { id: 'haiku55',  label: 'Haiku 5.5',  desc: '快速 · 轻量' },
]

export const BOT_REPLIES = [
  '好的，我来帮你分析一下这个问题。\n\n首先我们需要明确需求边界，然后逐步拆解。这里有几个关键点：\n\n1. 数据结构的一致性\n2. 边界条件的处理\n3. 错误回退机制\n\n以下是一个示例代码：\n\n```python\ndef process(data):\n    if not data:\n        return None\n    return transform(data)\n```\n\n整体思路清晰，可以直接落地。',
  '这是个好问题。根据当前上下文，我建议采用以下方案：\n\n- **方案 A**：简单直接，适合快速验证\n- **方案 B**：扩展性更好，适合长期维护\n\n我倾向于方案 B，它与现有架构更契合。需要展开说明吗？',
  '明白了。我已完成相关检索，找到 3 条关联资料。\n\n核心结论：当前实现存在一个边界条件未覆盖，建议在入口处增加校验逻辑。',
]

export const INITIAL_HISTORY: Record<string, ChatMessage[]> = {
  c1: [
    { role: 'bot', text: '你好，Q4 研究项目已就绪。请告诉我你需要什么。' },
    { role: 'user', text: '先帮我看一下现有的数据结构。' },
    {
      role: 'bot', text: '已检索完毕。数据结构如下：',
      code: { lang: 'python', content: 'class DataModel:\n    id: str\n    payload: dict\n    created_at: datetime' },
      trace: [
        { type: 'call',   name: 'read_file', content: '{"path": "schemas/data.py"}' },
        { type: 'result', name: 'read_file', content: '成功读取 48 行' },
      ],
    },
  ],
  c2: [{ role: 'bot', text: '网站重设计会话已开启。有什么设计需求？' }],
  c3: [{ role: 'bot', text: '数据清洗脚本准备就绪。' }],
  c4: [{ role: 'bot', text: '头脑风暴模式开启，畅所欲言。' }],
  c5: [{ role: 'bot', text: 'API 重构任务已分配。' }],
}

export const INITIAL_TASKS: TaskItem[] = [
  { id: 'tk1', name: '确认 API 返回格式', done: false, group: 'needs',   botId: 'b1' },
  { id: 'tk2', name: '审核 PR #42',       done: false, group: 'needs',   botId: 'b2' },
  { id: 'tk3', name: '分析用户数据',       done: true,  group: 'coding',  botId: 'b1' },
  { id: 'tk4', name: '重构 JSON 工具',     done: true,  group: 'coding',  botId: 'b1' },
  { id: 'tk5', name: '添加类型检查',       done: false, group: 'coding',  botId: 'b1' },
  { id: 'tk6', name: '补全单元测试',       done: false, group: 'testing', botId: 'b3' },
]
