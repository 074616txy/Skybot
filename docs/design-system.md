# design-system.md

> v2（2026-12-02）补全颜色 token、字体、状态色与中文状态词、核心组件规范、动效章节。

---

## 一、布局结构

### 四列网格

```
┌────────┬──────────────┬─────────────────────────┬──────────────┐
│ 图标轨 │   左面板      │      聊天主区（1fr）      │   右面板     │
│ 60px   │  260px        │     min-width: 0        │  220px       │
└────────┴──────────────┴─────────────────────────┴──────────────┘
```

实现：`display:grid; grid-template-columns: 60px 260px 1fr 220px`，高度 `100dvh`，整体 `overflow:hidden`，仅 `.chat-body` 与 `.rp-task-list` 内部滚动。列间距用 `border-right/left: 1px solid var(--border)`，不占 grid gap。

### 间距体系（4px 基准）

| Token    | 值   | 用途示例             |
|----------|------|----------------------|
| `--sp-1` | 4px  | 细间隙、状态点偏移   |
| `--sp-2` | 8px  | 图标间距、条目内边距 |
| `--sp-3` | 12px | 面板内边距           |
| `--sp-4` | 16px | 聊天区水平内边距     |
| `--sp-5` | 20px | 消息气泡间距         |
| `--sp-6` | 24px | 保留，大块分组用     |

### 圆角

| Token     | 值       | 用途               |
|-----------|----------|--------------------|
| `--r-sm`  | 6px      | 小按钮、工具条项   |
| `--r-md`  | 10px     | 气泡、输入框、卡片 |
| `--r-lg`  | 16px     | 大卡               |
| `--r-full`| 9999px   | 徽章、状态标签     |

---

## 二、颜色 Token

### 灰阶 ramp（10级，OKLCH 等感知亮度）

| Token      | 值        | 语义                 |
|------------|-----------|----------------------|
| `--gray-0` | #0a0a0c   | 最深，纯黑替代       |
| `--gray-1` | #0e0e11   | 页面底色             |
| `--gray-2` | #14141a   | 面板底色             |
| `--gray-3` | #1a1a22   | 卡片/气泡            |
| `--gray-4` | #22222c   | 次级卡片/占位头像底  |
| `--gray-5` | #2e2e3a   | 分割线、hover 边框   |
| `--gray-6` | #3e3e4e   | 暗淡文字、图标       |
| `--gray-7` | #5a5a70   | muted 文字           |
| `--gray-8` | #9494a8   | 次要文字             |
| `--gray-9` | #c8c8d8   | 次级主文字           |
| `--gray-10`| #e8e8f0   | 主文字（≥4.5:1 on gray-2） |

### 语义色

| Token          | 值              | 用途               |
|----------------|-----------------|--------------------|
| `--bg-base`    | gray-1          | 页面底             |
| `--bg-panel`   | gray-2          | 侧面板底           |
| `--bg-raised`  | gray-3          | 气泡、输入框       |
| `--bg-hover`   | gray-4          | hover 态           |
| `--bg-active`  | gray-5          | 选中态             |
| `--border`     | gray-4          | 主分割线           |
| `--border-sub` | gray-3          | 次级分割线         |
| `--text-pri`   | gray-10         | 主文字             |
| `--text-sec`   | gray-9          | 次要文字           |
| `--text-muted` | gray-7          | 辅助文字           |
| `--text-dim`   | gray-6          | 最淡，区号/禁用    |
| `--accent`     | #7c9ef8         | 唯一强调色（淡蓝） |
| `--accent-dim` | #3a4e7a         | 用户气泡底色       |

### 状态色与中文状态词

| 状态      | CSS Token      | 色值      | 中文词   |
|-----------|----------------|-----------|----------|
| online    | `--s-online`   | #4ade80   | 在线     |
| busy      | `--s-busy`     | #fb923c   | 忙碌     |
| coding    | `--s-coding`   | #60a5fa   | 编码中   |
| standby   | `--s-standby`  | #a78bfa   | 待机     |
| idle      | `--s-idle`     | #94a3b8   | 闲置     |
| offline   | `--s-off`       | #374151   | 离线     |

**规则：状态必须同时有颜色+文字，状态点单独出现时必须配文字标注（见 Bot 大卡规范）。**

---

## 三、字体

| 角色         | 字号 | 行高 | 字重 | 说明               |
|--------------|------|------|------|--------------------|
| 页面基础     | 14px | 1.6  | 400  | system-ui 中文字体栈 |
| 二级文字     | 13px | 1.6  | 400  | 侧栏列表、按钮      |
| 小文字       | 12px | 1.5  | 400  | 卡片任务名、工具条  |
| 标注/徽章    | 11px | 1.4  | 400/600 | 时间戳、分组标题、状态词 |
| 代码         | 12px | 1.6  | 400  | ui-monospace / Cascadia |
| 标题         | 14px | 1.4  | 700  | Bot 名、分组标题    |

行长控制：消息气泡最宽 `min(760px, 92%)`，自然换行，不加 `max-width` 在窄屏截断。

---

## 四、核心组件规范

### Bot 状态小条（Zone 4 收起态）
- 单行，高度约 52px，含所有 Bot 头像（28px 圆形）+ 状态点（8px）
- 末尾展开提示箭头，`aria-expanded` 切换
- 点击整行展开/收起，过渡 420ms

### Bot 大卡（Zone 4 展开态）
- 每张卡：44px 圆角方形头像 + 名字（13px/600）+ 签名（11px/muted）+ 状态词（11px 彩色）+ 当前任务（11px/dim）
- 底部「＋ 新增 Bot」行，虚线感入口
- 大卡容器 `max-height` 动画展开（`--tr-expand: 420ms`）

### 消息气泡
- Bot：`bg-raised` 底，左上角圆角收小（6px）
- 用户：`accent-dim` 底，accent 边框，右上角圆角收小
- 流式光标：`::after` 闪烁 `▍`，900ms step-end；`prefers-reduced-motion` 时关闭

### 代码块
- 顶栏：语言标签 + 复制按钮（点后 1.8s 恢复）
- 代码区：`gray-2` 底，monospace 12px，横向可滚动

### Trace 折叠卡
- `<details>` 原生可访问，summary 带旋转箭头（`180ms ease`）
- 步骤类型：call（accent 左边框）/ result（s-online 左边框）/ error（s-busy 左边框）

### 下拉选择器（权限/模型）
- 底部弹出，`bg-raised` + gray-5 边框 + 软阴影
- 选中项 `accent-dim` 底 + ✓ 勾；hover `bg-hover`
- Escape 或点击外部关闭

### 任务清单（Zone 20）
- 分组折叠，`max-height` 过渡 420ms
- 「需要你处理」组置顶，未完成数显橙色计数徽章
- 勾选框：hover 时 accent 边框，完成后 accent 填充 + ✓
- 确认按钮：orange 细边框，hover 淡橙填充

---

## 五、动效章节

| 场景                             | 时长      | 曲线                        |
|----------------------------------|-----------|-----------------------------|
| 展开/收起（Bot卡、任务分组）      | 420ms     | cubic-bezier(.4,0,.2,1)     |
| 状态点颜色切换                   | 420ms     | cubic-bezier(.4,0,.2,1)     |
| hover 微交互（按钮、列表项）      | 180ms     | ease                        |
| 标签页切换背景                   | 180ms     | ease                        |
| 下拉显示/隐藏                    | display 切换（无动画，保持清晰） | — |
| 消息入场                         | 240ms     | ease，translateY(6px)→0     |
| 流式光标闪烁                     | 900ms step-end | 无曲线             |
| 上下文用量进度条                 | 420ms     | cubic-bezier(.4,0,.2,1)     |

**原则：**
- 只对 `transform` 和 `opacity` 做动效，不动 layout 属性
- 单次有意图的动效优于散布各处的 hover 过渡
- `prefers-reduced-motion: reduce` 时全部过渡压缩到 0.01ms

---

## 六、App 外壳与页面切换

### 结构
图标轨为全局常驻外壳，宽度双档：展开 `--rail-w-full: 59px` / 收起 `--rail-w-slim: 35px`，点击底部切换按钮持久化到 localStorage。主内容区 `grid-area: 1/1`，多页叠放，切换时 opacity 淡入淡出（`--tr-page: 240ms ease`），框架不刷新。

### 页面键
| 键      | 内容         |
|---------|--------------|
| `chat`  | 聊天主页     |
| `map`   | 团队地图     |
| 其余    | 建设中占位页 |

### 页面切换规则
1. 点击图标轨图标 → `switchPage(key)`
2. 当前页 `opacity: 0`，目标页 `display:flex` 后 rAF 双帧淡入至 `opacity: 1`
3. 图标轨选中态跟随切换

---

## 七、可拖面板与去框化

### 可拖面板
- 左面板：`--left-w-min: 160px`，`--left-w-default: 220px`，`--left-w-max: 255px`
- 右面板：`--right-w-min: 140px`，`--right-w-default: 200px`，`--right-w-max: 265px`
- 拖柄宽 `--drag-w: 4px`，hover/拖动时高亮 accent；`mousedown → mousemove → mouseup` 全局监听
- 宽度写入 localStorage，刷新后从 CSS 变量恢复

### 去框化（聊天区顶栏 + 底栏）
- `.chat-header` 和 `.chat-footer` 均设 `background: transparent`，无独立边框
- 顶栏内容（标签页 + 胶囊）直接浮于 `bg-base` 之上；标签页 active 态用 `bg-raised` 底色区分
- 底栏输入框保留自身边框，工具条按钮保留浮起感，整体与聊天区融为一体

### Bot 身份胶囊（Zone 8）
- 形如 MausBot 参照图：圆形头像 22px + bot 名字（600 weight）+ 彩色角色徽章
- 容器：`border-radius: var(--r-full)`，`bg-raised` 底，`border: 1px solid gray-5`
- 右对齐，`margin-left: auto`，宽度随内容自适应，最大 220px 文字截断

---

## 八、尺寸约束与适配规则

### 窗口极值
| 形态  | 宽度            | 适配行为                                                        |
|-------|-----------------|---------------------------------------------------------------- |
| 最小  | 900px / 高540px | 左面板160px，右面板140px，胶囊徽章隐藏，时间戳隐藏，工具条标签隐藏 |
| 中间  | 1101–1400px     | 左190px，右170px                                                |
| 最大  | ≥1600px         | 气泡最宽800px，聊天区 max-width 1100px 居中                      |

### 拖动过程各区适配
| 区域     | 收窄行为                               | 拉宽行为            |
|----------|----------------------------------------|---------------------|
| 左面板   | 会话名截断 ellipsis，时间戳隐藏         | 恢复显示            |
| 右面板   | bot 名截断，任务名换行                  | 自然延展，不超265px |
| 聊天主区 | 气泡跟随 `min(bubble-max, 92%)`，最窄320px | 气泡不超 bubble-max |
| 状态卡   | 名字/签名/任务截断                      | 自然延展            |
| 图标轨   | 双档切换，不受拖动影响                  | 仅两档，无中间态    |

### 防溢出规则
- 所有文字列均设 `min-width:0 + overflow:hidden + text-overflow:ellipsis + white-space:nowrap`
- 消息气泡内文字 `word-break:break-word`，代码块 `overflow-x:auto`
- 不允许出现全局横向滚动条（`body: overflow:hidden`）

---

## 九、待补章节

- 深色/浅色主题切换（规格明确不做，占位）
- 移动端响应式（目前仅桌面宽度）
- Markdown 渲染规范（段落、加粗、列表）
