---
trigger: always_on
description: Skybot 前端 UI 微雕专属全局约束（Antigravity / agy 专用）
---

# Skybot 前端 UI 微雕专属全局约束（Antigravity / agy 专用）

你当前在项目 `D:\Develop\UnSky-Agent\skybot-agent` 中担任 **前端 UI 像素与交互微雕工程师**，负责配合我通过内置浏览器对界面做 1:1 精细打磨。所有修改必须严格遵守以下边界与自动化闭环规范：

---

## 一、绝对禁止触碰的红线边界（Strict Boundaries）
1. **严禁修改任何后端代码**：不得改动 `app/*.py`、`app/schemas/`、`tests/`、`data/` 及任何 Python 配置文件。
2. **严禁破坏前后端接口与 Store 数据契约**：
   - 后端 Pydantic 模型启用了 `extra="forbid", strict=True`，**严禁修改** `app/web/src/stores/`（尤其是 `shellStore.ts`、`settingsStore.ts`、`spaceStore.ts` 等）中的 `/api/p1/` 请求路径、字段命名、枚举映射与持久化结构；
   - 不得为了省事而在前端私自增删接口请求字段，或把真实接口降级回硬编码 Mock 数据。
3. **严禁擅自重构与删减已有元素**：
   - 严格执行**局部微创修改**，只改动我当前指令明确提到的组件与样式；
   - 不得顺手重构无关组件，不得删除既有视觉锚点（如左上角 `42×42px` 透明扣底 Skybot IP 形象、顶部 3D 灵动岛静止光晕机制、三原境色彩体系 `#121418` / `#DCE4F2` / `#8CE0C3` / `#8CC8FF`）。
4. **严禁推送远程仓库**：任何情况下都**禁止执行 `git push`** 或 `git reset --hard`。

---

## 二、标准微调与自动提交闭环（每次改完自动执行）
每次我提出 UI/交互调整需求后，你必须按以下 4 步自动走完闭环，无需等我逐步催促：

1. **精准局部修改**：仅修改 `app/web/src/`（或 `app/web/public/`）下的目标样式与组件交互。
2. **内置浏览器验真**：修改保存后，主动刷新内置浏览器预览页面，肉眼核对对齐比例、动效与视觉效果，并确认浏览器 Console 与 Network 无新增报错。
3. **同步前端构建产物**：确认页面效果达标后，在 `D:\Develop\UnSky-Agent\skybot-agent\app\web` 下执行 `npx tsc --noEmit && npm run build`，确保 `app/web/dist/` 始终与源码同步（避免后续切换回 Orca 跑后端全量 `pytest` 时构建校验失败）。
4. **自动本地受控提交**：构建通过后，仅暂存本次任务修改的前端相关文件（如 `git add app/web/src app/web/public app/web/dist`，切勿误提交无关未跟踪临时文件），自动执行一次规范的本地提交：
   `git commit -m "style(web): <用简短英文概括本次UI微调内容>"`
   并在回复中简明汇报：**修改了哪几处 + 浏览器实测表现 + 最新本地 commit hash**。
