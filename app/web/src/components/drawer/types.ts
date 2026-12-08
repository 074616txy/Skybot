// Shared types for RightDrawer and sub-components
import type { BotProvider } from '../../types/api'

export type BotStatus = 'online' | 'running' | 'idle'

export interface ConnectorItem {
  id: string
  name: string
  protocol: 'MCP' | '内置' | 'API'
  connected: boolean
}

export interface MemoryItem {
  id: string
  text: string
  date: string
  source: string
}

export interface DrawerBot {
  id: string
  name: string
  role: string
  themeColor: string
  isLeader: boolean
  status: BotStatus
  provider: BotProvider
  cliAgent?: string | null
  model: string
  effort: string
  scope: string
  deliveries: number
  tagline: string
  tags: string[]
  summary: string
  avatarUrl?: string
  connectors: ConnectorItem[]
  enabled: boolean
  permissionLevel: number  // 0-4 index
  soulContent: string
  memories: MemoryItem[]
}
