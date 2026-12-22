# Spec：第 4 波前半部分（视觉纯粹性、安全防御、垃圾清理）

来源：Ember2 全量技术体检报告 §4.0 / §4.1 / §4.2 / §4.3 / §4.5 / §4.7 与 §6.6。
本轮只做报告中列出的项目，不扩大范围；不提交，完成后打 macOS 新包供实机验收。

## 1. 目标与验收信号

| 目标 | 可观察验收 |
| --- | --- |
| 火焰只做强调，不做装饰 | 报告的 9 处装饰性火焰全部改为中性色；看板折线/雷达/热力图不再出现橙色 |
| 间距与层级可维护 | `--space-2xs` 补齐；`--z-*` 语义阶梯落地；新增两道 gate 并接入 `pnpm gate` |
| 安全纵深 | HTML 附件 CSP 增加 `frame-ancestors 'none'`、`worker-src 'none'`；EPUB 拦截 `data:text/html` 与 `data:image/svg+xml` |
| 定时器不泄漏 | `node-layer.dispose()` 清理 settle 定时器与 overflow rAF，并有行为测试 |
| 安全渲染有 lint 约束 | `dangerouslySetInnerHTML` 默认报错，仅 KaTeX 渲染点单文件豁免 |

## 2. 改动清单

### 2.1 4.3 火焰去装饰化（M9）

令牌（`src/styles/tokens.css`，语义层，紧邻 `--ember-flame-*` 区块新增）：

```css
/* 图表数据系列：不借用品牌火焰，冷色有序阶，图表只消费这组令牌。 */
--ember-chart-series-1: light-dark(#2563eb, #60a5fa);
--ember-chart-series-2: light-dark(#0d9488, #2dd4bf);
--ember-chart-series-3: light-dark(#7c3aed, #a78bfa);
--ember-chart-series-4: light-dark(#64748b, #94a3b8);
/* 热力图：单色中性阶，只表达强度，不表达品牌。 */
--ember-heat-1: light-dark(rgba(52, 48, 43, 0.1), rgba(229, 225, 218, 0.12));
--ember-heat-2: light-dark(rgba(52, 48, 43, 0.22), rgba(229, 225, 218, 0.26));
--ember-heat-3: light-dark(rgba(52, 48, 43, 0.38), rgba(229, 225, 218, 0.44));
--ember-heat-4: light-dark(rgba(52, 48, 43, 0.56), rgba(229, 225, 218, 0.62));
```

9 处替换：

| # | 文件 | 选择器 | 现值 | 改为 |
| --- | --- | --- | --- | --- |
| 1 | `src/app/canvas/canvas.module.css` | `.docText li::marker` | `color: var(--ember-primary)` | `var(--ember-text-secondary)` |
| 2 | `src/app/canvas/canvas.module.css` | `.docText blockquote` | `border-left: 2px solid var(--ember-primary)` | `var(--ember-border-strong)` |
| 3 | `src/editor/EditorView.module.css` | `.ember-live-list-bullet` / `.ember-live-ordered-list-mark` | `color: var(--ember-primary)` | `var(--ember-text-secondary)` |
| 4 | `src/editor/EditorView.module.css` | `.ember-live-quote` | `border-left: 2px solid var(--ember-primary)` | `var(--ember-border-strong)` |
| 5 | `src/editor/MarkdownPreview.module.css` | `.blockquote` | `border-left: 2px solid var(--ember-primary)` | `var(--ember-border-strong)` |
| 6 | `src/features/board/BoardView.module.css` | `.chartArea` / `.chartLine` | `fill/stroke: var(--ember-primary)` | `--ember-chart-series-1` |
| 7 | `src/features/board/BoardView.module.css` | `.radarArea` | `fill/stroke: var(--ember-primary)` | `--ember-chart-series-1` |
| 8 | `src/features/board/BoardView.module.css` | `.heatCellLevel1..4` | `color-mix(... var(--ember-primary))` | `--ember-heat-1..4` |
| 9 | `src/features/board/BoardView.module.css` | `.suggestion strong` | `color: var(--ember-primary)` | `var(--ember-text-primary)`（保留 600 字重） |
| 10 | `src/app/canvas/CanvasPromptPreviewDialog.module.css` | `.badge[data-source='global']` | `color: var(--ember-primary)` | `var(--ember-text-secondary)` |

（表中 9 个文件位置，EditorView 的两处合并为一行。）

### 2.2 4.1 间距补档与 gate（M8）

- `src/styles/tokens.css` 间距阶梯新增 `--space-2xs: 2px;`，保持 2/4/8/12/16/24/32/48。
- 只替换本轮触碰文件中的裸值（其余存量进 baseline，避免大面积视觉漂移）：
  - `canvas.module.css`：`5px`→`var(--space-xs)`（列表下边距）、`6px`→`var(--space-sm)`（引用下边距/上边距）、`padding-left: 8px`→`var(--space-sm)`、`4px`→`var(--space-xs)`。
  - `CanvasPromptPreviewDialog.module.css`：`.badge` 的 `padding: 1px 6px`→`1px var(--space-sm)`。
  - `MarkdownPreview.module.css` / `EditorView.module.css`：沿用已有 `--space-*`，无新增裸值。
- 新增 `scripts/gates/spacing.mjs`：
  - 扫描 `src/**/*.module.css` 的 `margin|padding|gap|row-gap|column-gap` 声明；
  - 允许 `0`、`1px`、`auto`、百分比、`var(--space-*)`、含 `var()` 的 `calc()`；
  - 其余裸 px 进 `scripts/gates/spacing-baseline.json`；`--update` 重建 baseline，默认只对“新增违规”报错。
- `scripts/gates/all.mjs` 追加 `spacing.mjs`。

### 2.3 4.2 z-index 归令牌 + gate（M8）

`src/styles/tokens.css` 新增语义阶梯（保持现有实际层序不变）：

```css
--z-base: 0;
--z-raised: 1;
--z-raised-2: 2;
--z-canvas-highlight: 5;
--z-canvas-pulse: 6;
--z-inline: 10;
--z-sticky: 20;
--z-sticky-raised: 21;
--z-canvas-hud: 30;
--z-panel: 40;
--z-popover: 45;
--z-menu: 50;
--z-submenu: 51;
--z-chrome: 60;
--z-chrome-raised: 70;
--z-hovercard: 72;
--z-tooltip: 80;
--z-window: 1000;
--z-sidebar-overlay: 1500;
--z-drag: 2000;
--z-spatial: 2500;
--z-modal: 3000;
--z-modal-raised: 3001;
--z-settings: 3500;
--z-splash: 9000;
--z-theme-sweep: 9500;
--z-toast: 10000;
```

把扫描到的 45 处裸 `z-index` 按“数值不变、语义命名”一一替换（1→`--z-raised`、2→`--z-raised-2`、5→`--z-canvas-highlight`、6→`--z-canvas-pulse`、10→`--z-inline`、20→`--z-sticky`、21→`--z-sticky-raised`、30→`--z-canvas-hud`、40→`--z-panel`、45→`--z-popover`、50→`--z-menu`、51→`--z-submenu`、60→`--z-chrome`、70→`--z-chrome-raised`、72→`--z-hovercard`、80→`--z-tooltip`、3000→`--z-modal`、3001→`--z-modal-raised`、3500→`--z-settings`、10000→`--z-toast`）。

涉及文件：`CanvasView`、`canvas`、`appearance-panel`、`SettingsShell`、`BoardView`、`TreeRow`、`knowledge-library`、`media-library`、`library-popover`、`Topbar`、`CanvasPromptPreviewDialog`、`reader`、`ai-panel`、`AppShell`、`EditorSearchPanel`、`EditorView`、`MarkdownPreview`、`WindowFrame`、`DocSubmenu`、`palette`、`inbox`、`ArticleOutline`、`PromptEditorWindow` 的 `.module.css`。

新增 `scripts/gates/z-index.mjs`：`z-index` 只允许 `var(--z-*)`、`0`、`auto`；接入 `scripts/gates/all.mjs`。

字号地板：`BoardView.module.css` 热力图星期标签 `font-size: 9px`→`var(--text-2xs)`（11px），行高 10px→12px、网格行高同步 12px；`CanvasView.module.css` 预检序号 `font-size: 10px`→`var(--text-2xs)`（11px）。

### 2.4 4.5 CSP 补齐

`src-tauri/src/vault/protocol.rs` 的 HTML 附件 CSP 改为：

```rust
"sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src media: data:; frame-ancestors 'none'; worker-src 'none'"
```

并扩展 `src-tauri/src/vault/protocol.rs` 内既有 CSP 测试，断言包含 `frame-ancestors 'none'` 与 `worker-src 'none'`。

### 2.5 4.5 EPUB `data:` 拦截

`src/core/reading/epub-sanitize.ts` 的 `isScriptHref` 增加：

```ts
if (lower.startsWith('data:text/html') || lower.startsWith('data:image/svg+xml')) return true;
```

`tests/core/reading/epub-sanitize.test.ts` 补两条：
1. `<a href="data:text/html,<script>alert(1)</script>">` → `href` 被移除；
2. `<a href="data:image/svg+xml,<svg onload=...>">` → `href` 被移除；
3. `<a href="data:image/png;base64,AAA">` → `href` 保留（对照组）。

### 2.6 4.7 htmlToMarkdown 处置（与报告前提冲突，需确认）

体检报告称“生产 0 调用”，实际生产仍有两处引用：
- `src/app/canvas/use-canvas-ai-runs.ts` 导入 `htmlToArticle`；
- `src/app/canvas/fetch-node-run.ts` 导入类型 `HtmlArticle`。

因此**直接删除会破坏构建**。D2 的“删除”分支前提不成立，本 spec 按“文件已接线、继续保留”处理：不删除 `src/core/html-to-markdown.ts` 与 `tests/core/html-to-markdown.test.ts`。若负责人仍要删除，需要先提供 `htmlToArticle` 的替代实现，属于新增功能，不在本轮范围。

### 2.7 4.0 低风险清理

- `src/app/canvas/node-layer.ts`：
  - 新增 `const settleTimers = new Set<ReturnType<typeof setTimeout>>()`；
  - `settleNodes` 改用全局 `setTimeout`（不再依赖 `window`），把 timer 放入集合，回调内 `settleTimers.delete(timer)`；
  - `dispose()` 中逐个 `clearTimeout` 并清空集合；`overflowRaf !== null` 时 `cancelAnimationFrame` 并置空；清空 `overflowChecks`。
- `tests/app/canvas/doc-node-view.test.ts` 新增 `dispose 清理待触发的 settle 定时器` 用例：`settleNodes` 后立即 `dispose()`，等待 >260ms，断言节点 `dataset.settle` 仍为 `'true'`（证明定时器已取消）。
- `eslint.config.mjs`：
  - 在 `typedFiles` 规则中新增 `no-restricted-syntax`，禁止 `JSXAttribute[name.name='dangerouslySetInnerHTML']`；
  - 对唯一可信渲染点 `src/editor/MarkdownPreview.tsx`（KaTeX 输出）用文件级 `rules.no-restricted-syntax: 'off'` 豁免，并写中文注释说明原因（不使用 `eslint-disable`，因为 `gate:bans` 全仓禁止该指令）。

## 3. 不做

- 不做报告 §4.4 巨型文件拆分（下一波）。
- 不做 §4.6 死代码清单（除本轮明确项）。
- 不批量替换全部 155 处间距存量（进 baseline，逐文件清零）。
- 不改选中态火焰语义（§6.8 仍待设计拍板）。
- 不新增依赖。

## 4. 验证

```bash
pnpm check          # typecheck + lint + gate + build + verify:spatial + test + audit:deps + cargo fmt/check/clippy/test/audit
node scripts/audit-tokens.mjs
./scripts/release/build-macos.sh && ./scripts/release/make-dmg.sh
```

产物：`src-tauri/target/universal-apple-darwin/release/bundle/dmg/Ember.dmg`（ad-hoc 本地签名，不提交）。

## 5. 风险与回滚

| 风险 | 处理 |
| --- | --- |
| 图表现用冷蓝主系列，可能与看板八维色板接近 | 仅替换火焰；系列色与八维色不同值，实机复核可读性 |
| z-index 全量令牌化改变层序 | 严格保持数值不变，仅改写法；`pnpm build` + 实机抽查弹窗/菜单/浮窗 |
| 热力图 9→11px 撑破 10px 网格 | 行高与网格行高同步 12px，实机看密度 |
| 间距替换造成轻微视觉位移 | 只改本轮触碰文件，其余进 baseline；实机复核 |
| 删除 htmlToMarkdown 破坏构建 | 本轮不删除（见 §2.6），保留生产接线 |

## 6. 待负责人确认

1. §2.6：`html-to-markdown.ts` 仍被生产使用，本轮**不删除**是否接受？
2. 图表系列色采用冷蓝 `#2563eb` 主系列（与火焰橙明确区分）是否符合实机预期？