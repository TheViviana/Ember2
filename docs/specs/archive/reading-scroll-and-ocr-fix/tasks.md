# 任务清单：EPUB 连续滚动 + PDF 图片页 OCR

- [x] 1. EPUB 连续滚动改造
  - `src/features/reading/epub-session.ts`：`flow:'scrolled'` + `manager:'continuous'`；删除 wheel pager 接线。
  - 删除 `src/features/reading/epub-wheel-pager.ts`、`tests/features/reading/epub-wheel-pager.test.ts`。
- [x] 2. EPUB 运行中验证
  - 重启 `pnpm tauri dev`，打开 EPUB，滚轮连续滚到最后一章；上滚、目录跳转、选区高亮、字号/主题、resize、重开恢复进度。
  - 若滚不动：核对 `.epub-container` 的 overflow/height，按 spec §7 回退方案处理。
- [x] 3. PDF 运行中取证
  - 重启应用，打开 `63e694f8….pdf` 第 4 页，记录：是否出现识别中提示、是否报错及文案、OCR 图层 DOM 是否有 span、拖选是否成功。
- [x] 4. 按证据修复 PDF OCR
  - 对照 spec §4.2 决策表做最小修改（参数/图层/触发/单层/标注链路）。
- [x] 5. 回归与门禁
  - `pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm gate`。
  - Rust 有改动时：`cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`。
- [x] 6. 记录结果
  - 在本文件勾选，并把关键证据与最终改动摘要补到 `.trae/specs/m4-export-integration/tasks.md`。

## 实测证据

### EPUB

- 改为 `flow:'scrolled'` + `manager:'continuous'` 后，开发版应用实测：滚轮在正文内自由连续滚动（顶部行半行裁切，非整页吸附）。
- 从第一章连续滚过全部 9 章（第一章…第九章），在书末停住（再滚 5 次画面 md5 不变），向上可回退。
- 章节标题与段落顺序用 EPUB 源文件校对一致，跨章处能看到上一章结尾段落与下一章标题同屏。
- `pnpm typecheck` / `pnpm lint` / `pnpm test`（2028）/ `pnpm build` / `pnpm gate` 全绿。

### PDF

- 第 4 页（整页图片）出现「正在识别图片文字…」，约 2s 后消失且无错误；AX 树中出现识别文本（演讲嘉宾、李建忠、张俊林等），OCR 链路本身正常。
- 根因：`global.css` 在 `body` 上设置 `-webkit-user-select: none`，PDF 阅读器 `.page` / `.textLayer span` 只写标准 `user-select: text`，WKWebView 不认，禁选被继承，导致第 4 页 OCR 文本与第 1 页原生文本都无法拖选。
- 修复：在 `reader.module.css` 的 `.page` 与 `.textLayer span, .textLayer br` 补 `-webkit-user-select: text`。
- 复验：第 4 页拖选成功并弹出工具条，点黄色生成高亮、侧栏计数 0→1、引用为 OCR 文本；第 1 页原生文本同样可选中。哨兵剪贴板验证选区真实存在。
- 验证过程中写入的测试标注与阅读进度已还原（PDF 回第 3 页，EPUB 回原 CFI）。