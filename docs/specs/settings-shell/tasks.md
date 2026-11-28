# 设置壳：实施任务

对应规格：[spec.md](./spec.md)
状态图例：pending / in_progress / done

---

## 任务 1：暖纸令牌与壳骨架

- 状态：done
- 文件：
  - `src/styles/tokens.css`
  - `src/app/shell/SettingsShell.tsx`（新增）
  - `src/app/shell/SettingsShell.module.css`（新增）
  - `src/app/shell/settings-nav.ts`（新增）
- 内容：
  1. 在 `:root` 新增 §6 的 `--settings-*` 令牌。
  2. 新建 `settings-nav.ts`：定义 `SettingsSectionId`、`SettingsPageId`、`SettingsNavEntry`、`SettingsNavSection`、`buildSettingsNav`、`findSettingsNavEntry`；禁用规则沿用 `writable/vault/doc/dev`。
  3. 新建 `SettingsShell`：遮罩 + 居中窗口 + 左分区 + 内容头 + 内容槽；Esc/遮罩/× 关闭；打开时聚焦激活导航项；`role="dialog"`、`aria-modal="true"`。
- 验收：
  - 壳可独立渲染，左分区顺序与规格一致。
  - 暖纸样式在深浅主题下一致。
  - `pnpm run typecheck`、`pnpm run gate` 通过。

## 任务 2：登记表与导航模型迁移

- 状态：done
- 文件：
  - `src/app/shell/settings-registry.ts`
  - `src/features/settings/settings-menu-model.ts`（删除）
  - `src/app/shell/settings-actions.ts`（删除）
  - `tests/features/settings/settings-sections.test.ts`（删除）
  - `tests/app/shell/settings-actions.test.ts`（删除）
  - `tests/app/shell/settings-nav.test.ts`（新增）
- 内容：
  1. 登记表改为 §3 的 16 项；字段改为 `page?` / `action?`，删除 `panel` / `special`。
  2. 删除旧菜单模型与动作映射。
  3. 新增 nav 测试，覆盖顺序、DEV 过滤、拆分后的 `appearance/editor`、禁用规则。
- 验收：
  - `pnpm run test` 中 nav 测试通过。
  - 全仓无残留 `settings-menu-model` / `settings-actions` 引用。

## 任务 3：单纯设置页去壳

- 状态：done
- 文件：
  - `src/features/settings/AppearancePanel.tsx` → `AppearanceSettingsBody`
  - `src/features/settings/appearance-panel.module.css`
  - `src/features/settings/EditorSettingsBody.tsx`（新增）
  - `src/features/settings/editor-settings.module.css`（新增）
  - `src/features/updater/UpdatePanel.tsx` → `AboutSettingsBody`
  - `src/features/settings/ShortcutSettings.tsx` → `ShortcutSettingsBody`
- 内容：
  1. 外观页只保留主题三选。
  2. 编辑器页接管行号显隐与正文字号。
  3. 关于页保留版本、自动检查、检查/安装流程。
  4. 快捷键页保留搜索、录制、冲突校验、保存；保存成功不再关闭（由壳负责关闭）。
  5. 删除各文件中的 host/backdrop/panel/header/close 与 Esc 监听（快捷键录制态 Esc 保留）。
- 验收：
  - 三个页面在壳内可完整操作。
  - 快捷键录制态 Esc 只取消录制。
  - `pnpm run typecheck`、`pnpm run lint` 通过。

## 任务 4：同步与工具页去壳

- 状态：done
- 文件：
  - `src/app/panels/LibrarySettingsPanel.tsx` → `LibrarySettingsBody`
  - `src/app/panels/library-settings-panel.module.css`
  - `src/features/backup/BackupPanel.tsx` → `BackupSettingsBody`
  - `src/features/tools/ToolsPanel.tsx` → `ToolsSettingsBody`
  - `src/app/panels/InboxPanelHost.tsx` → `InboxSettingsBody`
  - `src/features/collect/InboxPanel.tsx`
  - `src/features/replace/ReplacePanel.tsx` → `ReplaceSettingsBody`
  - `src/features/health/HealthPanel.tsx` → `HealthSettingsBody`
  - `src/features/history/HistoryPanel.tsx` → `HistorySettingsBody`
  - `src/windows/RecoveryDemoPanel.tsx` → `RecoveryDemoBody`
- 内容：
  1. 保留各页内部结构（库页签、备份列表、工具分区、替换表单、健康列表、历史列表）。
  2. 删除宿主/遮罩/标题/关闭按钮；保留滚动容器与内边距。
  3. 依赖 `path/docId/effects/items` 的 props 原样保留。
- 验收：
  - 每个工具/维护页在壳内可用，空态与错误态正常。
  - 禁用入口不可点击。
  - `pnpm run test` 相关测试通过。

## 任务 5：AI 设置迁出

- 状态：done
- 文件：
  - `src/features/ai/AiPanel.tsx`
  - `src/features/ai/AiSettingsBody.tsx`（新增，复用 `ai-panel.module.css`）
  - `src/features/ai/ai-panel.module.css`
- 内容：
  1. 把 Provider 预设、Base URL、Key 保存/删除、测试连接、模型列表、Key 状态迁到 `AiSettingsBody`。
  2. `AiSettingsBody` 继续写 `useAiChatStore` 的 config；Key 不进入 store。
  3. `AiPanel` 删除设置折叠区、设置状态与 `initialTab`，只保留对话。
  4. `AiPanelHost` 固定以对话模式挂载。
- 验收：
  - AI 对话功能不回归（发送、流式、停止）。
  - 设置壳 AI 页可保存 Key、测试连接、刷新模型。
  - `pnpm run test` 中 AI 相关测试通过。

## 任务 6：AppShell 接线与旧入口清理

- 状态：done
- 文件：
  - `src/app/shell/AppShell.tsx`
  - `src/app/shell/SettingsShellHost.tsx`（新增）
  - `src/app/shell/shell-panels.ts`
  - `tests/app/shell/shell-panels.test.ts`
- 内容：
  1. 新建 `SettingsShellHost`，接收数据/effects，构建 nav，维护当前入口，分发页面与动作。
  2. AppShell 删除 `SettingsMenu`、`settingsSections`、`handleSettingsSelect` 与 13 个面板条件渲染，改为挂载 `SettingsShellHost`。
  3. `settingsEntry` 提升为 AppShell 本地 state；`translate` / `inbox` 的打开改为 `openSettingsAt('translate' | 'inbox')`。
  4. `shell-panels.ts` 精简为 `settings` / `ai` / `docNewInput`；删除 `aiTab`。
  5. 保留 `AiPanelHost` 仅用于对话。
- 验收：
  - 顶栏齿轮开/关正常，焦点回归。
  - 所有 16 个入口可到达；动作型入口行为与原实现一致。
  - `pnpm run typecheck`、`pnpm run lint`、`pnpm run gate`、`pnpm run test`、`pnpm run build` 全部通过。
  - `source-shape.test.ts` 中 AppShell ≤ 1000 行。

## 任务 7：视觉与响应式收尾

- 状态：done
- 文件：
  - `SettingsShell.module.css` 与各 Body CSS
- 内容：
  1. 核对导航项高度、字号、分区标题、内容头间距与规格一致。
  2. 1440×900、1280×800 下窗口不溢出；左分区独立滚动。
  3. 暖纸 token 覆盖只作用于内容区，不影响壳外。
  4. 禁用态 40% 透明度；危险操作保持现有红色语义。
- 验收：
  - 手动按 spec §8 的 8 条验收逐项通过。

## 任务 8：文档回填

- 状态：done
- 文件：
  - `docs/ui-cinematic-ember.md`
- 内容：
  1. 在 §8.6 记录最终落地形态（居中浮窗、暖纸、左分区）。
  2. 回答原开放问题 #3：设置落到居中浮窗。
  3. 记录 AI 设置迁移结果。
- 验收：
  - 文档与实现一致，无残留“浮窗或右侧抽屉”的开放表述。
