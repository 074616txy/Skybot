import { AlertOctagon, ArrowRightLeft, RefreshCw } from 'lucide-react'
import { useStore } from '../../store'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import { useShellStore } from '../../stores/shellStore'
import { P1FlowWorkspace } from './P1FlowWorkspace'
import { P1StudioWorkspace } from './P1StudioWorkspace'

export function P1DualWorkspaceShell() {
  const workspaceMode = useStore(s => s.workspaceMode)
  const setP1WorkspaceEnabled = useStore(s => s.setP1WorkspaceEnabled)
  const spaceTransitionDir = useShellStore(s => s.spaceTransitionDir)
  const spaceTransitionSeq = useShellStore(s => s.spaceTransitionSeq)
  const storageError = useP1WorkspaceStore(s => s.storageError)
  const clearStorageError = useP1WorkspaceStore(s => s.clearStorageError)
  const loadFlowBots = useP1WorkspaceStore(s => s.loadFlowBots)
  const loadStudioProjects = useP1WorkspaceStore(s => s.loadStudioProjects)

  function handleRetryCheck() {
    clearStorageError()
    if (workspaceMode === 'flow') {
      void loadFlowBots()
    } else {
      void loadStudioProjects()
    }
  }

  const transitionClass = spaceTransitionDir === 'down'
    ? 'animate-space-enter-down'
    : spaceTransitionDir === 'up'
      ? 'animate-space-enter-up'
      : ''

  return (
    <div data-p1-dual-workspace-shell="true" className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden bg-[#121418]">
      {storageError && (
        <div
          role="alert"
          data-p1-storage-503-banner="true"
          className="px-4 py-2.5 bg-[#EF4444]/12 border-b border-[#EF4444]/40 flex items-center justify-between gap-3 flex-wrap shrink-0"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertOctagon size={15} className="text-[#EF4444] mt-0.5 shrink-0" />
            <span className="text-[12px] text-rose-200 leading-relaxed break-words">
              {storageError}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRetryCheck}
              className="px-2.5 py-1 rounded-lg bg-[#1A1D24] hover:bg-[#222630] border border-rose-500/40 text-[11.5px] text-rose-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <RefreshCw size={11} />
              <span>重新检测</span>
            </button>
            <button
              type="button"
              onClick={() => setP1WorkspaceEnabled(false)}
              className="px-2.5 py-1 rounded-lg bg-[#1A1D24] hover:bg-[#222630] border border-white/[0.1] text-[11.5px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <ArrowRightLeft size={11} />
              <span>切换到 P0 经典聊天</span>
            </button>
          </div>
        </div>
      )}

      <div
        key={`${workspaceMode}-${spaceTransitionSeq}`}
        className={`flex flex-1 min-w-0 min-h-0 overflow-hidden ${transitionClass}`}
      >
        {workspaceMode === 'flow' ? <P1FlowWorkspace /> : <P1StudioWorkspace />}
      </div>
    </div>
  )
}
