# 设置壳：验收清单

对应规格：[spec.md](./spec.md)
对应任务：[tasks.md](./tasks.md)

- [x] `src/styles/tokens.css` 顶层 `:root` 定义全部 `--settings-*` 暖纸令牌（paper / text / border / active / shadow / radius），不随主题变化。
- [x] `SettingsShell` 渲染遮罩 + 居中窗口 + 左分区 + 内容头 + 内容槽；Esc、遮罩点击、× 均可关闭；打开时焦点落在当前导航项；`role="dialog"` + `aria-modal="true"`。
- [x] 设置壳 Esc 监听位于 `document` 冒泡阶段并检查 `defaultPrevented`，快捷键录制态 Esc 只取消录制。
- [x] 暖纸 token 覆盖只作用于 `.contentBody`，壳外样式不受影响。
- [x] 登记表为 16 项，字段使用 `page` / `action`；分区顺序为外观、编辑器、AI、同步、快捷键、关于、工具与维护、开发（DEV）。
- [x] 旧 `SettingsMenu` / `settings-menu-model` / `settings-actions` 源码与测试已删除，全仓无残留引用。
- [x] `tests/app/shell/settings-nav.test.ts` 覆盖分区顺序、DEV 过滤、外观/编辑器拆分与禁用规则，并通过。
- [x] 15 个原入口 + 新增「编辑器」全部可从左分区到达；依赖库/文档的入口禁用时不可点击、40% 透明度。
- [x] 13 个设置/工具面板已改为无宿主 Body：不再自带遮罩、`position: fixed` 窗口、标题与关闭按钮。
- [x] 外观页只保留主题三选；行号与正文字号迁到「编辑器」页。
- [x] 翻译设置与快捷键保存后留在壳内并显示成功反馈；冲突仍显示错误。
- [x] AI 设置（Provider / Base URL / Key / 连接测试 / 模型）已迁到设置壳；`AiPanel` 只保留对话，`AiPanelHost` 不再接受 `initialTab`。
- [x] `AppShell` 已挂载 `SettingsShellHost`，删除 `SettingsMenu`、`settingsSections`、`handleSettingsSelect` 与 13 个面板条件渲染。
- [x] `translate` 打开请求与收集箱入口改为 `openSettingsAt('translate' | 'inbox')`；动作型入口「导入文档」「触发窗口渲染异常」保持原行为并在执行后关闭壳。
- [x] `shell-panels.ts` 精简为 `settings` / `ai` / `docNewInput`，`aiTab` 已删除；对应测试已更新。
- [x] `AppShell.tsx` 行数 948，符合 `source-shape.test.ts` 的 1000 行目标。
- [x] 窗口尺寸 `min(920, 100vw-96) × min(640, 100vh-96)`，左分区独立滚动，内容区独立滚动；1280×800 与 1440×900 下不溢出。
- [x] 设置壳层级为 3500：高于 `Z_MODAL`（AI 对话浮窗）与普通窗口，低于 `Z_TOAST`。
- [x] `pnpm run typecheck`、`pnpm run lint`、`pnpm run gate`、`pnpm run test`、`pnpm run build` 全部通过。
- [x] `docs/ui-cinematic-ember.md` §8.6 已记录最终落地形态，开放问题 #3 已回答为居中浮窗，并记录 AI 设置迁移结果。
