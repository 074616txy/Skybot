// 中栏协作工作区共享数据（第三阶段 · 纯静态 Mock）

export interface TeamBot {
  id: string
  name: string
  role: string
  baseRole: string
  color: string
  isLeader: boolean
  status: 'online' | 'running' | 'idle'
}

export const TEAM_BOTS: TeamBot[] = [
  { id: 'bailong', name: '白珑', role: 'Leader',    baseRole: '调度/指挥', color: '#F5E6C8', isLeader: true,  status: 'online'  },
  { id: 'juzhi',   name: '橘栀', role: '前端/实现', baseRole: '前端/实现', color: '#FDBA74', isLeader: false, status: 'running' },
  { id: 'lanxi',   name: '蓝汐', role: '调研/检索', baseRole: '调研/检索', color: '#93C5FD', isLeader: false, status: 'online'  },
  { id: 'nuantao', name: '暖桃', role: '文档/策划', baseRole: '文档/策划', color: '#FDA4AF', isLeader: false, status: 'online'  },
  { id: 'zili',    name: '紫璃', role: '架构/评审', baseRole: '架构/评审', color: '#C4B5FD', isLeader: false, status: 'idle'    },
]

export const STATUS_COLOR: Record<TeamBot['status'], string> = {
  online: '#10B981',
  running: '#F59E0B',
  idle: '#52525B',
}

export interface TraceStep {
  tool: string
  args: string
  dur: string
}

export interface TraceBlock {
  summary: string
  total: string
  steps: TraceStep[]
}

export interface FileDiff {
  file: string
  add: number
  del: number
}

export type StreamItem =
  | { kind: 'user'; text: string; note?: string }
  | { kind: 'handoff'; fromId: string; toId: string; task: string }
  | {
      kind: 'bot'
      botId: string
      time: string
      text: string
      trace?: TraceBlock
      fileDiff?: FileDiff
    }

export const MOCK_STREAM: StreamItem[] = [
  {
    kind: 'user',
    text: '把团队工作站升级成多 Agent 协作布局：先落左栏导航与二级目录，然后接中栏协作聊天区。',
  },
  {
    kind: 'bot',
    botId: 'bailong',
    time: '14:02',
    text: '收到。我把它拆成三步推进：\n\n1. 拆解侧边栏架构，定下导航轨与二级目录栏的层级关系\n2. 实现 SecondarySidebar 静态骨架，统一暗黑 token 与豆豆眼头像风格\n3. 联调中栏协作工作区与右栏抽屉\n\n左栏部分我现在交给橘栀落地，完成后在群里同步。',
  },
  { kind: 'handoff', fromId: 'bailong', toId: 'juzhi', task: '实现二级目录栏静态骨架' },
  {
    kind: 'bot',
    botId: 'juzhi',
    time: '14:11',
    text: '骨架做完了。导航轨加二级目录栏都已就位，颜色统一走 #0A0A0A / #161616 / #262626 这套 token，头像保持全站豆豆眼风格。构建通过，可以直接验收。',
    trace: {
      summary: '读取 App.tsx → 编写组件 → 校验构建',
      total: '4.2s',
      steps: [
        { tool: 'read_file', args: 'App.tsx · 定位主布局挂载点', dur: '0.4s' },
        { tool: 'write_file', args: 'NavRail.tsx · 48px 导航轨与图标态', dur: '2.8s' },
        { tool: 'run_build', args: 'vite build · 类型与产物校验', dur: '1.0s' },
      ],
    },
    fileDiff: { file: 'SecondarySidebar.tsx', add: 128, del: 14 },
  },
]

export interface TodoItem {
  label: string
  botName?: string
  state: 'done' | 'doing' | 'todo'
}

export const MOCK_TODOS: TodoItem[] = [
  { label: '拆解侧边栏架构', botName: '白珑', state: 'done' },
  { label: '实现 SecondarySidebar 静态骨架', botName: '橘栀', state: 'doing' },
  { label: '联调中栏与右栏抽屉', state: 'todo' },
]
