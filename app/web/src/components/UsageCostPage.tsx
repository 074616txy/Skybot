import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  BarChart3,
  Coins,
  Cpu,
  Download,
  Filter,
  Gauge,
  RefreshCw,
  X,
} from 'lucide-react'
import {
  buildUsageExportCsvUrl,
  fetchUsageCalls,
  fetchUsageStats,
} from '../api/skybotApi'
import type {
  QuotaChannel,
  UsageBreakdownRow,
  UsageCallRecord,
  UsageGroupBy,
  UsageStatsResponse,
  WorkspaceMode,
} from '../types/api'

type RangePreset = '1' | '7' | '30' | '90' | 'custom'
type TrendMode = 'type' | 'bot' | 'model'

const GROUP_TABS: ReadonlyArray<{ id: UsageGroupBy; label: string }> = [
  { id: 'bot', label: 'Bot' },
  { id: 'model', label: '模型' },
  { id: 'account', label: '通道账号' },
  { id: 'project', label: '项目工作区' },
  { id: 'session', label: '会话' },
]

const TREND_TYPE_SERIES: ReadonlyArray<{ key: string; label: string; color: string }> = [
  { key: 'uncached_input', label: '未缓存输入', color: '#3B82F6' },
  { key: 'cache_read', label: '缓存读取', color: '#10B981' },
  { key: 'cache_write', label: '缓存写入', color: '#F59E0B' },
  { key: 'output', label: '正文输出', color: '#A855F7' },
  { key: 'reasoning', label: '推理输出', color: '#EC4899' },
]

const SERIES_PALETTE = [
  '#10B981',
  '#3B82F6',
  '#F59E0B',
  '#A855F7',
  '#EC4899',
  '#22D3EE',
  '#818CF8',
  '#FB7185',
]

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return String(Math.max(0, Math.round(n)))
}

function formatUsd(cost: number): string {
  if (cost <= 0) return '$0.00'
  if (cost < 0.0001) return `<$0.0001`
  if (cost < 0.01) return `$${cost.toFixed(4)}`
  return `$${cost.toFixed(2)}`
}

function formatShortTime(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${m}-${day} ${hh}:${mm}`
}

function DeltaBadge({ value, unit = '%' }: { value: number | null | undefined; unit?: '%' | 'pt' }) {
  if (value === null || value === undefined || value === 0) {
    return <span className="text-[10.5px] font-mono text-zinc-500">持平 0{unit === 'pt' ? 'pct' : '%'}</span>
  }
  const positive = value > 0
  return (
    <span className={`text-[10.5px] font-mono ${positive ? 'text-[#10B981]' : 'text-[#F59E0B]'}`}>
      {positive ? '↑' : '↓'} {Math.abs(value)}{unit === 'pt' ? 'pct' : '%'} vs 上周期
    </span>
  )
}

interface CrossFilters {
  bot_id?: { value: string; label: string }
  model_id?: { value: string; label: string }
  account?: { value: string; label: string }
  project_id?: { value: string; label: string }
  session_id?: { value: string; label: string }
}

export function UsageCostPage() {
  const [rangePreset, setRangePreset] = useState<RangePreset>('7')
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [channel, setChannel] = useState<'all' | QuotaChannel>('all')
  const [workspaceModeFilter, setWorkspaceModeFilter] = useState<'all' | WorkspaceMode>('all')
  const [groupBy, setGroupBy] = useState<UsageGroupBy>('model')
  const [trendMode, setTrendMode] = useState<TrendMode>('type')
  const [hiddenSeries, setHiddenSeries] = useState<Record<string, boolean>>({})
  const [crossFilters, setCrossFilters] = useState<CrossFilters>({})

  const [stats, setStats] = useState<UsageStatsResponse | null>(null)
  const [calls, setCalls] = useState<UsageCallRecord[]>([])
  const [callsTotal, setCallsTotal] = useState(0)
  const [callsOffset, setCallsOffset] = useState(0)
  const [selectedCall, setSelectedCall] = useState<UsageCallRecord | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const PAGE_SIZE = 20

  const filterPayload = {
    days: rangePreset === 'custom' ? undefined : Number(rangePreset),
    start_date: rangePreset === 'custom' && customStart ? customStart : undefined,
    end_date: rangePreset === 'custom' && customEnd ? customEnd : undefined,
    channel,
    workspace_mode: workspaceModeFilter,
    group_by: groupBy,
    bot_id: crossFilters.bot_id?.value ?? null,
    model_id: crossFilters.model_id?.value ?? null,
    account: crossFilters.account?.value ?? null,
    project_id: crossFilters.project_id?.value ?? null,
    session_id: crossFilters.session_id?.value ?? null,
  }

  const refreshData = useCallback(async (offsetOverride?: number) => {
    setLoading(true)
    setError(null)
    const effOffset = offsetOverride !== undefined ? offsetOverride : callsOffset
    try {
      const [sRes, cRes] = await Promise.all([
        fetchUsageStats(filterPayload),
        fetchUsageCalls({ ...filterPayload, limit: PAGE_SIZE, offset: effOffset }),
      ])
      setStats(sRes)
      setCalls(cRes.calls)
      setCallsTotal(cRes.total)
    } catch (err) {
      setError((err as Error).message || '加载用量账本失败')
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    rangePreset,
    customStart,
    customEnd,
    channel,
    workspaceModeFilter,
    groupBy,
    crossFilters.bot_id?.value,
    crossFilters.model_id?.value,
    crossFilters.account?.value,
    crossFilters.project_id?.value,
    crossFilters.session_id?.value,
    callsOffset,
  ])

  useEffect(() => {
    void refreshData()
  }, [refreshData])

  function handleSelectBreakdownRow(row: UsageBreakdownRow) {
    setCallsOffset(0)
    setCrossFilters(prev => {
      const field = row.filter_field
      const cur = prev[field]
      if (cur?.value === row.filter_value) {
        const next = { ...prev }
        delete next[field]
        return next
      }
      return {
        ...prev,
        [field]: { value: row.filter_value, label: row.label },
      }
    })
  }

  function removeCrossFilter(field: keyof CrossFilters) {
    setCallsOffset(0)
    setCrossFilters(prev => {
      const next = { ...prev }
      delete next[field]
      return next
    })
  }

  function clearAllCrossFilters() {
    setCallsOffset(0)
    setCrossFilters({})
  }

  function toggleLegend(seriesKey: string) {
    setHiddenSeries(prev => ({ ...prev, [seriesKey]: !prev[seriesKey] }))
  }

  const summary = stats?.summary
  const deltas = stats?.deltas
  const trendPoints = stats?.trend ?? []

  // 动态构建当前趋势图例与数据序列
  const trendSeriesList: Array<{ key: string; label: string; color: string }> = (() => {
    if (trendMode === 'type') return [...TREND_TYPE_SERIES]
    const totals = new Map<string, number>()
    for (const pt of trendPoints) {
      const rec = trendMode === 'bot' ? pt.by_bot : pt.by_model
      for (const [k, v] of Object.entries(rec || {})) {
        totals.set(k, (totals.get(k) ?? 0) + v)
      }
    }
    return Array.from(totals.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name], i) => ({
        key: name,
        label: name,
        color: SERIES_PALETTE[i % SERIES_PALETTE.length],
      }))
  })()

  const maxDayTotal = (() => {
    let mx = 0
    for (const pt of trendPoints) {
      let daySum = 0
      for (const s of trendSeriesList) {
        if (hiddenSeries[s.key]) continue
        if (trendMode === 'type') {
          daySum += pt.by_type[s.key as keyof typeof pt.by_type] ?? 0
        } else {
          const rec = trendMode === 'bot' ? pt.by_bot : pt.by_model
          daySum += rec?.[s.key] ?? 0
        }
      }
      if (daySum > mx) mx = daySum
    }
    return mx || 1
  })()

  const activeFilterEntries: Array<{ field: keyof CrossFilters; dimLabel: string; valueLabel: string }> = []
  if (crossFilters.bot_id) activeFilterEntries.push({ field: 'bot_id', dimLabel: 'Bot', valueLabel: crossFilters.bot_id.label })
  if (crossFilters.model_id) activeFilterEntries.push({ field: 'model_id', dimLabel: '模型', valueLabel: crossFilters.model_id.label })
  if (crossFilters.account) activeFilterEntries.push({ field: 'account', dimLabel: '账号', valueLabel: crossFilters.account.label })
  if (crossFilters.project_id) activeFilterEntries.push({ field: 'project_id', dimLabel: '项目', valueLabel: crossFilters.project_id.label })
  if (crossFilters.session_id) activeFilterEntries.push({ field: 'session_id', dimLabel: '会话', valueLabel: crossFilters.session_id.label })

  const exportCsvHref = buildUsageExportCsvUrl(filterPayload)

  return (
    <div className="flex flex-col gap-5 pb-6">
      {/* 顶部筛选条：时间范围 + 额度来源 + 导出 CSV + 交叉筛选胶囊 */}
      <div
        data-usage-filters="true"
        className="rounded-xl bg-[#161616] border border-[#262626] p-3.5 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {([
              { id: '1', label: '今天' },
              { id: '7', label: '7天' },
              { id: '30', label: '30天' },
              { id: '90', label: '90天' },
              { id: 'custom', label: '自定义' },
            ] as const).map(opt => (
              <button
                key={opt.id}
                type="button"
                data-usage-range={opt.id}
                onClick={() => { setCallsOffset(0); setRangePreset(opt.id) }}
                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer border ${
                  rangePreset === opt.id
                    ? 'bg-[#10B981]/15 border-[#10B981]/45 text-[#10B981]'
                    : 'bg-[#0E1013] border-[#262626] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}

            <span className="text-zinc-700 mx-1">|</span>

            {([
              { id: 'all', label: '全部来源' },
              { id: 'local_cli', label: '本机订阅账号' },
              { id: 'api', label: 'API Key 通道' },
            ] as const).map(opt => (
              <button
                key={opt.id}
                type="button"
                data-usage-channel={opt.id}
                onClick={() => { setCallsOffset(0); setChannel(opt.id) }}
                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer border ${
                  channel === opt.id
                    ? 'bg-[#22262C] border-zinc-500 text-zinc-100'
                    : 'bg-[#0E1013] border-[#262626] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}

            <span className="text-zinc-700 mx-1">|</span>

            <div data-usage-workspace-filter="true" className="inline-flex items-center gap-1">
              {([
                { id: 'all', label: '全部空间' },
                { id: 'flow', label: 'Flow' },
                { id: 'studio', label: 'Studio' },
              ] as const).map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  data-usage-workspace-btn={opt.id}
                  onClick={() => { setCallsOffset(0); setWorkspaceModeFilter(opt.id) }}
                  className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer border ${
                    workspaceModeFilter === opt.id
                      ? opt.id === 'studio'
                        ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-300'
                        : 'bg-[#10B981]/15 border-[#10B981]/45 text-[#6EE7B7]'
                      : 'bg-[#0E1013] border-[#262626] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => { void refreshData() }}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0E1013] border border-[#262626] hover:border-zinc-500 text-[11.5px] text-zinc-300 cursor-pointer"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin text-[#10B981]' : ''} />
              <span>刷新</span>
            </button>
            <a
              href={exportCsvHref}
              download="skybot-usage.csv"
              data-usage-export-csv="true"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#10B981]/15 border border-[#10B981]/40 hover:bg-[#10B981]/25 text-[11.5px] font-medium text-[#6EE7B7] transition-colors"
            >
              <Download size={12} />
              <span>导出 CSV</span>
            </a>
          </div>
        </div>

        {rangePreset === 'custom' && (
          <div className="flex items-center gap-2 flex-wrap text-[11.5px] pt-1 border-t border-[#222226]">
            <span className="text-zinc-400">起止日期：</span>
            <input
              type="date"
              value={customStart}
              onChange={e => { setCallsOffset(0); setCustomStart(e.target.value) }}
              className="h-7 px-2 rounded-lg bg-[#0E1013] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/50"
            />
            <span className="text-zinc-500">至</span>
            <input
              type="date"
              value={customEnd}
              onChange={e => { setCallsOffset(0); setCustomEnd(e.target.value) }}
              className="h-7 px-2 rounded-lg bg-[#0E1013] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/50"
            />
          </div>
        )}

        {activeFilterEntries.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-[#222226]">
            <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
              <Filter size={11} className="text-[#10B981]" />
              <span>交叉筛选：</span>
            </span>
            {activeFilterEntries.map(f => (
              <button
                key={f.field}
                type="button"
                data-usage-active-filter={f.field}
                onClick={() => removeCrossFilter(f.field)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#10B981]/15 border border-[#10B981]/35 text-[11px] text-[#6EE7B7] hover:bg-[#10B981]/25 cursor-pointer"
              >
                <span>{f.dimLabel}：{f.valueLabel}</span>
                <X size={10} />
              </button>
            ))}
            <button
              type="button"
              onClick={clearAllCrossFilters}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 ml-1 cursor-pointer"
            >
              清空筛选
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="px-3.5 py-2.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[12px] text-[#FCA5A5]">
          {error}
        </div>
      )}

      {/* 核心指标卡（带与上一周期对比） */}
      <div data-usage-kpis="true" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl bg-[#161616] border border-[#262626] p-3.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11.5px] text-zinc-400">
            <span>总 Token</span>
            <Cpu size={13} className="text-[#3B82F6]" />
          </div>
          <div className="text-[20px] font-semibold font-mono text-zinc-100">
            {formatTokens(summary?.total_tokens ?? 0)}
          </div>
          <DeltaBadge value={deltas?.total_tokens_pct} />
        </div>

        <div className="rounded-xl bg-[#161616] border border-[#262626] p-3.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11.5px] text-zinc-400">
            <span>调用次数</span>
            <Activity size={13} className="text-[#10B981]" />
          </div>
          <div className="text-[20px] font-semibold font-mono text-zinc-100">
            {summary?.call_count ?? 0}
            <span className="text-[11px] font-normal text-zinc-500 ml-1.5">
              成功 {summary?.ok_count ?? 0} / 失败 {summary?.error_count ?? 0}
            </span>
          </div>
          <DeltaBadge value={deltas?.call_count_pct} />
        </div>

        <div className="rounded-xl bg-[#161616] border border-[#262626] p-3.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11.5px] text-zinc-400">
            <span>平均输出速率</span>
            <Gauge size={13} className="text-[#A855F7]" />
          </div>
          <div className="text-[20px] font-semibold font-mono text-zinc-100">
            {(summary?.avg_output_tps ?? 0).toFixed(1)} <span className="text-[12px] text-zinc-400">tok/s</span>
          </div>
          <DeltaBadge value={deltas?.avg_output_tps_pct} />
        </div>

        <div className="rounded-xl bg-[#161616] border border-[#262626] p-3.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11.5px] text-zinc-400">
            <span>缓存命中率</span>
            <BarChart3 size={13} className="text-[#10B981]" />
          </div>
          <div className="text-[20px] font-semibold font-mono text-[#10B981]">
            {(summary?.cache_hit_rate ?? 0).toFixed(1)}%
          </div>
          <div className="text-[10.5px] text-zinc-500 truncate" title="读 / 写 / 未缓存">
            读 {formatTokens(summary?.cache_read_tokens ?? 0)} · 写 {formatTokens(summary?.cache_write_tokens ?? 0)} · 未缓存 {formatTokens(summary?.uncached_input_tokens ?? 0)}
          </div>
          <DeltaBadge value={deltas?.cache_hit_rate_diff} unit="pt" />
        </div>

        <div className="rounded-xl bg-[#161616] border border-[#262626] p-3.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11.5px] text-zinc-400">
            <span>按官方价估算成本</span>
            <Coins size={13} className="text-[#F59E0B]" />
          </div>
          <div className="text-[20px] font-semibold font-mono text-[#F59E0B]">
            {formatUsd(summary?.estimated_cost_usd ?? 0)}
          </div>
          <DeltaBadge value={deltas?.estimated_cost_pct} />
        </div>
      </div>

      {/* 趋势图（支持 类型 / Bot / 模型 切换 + 图例点击显隐） */}
      <div
        data-usage-trend-chart="true"
        className="rounded-xl bg-[#161616] border border-[#262626] p-4 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold text-zinc-100">用量趋势</span>
            {stats?.range && (
              <span className="text-[11px] font-mono text-zinc-500">
                {stats.range.start_date} ~ {stats.range.end_date}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#0E1013] border border-[#262626]">
            {([
              { id: 'type', label: '按类型' },
              { id: 'bot', label: '按 Bot' },
              { id: 'model', label: '按模型' },
            ] as const).map(m => (
              <button
                key={m.id}
                type="button"
                data-trend-mode={m.id}
                onClick={() => setTrendMode(m.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] transition-colors cursor-pointer ${
                  trendMode === m.id
                    ? 'bg-[#22262C] text-zinc-100 font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* 图例开关 */}
        <div className="flex items-center gap-2 flex-wrap">
          {trendSeriesList.length === 0 ? (
            <span className="text-[11px] text-zinc-500">当前筛选范围内暂无用量记录</span>
          ) : trendSeriesList.map(s => {
            const hidden = !!hiddenSeries[s.key]
            return (
              <button
                key={s.key}
                type="button"
                data-trend-legend={s.key}
                onClick={() => toggleLegend(s.key)}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] transition-opacity cursor-pointer ${
                  hidden
                    ? 'border-[#262626] bg-[#0E1013] text-zinc-500 opacity-50 line-through'
                    : 'border-[#2E2E36] bg-[#111114] text-zinc-200'
                }`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                <span>{s.label}</span>
              </button>
            )
          })}
        </div>

        {/* 堆叠柱状图 */}
        <div className="h-36 flex items-end gap-1.5 pt-2 border-b border-[#222226] pb-1 overflow-x-auto">
          {trendPoints.map(pt => {
            const visibleSlices = trendSeriesList
              .filter(s => !hiddenSeries[s.key])
              .map(s => {
                const val = trendMode === 'type'
                  ? (pt.by_type[s.key as keyof typeof pt.by_type] ?? 0)
                  : ((trendMode === 'bot' ? pt.by_bot : pt.by_model)?.[s.key] ?? 0)
                return { ...s, val }
              })
            const daySum = visibleSlices.reduce((acc, s) => acc + s.val, 0)
            const totalPct = daySum > 0 ? Math.max(4, Math.round((daySum / maxDayTotal) * 100)) : 0
            return (
              <div
                key={pt.date}
                title={`${pt.date} · ${formatTokens(daySum)} tokens · ${pt.call_count} 次 · ${formatUsd(pt.estimated_cost_usd)}`}
                className="flex-1 min-w-[20px] h-full flex flex-col items-center justify-end gap-1 group"
              >
                <div className="w-full max-w-[32px] h-28 flex flex-col justify-end rounded-t-md overflow-hidden bg-[#0E1013]/60">
                  {totalPct > 0 && (
                    <div
                      className="w-full flex flex-col-reverse overflow-hidden rounded-t-sm transition-all duration-300"
                      style={{ height: `${totalPct}%` }}
                    >
                      {visibleSlices.map(sl => {
                        if (sl.val <= 0 || daySum <= 0) return null
                        return (
                          <div
                            key={sl.key}
                            style={{
                              height: `${(sl.val / daySum) * 100}%`,
                              backgroundColor: sl.color,
                            }}
                          />
                        )
                      })}
                    </div>
                  )}
                </div>
                <span className="text-[9.5px] font-mono text-zinc-500 group-hover:text-zinc-300">
                  {pt.date.slice(5)}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      {/* 5 维交叉分摊表（点击任意行加入整页筛选） */}
      <div
        data-usage-breakdown="true"
        className="rounded-xl bg-[#161616] border border-[#262626] overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#222226] flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold text-zinc-100">多维交叉分摊</span>
            <span className="text-[11px] text-zinc-500">点击任意一行即可下钻筛选整页</span>
          </div>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#0E1013] border border-[#262626] flex-wrap">
            {GROUP_TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                data-usage-groupby={tab.id}
                onClick={() => setGroupBy(tab.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] transition-colors cursor-pointer ${
                  groupBy === tab.id
                    ? 'bg-[#10B981]/15 text-[#10B981] font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="bg-[#111114] text-[11px] text-zinc-500 border-b border-[#222226]">
              <tr>
                <th className="px-4 py-2 font-medium">维度对象</th>
                <th className="px-3 py-2 font-medium">Token 占比</th>
                <th className="px-3 py-2 font-medium">调用</th>
                <th className="px-3 py-2 font-medium">输入 / 输出 / 缓存读</th>
                <th className="px-3 py-2 font-medium">命中率</th>
                <th className="px-3 py-2 font-medium">估算成本</th>
                <th className="px-4 py-2 font-medium text-right">最近活动</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#202026]">
              {(stats?.breakdown ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-zinc-500">
                    暂无匹配的用量分摊记录
                  </td>
                </tr>
              ) : (stats?.breakdown ?? []).map(row => {
                const isSelected = crossFilters[row.filter_field]?.value === row.filter_value
                return (
                  <tr
                    key={row.key}
                    data-usage-breakdown-row={row.key}
                    onClick={() => handleSelectBreakdownRow(row)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#10B981]/10 hover:bg-[#10B981]/15'
                        : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="px-4 py-2.5 font-medium text-zinc-100 max-w-[200px] truncate" title={row.label}>
                      {row.label}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2 min-w-[110px]">
                        <div className="flex-1 h-1.5 bg-[#262626] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#10B981] rounded-full"
                            style={{ width: `${Math.min(100, Math.max(2, row.share_pct))}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-zinc-300 w-10 text-right">{row.share_pct}%</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-zinc-300">{row.call_count}</td>
                    <td className="px-3 py-2.5 font-mono text-zinc-400">
                      {formatTokens(row.input_tokens)} / {formatTokens(row.output_tokens)} / {formatTokens(row.cache_read_tokens)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[#10B981]">{row.cache_hit_rate}%</td>
                    <td className="px-3 py-2.5 font-mono text-[#F59E0B]">{formatUsd(row.estimated_cost_usd)}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-zinc-500 text-right">
                      {formatShortTime(row.last_active_at)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 单次调用明细列表 */}
      <div
        data-usage-calls="true"
        className="rounded-xl bg-[#161616] border border-[#262626] overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#222226] flex items-center justify-between gap-2">
          <span className="text-[13.5px] font-semibold text-zinc-100">单次调用明细（{callsTotal}）</span>
          <span className="text-[11px] text-zinc-500">点击任意记录查看完整耗时、缓存与上下文明细</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="bg-[#111114] text-[11px] text-zinc-500 border-b border-[#222226]">
              <tr>
                <th className="px-4 py-2 font-medium">时间</th>
                <th className="px-3 py-2 font-medium">Bot / 模型</th>
                <th className="px-3 py-2 font-medium">通道</th>
                <th className="px-3 py-2 font-medium">状态</th>
                <th className="px-3 py-2 font-medium">Tokens</th>
                <th className="px-3 py-2 font-medium">速率</th>
                <th className="px-4 py-2 font-medium text-right">成本</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#202026]">
              {calls.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-zinc-500">
                    暂无单次调用明细
                  </td>
                </tr>
              ) : calls.map(c => (
                <tr
                  key={c.call_id}
                  data-usage-call-row={c.call_id}
                  onClick={() => setSelectedCall(c)}
                  className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                >
                  <td className="px-4 py-2 font-mono text-[11px] text-zinc-400">{formatShortTime(c.timestamp)}</td>
                  <td className="px-3 py-2">
                    <div className="text-zinc-200 font-medium truncate max-w-[190px]">{c.bot_name}</div>
                    <div className="text-[10.5px] font-mono text-zinc-500 truncate max-w-[190px]">{c.model_id}</div>
                  </td>
                  <td className="px-3 py-2 text-[11px] text-zinc-400">{c.account_label}</td>
                  <td className="px-3 py-2">
                    <span className={`text-[10.5px] px-1.5 py-0.5 rounded border ${
                      c.status === 'ok'
                        ? 'bg-[#10B981]/12 border-[#10B981]/30 text-[#10B981]'
                        : 'bg-[#EF4444]/12 border-[#EF4444]/30 text-[#FCA5A5]'
                    }`}>
                      {c.status === 'ok' ? '正常' : (c.error_code || '失败')}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">{formatTokens(c.total_tokens)}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400">{c.output_tps.toFixed(1)} tok/s</td>
                  <td className="px-4 py-2 font-mono text-[#F59E0B] text-right">{formatUsd(c.estimated_cost_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {callsTotal > PAGE_SIZE && (
          <div className="px-4 py-2.5 border-t border-[#222226] flex items-center justify-between text-[11.5px] text-zinc-400">
            <span>第 {Math.floor(callsOffset / PAGE_SIZE) + 1} / {Math.ceil(callsTotal / PAGE_SIZE)} 页</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={callsOffset <= 0}
                onClick={() => setCallsOffset(o => Math.max(0, o - PAGE_SIZE))}
                className="px-2.5 py-1 rounded-lg bg-[#0E1013] border border-[#262626] disabled:opacity-40 cursor-pointer"
              >
                上一页
              </button>
              <button
                type="button"
                disabled={callsOffset + PAGE_SIZE >= callsTotal}
                onClick={() => setCallsOffset(o => o + PAGE_SIZE)}
                className="px-2.5 py-1 rounded-lg bg-[#0E1013] border border-[#262626] disabled:opacity-40 cursor-pointer"
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 单次调用详情侧栏抽屉 */}
      {selectedCall && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]">
          <div
            data-usage-call-drawer="true"
            className="w-full max-w-md h-full bg-[#111114] border-l border-[#262626] p-5 overflow-y-auto flex flex-col gap-4 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#222226]">
              <div>
                <div className="text-[14px] font-semibold text-zinc-100">单次调用详情</div>
                <div className="text-[11px] font-mono text-zinc-500 mt-0.5">{selectedCall.call_id}</div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCall(null)}
                className="w-7 h-7 rounded-lg bg-[#161616] border border-[#262626] text-zinc-400 hover:text-zinc-100 flex items-center justify-center cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[12px]">
              {[
                { k: '时间', v: formatShortTime(selectedCall.timestamp) },
                { k: '状态', v: selectedCall.status === 'ok' ? '正常' : (selectedCall.error_code || '失败') },
                { k: '工作空间', v: selectedCall.workspace_mode === 'studio' ? 'Studio 工程舱' : 'Flow 随行空间' },
                { k: '所属 Bot', v: selectedCall.bot_name },
                { k: '所属项目', v: selectedCall.project_name },
                { k: '所属会话', v: selectedCall.session_title || selectedCall.session_id || '—' },
                { k: '额度通道', v: selectedCall.account_label },
                { k: '模型 ID', v: selectedCall.model_id },
                { k: '推理强度', v: selectedCall.reasoning_effort || '默认' },
                { k: '总耗时', v: `${selectedCall.duration_ms} ms` },
                { k: '输出速率', v: `${selectedCall.output_tps.toFixed(1)} tok/s` },
                { k: '缓存命中率', v: `${selectedCall.cache_hit_rate.toFixed(1)}%` },
                { k: '估算成本', v: formatUsd(selectedCall.estimated_cost_usd) },
              ].map(item => (
                <div key={item.k} className="rounded-lg bg-[#161616] border border-[#222226] px-3 py-2">
                  <div className="text-[10.5px] text-zinc-500">{item.k}</div>
                  <div className="text-zinc-200 font-mono text-[11.5px] mt-0.5 break-all">{item.v}</div>
                </div>
              ))}
            </div>

            <div className="rounded-xl bg-[#161616] border border-[#222226] p-3.5 flex flex-col gap-2 text-[12px]">
              <div className="text-zinc-300 font-medium">Token 明细分解</div>
              <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                <div className="rounded-lg bg-[#0E1013] p-2">
                  <div className="text-zinc-500">总输入</div>
                  <div className="text-zinc-100 mt-0.5">{selectedCall.input_tokens}</div>
                </div>
                <div className="rounded-lg bg-[#0E1013] p-2">
                  <div className="text-zinc-500">正文输出</div>
                  <div className="text-zinc-100 mt-0.5">{selectedCall.output_tokens}</div>
                </div>
                <div className="rounded-lg bg-[#0E1013] p-2">
                  <div className="text-zinc-500">推理 Token</div>
                  <div className="text-zinc-100 mt-0.5">{selectedCall.reasoning_tokens}</div>
                </div>
                <div className="rounded-lg bg-[#0E1013] p-2">
                  <div className="text-[#10B981]">缓存读取</div>
                  <div className="text-[#6EE7B7] mt-0.5">{selectedCall.cache_read_tokens}</div>
                </div>
                <div className="rounded-lg bg-[#0E1013] p-2">
                  <div className="text-[#F59E0B]">缓存写入</div>
                  <div className="text-[#FCD34D] mt-0.5">{selectedCall.cache_write_tokens}</div>
                </div>
                <div className="rounded-lg bg-[#0E1013] p-2">
                  <div className="text-zinc-400">未缓存输入</div>
                  <div className="text-zinc-200 mt-0.5">{selectedCall.uncached_input_tokens}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
