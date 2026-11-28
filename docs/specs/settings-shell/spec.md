# 设置壳（Settings Shell）实施规格

状态：待审核
依据：[ui-cinematic-ember.md](../../ui-cinematic-ember.md) §8.6、§8.8
前置已完成：材质与动态背景、菜单系统、节点字段行

---

## 1. 目标与非目标

### 目标

1. 用**一个居中浮窗**承载全部设置与维护入口，左侧分区、右侧内容。
2. 顶栏齿轮直接打开设置壳，删除现有顶栏下拉设置菜单。
3. 设置壳是**阅读态**：暖纸表面 + 深色文字，不随应用深浅主题变化。
4. 现有 15 个设置入口全部收进壳内；新增「编辑器」入口（从外观面板拆出）。
5. 不再存在 Library / Translate / Appearance 等独立设置模态面板。
6. AI 对话浮窗只保留对话，设置迁入设置壳的 AI 分区。

### 非目标

- 不改任何设置的持久化格式与 IPC 契约。
- 不改画布、节点、菜单、命令面板。
- 不改 AI 对话本身的交互与流式逻辑。
- 不新增设置项（只重组与迁移）。
- 暂不做 §8.1 的禁用原因 tooltip（后续单独处理）。

---

## 2. 已确认决策

| 决策 | 结论 |
| --- | --- |
| 容器形态 | 居中浮窗（非右侧抽屉） |
| 入口范围 | 全量收进壳，删除顶栏下拉菜单 |
| 表面 | 固定暖纸，不跟随主题；仅内容区的画布预览类区域可保留深色 |
| 打开方式 | 顶栏齿轮开/关；Esc、遮罩、右上角 × 关闭；焦点回到齿轮 |

---

## 3. 信息架构

左侧分区固定顺序；DEV 分区仅在开发构建显示。

| 分区 | 入口 id | 标题 | 类型 |
| --- | --- | --- | --- |
| 外观 | `appearance` | 外观 | 页面（主题三选） |
| 编辑器 | `editor` | 编辑器 | 页面（行号、正文字号） |
| AI | `ai` | AI 设置 | 页面（Provider / Key / 模型） |
| AI | `translate` | 翻译设置 | 页面（翻译方式、目标语言） |
| 同步 | `library` | 知识库与媒体库 | 页面（库列表 + 媒体库） |
| 同步 | `backup` | 备份与恢复 | 页面 |
| 快捷键 | `shortcuts` | 快捷键 | 页面 |
| 关于 | `updater` | 检查更新 | 页面（版本 + 自动检查） |
| 工具与维护 | `tools` | 效率工具 | 页面（番茄钟、白噪音、回顾） |
| 工具与维护 | `import` | 导入文档 | 动作（打开导入对话框并关闭壳） |
| 工具与维护 | `inbox` | 收集箱 | 页面 |
| 工具与维护 | `replace` | 搜索替换 | 页面 |
| 工具与维护 | `health` | 健康检查 | 页面 |
| 工具与维护 | `history` | 历史版本 | 页面 |
| 开发（DEV） | `recovery-demo` | 恢复检测演示 | 页面 |
| 开发（DEV） | `dev-render-fault` | 触发窗口渲染异常 | 动作 |

禁用规则沿用现状（`writable` / `vault` / `doc` / `dev`）：禁用项保留 40% 透明度且不可点击。

---

## 4. 架构

```
AppShell
└── SettingsShellHost        负责数据/effects 注入与页面分发
    ├── SettingsShell        纯展示：遮罩、浮窗、左分区、内容头、内容槽
    └── 当前页面 Body        每个入口一个 Body 组件，无自身 host/遮罩/标题
```

要点：

- `SettingsShell` 只接收导航模型、当前入口和 children，不依赖业务。
- `SettingsShellHost` 是唯一把 app 层数据接到设置页面的地方，避免 AppShell 继续膨胀。
- 所有 Body 组件不再自带 `position: fixed` 宿主、遮罩、标题栏与关闭按钮；关闭统一由壳负责。
- 动作型入口由 `SettingsShellHost` 执行，不渲染页面。

---

## 5. 文件改动清单

### 5.1 新增

| 文件 | 内容 |
| --- | --- |
| `src/app/shell/SettingsShell.tsx` | 纯展示壳：遮罩、窗口、左分区、内容头、内容槽、Esc/遮罩关闭、焦点进入 |
| `src/app/shell/SettingsShell.module.css` | 暖纸窗口、左分区、内容区样式（只引用 `--settings-*` 与现有 token） |
| `src/app/shell/SettingsShellHost.tsx` | 导航模型构建、当前入口状态、页面分发、动作执行 |
| `src/app/shell/settings-nav.ts` | `SettingsSectionId` / `SettingsPageId` / 导航模型构建与禁用计算 |
| `src/features/settings/EditorSettingsBody.tsx` | 从 `AppearancePanel` 拆出的行号与正文字号设置 |
| `src/features/settings/editor-settings.module.css` | 编辑器页样式 |
| `src/features/ai/AiSettingsBody.tsx` | 从 `AiPanel` 拆出的 Provider/Key/模型设置 |
| `src/features/ai/ai-settings-body.module.css` | AI 设置页样式（暖纸） |

### 5.2 修改

| 文件 | 改动 |
| --- | --- |
| `src/styles/tokens.css` | `:root` 新增 `--settings-*` 暖纸令牌（见 §6） |
| `src/app/shell/settings-registry.ts` | 改为新分区；每项使用 `page` 或 `action`，删除 `panel` / `special` |
| `src/app/shell/AppShell.tsx` | 删除 `SettingsMenu`、`handleSettingsSelect`、`settingsSections`、13 个面板条件渲染；改为 `<SettingsShellHost … />`；保留 `AiPanelHost` 但只用于对话；`translate`/`inbox` 的打开改走设置壳入口 |
| `src/app/shell/shell-panels.ts` | 精简为 `settings` / `ai` / `docNewInput` 三个开关；删除 `aiTab` 与其余设置面板 id |
| `src/features/settings/AppearancePanel.tsx` | 改为 `AppearanceSettingsBody`：仅保留主题三选，无 host/遮罩/标题/关闭 |
| `src/features/settings/appearance-panel.module.css` | 保留分段控件样式，删除 host/backdrop/panel/header/close |
| `src/features/translate/TranslateSettingsPanel.tsx` | 改为 `TranslateSettingsBody`：保存后不关闭壳，改为内联“已保存”提示 |
| `src/features/translate/translate-settings.module.css` | 删除 host/backdrop/panel/header/footer 外壳 |
| `src/app/panels/LibrarySettingsPanel.tsx` | 改为 `LibrarySettingsBody`：保留知识库/媒体库两个页签 |
| `src/app/panels/library-settings-panel.module.css` | 删除外框，保留 tabs/列表/表单 |
| `src/features/backup/BackupPanel.tsx` | 改为 `BackupSettingsBody` |
| `src/features/updater/UpdatePanel.tsx` | 改为 `AboutSettingsBody`（检查更新 + 版本） |
| `src/features/settings/ShortcutSettings.tsx` | 改为 `ShortcutSettingsBody`；保存成功不关闭壳 |
| `src/features/tools/ToolsPanel.tsx` | 改为 `ToolsSettingsBody` |
| `src/app/panels/InboxPanelHost.tsx` | 改为 `InboxSettingsBody`，直接渲染 `InboxPanel` 内容 |
| `src/features/collect/InboxPanel.tsx` | 去掉自身外框（如与 Host 重复） |
| `src/features/replace/ReplacePanel.tsx` | 改为 `ReplaceSettingsBody` |
| `src/features/health/HealthPanel.tsx` | 改为 `HealthSettingsBody` |
| `src/features/history/HistoryPanel.tsx` | 改为 `HistorySettingsBody` |
| `src/windows/RecoveryDemoPanel.tsx` | 改为 `RecoveryDemoBody`（DEV） |
| `src/features/ai/AiPanel.tsx` | 删除设置折叠区与设置状态；只保留对话；`initialTab` 移除 |

### 5.3 删除

| 文件 | 原因 |
| --- | --- |
| `src/features/settings/SettingsMenu.tsx` | 被设置壳取代 |
| `src/features/settings/settings-menu.module.css` | 同上 |
| `src/features/settings/settings-menu-model.ts` | 被 `settings-nav.ts` 取代 |
| `src/app/shell/settings-actions.ts` | 入口改为壳内直接分发 |
| `tests/app/shell/settings-actions.test.ts` | 对应源码删除 |
| `tests/features/settings/settings-sections.test.ts` | 由 `tests/app/shell/settings-nav.test.ts` 取代 |

---

## 6. 视觉与令牌

在 `src/styles/tokens.css` 顶层 `:root` 新增（固定值，不随主题）：

```css
--settings-paper: #f6f2ea;
--settings-paper-raised: #fffdf8;
--settings-paper-sunken: #ece6dc;
--settings-text: #2a2320;
--settings-text-secondary: #6a5c52;
--settings-text-muted: #8d7f73;
--settings-border: rgba(42, 35, 32, 0.12);
--settings-border-strong: rgba(42, 35, 32, 0.2);
--settings-hover: rgba(42, 35, 32, 0.055);
--settings-active: rgba(164, 60, 29, 0.1);
--settings-active-text: #a43c1d;
--settings-shadow: 0 26px 70px rgba(0, 0, 0, 0.35);
```

壳尺寸与结构：

- 遮罩：`var(--ember-overlay-scrim)`，覆盖画布。
- 窗口：`width: min(920px, calc(100vw - 96px)); height: min(640px, calc(100vh - 96px));`
- 圆角 16、1px `--settings-border`、`--settings-shadow`、无 `backdrop-filter`。
- 左分区 200px，`--settings-paper-sunken`，右侧 1px 分隔。
- 分区标题 11px / 600 / `--settings-text-muted`。
- 导航项 30px 高、圆角 8、12.5px；悬停 `--settings-hover`；激活 `--settings-active` + `--settings-active-text`。
- 内容头：标题 15px / 600，描述 12px `--settings-text-secondary`，下边距 16。
- 内容体：`overflow-y: auto`，内边距 20/24/24。
- 禁用导航项：`opacity: .4`，`cursor: not-allowed`。

暖纸容器内需要覆盖深色 token，供迁移过来的表单控件使用：

```css
.contentBody {
  --ember-text-primary: var(--settings-text);
  --ember-text-secondary: var(--settings-text-secondary);
  --ember-text-muted: var(--settings-text-muted);
  --ember-border: var(--settings-border);
  --ember-border-subtle: var(--settings-border);
  --ember-border-strong: var(--settings-border-strong);
  --ember-border-input: var(--settings-border);
  --ember-bg-surface: var(--settings-paper-raised);
  --ember-bg-elevated: var(--settings-paper-raised);
  --ember-bg-input: var(--settings-paper-sunken);
  --ember-bg-hover: var(--settings-hover);
  --ember-control-bg: transparent;
  --ember-control-inset: none;
  --ember-panel-shadow: none;
  --ember-float-bg: transparent;
}
```

内容区允许保留深色的只有“预览画布”类区域（本轮没有新增预览区，因此不涉及）。

---

## 7. 行为与边界

1. 顶栏齿轮：`toggle settings`。打开时焦点进入当前激活的导航项；关闭时 AppShell 现有逻辑把焦点还给齿轮。
2. Esc：关闭设置壳。在快捷键录制态（`请按新快捷键…`）按 Esc 只取消录制，不关闭壳。
3. 点击遮罩关闭；点击窗口内部不关闭。
4. 左分区点击：切换页面；动作型入口执行动作后关闭壳。
5. 页面切换不卸载壳，只替换内容 Body。
6. 依赖库/文档的入口禁用时不可点击，保持 40% 透明。
7. `翻译设置` 保存后留在壳内并显示“已保存”，不关闭。
8. `快捷键` 保存成功后留在壳内；冲突时显示错误。
9. `导入文档`：关闭壳并打开现有 `ImportDialog`。
10. `触发窗口渲染异常`：关闭壳，沿用现有 `armRenderFault` + `pushNotice` 行为。
11. AI 对话按钮仍打开右下 AI 浮窗；浮窗内不再有设置折叠区。
12. 所有页面的数据拉取与副作用在 Body 挂载时执行；切走即卸载（保持现有面板行为）。

---

## 8. 测试与验证

### 自动化

```bash
pnpm run typecheck
pnpm run lint
pnpm run gate
pnpm run test
pnpm run build
```

### 测试更新

- 新增 `tests/app/shell/settings-nav.test.ts`：
  - 分区顺序为 `appearance, editor, ai, sync, shortcuts, about, tools`（DEV 追加 `dev`）。
  - 非 DEV 过滤 `recovery-demo` / `dev-render-fault`。
  - `appearance` 与 `editor` 拆分后的条目存在且顺序正确。
  - 禁用规则：无库禁用 `import/inbox/replace/health`，无文档禁用 `history`，只读禁用 `import/replace`。
- 更新 `tests/app/shell/shell-panels.test.ts`：状态精简为 `settings` / `ai` / `docNewInput`。
- 如有测试直接引用 `SettingsMenu`、`settings-menu-model`、`settings-actions` 或被重命名的面板组件，一并更新。
- `tests/architecture/source-shape.test.ts` 必须继续通过（AppShell 目标 1000 行）。

### 手动验收

1. 点顶栏齿轮 → 居中暖纸窗口出现，左分区完整。
2. 依次点击每个分区，确认页面标题、内容、禁用态正确。
3. Esc、遮罩、× 都能关闭；关闭后焦点回到齿轮。
4. 深色主题下设置壳仍是暖纸深字；浅色主题下同样。
5. AI 对话浮窗内无设置区；AI 设置只在设置壳内。
6. 翻译保存、快捷键保存不关闭壳并能看到成功反馈。
7. 导入文档会关闭壳并弹出导入对话框。
8. 1440×900 与 1280×800 下窗口不溢出、左分区可滚动。

---

## 9. 风险与回退

| 风险 | 处理 |
| --- | --- |
| AI 设置从 `AiPanel` 拆出影响对话 | 先独立完成任务 5；拆分后 `AiPanel` 只读 store 配置，不改对话逻辑 |
| AppShell 行数超限 | 页面分发全部放进 `SettingsShellHost`，AppShell 只保留壳的挂载 |
| 面板去壳后样式丢失 | 每个 Body 保留自己的滚动容器与内边距；逐页手动验收 |
| 暖纸 token 覆盖影响表单控件 | 覆盖只作用在 `.contentBody` 内，不污染全局 |
| 删除下拉菜单导致入口丢失 | 16 个入口全部在左分区；动作型入口保留原行为 |

回退方式：本改动集中在设置相关文件；按 §5.2 清单逐文件 `git checkout` 即可恢复，不触及画布与菜单改动。
