# docs/ui-reference-map.md

> 本文件是 Skybot 前端全量重构的参照对齐表。  
> 写代码前主人确认此表，确认后再动代码。  
> 参照仓库克隆位置：`D:\Develop\refs\OpenMausBot`（Apache-2.0）、`D:\Develop\refs\orca`（MIT）。  
> 两个仓库不进 Skybot Git 仓库。搬来的代码须保留版权声明并在文件头注明来源仓库与原路径。  
> OpenMausBot `enterprise/` 目录不碰，MausBot 名称与吉祥物不用。

---

## 一、App 外壳与导航

### 1.1 整体 Shell（`src/App.tsx`）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/App.tsx`（状态驱动切视图，无路由） |
| 方式 | 类比重做 |
| 个性化保留 | 四列聊天页布局（图标轨+左面板+聊天主区+右面板）；`activeView` 切主视图时外壳常驻 |
| 裁剪 | 去掉 Electron/phone/cloud 相关分支；保留状态驱动切页的核心模式 |

### 1.2 图标轨 PlacesRail（`src/components/app/AppRail.tsx`）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/rail.tsx` + `src/components/app/` |
| 方式 | 类比重做 |
| 个性化保留 | 单色 SVG 图标（18px，stroke-width 1.5）；双档宽度 59px/35px，记忆本地；图标顺序：聊天/团队地图/搜索/文件/灵感/笔记/调节/衣柜/书；底部账号头像+切换按钮 |
| 尺寸数值来源 | OpenMausBot rail：宽 48px（全）/32px（收），图标 20px；Skybot 保留已定版 59/35px |

### 1.3 主侧边栏 Sidebar（`src/components/sidebar/Sidebar.tsx`）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/` 中 `Sidebar.tsx`；Orca `src/renderer/src/components/sidebar/` |
| 方式 | 类比重做 |
| 个性化保留 | 左面板四区（Zone 4 状态卡/Zone 5 聊天室入口/Zone 6 项目+聊天栏/Zone 7 预留）；可拖宽度 160–320px，localStorage 记忆 |

---

## 二、聊天页（Chat Page）

### 2.1 顶栏 Bot 身份胶囊（Zone 8/9）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/room-feed/` 顶栏组件 |
| 方式 | 类比重做 |
| 个性化保留 | 圆形头像 22px + bot 名 600weight + 彩色状态/角色徽章；胶囊 `border-radius: 9999px`；多标签页切换（`tab-item` + ＋ 新建 + × 关闭）；内容列 `max-width: 1040px` 居中（取自参照实测） |

### 2.2 消息列表（Zone 10–13）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/room-feed/` RoomFeed 消息渲染 |
| 方式 | 类比重做 |
| 个性化保留 | Bot 气泡（bg-raised + border，左上角 r-sm）；用户气泡（accent-dim + accent border，右上角 r-sm）；流式逐字光标 `▍` 闪烁；Trace 折叠卡（`<details>`，箭头旋转）；代码块复制按钮（1.8s 复原） |
| 尺寸数值来源 | OpenMausBot 消息区 `px-4 py-3`，气泡 `max-w-[min(640px,90%)]`；Skybot 用 `--chat-col-max: 1040px` 居中列 + `--bubble-max: 720px` |

### 2.3 输入工具条（Zone 14–19）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/room-feed/` 底部 composer |
| 方式 | 类比重做 |
| 个性化保留 | 去框化（transparent 背景）；附加文件/权限档位/模型选择下拉弹出菜单；**上下文用量改圆环百分比**，点开看详情；发送键蓝底 |

---

## 三、Bot 状态区（Zone 4）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/bot-panel/BotCard.tsx` + `HomeLine.tsx` |
| 方式 | 类比重做 |
| 个性化保留 | 收起态：一行头像+状态点（点击展开，420ms max-height）；展开态大卡：狗头占位头像+名字+签名+彩色中文状态词+当前任务；状态必须文字+颜色双重标注；数据驱动（来几张渲染几张）；末尾「＋ 新增 Bot」入口 |

---

## 四、右面板（Zone 20）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/bot-panel/` bot-panel 右侧 + Orca `src/renderer/src/components/bots/` items 子目录 |
| 方式 | 类比重做 |
| 个性化保留 | 大头像（56px 圆角）+名字+状态；任务/状态 tab 切换；事项清单「需要你处理」置顶橙色计数，确认处理按钮可点；分组可折叠（max-height 420ms）；右下 Skylo chibi 常驻形象位；可拖宽度 140–360px，localStorage 记忆 |

---

## 五、团队地图页（Team Map Page）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/room-panel/` 团队视图 |
| 方式 | 类比重做 |
| 个性化保留 | 部门卡 + 成员卡（狗头占位头像+名字+职位签名+状态点+中文状态词+模型徽章）；底部 `@派活` 输入框占位；假数据驱动 |

---

## 六、设置页（Settings）

### 6.1 整体结构

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/settings/` + `src/components/settings/pages/PlacePages.tsx` / `AccountPages.tsx` / `AppPages.tsx` |
| 方式 | 搬代码（结构）→ 裁剪 Orca/云服务依赖后重做 |
| 版权 | 搬来组件文件头注明：`// Source: milind-soni/OpenMausBot src/components/settings/pages/<file>` |

### 6.2 三组划分

| 组 | 页面 | 参照来源文件 |
|---|---|---|
| 这个地点 | 概览、设备、AI、Bots、保险库、花费、导入导出、存储、成员、工作区、功能开关 | `PlacePages.tsx` → `OverviewPage` / `AiPage` / `BotsPage` / `DesktopsPage` |
| 你的账号 | 账号、套餐与账单 | `AccountPages.tsx` → `AccountPage` / `PlanPage` |
| 本应用 | 本应用、通用、外观 | `AppPages.tsx` |

### 6.3 设置搜索直达

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/bot-settings/sections.ts` → `sectionMatches()` 函数 |
| 方式 | 搬代码，注明来源 |

---

## 七、Bot 设置页（Bot Settings）

### 7.1 整体结构

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/bot-settings/` 全目录；Orca `src/renderer/src/components/bots/settings-view/` |
| 方式 | 搬代码骨架（BotEditorContext、sections.ts 注册表、IdentitySection 结构）→ 裁剪云/Slack/Enterprise 依赖 |
| 版权 | 每个搬来的文件头注明仓库+原路径 |

### 7.2 分组顺序（与参照对齐）

| 分组 | 对应参照 Section | 迁移裁剪说明 |
|---|---|---|
| 身份卡（名字/头像/签名可点改） | `IdentitySection.tsx` | 直接对齐，去掉随机名生成按钮 |
| 智能体（类型/权限/电脑/已启用） | `AccessSection.tsx` 中 WorksOn 部分 + `PermissionsSection.tsx` | 保留开关壳，去掉云/VM 选项 |
| 计划（巡视/记忆维护） | `RoutinesSection.tsx` | 只搬壳，无定时引擎，显示「暂未启用」 |
| 事项（长期无活动阈值，3/5/7/14 天/从不，默认 5 天） | 自研（参照 Orca `bot-items/` 概念） | 自研，下拉选择器 |
| 灵魂与记忆 | `SoulSection.tsx` + `MemorySection.tsx` | 1:1 对齐，去掉 Orca 云同步 |
| 访问权限（连接器/谁可提问/工具/技能） | `AccessSection.tsx` + `SkillsSection.tsx` | 「谁可以提问」重定义为单人场景：自己/所有人/仅邀请 |
| 分享 | `VisibilitySection.tsx` | **整组砍掉**（依赖 Orca 云服务） |
| 通知（需要权限/任务完成/未能完成） | `VoiceSection.tsx` 中通知开关 | 保留三个开关壳，去掉语音/TTS |

---

## 八、账号页（Account Page）

| 项目 | 内容 |
|---|---|
| 参照来源 | OpenMausBot `src/components/settings/pages/AccountPages.tsx` → `AccountPage` |
| 方式 | 类比重做 |
| 个性化保留 | 头像+显示名+关于我（`ProfileFields` 对应）；「已学事实」→ 个人档案概念，条目位置留好（假数据占位）；去掉云账号/邮件同步/sign-out 等 |

---

## 九、其余补齐视图（全假数据占位）

| 视图 | 参照来源 | 方式 |
|---|---|---|
| 群聊页 | OpenMausBot `src/components/room-feed/` 群聊分支 | 自研占位页（入口在 Zone 5） |
| 文件页 | OpenMausBot `src/components/team-files/` | 类比重做骨架 |
| 自动化页 | OpenMausBot `src/components/automations/` | 类比重做骨架 |
| 技能页 | OpenMausBot `src/components/skill-burger/` | 类比重做骨架 |
| 收件箱面板 | OpenMausBot `src/components/inbox/` | 类比重做骨架 |
| 命令面板 | OpenMausBot `src/components/` `CommandPalette.tsx`（若存在） | 自研骨架 |
| 建设中占位 | 自研 | 其余图标共用 |

---

## 十、设计系统 token 对齐（v3 → 新栈）

| Token | v3 CSS 变量 | 新栈 Tailwind CSS 4 对应 | 来源依据 |
|---|---|---|---|
| 底色 | `--gray-1: #0e0e11` | `bg-base` | 自研（OpenMausBot 实测 `#0f0f0f`）|
| 面板色 | `--gray-2: #14141a` | `bg-panel` | 自研 |
| 卡片/气泡 | `--gray-3: #1a1a22` | `bg-raised` | 自研 |
| 主文字 | `--gray-10: #e8e8f0` | `text-ink` | 对齐 OpenMausBot `text-ink` |
| 次要文字 | `--gray-7: #5a5a70` | `text-ink-secondary` | 对齐 OpenMausBot `text-ink-secondary` |
| 强调色 | `#7c9ef8` | `accent` | 自研（淡蓝） |
| 展开过渡 | 420ms cubic-bezier(.4,0,.2,1) | 保持不变 | 已定版 |
| hover 过渡 | 180ms ease | 保持不变 | 已定版 |

---

## 十一、许可证声明

| 仓库 | 许可证 | 搬代码要求 |
|---|---|---|
| milind-soni/OpenMausBot | Apache-2.0 | 保留原版权声明；文件头注明来源仓库+原路径；禁用 `enterprise/`；禁用 MausBot 名称与吉祥物 |
| stablyai/orca | MIT | 保留原版权声明；文件头注明来源仓库+原路径 |

---

## 十二、待主人确认的决策点

以下三处在开始写代码前需要明确：

1. **聊天内容列最大宽度**：参照 OpenMausBot 实测约 `max-w-[640px]`（气泡）+ 外层无额外居中容器；Skybot v3 自创了 `1040px` 居中列导致「拉锯感」。本轮是否直接用 OpenMausBot 的 `max-w-[640px]` 气泡+无居中容器方案，还是保留 `1040px` 居中列？
2. **右面板默认宽度**：OpenMausBot 右侧 bot-panel 约 `280px`；Skybot v3 是 `230px`。是否跟参照对齐至 `280px`？
3. **FastAPI 托管方式**：新栈 Vite 构建产物放到 `app/web/dist/`，FastAPI 把 `/ui` 路由改为挂载 `dist/` 静态目录，`index.html` 兜底 SPA 路由。是否确认此方案？
