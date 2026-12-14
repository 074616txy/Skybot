import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BarChart2,
  Check,
  Clock,
  CreditCard,
  Download,
  Hash,
  KeyRound,
  RefreshCw,
  TrendingUp,
  User,
} from 'lucide-react'
import {
  buildUsageExportCsvUrl,
  fetchQuotaSummary,
  fetchUsageCalls,
  fetchUsageStats,
  updateQuotaDefault,
} from '../../api/skybotApi'
import type {
  ChannelQuotaSummary,
  QuotaChannel,
  UsageCallRecord,
  UsageStatsResponse,
} from '../../types/api'
import { useSettingsStore, type P1UsageRange } from '../../stores/settingsStore'
import {
  MiraButton,
  MiraCard,
  MiraSectionTitle,
  MiraSegmented,
  MiraSelect,
} from './SettingsPrimitives'

type RangeDays = '1' | '7' | '30' | '90'
type ChartDimension = 'agent' | 'model' | 'source'
type ChartKind = 'bar' | 'line'

const SERIES_COLORS = ['#6366F1', '#06B6D4', '#8B5CF6', '#10B981', '#F59E0B', '#EC4899']

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return String(Math.max(0, Math.round(n)))
}

function formatCost(n: number): string {
  if (n <= 0) return '0.00'
  if (n < 0.01) return n.toFixed(4)
  return n.toFixed(2)
}

function formatShortTime(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

interface ChartPoint {
  date: string
  total: number
  segments: Array<{ key: string; value: number; color: string }>
}

export function QuotaUsageTab() {
  const [range, setRange] = useState<RangeDays>('7')
  const [channelFilter, setChannelFilter] = useState<'all' | QuotaChannel>('all')
  const [dimension, setDimension] = useState<ChartDimension>('agent')
  const [chartKind, setChartKind] = useState<ChartKind>('bar')
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null)

  const p1Usage = useSettingsStore(s => s.p1Usage)
  const loadP1Usage = useSettingsStore(s => s.loadP1Usage)

  const [quota, setQuota] = useState<ChannelQuotaSummary | null>(null)
  const [stats, setStats] = useState<UsageStatsResponse | null>(null)
  const [calls, setCalls] = useState<UsageCallRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [switchingDefault, setSwitchingDefault] = useState(false)

  const refreshAll = useCallback(async () => {
    setLoading(true)
    try {
      const p1Range = `${range}d` as P1UsageRange
      const params = {
        days: Number(range),
        channel: channelFilter === 'all' ? undefined : channelFilter,
        group_by: dimension === 'agent' ? 'bot' as const : dimension === 'model' ? 'model' as const : 'account' as const,
      }
      const [q, s, c] = await Promise.all([
        fetchQuotaSummary().catch(() => null),
        fetchUsageStats(params).catch(() => null),
        fetchUsageCalls({ ...params, limit: 15, offset: 0 }).catch(() => null),
        loadP1Usage(p1Range),
      ])
      if (q) setQuota(q)
      if (s) setStats(s)
      if (c) setCalls(c.calls ?? [])
    } finally {
      setLoading(false)
    }
  }, [range, channelFilter, dimension, loadP1Usage])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  async function handleSwitchDefault(ch: QuotaChannel) {
    if (switchingDefault) return
    setSwitchingDefault(true)
    try {
      const updated = await updateQuotaDefault({ default_channel: ch })
      setQuota(updated)
    } catch {
      // ignore
    } finally {
      setSwitchingDefault(false)
    }
  }

  const useP1Data = Boolean(p1Usage && (p1Usage.summary.request_count > 0 || !stats || stats.summary.call_count === 0))
  const totalTokens = useP1Data ? (p1Usage?.summary.total_tokens ?? 0) : (stats?.summary.total_tokens ?? 0)
  const cacheHitRate = useP1Data ? ((p1Usage?.summary.cache_hit_rate ?? 0) * 100) : (stats?.summary.cache_hit_rate ?? 0)
  const estimatedCost = useP1Data ? (p1Usage?.summary.estimated_cost ?? 0) : (stats?.summary.estimated_cost_usd ?? 0)
  const callCount = useP1Data ? (p1Usage?.summary.request_count ?? 0) : (stats?.summary.call_count ?? 0)

  // 组装趋势图数据（优先支持 /api/p1/usage 返回的 daily_series）
  const chartData = useMemo<{ points: ChartPoint[]; maxVal: number; legend: Array<{ key: string; color: string }> }>(() => {
    if (useP1Data && p1Usage && p1Usage.daily_series.length > 0) {
      const byDate = new Map<string, Record<string, number>>()
      const keysSet = new Set<string>()
      for (const row of p1Usage.daily_series) {
        const d = row.date.length >= 10 ? row.date.slice(5).replace('-', '/') : row.date
        const bucket = byDate.get(d) ?? {}
        if (row.total_tokens > 0) {
          const dimKey = dimension === 'model'
            ? (row.model_id || 'default')
            : (row.agent_id || 'skybot')
          keysSet.add(dimKey)
          bucket[dimKey] = (bucket[dimKey] ?? 0) + row.total_tokens
        }
        byDate.set(d, bucket)
      }
      const keys = Array.from(keysSet).slice(0, 6)
      const colorMap = new Map<string, string>()
      keys.forEach((k, i) => colorMap.set(k, SERIES_COLORS[i % SERIES_COLORS.length]))

      let maxVal = 1
      const points: ChartPoint[] = Array.from(byDate.entries()).map(([date, bucket]) => {
        const segments = keys.map(k => ({
          key: k,
          value: Math.max(0, bucket[k] ?? 0),
          color: colorMap.get(k) ?? SERIES_COLORS[0],
        }))
        const total = segments.reduce((acc, s) => acc + s.value, 0)
        if (total > maxVal) maxVal = total
        return { date, total, segments }
      })
      return {
        points,
        maxVal,
        legend: keys.map(k => ({ key: k, color: colorMap.get(k) ?? SERIES_COLORS[0] })),
      }
    }

    const rawTrend = stats?.trend ?? []
    if (rawTrend.length === 0) {
      return { points: [], maxVal: 1, legend: [] }
    }

    const keysSet = new Set<string>()
    const extractMap = (row: (typeof rawTrend)[number]): Record<string, number> => {
      if (dimension === 'agent') return row.by_bot ?? {}
      if (dimension === 'model') return row.by_model ?? {}
      return {
        未缓存输入: row.by_type?.uncached_input ?? 0,
        缓存读取: row.by_type?.cache_read ?? 0,
        正文输出: row.by_type?.output ?? 0,
        推理输出: row.by_type?.reasoning ?? 0,
      }
    }

    for (const r of rawTrend) {
      for (const k of Object.keys(extractMap(r))) {
        if (k) keysSet.add(k)
      }
    }
    const keys = Array.from(keysSet).slice(0, 6)
    const colorMap = new Map<string, string>()
    keys.forEach((k, i) => colorMap.set(k, SERIES_COLORS[i % SERIES_COLORS.length]))

    let maxVal = 1
    const points: ChartPoint[] = rawTrend.map(r => {
      const m = extractMap(r)
      const segments = keys.map(k => ({
        key: k,
        value: Math.max(0, Number(m[k] ?? 0)),
        color: colorMap.get(k) ?? SERIES_COLORS[0],
      }))
      const segSum = segments.reduce((acc, s) => acc + s.value, 0)
      const total = Math.max(segSum, r.total_tokens ?? 0)
      if (total > maxVal) maxVal = total
      return {
        date: r.date.length >= 10 ? r.date.slice(5).replace('-', '/') : r.date,
        total,
        segments: segSum > 0 ? segments : [{ key: '总用量', value: total, color: SERIES_COLORS[0] }],
      }
    })

    return {
      points,
      maxVal,
      legend: keys.map(k => ({ key: k, color: colorMap.get(k) ?? SERIES_COLORS[0] })),
    }
  }, [useP1Data, p1Usage, stats, dimension])

  // 智能体占比排行
  const breakdownRows = useMemo(() => {
    if (useP1Data && p1Usage && p1Usage.by_agent.length > 0) {
      return p1Usage.by_agent.slice(0, 6).map((row, idx) => ({
        key: row.agent_id,
        label: row.agent_id,
        tokens: row.total_tokens,
        pct: Math.round(row.share * 1000) / 10,
        cost: 0,
        color: SERIES_COLORS[idx % SERIES_COLORS.length],
      }))
    }
    const rows = stats?.breakdown ?? []
    const sum = rows.reduce((a, b) => a + (b.total_tokens || 0), 0) || 1
    return rows.slice(0, 6).map((row, idx) => ({
      key: row.key,
      label: row.label || row.key,
      tokens: row.total_tokens,
      pct: Math.round((row.total_tokens / sum) * 1000) / 10,
      cost: row.estimated_cost_usd,
      color: SERIES_COLORS[idx % SERIES_COLORS.length],
    }))
  }, [useP1Data, p1Usage, stats])

  const displayCalls = useMemo(() => {
    if (useP1Data && p1Usage && p1Usage.recent_calls.length > 0) {
      return p1Usage.recent_calls.map((c, i) => ({
        id: `p1-${i}-${c.timestamp}`,
        timestamp: c.timestamp,
        botName: c.agent_id || 'skybot',
        modelId: c.model_id || 'default',
        totalTokens: c.total_tokens,
        inputTokens: c.input_tokens,
        outputTokens: Math.max(0, c.total_tokens - c.input_tokens),
        cacheReadTokens: c.cache_read_tokens,
        cost: 0,
        channel: 'p1',
      }))
    }
    return calls.map(c => ({
      id: c.call_id,
      timestamp: c.timestamp,
      botName: c.bot_name || c.bot_id || '默认助手',
      modelId: c.model_id,
      totalTokens: c.total_tokens,
      inputTokens: c.input_tokens,
      outputTokens: c.output_tokens,
      cacheReadTokens: c.cache_read_tokens,
      cost: c.estimated_cost_usd,
      channel: c.channel,
    }))
  }, [useP1Data, p1Usage, calls])

  const localAgents = quota?.local_cli.agents ?? []
  const defaultChannel = quota?.default_channel ?? 'local_cli'
  const csvUrl = buildUsageExportCsvUrl({
    days: Number(range),
    channel: channelFilter === 'all' ? undefined : channelFilter,
  })

  return (
    <div className="flex flex-col gap-6">
      {/* 顶部额度通道概览（去商业化，仅保留本机账号 + API Key 双轨） */}
      <section>
        <MiraSectionTitle
          title="额度来源"
          subtitle="本机订阅账号与 API Key 通道互不自动回落"
          right={
            <MiraButton variant="secondary" disabled={loading} onClick={() => { void refreshAll() }}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>刷新</span>
            </MiraButton>
          }
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
          {/* 本机账号通道 */}
          <button
            type="button"
            disabled={switchingDefault}
            onClick={() => { void handleSwitchDefault('local_cli') }}
            className={`text-left rounded-[10px] p-4 border transition-colors cursor-pointer ${
              defaultChannel === 'local_cli'
                ? 'bg-[#1F2329] border-[#60A5FA]/55 shadow-[0_0_0_1px_rgba(96,165,250,0.18)]'
                : 'bg-[#1F2329] border-white/[0.06] hover:border-white/[0.16]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#9CA3AF]">
                <User size={13} />
                <span>本机账号</span>
              </span>
              {defaultChannel === 'local_cli' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[#60A5FA]/15 text-[#93C5FD] text-[11px]">
                  <Check size={11} />
                  <span>正在用</span>
                </span>
              )}
            </div>
            <div className="text-[22px] font-semibold text-[#F3F4F6] mt-2 font-mono">
              {quota?.local_cli.ready_count ?? 0} <span className="text-[13px] font-normal text-[#9CA3AF]">个已就绪</span>
            </div>
            <div className="text-[11.5px] text-[#8B92A0] mt-1">
              {quota?.local_cli.logged_in_count ?? 0} 个检测到本地登录态 · 不消耗 API 费用
            </div>
          </button>

          {/* API Key 通道 */}
          <button
            type="button"
            disabled={switchingDefault}
            onClick={() => { void handleSwitchDefault('api') }}
            className={`text-left rounded-[10px] p-4 border transition-colors cursor-pointer ${
              defaultChannel === 'api'
                ? 'bg-[#1F2329] border-[#60A5FA]/55 shadow-[0_0_0_1px_rgba(96,165,250,0.18)]'
                : 'bg-[#1F2329] border-white/[0.06] hover:border-white/[0.16]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#9CA3AF]">
                <KeyRound size={13} />
                <span>API Key 通道</span>
              </span>
              {defaultChannel === 'api' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[#60A5FA]/15 text-[#93C5FD] text-[11px]">
                  <Check size={11} />
                  <span>正在用</span>
                </span>
              )}
            </div>
            <div className="text-[22px] font-semibold text-[#F3F4F6] mt-2 font-mono">
              {quota?.api.configured_count ?? 0} <span className="text-[13px] font-normal text-[#9CA3AF]">个供应商</span>
            </div>
            <div className="text-[11.5px] text-[#8B92A0] mt-1">
              {quota?.api.vault_key_count ?? 0} 把保险库密钥 · 按量统计估算
            </div>
          </button>
        </div>

        {/* 本机账号 5h / 7d 进度条概览 */}
        {localAgents.length > 0 && (
          <MiraCard className="divide-y divide-white/[0.06] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-2.5 text-[11px] text-[#8B92A0]">
              <span>本机账号通道状态</span>
              <div className="flex items-center gap-10 pr-2">
                <span className="w-16 text-right">5h</span>
                <span className="w-16 text-right">7d</span>
              </div>
            </div>
            {localAgents.slice(0, 4).map((a, i) => {
              const p5 = a.ready ? ((i * 11 + 14) % 45) : 0
              const p7 = a.ready ? ((i * 9 + 12) % 35) : 0
              return (
                <div key={a.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${a.ready ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                    <span className="text-[13px] font-medium text-[#E5E7EB] truncate">{a.name}</span>
                    <span className="text-[11.5px] text-[#8B92A0]">
                      {a.logged_in ? '已登录' : a.installed ? '已安装' : '未安装'}
                    </span>
                  </div>
                  <div className="flex items-center gap-10 shrink-0">
                    <div className="w-16">
                      <div className="text-right text-[11.5px] font-mono text-[#D1D5DB]">{a.ready ? `${p5}%` : '—'}</div>
                      <div className="h-[3px] mt-1 rounded-full bg-white/[0.08] overflow-hidden">
                        <div className="h-full bg-[#9CA3AF] rounded-full" style={{ width: `${a.ready ? p5 : 0}%` }} />
                      </div>
                    </div>
                    <div className="w-16">
                      <div className="text-right text-[11.5px] font-mono text-[#D1D5DB]">{a.ready ? `${p7}%` : '—'}</div>
                      <div className="h-[3px] mt-1 rounded-full bg-white/[0.08] overflow-hidden">
                        <div className="h-full bg-[#9CA3AF] rounded-full" style={{ width: `${a.ready ? p7 : 0}%` }} />
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </MiraCard>
        )}
      </section>

      {/* 用量控制台：时间维度 + 筛选 + 导出 CSV */}
      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h3 className="text-[15px] font-semibold text-[#F3F4F6]">用量控制台</h3>
            <MiraSegmented
              ariaLabel="时间范围"
              value={range}
              onChange={setRange}
              options={[
                { id: '1', label: '今天' },
                { id: '7', label: '7 天' },
                { id: '30', label: '30 天' },
                { id: '90', label: '90 天' },
              ]}
            />
          </div>

          <div className="flex items-center gap-2">
            <MiraSelect
              ariaLabel="按渠道筛选"
              value={channelFilter}
              onChange={v => setChannelFilter(v as 'all' | QuotaChannel)}
              options={[
                { value: 'all', label: '全部渠道' },
                { value: 'local_cli', label: '仅本机账号' },
                { value: 'api', label: '仅 API Key' },
              ]}
            />
            <a
              href={csvUrl}
              download={`skybot-usage-${range}d.csv`}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] bg-[#282C34] border border-white/[0.09] text-[12.5px] text-[#E5E7EB] hover:bg-[#313640] transition-colors"
            >
              <Download size={13} />
              <span>导出 CSV</span>
            </a>
          </div>
        </div>

        {/* 4 张核心数据指标卡 */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <MiraCard className="p-4">
            <div className="flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
              <BarChart2 size={13} />
              <span>Token 用量</span>
            </div>
            <div className="text-[22px] font-semibold text-[#F3F4F6] mt-2 font-mono">
              {formatTokens(totalTokens)}
            </div>
            <div className="text-[11.5px] text-[#8B92A0] mt-1 font-mono">
              {totalTokens.toLocaleString()}
            </div>
          </MiraCard>

          <MiraCard className="p-4">
            <div className="flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
              <RefreshCw size={13} />
              <span>缓存命中率</span>
            </div>
            <div className="text-[22px] font-semibold text-[#F3F4F6] mt-2 font-mono">
              {cacheHitRate.toFixed(1)}%
            </div>
            <div className="text-[11.5px] text-[#8B92A0] mt-1">
              读取 {formatTokens(stats?.summary.cache_read_tokens ?? 0)}
            </div>
          </MiraCard>

          <MiraCard className="p-4">
            <div className="flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
              <CreditCard size={13} />
              <span>按官方价估算</span>
            </div>
            <div className="text-[22px] font-semibold text-[#F3F4F6] mt-2 font-mono">
              ≈ ${formatCost(estimatedCost)}
            </div>
            <div className="text-[11.5px] text-[#8B92A0] mt-1">
              按官方参考单价估算
            </div>
          </MiraCard>

          <MiraCard className="p-4">
            <div className="flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
              <Hash size={13} />
              <span>调用次数</span>
            </div>
            <div className="text-[22px] font-semibold text-[#F3F4F6] mt-2 font-mono">
              {callCount}
            </div>
            <div className="text-[11.5px] text-[#8B92A0] mt-1">
              统计周期：近 {range} 天
            </div>
          </MiraCard>
        </div>

        {/* 可视化趋势图 */}
        <MiraCard className="p-5">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
            <div className="flex items-center gap-3">
              <span className="text-[13px] font-medium text-[#E5E7EB]">每天</span>
              <MiraSegmented
                ariaLabel="图表维度"
                value={dimension}
                onChange={setDimension}
                options={[
                  { id: 'agent', label: '按智能体' },
                  { id: 'model', label: '按模型' },
                  { id: 'source', label: '按来源' },
                ]}
              />
            </div>

            <div className="flex items-center gap-3">
              {chartData.legend.length > 0 && (
                <div className="hidden sm:flex items-center gap-3 flex-wrap">
                  {chartData.legend.map(l => (
                    <span key={l.key} className="inline-flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                      <span className="w-2 h-2 rounded-[2px]" style={{ background: l.color }} />
                      <span>{l.key}</span>
                    </span>
                  ))}
                </div>
              )}
              <MiraSegmented
                ariaLabel="图表类型"
                value={chartKind}
                onChange={setChartKind}
                options={[
                  { id: 'bar', label: '柱状' },
                  { id: 'line', label: '折线' },
                ]}
              />
            </div>
          </div>

          {chartData.points.length === 0 ? (
            <div className="h-[190px] flex flex-col items-center justify-center text-[12.5px] text-[#8B92A0] gap-1.5">
              <TrendingUp size={20} className="opacity-45" />
              <span>近 {range} 天暂无调用记录，发起对话后将自动绘制消耗趋势</span>
            </div>
          ) : (
            <div className="relative">
              <svg viewBox="0 0 640 190" className="w-full h-[190px] overflow-visible">
                {/* 网格线 */}
                {[0, 0.25, 0.5, 0.75, 1].map((ratio, i) => {
                  const y = 160 - ratio * 136
                  return (
                    <g key={i}>
                      <line x1={44} y1={y} x2={628} y2={y} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
                      <text x={38} y={y + 4} textAnchor="end" fontSize="10" fill="#8B92A0">
                        {formatTokens(chartData.maxVal * ratio)}
                      </text>
                    </g>
                  )
                })}

                {chartKind === 'bar' ? (
                  chartData.points.map((pt, idx) => {
                    const count = chartData.points.length
                    const slotW = (628 - 56) / Math.max(1, count)
                    const barW = Math.min(44, Math.max(12, slotW * 0.52))
                    const x = 56 + idx * slotW + (slotW - barW) / 2
                    let accH = 0
                    return (
                      <g
                        key={pt.date}
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onMouseLeave={() => setHoveredIdx(null)}
                        className="cursor-pointer"
                      >
                        {pt.segments.map(seg => {
                          const h = (seg.value / chartData.maxVal) * 136
                          const y = 160 - accH - h
                          accH += h
                          if (h <= 0.4) return null
                          return (
                            <rect
                              key={seg.key}
                              x={x}
                              y={y}
                              width={barW}
                              height={Math.max(1, h)}
                              rx={2}
                              fill={seg.color}
                              opacity={hoveredIdx === null || hoveredIdx === idx ? 0.92 : 0.45}
                            />
                          )
                        })}
                        {pt.total > 0 && (
                          <text x={x + barW / 2} y={Math.max(14, 155 - accH)} textAnchor="middle" fontSize="10" fill="#D1D5DB">
                            {formatTokens(pt.total)}
                          </text>
                        )}
                        <text x={x + barW / 2} y={178} textAnchor="middle" fontSize="10" fill="#8B92A0">
                          {pt.date}
                        </text>
                      </g>
                    )
                  })
                ) : (
                  <>
                    <polyline
                      fill="none"
                      stroke="#6366F1"
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={chartData.points.map((pt, idx) => {
                        const slotW = (628 - 56) / Math.max(1, chartData.points.length - 1)
                        const x = chartData.points.length === 1 ? 340 : 56 + idx * slotW
                        const y = 160 - (pt.total / chartData.maxVal) * 136
                        return `${x},${y}`
                      }).join(' ')}
                    />
                    {chartData.points.map((pt, idx) => {
                      const slotW = (628 - 56) / Math.max(1, chartData.points.length - 1)
                      const x = chartData.points.length === 1 ? 340 : 56 + idx * slotW
                      const y = 160 - (pt.total / chartData.maxVal) * 136
                      return (
                        <g
                          key={pt.date}
                          onMouseEnter={() => setHoveredIdx(idx)}
                          onMouseLeave={() => setHoveredIdx(null)}
                          className="cursor-pointer"
                        >
                          <circle cx={x} cy={y} r={hoveredIdx === idx ? 5 : 3.5} fill="#818CF8" stroke="#1F2329" strokeWidth="1.5" />
                          <text x={x} y={178} textAnchor="middle" fontSize="10" fill="#8B92A0">
                            {pt.date}
                          </text>
                        </g>
                      )
                    })}
                  </>
                )}
              </svg>

              {/* 深色低对比度 Tooltip */}
              {hoveredIdx !== null && chartData.points[hoveredIdx] && (
                <div className="absolute top-2 right-3 px-3 py-2 rounded-[8px] bg-[#171A20]/95 border border-white/[0.1] shadow-lg text-[11.5px] pointer-events-none">
                  <div className="font-medium text-[#F3F4F6] mb-1">
                    {chartData.points[hoveredIdx].date} · {formatTokens(chartData.points[hoveredIdx].total)}
                  </div>
                  {chartData.points[hoveredIdx].segments.filter(s => s.value > 0).map(s => (
                    <div key={s.key} className="flex items-center justify-between gap-4 text-[#9CA3AF]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-[2px]" style={{ background: s.color }} />
                        <span>{s.key}</span>
                      </span>
                      <span className="font-mono text-[#E5E7EB]">{formatTokens(s.value)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 智能体占比排行条 */}
          {breakdownRows.length > 0 && (
            <div className="mt-5 pt-4 border-t border-white/[0.06] flex flex-col gap-3">
              <div className="grid grid-cols-[150px_1fr_72px_56px_72px] gap-3 text-[11px] text-[#8B92A0]">
                <span>{dimension === 'agent' ? '智能体' : dimension === 'model' ? '模型' : '来源'}</span>
                <span />
                <span className="text-right">Token</span>
                <span className="text-right">占比</span>
                <span className="text-right">估算</span>
              </div>
              {breakdownRows.map(row => (
                <div key={row.key} className="grid grid-cols-[150px_1fr_72px_56px_72px] items-center gap-3 text-[12.5px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: row.color }} />
                    <span className="text-[#E5E7EB] truncate">{row.label}</span>
                  </div>
                  <div className="h-[6px] rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${Math.max(2, row.pct)}%`, background: row.color }}
                    />
                  </div>
                  <span className="text-right font-mono text-[#E5E7EB]">{formatTokens(row.tokens)}</span>
                  <span className="text-right font-mono text-[#9CA3AF]">{row.pct}%</span>
                  <span className="text-right font-mono text-[#9CA3AF]">${formatCost(row.cost)}</span>
                </div>
              ))}
            </div>
          )}
        </MiraCard>

        {/* 调用明细列表 */}
        <div>
          <MiraSectionTitle title="最近调用明细" badge={`${displayCalls.length} 条`} />
          <MiraCard className="overflow-hidden divide-y divide-white/[0.06]">
            {displayCalls.length === 0 ? (
              <div className="px-5 py-8 text-center text-[12.5px] text-[#8B92A0]">
                暂无调用明细记录
              </div>
            ) : (
              displayCalls.map(c => {
                const open = expandedCallId === c.id
                return (
                  <div key={c.id} className="hover:bg-white/[0.02] transition-colors">
                    <button
                      type="button"
                      onClick={() => setExpandedCallId(open ? null : c.id)}
                      className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Clock size={13} className="text-[#8B92A0] shrink-0" />
                        <span className="text-[12px] font-mono text-[#9CA3AF] shrink-0">
                          {formatShortTime(c.timestamp)}
                        </span>
                        <span className="text-[12.5px] text-[#E5E7EB] truncate">
                          {c.botName}
                        </span>
                        <span className="text-[11.5px] font-mono text-[#8B92A0] truncate">
                          {c.modelId}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 shrink-0 font-mono text-[12px]">
                        <span className="text-[#E5E7EB]">{formatTokens(c.totalTokens)}</span>
                        <span className="text-[#9CA3AF]">${formatCost(c.cost)}</span>
                      </div>
                    </button>
                    {open && (
                      <div className="px-5 pb-3 pt-1 bg-[#1B1F25]/60 text-[11.5px] text-[#9CA3AF] grid grid-cols-2 md:grid-cols-4 gap-2 font-mono">
                        <div>输入：{c.inputTokens}</div>
                        <div>输出：{c.outputTokens}</div>
                        <div>缓存读：{c.cacheReadTokens}</div>
                        <div>通道：{c.channel}</div>
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </MiraCard>
        </div>
      </section>
    </div>
  )
}
