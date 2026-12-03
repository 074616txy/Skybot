# docs/ui-gap-fill.md
# Skybot 功能缺口清单（扫描仓库补齐阶段）

> 扫描日期：2026-12-03  
> 参照：OpenMausBot（milind-soni/OpenMausBot，Apache-2.0）、Orca（stablyai/orca，MIT，仅 bot 设置页）  
> 本文件只记录缺口与来源，施工完成后在「状态」列打 ✅。

---

## 一、聊天主区（ChatPage）

| # | Skybot 缺的功能 | 参照来源 | 方式 | 优先级 | 状态 |
|---|---|---|---|---|---|
| C1 | 消息 hover 操作栏（复制、更多菜单按钮） | `src/components/MessageActions.tsx` | 类比重做 | P0 | ⬜ |
| C2 | 跳到最新按钮（消息区滚动偏上时浮现） | `src/components/JumpToLatestButton.tsx` | 类比重做 | P0 | ⬜ |
| C3 | 空聊天占位状态（无消息时居中头像+名字+描述） | `src/components/ChatEmptyState.tsx` | 类比重做 | P0 | ⬜ |
| C4 | 日期分隔线（相邻消息跨天时插入） | `src/components/DaySeparator.tsx` | 类比重做 | P1 | ⬜ |
| C5 | 命令面板（Ctrl+K 全局快捷键，搜索 Bot/会话） | `src/components/CommandPalette.tsx` | 类比重做 | P1 | ⬜ |

---

## 二、侧边栏（Sidebar）

| # | Skybot 缺的功能 | 参照来源 | 方式 | 优先级 | 状态 |
|---|---|---|---|---|---|
| S1 | 会话列表未读计数徽章（侧边栏每条会话右侧） | `src/components/Sidebar.tsx` 中 unread 渲染 | 类比重做 | P1 | ⬜ |
| S2 | 侧边栏内搜索框（会话过滤） | `src/components/Sidebar.tsx` 顶部 search row | 类比重做 | P2 | ⬜ |

---

## 三、设置页（SettingsPage）

| # | Skybot 缺的功能 | 参照来源 | 方式 | 优先级 | 状态 |
|---|---|---|---|---|---|
| T1 | 设置页左右两栏布局（左导航列 + 右内容区） | `src/components/settings/SettingsWindow.tsx` | 类比重做 | P0 | ⬜ |
| T2 | 概览页（Overview）：引擎数、Bot 数概览行 | `src/components/settings/pages/PlacePages.tsx` → `OverviewPage` | 类比重做 | P0 | ⬜ |
| T3 | AI 页：模型选择、图像生成开关行 | `PlacePages.tsx` → `AiPage` | 类比重做 | P1 | ⬜ |
| T4 | Bots 页：Bot 列表 + 默认 Bot 行 | `PlacePages.tsx` → `BotsPage` | 类比重做 | P1 | ⬜ |
| T5 | 账号页：头像+显示名+关于我，「已学事实」占位 | `src/components/settings/pages/AccountPages.tsx` → `AccountPage` | 类比重做 | P0 | ⬜ |
| T6 | 本应用页：发送键选择、语言行、版本号行 | `src/components/settings/pages/AppPages.tsx` → `AppPage` | 类比重做 | P1 | ⬜ |
| T7 | 外观页：主题选择行（占位，本阶段不动主题） | `AppPages.tsx` → `AppearancePage` | 类比重做 | P2 | ⬜ |
| T8 | 通用页：通知开关行 | `AppPages.tsx` → `GeneralPage` | 类比重做 | P2 | ⬜ |
| T9 | 设置导航搜索直达（左侧 search input 过滤页面） | `src/components/bot-settings/sections.ts` → `sectionMatches()` | 搬代码 | P2 | ⬜ |

---

## 四、Bot 设置页（BotSettingsPage，全新视图）

| # | Skybot 缺的功能 | 参照来源 | 方式 | 优先级 | 状态 |
|---|---|---|---|---|---|
| B1 | Bot 设置整体结构（BotEditorContext + 分组注册表） | `src/components/bot-settings/` + Orca `bots/settings-view/BotSettingsRoot.tsx` | 搬代码骨架 | P1 | ⬜ |
| B2 | 身份卡（名字/头像/签名可编辑） | `src/components/bot-settings/IdentitySection.tsx` | 类比重做 | P1 | ⬜ |
| B3 | 灵魂与记忆分组（SOUL.md 编辑区 + 记忆列表） | `SoulSection.tsx` + `MemorySection.tsx` | 类比重做 | P1 | ⬜ |
| B4 | 事项设置（长期无活动阈值下拉，3/5/7/14 天/从不） | 自研（参照 Orca `bot-items/` 概念） | 自研 | P2 | ⬜ |
| B5 | 通知开关组（需要权限/任务完成/未能完成） | `VoiceSection.tsx` 中通知开关 | 类比重做 | P2 | ⬜ |

---

## 五、补齐视图页（现为 WipPage 占位）

| # | Skybot 缺的功能 | 参照来源 | 方式 | 优先级 | 状态 |
|---|---|---|---|---|---|
| V1 | 文件页骨架（文件夹列表 + 面包屑 + 上传入口占位） | `src/components/team-files/TeamFilesPage.tsx` | 类比重做骨架 | P1 | ⬜ |
| V2 | 技能页骨架（技能卡片列表 + 名字 + 描述） | `src/components/skill-burger/SkillBurgersPage.tsx` | 类比重做骨架 | P1 | ⬜ |
| V3 | 自动化页骨架（触发器列表 + 状态） | `src/components/TriggersPage.tsx`（lazy-screens） | 类比重做骨架 | P2 | ⬜ |
| V4 | 收件箱面板骨架（消息列表 + 来源标注） | `src/components/InboxLine.tsx` + `InboxPanel` | 类比重做骨架 | P2 | ⬜ |

---

## 施工顺序

1. **C1–C3**（聊天区交互细节，优先级最高，用户感知最强）
2. **T1–T2、T5**（设置两栏布局 + 概览 + 账号页）
3. **C4–C5**（日期分隔线 + 命令面板）
4. **T3–T4、T6**（设置剩余核心页）
5. **V1–V2**（文件页 + 技能页骨架）
6. **B1–B3**（Bot 设置页骨架）
7. **S1–S2、V3–V4、T7–T9、B4–B5**（边角细节）
