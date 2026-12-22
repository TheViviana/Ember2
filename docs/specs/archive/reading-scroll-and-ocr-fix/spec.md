# EPUB 纵向连续滚动 + PDF 图片页 OCR 端到端修复

## 1. 目标

1. **EPUB**：正文改为纵向连续滚动。滚轮 / 触控板从书首可持续滚动到书末，跨章节自动接续；保留目录跳转、选区高亮、进度保存、字号切换、主题切换、窗口 resize。
2. **PDF**：图片型页面必须能端到端识别文字并标注：渲染图片页 → 系统 OCR → 透明可选文本层 → 拖选 → SelectionToolbar → 高亮入侧栏并持久化。

## 2. 已核实的事实（静态证据）

- `@likecoin/epub-ts@0.7.4` dist 中 `Rendition.afterDisplayed` 执行 `this.hooks.content.trigger(t.contents, this)`（`node_modules/@likecoin/epub-ts/dist/epub.js` 6010-6014），即 hook 实参是 `Contents`，`.document` 可用；`Hook.register/trigger` 实现正常（epub.js 1020-1064）。库自身没有任何 wheel 处理。
- 当前实现 [epub-session.ts](../../../../src/features/reading/epub-session.ts#L169-L181) 把翻页完全押在「iframe 内部 document 收到 wheel DOM 事件」上；同文件 135-138 行注释已记录：WKWebView + srcdoc iframe 下 `selectionchange`/`mouseup`/`keyup` 监听器实测不派发（选区只能改轮询）。同环境的 iframe DOM 事件链不可依赖。
- 分页模式下管理器只做水平 `scrollBy`（epub.js 5296-5338），纵向原生滚轮没有可滚目标；`.epubMount{overflow:hidden}`（reader.module.css 570-575）又裁掉了溢出，所以用户看到「完全没反应」。
- `flow: 'scrolled'` 会令管理器 `isPaginated=false`、`axis=vertical`、容器 `overflow=scroll`（epub.js 5518-5521）；`ContinuousViewManager` 在滚动时 `check()` 预加载相邻章节（epub.js 5821-5839），满足「一直滚到书末」。
- PDF 侧：稀疏文本触发（<160 非空白字符）已实现于 [pdf-ocr.ts](../../../../src/core/reading/pdf-ocr.ts#L25-L40)；Vision 命令 [ocr.rs](../../../../src-tauri/src/ocr.rs) 已含 autoreleasepool，离线实测第 4 页识别出 43 行。运行中应用的真实表现（是否报错、文本层是否可选中）尚未验证。

## 3. 决策

- **EPUB**：改为 `flow: 'scrolled'` + `manager: 'continuous'`，使用 WKWebView 原生滚动；**删除**自定义滚轮 pager。不再依赖 iframe 内 wheel 事件。
- **PDF**：保留 macOS Vision `ocr_image` 与稀疏文本触发；先用运行中应用取证，再按下方决策表做最小修复。

## 4. 变更清单

### 4.1 EPUB（确定改动）

1. [epub-session.ts](../../../../src/features/reading/epub-session.ts)
   - `renderTo` 选项：`flow: 'scrolled'`、`manager: 'continuous'`；保留 `view:'iframe'`、`method:'srcdoc'`、`allowScriptedContent:false`、`allowPopups:false`、`width`、`height`。
   - 删除 `createEpubWheelPager` 的 import、`wheelPager`、`onWheel`、`registerWheel`、`hooks.content.register(registerWheel)`，以及 `destroy()` 中的 `deregister` 与逐个 `contents.document.removeEventListener('wheel', ...)`。
   - 保留：`relocated`、`rendered` 钩子、400ms 选区轮询、高亮注入/重锚、`setTheme`、`setFontSize`、`resize`。
2. 删除 `src/features/reading/epub-wheel-pager.ts` 与 `tests/features/reading/epub-wheel-pager.test.ts`（无其他引用）。
3. 若实测定向发现 epub-ts 的 `.epub-container` 高度/overflow 不成立（滚不动），在 `EpubReaderView` 挂载点补齐容器样式，不回到 iframe 内事件方案。

### 4.2 PDF（取证后按表修复）

运行中验证对象：`~/Documents/EmberVault/media/doc/63/63e694f84edaf09a805f8b1bade4e02254f0dc11cb8a63d0991466d7c6aa214d.pdf` 第 4 页（整页图片 + 32 字页眉）。**必须先重启应用**（HMR 不会重建已存在的 rendition / 旧 PdfPage 会话）。

| 实测证据 | 结论 | 修复 |
| --- | --- | --- |
| 界面出现「图片文字识别失败：…」 | IPC / Vision 调用失败 | 按错误文案修 `ocr_image` 调用链：核对 `imageBase64` 参数名、命令注册数与 `IpcCommandMap` 一致；补全 Rust 错误详情 |
| 出现「正在识别图片文字…」后消失，但拖选不了 | OCR 图层未生效 | 检查 `ocrRef` 容器是否挂载、span 是否生成；给 OCR span 内联 `userSelect:'text'`、`pointerEvents:'auto'`，确认 z-index 高于 canvas |
| 完全没有「正在识别」提示 | 未进入 OCR 分支或页面非 active | 在开发态打印该页 `countPdfTextChars` 与 `needsOcr`；核对 `active` 判定，修正触发条件 |
| 能选中但一拖就提示「跨页选择」 | 原生文本层与 OCR 层同时存在 | OCR 成功时清空并隐藏原生文本层容器，只保留一层可选文本 |
| 选中生成高亮但侧栏/持久化缺失 | 标注链路问题 | 按 `onSelect → captureSelection → normalizeRects → reading_write` 顺序定位 |

约束：不更换 OCR 引擎、不引入第三方依赖、不改标注数据结构；识别失败仍回退原生文本层并把原因上屏。

## 5. 验收标准

### EPUB

- 打开任一 EPUB，鼠标滚轮/触控板从上往下可持续滚动，跨章节无中断，直到最后一章末尾；反向可滚回书首。
- 目录跳转后继续滚动正常；选区高亮、进度保存、字号 ±、深浅主题切换、窗口 resize 后滚动仍正常。
- 重开阅读器窗口，进度恢复到上次位置。

### PDF

- 第 4 页出现「正在识别图片文字…」，结束后鼠标拖选图片区域文字可选中，弹出 SelectionToolbar；选色后高亮出现并进入侧栏，重开窗口仍在。
- 第 1 页（原生文本页）行为不变；OCR 失败时显示具体原因且不阻塞翻页。

## 6. 验证命令

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm gate
```

Rust 侧若有改动：

```bash
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

（cwd：`src-tauri`）

## 7. 风险与回退

- 连续滚动依赖「非滚动 iframe 把滚轮链式交给父滚动容器」，现代 WebKit 已修复该回归；若实测仍滚不动，先定位 `.epub-container` 的 overflow/height，再评估「iframe 高度=视口 + 章节内滚动 + 底部预加载」方案。
- 连续模式会同时挂载相邻章节，图片多的书内存上升；异常时限制预加载距离。
- CFI 与布局无关，标注位置在两种 flow 间保持一致。

## 8. 不在本次范围

- PDF OCR 引擎替换、PDF 旋转页标注、跨页选择。
- 阅读器视觉改版。