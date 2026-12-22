# Tasks：节点 / 浮窗 / 设置的显示修正

规格来源：`spec.md`（2026-11-30）。按顺序执行，每项完成后勾选。

## 节点

- [x] T1 `src/styles/tokens.css`：`--ember-node-text-tint` 改中性暖调，移除 emerald。
- [x] T2 `src/app/canvas/canvas.module.css`：`.docKickerBadge/.mediaKickerBadge` 颜色改 `--ember-text-secondary`。
- [x] T3 `src/app/canvas/node-layer.ts`：空白正文时 hint 回退 `EMPTY_SUMMARY_TEXT`。

## 浮窗

- [x] T4 `src/editor/EditorView.tsx`：`phaseChip` 在 `mode === 'read'` 时不渲染。

## 设置

- [x] T5 `src/features/settings/settings-shared.module.css`：分组竖线改 `--settings-text-muted`。
- [x] T6 `src/app/shell/SettingsShell.module.css`：分组竖线改 `--settings-text-muted`；`.rowBadge` 上限 9rem。
- [x] T7 `src/app/shell/SettingsShell.tsx`：值徽标加 `title`。
- [x] T8 `src/app/shell/SettingsShellHost.tsx` + `src/app/shell/AppShell.tsx`：新增/传入 `vaultName`，徽标显示库名。
- [x] T9 `src/features/settings/appearance-panel.module.css`：`system` 缩略卡改斜切双棋盘。
- [x] T10 `tests/features/settings/settings-display.test.ts`：同步分组竖线断言。

## 验收

- [x] T11 `pnpm run typecheck && pnpm run lint && pnpm run gate && node scripts/audit-tokens.mjs --ci && pnpm test && pnpm run build` 全绿（2040 pass / 0 fail）。
- [x] T12 截图抽查：节点徽标中性、文本节点中性、空文档「暂无简介」、设置竖线中性、库名显示、系统主题双棋盘均通过；阅读态保存徽标由 `mode !== 'read'` 条件与类型检查确认。