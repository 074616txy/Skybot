import { useEffect, useRef, useState } from 'react'
import { Plus, Search, Trash2 } from 'lucide-react'
import {
  deleteCustomEmojiApi,
  fetchCustomEmojis,
  uploadCustomEmojiApi,
} from '../../api/skybotApi'
import type { CustomEmojiItem } from '../../types/api'

export const NAILONG_SHEET_URL = `${import.meta.env.BASE_URL}emojis/nailong.jpg`

export interface NailongCell {
  id: string
  row: number
  col: number
  label: string
  keywords: string
}

// 精确复用 nailong.jpg 9 列 × 4 行网格的指定 27 格
export const NAILONG_STICKERS: NailongCell[] = [
  // 第 1 行第 9 列（1 个：row=0, col=8）
  { id: '0_8', row: 0, col: 8, label: '吐舌卖萌', keywords: '奶龙 吐舌 卖萌 俏皮 0_8' },
  // 第 2 行全部（9 个：row=1, col=0..8）
  ...Array.from({ length: 9 }, (_, col) => ({
    id: `1_${col}`,
    row: 1,
    col,
    label: `奶龙·表情${col + 2}`,
    keywords: `奶龙 小伙伴 可爱 开心 拳击 哭泣 趴着 1_${col}`,
  })),
  // 第 3 行全部（9 个：row=2, col=0..8）
  ...Array.from({ length: 9 }, (_, col) => ({
    id: `2_${col}`,
    row: 2,
    col,
    label: `小伙伴·表情${col + 1}`,
    keywords: `奶龙 小伙伴 爱心 比心 得意 抱胸 思考 2_${col}`,
  })),
  // 第 4 行前 8 列（8 个：row=3, col=0..7）
  ...Array.from({ length: 8 }, (_, col) => ({
    id: `3_${col}`,
    row: 3,
    col,
    label: `萌友·表情${col + 1}`,
    keywords: `奶龙 小伙伴 惊吓 耶 警官 墨镜 3_${col}`,
  })),
]

export const EMOJI_GROUPS: Array<{
  id: string
  title: string
  emojis: Array<{ char: string; keywords: string }>
}> = [
  {
    id: 'mood',
    title: '情绪（24）',
    emojis: [
      { char: '😄', keywords: '开心 大笑 smile laugh' },
      { char: '😂', keywords: '笑哭 哈哈 joy lol' },
      { char: '🤣', keywords: '笑死 狂笑 rofl' },
      { char: '😊', keywords: '微笑 温柔 blush' },
      { char: '🥰', keywords: '喜欢 爱心 love' },
      { char: '😎', keywords: '墨镜 酷 cool' },
      { char: '🤔', keywords: '思考 想想 think' },
      { char: '🤨', keywords: '怀疑 挑眉 doubt' },
      { char: '😐', keywords: '无语 面无表情 neutral' },
      { char: '🙄', keywords: '白眼 翻白眼 eyeroll' },
      { char: '😏', keywords: '坏笑 得意 smirk' },
      { char: '😣', keywords: '难受 痛苦苦闷' },
      { char: '😥', keywords: '流汗 委屈 sad' },
      { char: '😭', keywords: '大哭 泪崩 cry' },
      { char: '😱', keywords: '震惊 尖叫 scream' },
      { char: '🤯', keywords: '爆炸 脑洞 mindblown' },
      { char: '😡', keywords: '生气 发火 angry' },
      { char: '🤬', keywords: '暴怒 吐血 rage' },
      { char: '🥳', keywords: '庆祝 派对 party' },
      { char: '🥹', keywords: '感动 泪目 touched' },
      { char: '🫠', keywords: '融化 社死 melt' },
      { char: '🫡', keywords: '敬礼 收到 salute' },
      { char: '🤡', keywords: '小丑 滑稽 clown' },
      { char: '👻', keywords: '幽灵 搞怪 ghost' },
    ],
  },
  {
    id: 'gesture',
    title: '手势（16）',
    emojis: [
      { char: '👍', keywords: '赞 好的 thumbsup ok' },
      { char: '👎', keywords: '踩 不行 thumbsdown' },
      { char: '👌', keywords: 'ok 没问题' },
      { char: '✌️', keywords: '耶 胜利 peace' },
      { char: '🤝', keywords: '握手 合作 handshake' },
      { char: '👏', keywords: '鼓掌 clap' },
      { char: '🙏', keywords: '拜托 感谢 pray thanks' },
      { char: '💪', keywords: '加油 力量 muscle' },
      { char: '🫶', keywords: '比心 感谢 heart' },
      { char: '👆', keywords: '上 看上面 up' },
      { char: '👇', keywords: '下 看下面 down' },
      { char: '👉', keywords: '右 这边 right' },
      { char: '👀', keywords: '盯 看 eyes' },
      { char: '🧠', keywords: '大脑 思路 brain' },
      { char: '🔥', keywords: '火 厉害 fire hot' },
      { char: '✨', keywords: '闪亮 精华 sparkles' },
    ],
  },
  {
    id: 'dev',
    title: '开发与状态（16）',
    emojis: [
      { char: '✅', keywords: '完成 通过 check done' },
      { char: '❌', keywords: '失败 错误 cross error' },
      { char: '⚠️', keywords: '警告 注意 warn' },
      { char: '❓', keywords: '疑问 问题 question' },
      { char: '💡', keywords: '点子 灵感 idea' },
      { char: '🚀', keywords: '上线 启动 发布 rocket' },
      { char: '🐛', keywords: 'bug 缺陷 debug' },
      { char: '🛠️', keywords: '修复 工具 fix build' },
      { char: '💻', keywords: '电脑 代码 code dev' },
      { char: '📁', keywords: '文件 目录 folder' },
      { char: '📝', keywords: '文档 记录 笔记 note' },
      { char: '📌', keywords: '置顶 标记 pin' },
      { char: '⏰', keywords: '定时 提醒 闹钟 timer' },
      { char: '🎉', keywords: '撒花 恭喜 congrats' },
      { char: '💯', keywords: '满分 稳' },
      { char: '🎯', keywords: '目标 命中 goal' },
    ],
  },
  {
    id: 'daily',
    title: '日常（8）',
    emojis: [
      { char: '☕', keywords: '咖啡 coffee' },
      { char: '🍵', keywords: '茶 tea' },
      { char: '🍔', keywords: '汉堡 吃饭 burger' },
      { char: '🍺', keywords: '啤酒 下班 beer' },
      { char: '🌙', keywords: '晚安 月亮 night' },
      { char: '☀️', keywords: '早安 太阳 sun' },
      { char: '🌈', keywords: '彩虹 rainbow' },
      { char: '💤', keywords: '睡觉 休息 sleep' },
    ],
  },
]

export function getNailongSpriteStyle(row: number, col: number): React.CSSProperties {
  return {
    backgroundImage: `url(${NAILONG_SHEET_URL})`,
    backgroundSize: '900% 400%',
    backgroundPosition: `${(col / 8) * 100}% ${(row / 3) * 100}%`,
    backgroundRepeat: 'no-repeat',
  }
}

export function EmojiPicker({
  open,
  onClose,
  onSendSticker,
  onInsertEmoji,
  onSendCustomEmoji,
}: {
  open: boolean
  onClose: () => void
  onSendSticker: (stickerToken: string) => void
  onInsertEmoji: (emoji: string) => void
  onSendCustomEmoji: (item: CustomEmojiItem) => void
}) {
  const [activeTab, setActiveTab] = useState<'emoji' | 'favorites'>('emoji')
  const [query, setQuery] = useState('')
  const [customEmojis, setCustomEmojis] = useState<CustomEmojiItem[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    let active = true
    void fetchCustomEmojis()
      .then(list => {
        if (active) setCustomEmojis(list)
      })
      .catch(() => {})
    return () => { active = false }
  }, [open])

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-emoji-trigger="true"]')) return
      if (panelRef.current && !panelRef.current.contains(target as Node)) {
        onClose()
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null

  const q = query.trim().toLowerCase()
  const filteredNailong = q
    ? NAILONG_STICKERS.filter(c => c.label.toLowerCase().includes(q) || c.keywords.toLowerCase().includes(q))
    : NAILONG_STICKERS
  const filteredEmojiGroups = EMOJI_GROUPS.map(g => ({
    ...g,
    emojis: q
      ? g.emojis.filter(e => e.char.includes(q) || e.keywords.toLowerCase().includes(q) || g.title.includes(q))
      : g.emojis,
  })).filter(g => g.emojis.length > 0)

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || uploading) return
    setUploading(true)
    setUploadError(null)
    try {
      const created = await uploadCustomEmojiApi(file)
      setCustomEmojis(prev => [created, ...prev])
    } catch (err) {
      setUploadError((err as Error).message || '上传自定义表情失败')
    } finally {
      setUploading(false)
    }
  }

  async function handleDeleteCustom(e: React.MouseEvent, emojiId: string) {
    e.stopPropagation()
    try {
      await deleteCustomEmojiApi(emojiId)
      setCustomEmojis(prev => prev.filter(item => item.id !== emojiId))
    } catch (err) {
      setUploadError((err as Error).message || '删除失败')
    }
  }

  return (
    <div
      ref={panelRef}
      data-emoji-picker="true"
      className="absolute bottom-11 left-0 w-[332px] bg-[#161616] border border-[#262626] rounded-2xl shadow-2xl z-50 overflow-hidden flex flex-col"
    >
      {activeTab === 'emoji' ? (
        <div className="flex flex-col">
          {/* 极简搜索栏 */}
          <div className="px-3 pt-2.5 pb-2 border-b border-[#262626]">
            <div className="h-7 px-2.5 rounded-lg bg-[#0E0E11] border border-[#262626] focus-within:border-[#10B981]/60 flex items-center gap-1.5">
              <Search size={12} className="text-zinc-500 shrink-0" />
              <input
                type="text"
                data-emoji-search="true"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="搜索奶龙贴纸或 Emoji…"
                className="flex-1 min-w-0 bg-transparent text-[11.5px] text-zinc-100 placeholder:text-zinc-500 outline-none"
              />
            </div>
          </div>

          {/* 8 列滚动网格 */}
          <div className="max-h-64 overflow-y-auto p-2.5 flex flex-col gap-3 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-[#262626] [&::-webkit-scrollbar-thumb]:rounded-full">
            {filteredNailong.length > 0 && (
              <div>
                <div className="px-1 mb-1.5 flex items-center justify-between text-[10.5px] text-zinc-500">
                  <span>奶龙与小伙伴（27）</span>
                  <span>点击即发</span>
                </div>
                <div data-nailong-grid="true" className="grid grid-cols-8 gap-1">
                  {filteredNailong.map(cell => (
                    <button
                      key={cell.id}
                      type="button"
                      data-nailong-cell={cell.id}
                      title={cell.label}
                      onClick={() => {
                        onSendSticker(`[sticker:nailong:${cell.row}_${cell.col}]`)
                        onClose()
                      }}
                      className="w-9 h-9 rounded-lg bg-[#111114] hover:bg-[#1E2421] border border-transparent hover:border-[#10B981]/50 flex items-center justify-center transition-all cursor-pointer p-1"
                    >
                      <span
                        className="block w-7 h-7 rounded-md"
                        style={getNailongSpriteStyle(cell.row, cell.col)}
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {filteredEmojiGroups.map(group => (
              <div key={group.id}>
                <div className="px-1 mb-1 text-[10.5px] text-zinc-500">{group.title}</div>
                <div className="grid grid-cols-8 gap-1">
                  {group.emojis.map(item => (
                    <button
                      key={item.char}
                      type="button"
                      data-emoji-char={item.char}
                      onClick={() => onInsertEmoji(item.char)}
                      className="w-9 h-8 rounded-lg hover:bg-[#222226] text-[18px] leading-none flex items-center justify-center transition-colors cursor-pointer"
                    >
                      {item.char}
                    </button>
                  ))}
                </div>
              </div>
            ))}

            {filteredNailong.length === 0 && filteredEmojiGroups.length === 0 && (
              <div className="py-8 text-center text-[11.5px] text-zinc-500">
                没有匹配的表情，换个关键词试试
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col p-2.5 gap-2">
          <div className="flex items-center justify-between px-0.5 text-[10.5px] text-zinc-500">
            <span>收藏与自定义表情（本地持久化）</span>
            <span>png / jpg / gif / webp</span>
          </div>
          {uploadError && (
            <div className="px-2 py-1 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/35 text-[11px] text-[#FCA5A5]">
              {uploadError}
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            onChange={e => { void handleFileSelect(e) }}
            className="hidden"
          />
          <div data-custom-emoji-grid="true" className="grid grid-cols-4 gap-2 max-h-60 overflow-y-auto [&::-webkit-scrollbar]:hidden">
            <button
              type="button"
              data-custom-emoji-upload="true"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="aspect-square rounded-xl border border-dashed border-[#34343B] hover:border-[#10B981]/60 bg-[#101013] hover:bg-[#10B981]/[0.06] flex flex-col items-center justify-center gap-1 text-zinc-400 hover:text-[#10B981] transition-colors cursor-pointer disabled:opacity-50"
            >
              <Plus size={18} />
              <span className="text-[10px]">{uploading ? '上传中' : '添加表情'}</span>
            </button>

            {customEmojis.map(item => (
              <div
                key={item.id}
                data-custom-emoji-item={item.id}
                className="group relative aspect-square rounded-xl bg-[#101013] border border-[#262626] hover:border-[#10B981]/50 overflow-hidden"
              >
                <button
                  type="button"
                  title={item.label}
                  onClick={() => {
                    onSendCustomEmoji(item)
                    onClose()
                  }}
                  className="w-full h-full flex items-center justify-center p-1.5 cursor-pointer"
                >
                  <img
                    src={item.url}
                    alt={item.label}
                    className="max-w-full max-h-full object-contain rounded"
                  />
                </button>
                <button
                  type="button"
                  data-custom-emoji-delete={item.id}
                  title="删除自定义表情"
                  onClick={e => { void handleDeleteCustom(e, item.id) }}
                  className="absolute top-1 right-1 w-5 h-5 rounded-full bg-[#0A0A0A]/85 border border-[#262626] text-zinc-400 hover:text-[#EF4444] opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer"
                >
                  <Trash2 size={10} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 底部双 Tab 切换栏（仅 表情 / 收藏，不保留中间官方贴纸 Tab） */}
      <div data-emoji-tabs="true" className="grid grid-cols-2 border-t border-[#262626] bg-[#111114] p-1 gap-1">
        <button
          type="button"
          data-emoji-tab="emoji"
          onClick={() => setActiveTab('emoji')}
          className={`h-7 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer ${
            activeTab === 'emoji'
              ? 'bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/40'
              : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
          }`}
        >
          表情
        </button>
        <button
          type="button"
          data-emoji-tab="favorites"
          onClick={() => setActiveTab('favorites')}
          className={`h-7 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer ${
            activeTab === 'favorites'
              ? 'bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/40'
              : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
          }`}
        >
          收藏
        </button>
      </div>
    </div>
  )
}
