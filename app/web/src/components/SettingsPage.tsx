export function SettingsPage() {
  const groups = [
    {
      title: '这个地点',
      items: ['概览','设备','AI','Bots','保险库','花费','导入导出','存储','成员','工作区','功能开关'],
    },
    {
      title: '你的账号',
      items: ['账号','套餐与账单'],
    },
    {
      title: '本应用',
      items: ['本应用','通用','外观'],
    },
  ]
  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-[#0e0e11]">
      <header className="flex-shrink-0 px-6 py-5 border-b border-[#1a1a22]">
        <div className="text-[18px] font-bold">设置</div>
      </header>
      <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-6">
        {groups.map(g => (
          <div key={g.title}>
            <div className="text-[11px] font-semibold text-[#5a5a70] uppercase tracking-wider mb-2">{g.title}</div>
            <div className="bg-[#14141a] border border-[#22222c] rounded-xl overflow-hidden">
              {g.items.map((item, i) => (
                <div key={item}
                  className={`flex items-center px-4 py-3 text-[14px] text-[#c8c8d8] hover:bg-[#22222c] cursor-pointer transition-colors duration-[180ms] ${i < g.items.length - 1 ? 'border-b border-[#1a1a22]' : ''}`}>
                  <span className="flex-1">{item}</span>
                  <span className="text-[#3e3e4e] text-[12px]">›</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
