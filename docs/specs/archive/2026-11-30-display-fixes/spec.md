# Spec：节点 / 浮窗 / 设置的显示修正

来源：用户在真实窗口截图中指出的显示问题（2026-11-30）。
视觉契约仍以 `DESIGN.md` 的棋盘语言为准：黑白格语义、火焰只做强调、画布保持纯色。
本轮只做可验证的显示修正，不新增组件、不引入旧 FlareMo 氛围栈。

## 1. 复核结论（截图证据）

| 区域 | 问题 | 证据 |
| --- | --- | --- |
| 节点 | 文本节点底色发绿，脱离黑白格 + 火焰的调色 | 画布「物理的意义」文本节点；`--ember-node-text-tint` 仍是 emerald |
| 节点 | 每张卡片的「摘要 / 正文 / 播放 / 预览 / 只读」徽标全为火焰橙 + 橙点，强调色被装饰性滥用 | `canvas.module.css` `.docKickerBadge/.mediaKickerBadge` 用 `--ember-text-accent` |
| 节点 | 空白文档卡片正文为空时只显示「预览快照」，读起来像故障而非空状态 | 画布「未命名文章-2.md」 |
| 浮窗 | 阅读态右上角「已保存」徽标压住正文（覆盖一整行文字） | 阅读浮窗截图，`phaseChip` 定位在 `.body` 右上 |
| 设置 | 首页与详情页的分组标签前竖线全部用火焰色，重复装饰削弱主 CTA | 设置首页「外观 / 编辑器 / AI / 同步…」 |
| 设置 | 首页当前值徽标被 7.5rem 截断且没有 tooltip | 「主力：编程/写作/...」「01M83ZKV5JZM73...」 |
| 设置 | 「跟随系统」主题缩略卡是斜切纯色块，与浅色/深色的棋盘格不同构 | 外观页三张主题卡 |
| 设置 | 知识库入口显示 vaultId（ULID）而不是库名，和阅读浮窗面包屑的「全量万象_EMBER」不一致 | 设置首页「知识库与媒体库」徽标 |

## 2. 改动清单

### 2.1 节点显示

**`src/styles/tokens.css`**（`--ember-node-text-tint`，约 486 行）

- 将 emerald 色 `rgba(16,185,129,.05) / rgba(52,211,153,.08)` 改为中性暖调：
  `light-dark(rgba(28, 25, 22, 0.035), rgba(255, 253, 249, 0.03))`。
- 文本节点仍与文档/媒体节点有轻微层次差，但不再引入第三种色相。

**`src/app/canvas/canvas.module.css`**（`.docKickerBadge, .mediaKickerBadge`，约 333–345 行）

- `color: var(--ember-text-accent)` → `color: var(--ember-text-secondary)`。
- 伪元素圆点继续 `background: currentColor`，因此自动变中性灰。
- 保留边框与胶囊形状；选中/运行态仍由各自的火焰或 AI 色承担。

**`src/app/canvas/node-layer.ts`**（`renderDocParts` 的 hint 三元，约 795–803 行）

- 在 `preview.failed` 判断之后、`preview.truncated` 之前增加：
  `preview.text.trim().length === 0 ? EMPTY_SUMMARY_TEXT`。
- 结果：空白文档卡片显示「暂无简介」，不再单独出现「预览快照」。
- `EMPTY_SUMMARY_TEXT` 已在本文件导入，无需新增文案或依赖。

### 2.2 阅读浮窗

**`src/editor/EditorView.tsx`**（约 771 行 `phaseChip` 渲染条件）

- 条件从 `loadState === 'ready' && doc !== null && !chromeHidden`
  改为追加 `&& mode !== 'read'`。
- 理由：阅读态正文铺满窗口，保存徽标必然压字；阅读态也不存在正在发生的编辑保存。
- 编辑态 / 专注态维持现状，保存三态反馈不丢。

### 2.3 设置内容

**`src/features/settings/settings-shared.module.css`**（`.groupLabel::before`，约 15–23 行）

- `background: var(--settings-active-text)` → `var(--settings-text-muted)`；
  注释改为「中性短竖线，仅做分组识别，不使用火焰强调色」。

**`src/app/shell/SettingsShell.module.css`**（`.groupLabel::before`，约 156–164 行）

- 同上改为 `var(--settings-text-muted)`，与详情页保持一致。

**`src/app/shell/SettingsShell.tsx`**（首页徽标，约 196 行）

- `.rowBadge` 增加 `title={badges[entry.id]}`，完整值可悬停查看。

**`src/app/shell/SettingsShell.module.css`**（`.rowBadge`，约 222–234 行）

- `max-width: 7.5rem` → `9rem`，给模型名/库名多留约 2 个字符。

**`src/app/shell/SettingsShellHost.tsx`**

- `SettingsShellHostProps` 新增 `readonly vaultName: string | null;`。
- 徽标 `library` 改为 `vaultName === null ? '未连接' : vaultName`；
  `vaultId` 继续只用于知识库页面与库切换逻辑。

**`src/app/shell/AppShell.tsx`**（`SettingsShellHost` 调用处，约 948–956 行）

- 由 `vaultIdentity?.root` 取末段作为库名（与 `EditorWindow` 同口径）：
  `const vaultName = vaultIdentity?.root.split('/').filter((segment) => segment !== '').at(-1) ?? null;`
- 传入 `vaultName={vaultName}`。

**`src/features/settings/appearance-panel.module.css`**（主题缩略卡，约 92–127 行）

- `.themePreview` 增加 `position: relative; overflow: hidden;`。
- 删除 `[data-theme-preview='system']` 的纯色 `linear-gradient`；
  改为浅色棋盘底 + `::before` 深色棋盘半区：
  - `::before { content:''; position:absolute; inset:0; clip-path: polygon(100% 0, 100% 100%, 0 100%); }`
  - 深色半区使用与 `dark` 卡相同的 `repeating-conic-gradient` 与 `--ref-d-square-*`。
- `.themePreview > * { position: relative; z-index: 1; }`，保证橙色 bar 与两条灰线压在棋盘上。
- 三张卡现在都是「同一套迷你棋盘」，仅明暗与分割方式不同。

**`tests/features/settings/settings-display.test.ts`**

- 分组标签竖线的断言由 `--settings-active-text` 改为 `--settings-text-muted`（两处）。
- 其余断言不变。

## 3. 不做

- 不改画布节点尺寸、端口、选中环与落格回弹。
- 不改 AI 运行态的青/红状态色（属于状态语义，不是装饰）。
- 不改阅读器正文的目录行距（由 EPUB/文档源结构决定）。
- 不改设置壳的整体布局（右侧浮层形态维持现状）。
- 不新增设计令牌，除非为 mask 等非主题用途；本轮不引入 mask。

## 4. 验证

```bash
pnpm run typecheck
pnpm run lint
pnpm run gate
node scripts/audit-tokens.mjs --ci
pnpm test
pnpm run build
```

手动抽查（沿用现有 `pnpm tauri dev` 窗口截图）：

1. 画布：文本节点不再发绿；文档/媒体卡片徽标为中性灰；空白文档卡显示「暂无简介」。
2. 阅读浮窗：正文右上不再出现「已保存」遮挡；编辑态仍能看到保存三态。
3. 设置首页：分组竖线为中性灰；悬停值徽标能看到完整值；知识库显示库名而非 ULID。
4. 外观页：「跟随系统」缩略卡为斜切双棋盘，与浅色/深色同构；选中环不变。
5. 深色/浅色两套主题各抽查一次，火焰仍只出现在主操作、选中与端口等必要位置。

## 5. 风险

| 风险 | 处理 |
| --- | --- |
| 去掉徽标橙色后，卡片头部层次变弱 | 徽标保留边框与圆点形状，仅降色；kicker 大写与字距继续提供层次 |
| 空白文档显示「暂无简介」与卡片模式文案重复 | 属于同一语义，避免出现无意义的「预览快照」 |
| 阅读态隐藏保存徽标后用户无法确认保存状态 | 阅读态本身不产生编辑；返回编辑态立刻恢复三态反馈 |
| 主题缩略卡使用绝对定位伪元素 | 仅作用于 `system` 卡，`light/dark` 选择器不受影响；`overflow:hidden` 防越界 |
| 库名取 `identity.root` 末段 | 与 `EditorWindow` 面包屑完全同口径，避免第二套命名规则 |