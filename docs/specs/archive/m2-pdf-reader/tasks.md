# Tasks：M2 PDF 阅读 + 标注

> 规格：`.trae/specs/m2-pdf-reader/spec.md`
> 状态：已批准；T1–T9、T11、T12 完成，T10 GUI 项已复测（worker/会话释放为代码契约项，见 `docs/m2-reading-validation.md` §2/§3）；M3 入口门 G1–G4 已复核，见 `docs/m2-reading-validation.md` §4。

## T1 G1：真实态 `fetch('media://...')`

- [x] 重新 `pnpm tauri build --debug --bundles app`，确认前端产物包含「导入文档」。
- [x] 退出旧 `/Applications/Ember.app`，启动 `src-tauri/target/debug/bundle/macos/Ember.app`。
- [x] 导入 `smoke.pdf`，定位 `media/doc/60/60d24017…1856.pdf`。
- [x] Web Inspector Console 执行 `fetch('media://localhost/media/doc/...')`，记录 `STATUS=200 / CT=application/pdf / LEN=596`。
- [x] 确认 Console 无 CSP/CORS 报错；结果写入 `docs/m2-reading-validation.md`。
- [x] 失败时只修 `tauri.conf.json` 与 `src-tauri/src/vault/protocol.rs`，不进 T3。（未失败，无需修）

## T2 G2：M1 UI 冒烟

- [x] 设置 → 知识库与媒体库 → 媒体库 → 导入 `smoke.pdf` / `smoke.epub`。
- [x] 断言卡片标题 `smoke`、格式 `PDF`/`EPUB`、`0 条标注`、无错误条。
- [x] 断言 `.workbench/reading/<hash>.json` 两个文件落盘且 `schemaVersion: 1`。
- [x] EPUB 占位无 iframe（Console 查询为 0）；PDF 现有查看器可加载。
- [x] 重开媒体库后标题/格式/标注数仍在。
- [x] 记录写入 `docs/m2-reading-validation.md`，并在 `docs/m0-reading-validation.md` §6 加指向。

## T3 领域纯逻辑（core）

- [x] 新建 `src/core/reading/pdf-anchor.ts`：`PageRect`、`RawRect`、`normalizeRects`、`mergeLineRects`、`sortRects`、`clampRect`、`normalizeQuote`、`annotationQuote`。
- [x] 新建 `tests/core/reading/pdf-anchor.test.ts`：缩放不变、DPR 无关、跨行不合并、重叠去重、越界裁剪、CJK 引文。

## T4 PDF 会话与状态（features）

- [x] 新建 `src/features/reading/pdf-session.ts`：`createPdfSession`，`close()` 仅调 `loadingTask.destroy()`、幂等。
- [x] 新建 `tests/features/reading/pdf-session.test.ts`：G3 清理契约。
- [x] 新建 `src/features/reading/pdf-reader-state.ts`：状态机与动作（spec §5.2）。
- [x] 新建 `src/features/reading/annotation-merge.ts` + `tests/features/reading/annotation-merge.test.ts`。
- [x] 新建 `src/features/reading/reader-window-id.ts`（`reader/<hash>` 解析）+ 单测。
- [x] 新建 `tests/features/reading/pdf-reader-state.test.ts`：页码边界、缩放 0.5–3、侧栏/选区。

## T5 窗口与入口

- [x] `src/windows/content-types.ts` 增加 `READER_WINDOW_CONTENT = 'reader'` 与联合类型。
- [x] 新建 `src/windows/window-titles.ts` 并在 `WindowLayer.titleFor` 优先读取。
- [x] `WindowFrame.typeIconFor` 增加书本图标。
- [x] `src/app/window-content.ts` 注册 `reader`。
- [x] `MediaLibraryWindow.handleOpen`：PDF + hash → `openWindow('reader/' + hash, ...)` 并设标题；EPUB/HTML/无 hash 分支保持原行为。

## T6 阅读器 UI：加载与渲染

- [x] 新建 `src/app/panels/reading/ReaderWindow.tsx`：解析 id、`readingApi.read`、动态 import PDF.js、创建会话、错误态、卸载清理。
- [x] 新建 `PdfViewport.tsx`：滚动容器、IntersectionObserver、当前页跟踪。
- [x] 新建 `PdfPage.tsx`：占位尺寸、DPR canvas、`TextLayer`、渲染取消、高亮层。
- [x] 配置 `getDocument`：`useWorkerFetch: false`、`cMapUrl`、`standardFontDataUrl`、`workerSrc`。
- [x] 新建 `ReaderToolbar.tsx`：页码/上下页/缩放/适宽/侧栏/页备注/保存状态。

## T7 标注交互与持久化

- [x] 选区：`pointerup` 取 range rects → core 归一化/合并/引文；单页限制与跨页提示。
- [x] `SelectionToolbar.tsx`：4 色高亮 + 备注入口。
- [x] 新建/编辑/删除标注与页备注；侧栏 `AnnotationSidebar.tsx` 分组、跳转、编辑、删除。
- [x] 扫描页：无文本项时提示「该页无可选文本，可能是扫描版」。
- [x] 保存：600ms 防抖、4 MiB 上限、`expectedSha`、`E_CONFLICT` 合并重试、卸载前补写。
- [x] 进度：滚动静止 600ms 写 `progress { page, percent, updatedAt }`，重开定位。

## T8 资源、构建与 CSP

- [x] 新建 `scripts/copy-pdfjs-assets.mjs`；`package.json` 加 `predev` / `prebuild`。
- [x] `.gitignore` 增加 `/public/pdfjs/`。
- [x] `vite.config.ts` `manualChunks` 增加 `pdf-vendor`。
- [x] `tauri.conf.json` 生产 `font-src 'self' data:`；其余 CSP 不动。
- [x] `tokens.css` 新增 4 个标注色令牌（light/dark）。

## T9 样式与无障碍

- [x] `src/app/panels/reading/reader.module.css`：仅用 tokens，无裸色值。
- [x] 工具条/侧栏/浮层 `aria-label`、焦点顺序、Esc 关闭浮层。
- [x] 运行 `pnpm audit:tokens`，新增样式零违规。

## T10 手工验收

- [x] 300 页 PDF：首屏可交互、滚动流畅、缩放后高亮不偏、重开标注与进度保留。
- [x] 扫描版 PDF：提示时机为渲染完成后尝试选中。
- [x] 中文/内嵌字体 PDF：文字正常、无字体 CSP 报错。
- [x] 只读库：标注操作有可读错误，不写盘。
- [x] 记录冲突：外部改记录后本窗口再标注，本地新标注不丢。
- [ ] 全程 Console 无 CSP/CORS/未处理异常；关闭阅读器后 worker 与会话释放。

## T11 文档

- [x] 新建 `docs/m2-reading-validation.md`：G1/G2 记录、手工矩阵、未覆盖项。
- [x] `docs/contract.md`：阅读器入口、标注保存冲突合并、4 MiB 上限、单书单窗口限制。
- [x] `docs/roadmap-v1.5.md` §13：M2 实际结果与命令。
- [x] `docs/m0-reading-validation.md` §6：补 G1/G2 结论与指向。

## T12 全量验证与交付

- [x] `pnpm typecheck`、`pnpm lint`、`pnpm gate`、`pnpm test`、`pnpm build`、`pnpm verify:spatial`、`pnpm audit:deps`。
- [x] `cargo test --manifest-path src-tauri/Cargo.toml --lib`（确认无 Rust 回归）。
- [x] `pnpm tauri build --debug --bundles app` 后复跑 G1/G2 关键项。
- [x] 输出变更清单、命令结果、需复核风险点与未覆盖项。

## M3 入口门复核（2026-11-29）

- [x] G1：300 页首次打开到可交互 ≈0.10 s（AX 轮询 50 ms）；重开后侧栏 `标注 1`、Page 150 高亮可见、卡片 `1 条标注 · 50%`。
- [x] G2：`/Rotate 90` 样例显示「该页已旋转，暂不支持标注」，不建文本层、拖选不出选区工具条。
- [x] G3：适宽 → 放大首档 69%（`fitScale × 1.1`）；缩放/适宽/侧栏开合按可见页锚点恢复，页码不漂移；`.viewport` 禁用浏览器滚动锚定。
- [x] G4：同 id 冲突按 `updatedAt` 较新者胜；UI 显示「另一窗口修改了同一条标注，已保留较新版本」；`contract.md` 已写明。
- [x] 文档：`docs/m2-reading-validation.md` §4；测试数据已清理；未提交、未切版本、未打 tag。

## 验收标准

- [x] G1/G2 有真实打包态证据，未用旧 app 或推测代替。
- [ ] PDF 可读、可高亮（4 色）、可备注、可删除；重开不丢。
- [x] 缩放/滚动后高亮与引文对齐；进度恢复正确。
- [ ] 扫描版提示时机正确；跨页选择有明确拒绝。
- [x] 4 条 reading IPC 与 M1 完全一致，Rust 无业务改动。
- [x] 全部验证命令通过；未覆盖项写清。