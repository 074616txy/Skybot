import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Check, FileText, FolderPlus, RefreshCw, Save } from 'lucide-react'
import { P1VersionConflictError, isP1ApiError } from '../../api/p1Api'
import {
  p1BotTargetKey,
  useP1WorkspaceStore,
  type P1BotTarget,
} from '../../stores/p1WorkspaceStore'
import type { P1TextView } from '../../types/p1Api'
import { P1ConflictModal } from './P1ConflictModal'

type DocTab = 'soul' | 'memory' | 'topics'

interface DocConflictState {
  kind: DocTab
  topic?: string
  conflict: P1VersionConflictError
  latest: P1TextView | null
  mergedDraft: string
}

export function P1BotDocsPanel({ target }: { target: P1BotTarget }) {
  const key = p1BotTargetKey(target)
  const docs = useP1WorkspaceStore(s => s.docsByBot[key])
  const loadBotDocuments = useP1WorkspaceStore(s => s.loadBotDocuments)
  const loadBotTopicDoc = useP1WorkspaceStore(s => s.loadBotTopicDoc)
  const saveBotSoul = useP1WorkspaceStore(s => s.saveBotSoul)
  const saveBotMemory = useP1WorkspaceStore(s => s.saveBotMemory)
  const saveBotTopicDoc = useP1WorkspaceStore(s => s.saveBotTopicDoc)

  const [tab, setTab] = useState<DocTab>('soul')
  const [soulDraft, setSoulDraft] = useState('')
  const [memoryDraft, setMemoryDraft] = useState('')
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null)
  const [newTopicName, setNewTopicName] = useState('')
  const [topicDraft, setTopicDraft] = useState('')
  const [topicLoading, setTopicLoading] = useState(false)

  const [saving, setSaving] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)
  const [conflictState, setConflictState] = useState<DocConflictState | null>(null)

  const stableTarget = useMemo(
    () => ({ scope: target.scope, botId: target.botId, projectId: target.projectId ?? null }),
    [target.scope, target.botId, target.projectId],
  )

  useEffect(() => {
    setStatusMsg(null)
    setErrMsg(null)
    setSelectedTopic(null)
    setTopicDraft('')
    setConflictState(null)
    void loadBotDocuments(stableTarget)
  }, [loadBotDocuments, stableTarget])

  useEffect(() => {
    setSoulDraft(docs?.soul?.content ?? '')
  }, [key, docs?.soul?.etag, docs?.soul?.content])

  useEffect(() => {
    setMemoryDraft(docs?.memory?.content ?? '')
  }, [key, docs?.memory?.etag, docs?.memory?.content])

  useEffect(() => {
    if (tab !== 'topics') return
    if (selectedTopic && docs?.topics.includes(selectedTopic)) return
    const first = docs?.topics[0] ?? null
    if (first && !selectedTopic) {
      void handleSelectTopic(first)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, docs?.topics, key])

  async function handleSelectTopic(topic: string) {
    setSelectedTopic(topic)
    setErrMsg(null)
    setStatusMsg(null)
    setTopicLoading(true)
    try {
      const loaded = await loadBotTopicDoc(stableTarget, topic)
      setTopicDraft(loaded?.content ?? '')
    } catch (err) {
      setErrMsg(isP1ApiError(err) ? err.userHint : (err as Error).message)
    } finally {
      setTopicLoading(false)
    }
  }

  async function handleCreateTopic() {
    const clean = newTopicName.trim()
    if (!clean || saving) return
    setSaving(true)
    setErrMsg(null)
    setStatusMsg(null)
    try {
      const res = await saveBotTopicDoc(stableTarget, clean, `# ${clean}\n`, null)
      if (res.ok) {
        setNewTopicName('')
        setSelectedTopic(clean)
        setTopicDraft(res.data.content)
        setStatusMsg(`已创建主题 memory/${clean}.md`)
      } else if ('conflict' in res) {
        setConflictState({
          kind: 'topics',
          topic: clean,
          conflict: res.conflict,
          latest: res.latest,
          mergedDraft: `# ${clean}\n`,
        })
      } else {
        setErrMsg(res.message)
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveCurrent(override?: { content: string; expectedEtag: string | null; kind?: DocTab; topic?: string }) {
    if (saving) return
    const activeKind = override?.kind ?? tab
    setSaving(true)
    setErrMsg(null)
    setStatusMsg(null)
    try {
      if (activeKind === 'soul') {
        const content = override ? override.content : soulDraft
        const expected = override ? override.expectedEtag : (docs?.soul?.etag ?? null)
        const res = await saveBotSoul(stableTarget, content, expected)
        if (res.ok) {
          setSoulDraft(res.data.content)
          setConflictState(null)
          setStatusMsg('SOUL.md 已保存')
        } else if ('conflict' in res) {
          setConflictState({ kind: 'soul', conflict: res.conflict, latest: res.latest, mergedDraft: content })
        } else {
          setErrMsg(res.message)
        }
      } else if (activeKind === 'memory') {
        const content = override ? override.content : memoryDraft
        const expected = override ? override.expectedEtag : (docs?.memory?.etag ?? null)
        const res = await saveBotMemory(stableTarget, content, expected)
        if (res.ok) {
          setMemoryDraft(res.data.content)
          setConflictState(null)
          setStatusMsg('MEMORY.md 已保存')
        } else if ('conflict' in res) {
          setConflictState({ kind: 'memory', conflict: res.conflict, latest: res.latest, mergedDraft: content })
        } else {
          setErrMsg(res.message)
        }
      } else {
        const topic = override?.topic ?? selectedTopic
        if (!topic) return
        const content = override ? override.content : topicDraft
        const curTopicDoc = docs?.topicDocs[topic] ?? null
        const expected = override ? override.expectedEtag : (curTopicDoc?.etag ?? null)
        const res = await saveBotTopicDoc(stableTarget, topic, content, expected)
        if (res.ok) {
          setSelectedTopic(topic)
          setTopicDraft(res.data.content)
          setConflictState(null)
          setStatusMsg(`memory/${topic}.md 已保存`)
        } else if ('conflict' in res) {
          setConflictState({ kind: 'topics', topic, conflict: res.conflict, latest: res.latest, mergedDraft: content })
        } else {
          setErrMsg(res.message)
        }
      }
    } finally {
      setSaving(false)
    }
  }

  const activeEtag = tab === 'soul'
    ? docs?.soul?.etag ?? null
    : tab === 'memory'
      ? docs?.memory?.etag ?? null
      : (selectedTopic ? (docs?.topicDocs[selectedTopic]?.etag ?? null) : null)

  const isDirty = tab === 'soul'
    ? soulDraft !== (docs?.soul?.content ?? '')
    : tab === 'memory'
      ? memoryDraft !== (docs?.memory?.content ?? '')
      : (selectedTopic ? topicDraft !== (docs?.topicDocs[selectedTopic]?.content ?? '') : false)

  return (
    <div className="flex flex-col gap-3 h-full min-h-0">
      <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#111114] border border-[#262626]">
          {(
            [
              { id: 'soul', label: 'SOUL.md' },
              { id: 'memory', label: 'MEMORY.md' },
              { id: 'topics', label: `主题记忆 (${docs?.topics.length ?? 0})` },
            ] as const
          ).map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => { setTab(item.id); setErrMsg(null); setStatusMsg(null) }}
              className={`px-2.5 py-1 rounded-md text-[11.5px] transition-colors cursor-pointer ${
                tab === item.id
                  ? 'bg-[#22222A] text-zinc-100 font-medium'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[10.5px] font-mono text-zinc-500">
            etag: {activeEtag ? activeEtag.slice(0, 10) : '未创建 (null)'}
          </span>
          <button
            type="button"
            onClick={() => {
              void loadBotDocuments(stableTarget)
              if (tab === 'topics' && selectedTopic) {
                void handleSelectTopic(selectedTopic)
              }
            }}
            title="刷新文档"
            className="p-1.5 rounded-lg bg-[#161616] border border-[#262626] text-zinc-400 hover:text-zinc-100 cursor-pointer"
          >
            <RefreshCw size={12} className={docs?.loading || topicLoading ? 'animate-spin text-[#10B981]' : ''} />
          </button>
        </div>
      </div>

      {(docs?.error || errMsg) && (
        <div className="px-3 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-[12px] text-rose-300 shrink-0">
          {errMsg || docs?.error}
        </div>
      )}

      {statusMsg && (
        <div className="px-3 py-1.5 rounded-lg bg-[#10B981]/10 border border-[#10B981]/35 text-[11.5px] text-[#6EE7B7] inline-flex items-center gap-1.5 shrink-0">
          <Check size={12} />
          <span>{statusMsg}</span>
        </div>
      )}

      {tab === 'topics' && (
        <div className="flex flex-col gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <input
              value={newTopicName}
              onChange={e => setNewTopicName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void handleCreateTopic()
                }
              }}
              placeholder="输入新主题名（不含 .md，支持字母数字短横线下划线或中文）"
              className="flex-1 h-8 px-2.5 rounded-lg bg-[#111114] border border-[#262626] text-[12px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
            />
            <button
              type="button"
              disabled={!newTopicName.trim() || saving}
              onClick={() => { void handleCreateTopic() }}
              className="h-8 px-3 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/40 text-[12px] text-[#6EE7B7] inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer shrink-0"
            >
              <FolderPlus size={12} />
              <span>新建主题</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {(docs?.topics ?? []).length === 0 ? (
              <span className="text-[11.5px] text-zinc-500">暂无主题记忆，可在上方创建。</span>
            ) : (
              (docs?.topics ?? []).map(tp => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => { void handleSelectTopic(tp) }}
                  className={`px-2.5 py-1 rounded-lg border text-[11.5px] font-mono inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    selectedTopic === tp
                      ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-200'
                      : 'bg-[#141418] border-[#262626] text-zinc-300 hover:border-zinc-500'
                  }`}
                >
                  <BookOpen size={11} />
                  <span>{tp}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'topics' && !selectedTopic ? (
        <div className="flex-1 rounded-xl bg-[#111114] border border-[#262626] flex items-center justify-center text-[12px] text-zinc-500">
          请选择一个主题或新建主题记忆文档
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <div className="flex items-center justify-between text-[11px] text-zinc-400 shrink-0">
            <span className="inline-flex items-center gap-1.5 font-mono">
              <FileText size={12} className="text-zinc-500" />
              {tab === 'soul' ? 'SOUL.md' : tab === 'memory' ? 'MEMORY.md' : `memory/${selectedTopic}.md`}
            </span>
            <span className={isDirty ? 'text-[#F59E0B]' : 'text-zinc-500'}>
              {isDirty ? '有未保存修改' : '已与服务端同步'}
            </span>
          </div>
          <textarea
            value={tab === 'soul' ? soulDraft : tab === 'memory' ? memoryDraft : topicDraft}
            onChange={e => {
              setStatusMsg(null)
              if (tab === 'soul') setSoulDraft(e.target.value)
              else if (tab === 'memory') setMemoryDraft(e.target.value)
              else setTopicDraft(e.target.value)
            }}
            spellCheck={false}
            placeholder={tab === 'soul' ? '# Bot 人设与规范...' : '# 长期记忆...'}
            className="flex-1 min-h-[220px] w-full p-3 rounded-xl bg-[#0D0E11] border border-[#262626] text-[12.5px] font-mono text-zinc-100 leading-relaxed outline-none focus:border-[#10B981]/60 resize-none"
          />
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={saving || topicLoading}
              onClick={() => { void handleSaveCurrent() }}
              className="h-8 px-3.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#0A0A0A] text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
            >
              <Save size={12} />
              <span>{saving ? '保存中…' : '保存文档'}</span>
            </button>
          </div>
        </div>
      )}

      <P1ConflictModal
        open={!!conflictState}
        title={
          conflictState?.kind === 'soul'
            ? 'SOUL.md'
            : conflictState?.kind === 'memory'
              ? 'MEMORY.md'
              : `memory/${conflictState?.topic ?? ''}.md`
        }
        conflict={conflictState?.conflict ?? null}
        localSummary={conflictState?.mergedDraft ?? ''}
        serverSummary={conflictState?.latest ? conflictState.latest.content : null}
        latestEtag={conflictState?.latest?.etag ?? null}
        editableMergeText={conflictState?.mergedDraft}
        onChangeMergeText={next =>
          setConflictState(prev => (prev ? { ...prev, mergedDraft: next } : null))
        }
        onAdoptServer={() => {
          if (!conflictState) return
          const latestContent = conflictState.latest?.content ?? ''
          if (conflictState.kind === 'soul') setSoulDraft(latestContent)
          else if (conflictState.kind === 'memory') setMemoryDraft(latestContent)
          else if (conflictState.topic) {
            setSelectedTopic(conflictState.topic)
            setTopicDraft(latestContent)
          }
          setConflictState(null)
          setStatusMsg('已加载服务端最新版本')
        }}
        onConfirmMergedSave={async () => {
          if (!conflictState) return
          await handleSaveCurrent({
            content: conflictState.mergedDraft,
            expectedEtag: conflictState.latest?.etag ?? null,
            kind: conflictState.kind,
            topic: conflictState.topic,
          })
        }}
        onClose={() => setConflictState(null)}
      />
    </div>
  )
}
