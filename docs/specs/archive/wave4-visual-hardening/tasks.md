# Tasks：第 4 波前半部分

- [x] 1. tokens.css：新增 `--space-2xs`、`--ember-chart-series-1..4`、`--ember-heat-1..4`、`--z-*` 语义阶梯（§2.1/2.2/2.3）
- [x] 2. 火焰去装饰化 9 处：canvas / EditorView / MarkdownPreview / BoardView / CanvasPromptPreviewDialog（§2.1）
- [x] 3. 间距替换本轮触碰文件裸值；新增 `scripts/gates/spacing.mjs` + baseline；接入 `all.mjs`（§2.2）
- [x] 4. 全量替换 45 处裸 z-index；新增 `scripts/gates/z-index.mjs`；接入 `all.mjs`（§2.3）
- [x] 5. 字号地板：热力图 9px→`--text-2xs`（行高/网格同步 12px）、预检序号 10px→`--text-2xs`（§2.3）
- [x] 6. `protocol.rs` CSP 增加 `frame-ancestors 'none'; worker-src 'none'`，扩展 Rust 测试（§2.4）
- [x] 7. `epub-sanitize.ts` 拦截 `data:text/html` 与 `data:image/svg+xml`，补 3 条测试（§2.5）
- [x] 8. 4.7 保留 `html-to-markdown.ts`（生产在用），不删除；在交付说明中标注冲突（§2.6）
- [x] 9. `node-layer.ts` dispose 清理 settle 定时器与 overflowRaf；补 dispose 测试（§2.7）
- [x] 10. `eslint.config.mjs` 增加 `dangerouslySetInnerHTML` 限制，MarkdownPreview 单文件豁免（§2.7）
- [x] 11. 更新 `scripts/size-budget.json`（node-layer 增长需显式上调并注明原因）
- [x] 12. `pnpm check` 全绿；`build-macos.sh` + `make-dmg.sh` 产出 DMG（§4）
- [x] 13. 不提交；输出 DMG 路径与实机验收点（火焰克制、图表配色、z 层级、字号）