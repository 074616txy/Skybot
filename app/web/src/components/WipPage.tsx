import type { ActiveView } from '../store'

const WIP_LABELS: Partial<Record<ActiveView, string>> = {
  search:   '搜索',
  files:    '文件',
  idea:     '灵感',
  note:     '笔记',
  wardrobe: '衣柜',
  book:     '书',
  wip:      '功能',
}

export function WipPage({ view }: { view: ActiveView }) {
  return (
    <div className="flex flex-col flex-1 items-center justify-center bg-[#0e0e11]">
      <div className="text-[40px] opacity-40">🔧</div>
      <div className="text-[18px] font-bold text-[#c8c8d8] mt-3">建设中</div>
      <div className="text-[14px] text-[#5a5a70] mt-1">
        {WIP_LABELS[view] ?? '这个'} 功能还在搭建，敬请期待。
      </div>
    </div>
  )
}
