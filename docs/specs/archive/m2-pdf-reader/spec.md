# Spec：M2 PDF 阅读 + 标注（含 Day-1 验收门）

> 来源：`docs/roadmap-v1.5.md` §5（M2）、`docs/m0-reading-validation.md`、M1 复核结论（2026-11-29）。
> 状态：待批准；批准后才改生产代码。
> 前置：M1 已通过（有条件）。本 spec 的 T1/T2 即 M2 的第一道门，未过不得进入阅读器主体。

## 1. 目标与范围

M2 交付「PDF 可读、可标注、进度可恢复」：

1. Day-1 门：真实 debug/打包态 `fetch('media://...')`（G1）与 M1 UI 冒烟（G2）。
2. PDF.js 6.5.438 legacy build 阅读器窗口：连续滚动、页码/缩放、文本层与选区。
3. 高亮（4 色）+ 高亮备注 + 页备注；侧栏列表；标注随书写入 `reading` 记录。
4. 阅读进度保存与恢复；缩放后高亮不偏；重开不丢标注。
5. 扫描版 PDF 在用户尝试选中时提示「该页无可选文本」。

明确不做：

- EPUB 阅读/CFI（M3）、导出 Markdown（M4）、画布 doc 节点改接阅读器（M4）。
- 手绘墨迹、区域框选、OCR、加密/DRM PDF、页面旋转（rotation ≠ 0 直接提示不支持）。
- 不新增或修改任何 Rust IPC；M1 的 4 条 reading 命令与记录 schema 保持不变。

## 2. Day-1 验收门

### G4 dev origin 一致性（已完成）

静态核对通过：`src-tauri/tauri.conf.json` 的 `build.devUrl = http://localhost:5173`；`protocol.rs` 的 `CORS_ORIGINS` 含 `http://localhost:5173` 与 `http://127.0.0.1:5173`。M2 不再改。

### G1 真实态 `fetch('media://...')`

步骤（macOS，production CSP 由 debug bundle 内嵌）：

1. `pnpm tauri build --debug --bundles app`，启动 `src-tauri/target/debug/bundle/macos/Ember.app`（先退出旧 `/Applications/Ember.app`）。
2. G2 导入 `smoke.pdf` 后，取得库内路径 `media/doc/<hash 前 2 位>/<hash>.pdf`。
3. 在 Web Inspector Console 执行：

```js
const r = await fetch('media://localhost/media/doc/60/60d2...pdf');
console.log(r.status, r.headers.get('content-type'), (await r.arrayBuffer()).byteLength);
```

通过判据：`status === 200`、`content-type === application/pdf`、字节数与源文件一致、Console 无 CSP/CORS 报错。

失败处置：先修 `tauri.conf.json` 的 `connect-src` 与 `protocol.rs` 的 CORS，不进 PDF.js 主体。Windows WebView2 抽查不阻塞 M2，最迟 M5 前补。

### G2 M1 UI 冒烟

在同一个 debug bundle 中：

1. 设置 → 知识库与媒体库 → 媒体库 → 「导入文档」，导入 `smoke.pdf` 与 `smoke.epub`。
2. 断言：两张文档卡；标题为 `smoke`；副行分别显示 `PDF · 0 条标注`、`EPUB · 0 条标注`；无错误条。
3. 断言：`~/Documents/EmberVault/.workbench/reading/<hash>.json` 两个文件落盘，内容 `schemaVersion: 1`、`media.path` 以 `media/doc/` 开头。
4. 断言：点击 EPUB 卡 → 占位「EPUB 已入库」，**DOM 中不存在 iframe**；点击 PDF 卡 → 现有只读查看器可加载（M2 主体会替换为阅读器）。
5. 断言：重新打开媒体库后标题/格式/标注数仍在（reading_list 往返）。

结果写入新建的 `docs/m2-reading-validation.md`，并在 `docs/m0-reading-validation.md` §6 加一行指向该文件。不得用旧 `/Applications/Ember.app` 或 GUI 工具模糊命中代替。

## 3. 关键决策

| # | 决策 | 结论 |
|---|---|---|
| D1 | 阅读器载体 | 新增浮窗内容类型 `reader`，窗口 id `reader/<hash>`；不复用媒体库设置页内的遮罩 |
| D2 | PDF.js 配置 | legacy build，`GlobalWorkerOptions.workerSrc` 用 `?url` 自托管；`cMapUrl=/pdfjs/cmaps/`、`standardFontDataUrl=/pdfjs/standard_fonts/`、`useWorkerFetch: false`；不启用 PDF 内脚本（默认关闭） |
| D3 | 首次加载 | `pdfjs` 用动态 `import()`，避免进入主入口包；Vite `manualChunks` 归入 `pdf-vendor` |
| D4 | 高亮坐标 | `rects` 归一化到「未旋转、scale=1 页面视口」的 0..1；高亮层用百分比定位，缩放天然对齐 |
| D5 | 选区 | 仅单页选择；跨页选择拒绝并提示；多矩形合并/引文拼接放在 `src/core`，单测钉死 |
| D6 | 冲突 | 写失败 `E_CONFLICT` → 重读最新记录，按 annotation id 合并（本地优先），同一次重试；仍失败则错误条 + 重载 |
| D7 | 清理 | 只用 `loadingTask.destroy()`，禁止 `pdf.destroy()`；进行中的 `renderTask.cancel()` |
| D8 | 资源 | `scripts/copy-pdfjs-assets.mjs` 在 `predev` / `prebuild` 复制 cmaps 与 standard_fonts 到 `public/pdfjs/`（gitignore） |
| D9 | 生产 CSP | `font-src 'self'` → `font-src 'self' data:`；PDF.js 内嵌字体走 data URL。其余指令不变 |

## 4. 领域纯逻辑（`src/core`，零 React / 零 Tauri）

新增 `src/core/reading/pdf-anchor.ts`：

```ts
export interface PageRect { x: number; y: number; w: number; h: number } // 0..1
export interface RawRect { x: number; y: number; w: number; h: number }  // 页面 CSS px

export function normalizeRects(raw: readonly RawRect[], pageWidth: number, pageHeight: number): PageRect[]
export function mergeLineRects(rects: readonly PageRect[]): PageRect[]
export function sortRects(rects: readonly PageRect[]): PageRect[]
export function clampRect(rect: PageRect): PageRect | null
export function normalizeQuote(text: string): string
export function annotationQuote(text: string, maxLength?: number): string
```

规则：

- `normalizeRects`：按页面宽高归一化，丢弃 `w/h <= 0.001`；数值保留 4 位小数。
- `mergeLineRects`：同一行（y 中心差 < 0.4×h）合并；间距 < 0.6×行高才合并；跨行不合并。
- `sortRects`：先 y 后 x；去重（重叠 IoU > 0.9 丢弃后者）。
- `clampRect`：与 [0,1] 求交，完全越界返回 null。
- `normalizeQuote`：合并连续空白；CJK 不插空格；保留原文标点。

单测：`tests/core/reading/pdf-anchor.test.ts`（缩放不变性、DPR 不影响、跨行不合并、重叠去重、越界裁剪、CJK 引文）。

## 5. 阅读器状态与持久化（`src/features`，零 React / 注入 IPC）

### 5.1 `src/features/reading/pdf-session.ts`

```ts
export interface PdfSessionDeps {
  load: (url: string) => Promise<{ loadingTask: { destroy(): Promise<void> }; pdf: any }>;
}
export function createPdfSession(deps: PdfSessionDeps): {
  open(url: string): Promise<any>;   // 返回 pdf
  close(): Promise<void>;            // 只调 loadingTask.destroy()
};
```

- `close()` 幂等；记录 `destroyed`，重复调用直接返回。
- 单测：`tests/features/reading/pdf-session.test.ts` 断言 `loadingTask.destroy` 被调用、`pdf.destroy` 未被调用（G3）。

### 5.2 `src/features/reading/pdf-reader-state.ts`

纯 reducer，状态：

```ts
interface PdfReaderState {
  status: 'loading' | 'ready' | 'error';
  error: { code: string; message: string } | null;
  page: number;
  numPages: number;
  scale: number;
  fitWidth: boolean;
  sidebarOpen: boolean;
  annotations: ReadingAnnotationV1[];
  selection: { page: number; rects: PageRect[]; quote: string } | null;
  saving: boolean;
  saveError: string | null;
  dirty: boolean;
}
```

动作：`LOAD_START/LOAD_OK/LOAD_ERR`、`SET_PAGE`、`ZOOM_IN/ZOOM_OUT/SET_SCALE/FIT_WIDTH`、`TOGGLE_SIDEBAR`、`SET_SELECTION/CLEAR_SELECTION`、`ADD_ANNOTATION`、`UPDATE_NOTE`、`DELETE_ANNOTATION`、`SAVE_START/SAVE_OK/SAVE_ERR`、`ANNOTATIONS_REMOTE`。

### 5.3 `src/features/reading/annotation-merge.ts`

```ts
export function mergeAnnotations(
  local: readonly ReadingAnnotationV1[],
  remote: readonly ReadingAnnotationV1[],
): ReadingAnnotationV1[];
```

规则：按 id 合并，本地同 id 覆盖远端；远端独有保留；按 createdAt 升序。保留记录中的未知字段由调用方负责（展开原 record）。

### 5.4 持久化策略（在 ReaderWindow 编排，纯函数可测）

- 变更（标注/进度）后 600ms 防抖写；关闭窗口时 fire-and-forget 再写一次。
- 写前 `JSON.stringify` 记录；UTF-8 字节 > 4 MiB → 停止自动保存，显示「标注数据已达 4 MiB 上限」。
- `expectedSha` 用最近一次 read/write 的 `sha256`；`E_CONFLICT` → 重读 + `mergeAnnotations` + 重试一次。
- `progress`：`{ page, percent: page / numPages, updatedAt }`，仅当页码变化且滚动静止 600ms 后写。
- 写记录时展开读取到的原 record，保留 `lastExport` 等未知字段。

## 6. UI（`src/app`）

新增目录 `src/app/panels/reading/`：

| 文件 | 职责 |
|---|---|
| `ReaderWindow.tsx` | 窗口入口：解析 `record.id` 的 hash、`readingApi.read`、创建 `PdfSession`、编排保存与关闭；标题写入窗口标题注册表 |
| `ReaderToolbar.tsx` | 页码输入/上下页、缩放 -/+/适宽、侧栏开关、添加页备注、保存状态 |
| `PdfViewport.tsx` | 滚动容器；IntersectionObserver 决定可见页；维护当前页；处理 Esc |
| `PdfPage.tsx` | canvas 渲染（DPR 感知）、`TextLayer`、高亮层、选区 pointerup、扫描页提示 |
| `SelectionToolbar.tsx` | 选中后浮层：4 色高亮按钮 + 「备注」 |
| `AnnotationSidebar.tsx` | 按页分组的标注列表；跳转、编辑备注、删除；页备注分组 |
| `reader.module.css` | 全部用 tokens；新增 4 个标注色令牌 |

交互细则：

- 页面占位高度 = `viewport.height × scale`，宽度 = `viewport.width × scale`；仅可见 ±1 屏渲染 canvas/textLayer，其余保留占位。
- 渲染 canvas：`devicePixelRatio` 缩放，`renderTask.cancel()` 处理竞态；页面卸载/缩放时取消。
- 选区：`pointerup` 后取 `selection.getRangeAt(0).getClientRects()`，裁剪到当前页并转页面局部坐标；`normalizeQuote` 生成引文；空选区不弹工具条。
- 扫描版：该页 `getTextContent().items.length === 0` 时，在 `pointerup` 且无选区时显示「该页无可选文本，可能是扫描版」。
- 高亮层：`PageRect` → `left/top/width/height` 百分比；`pointer-events: none`，点击命中由侧栏完成。
- 无障碍：工具条按钮有 `aria-label`；页码输入 `inputmode=numeric`；侧栏 `role="complementary"`。

## 7. 窗口与入口

1. `src/windows/content-types.ts`：新增 `READER_WINDOW_CONTENT = 'reader'`，并入 `WindowContentType`。
2. 新增 `src/windows/window-titles.ts`：`setWindowTitle(id,title)` / `getWindowTitle(id)` / `clearWindowTitle(id)`。
3. `src/windows/WindowLayer.tsx` 的 `titleFor`：先查 `getWindowTitle(record.id)`，为空再走现有回退。
4. `src/windows/WindowFrame.tsx`：`typeIconFor` 增加 reader 的书本图标。
5. `src/app/window-content.ts`：注册 `READER_WINDOW_CONTENT → ReaderWindow`。
6. `src/app/panels/MediaLibraryWindow.tsx`：`onOpen` 对 `kind === 'doc' && format === 'pdf' && hash` 打开 `openWindow('reader/' + hash, READER_WINDOW_CONTENT)`；EPUB 仍占位；HTML 仍走沙箱 iframe；无 hash 的旧条目回退现有只读查看器。
7. 打开前 `setWindowTitle('reader/' + hash, title)`，关闭（组件卸载）时 `clearWindowTitle`。

## 8. 资源、构建与 CSP

1. 新增 `scripts/copy-pdfjs-assets.mjs`：复制 `node_modules/pdfjs-dist/cmaps` 与 `standard_fonts` 到 `public/pdfjs/`；目录已存在则先清空；源缺失时退出码 1。
2. `package.json`：`"predev": "node scripts/copy-pdfjs-assets.mjs"`、`"prebuild": "node scripts/copy-pdfjs-assets.mjs"`。
3. `.gitignore`：`/public/pdfjs/`。
4. `vite.config.ts`：`manualChunks` 增加 `pdfjs` → `'pdf-vendor'`。
5. `src-tauri/tauri.conf.json`：生产 `csp` 的 `font-src 'self'` 改为 `font-src 'self' data:`；dev 已是该值，不动。CORS/白名单不动。
6. `src/styles/tokens.css`：新增参考色与语义色 `--ember-reading-yellow/green/blue/pink`（light/dark 各一组），供高亮与色点使用；不写裸色值到组件 CSS。

## 9. 测试计划

新增：

- `tests/core/reading/pdf-anchor.test.ts`：第 4 节全部用例。
- `tests/features/reading/pdf-session.test.ts`：G3 清理契约、幂等关闭。
- `tests/features/reading/pdf-reader-state.test.ts`：reducer 各动作、页码边界、缩放上下限（0.5–3）。
- `tests/features/reading/annotation-merge.test.ts`：id 合并、本地优先、顺序稳定。
- `tests/features/reading/reader-window-id.test.ts`：`reader/<hash>` 解析与非法 id。

回归：现有 `media-groups`、`doc-viewer`、`reading-record`、IPC DTO 测试必须保持通过。

手工验收（写入 `docs/m2-reading-validation.md`）：

1. G1/G2 记录。
2. 300 页 PDF（临时脚本生成到 `/tmp`）：首屏可交互、滚动流畅、缩放后高亮不偏、重开标注/进度仍在。
3. 扫描版 PDF：渲染完成后尝试选中 → 提示文案出现。
4. 只读库：标注操作给出 `E_READONLY` 可读提示，不写盘。
5. 记录冲突：外部修改记录后在本窗口再标注 → 不丢本地新标注。

## 10. 验证命令

```bash
pnpm typecheck
pnpm lint
pnpm gate
pnpm test
pnpm build
pnpm verify:spatial
pnpm audit:deps
cargo test --manifest-path src-tauri/Cargo.toml --lib   # 确认未回归
pnpm tauri build --debug --bundles app                  # G1/G2 用
```

CSP 改动后必须重新打包验证；不得只跑 `pnpm dev` 代替。

## 11. 风险与处理

| 风险 | 处理 |
|---|---|
| 自定义协议 fetch 在 WKWebView 打包态失败 | G1 先过；失败只修 CSP/CORS，不进 PDF.js |
| worker 内 fetch `media://` 的 Origin 不确定 | `useWorkerFetch: false`，主线程取流 |
| PDF 内嵌字体被 CSP 拦 | D9 的 `font-src data:`，G1/G2 后实测中文 PDF |
| 大 PDF 触发 20 MiB 单响应上限 | PDF.js 走 Range；G1 记录大文件 Range 行为，异常再调协议（M1 不改） |
| 300 页全量渲染卡顿 | 只渲染可见 ±1 屏；其余占位 |
| 标注 JSON 逼近 4 MiB | 写前字节校验并明确报错；不静默截断 |
| 多窗口同书并发 | 单书单窗口；`E_CONFLICT` 合并重试，contract 已写明限制 |
| 缩放后高亮偏移 | 归一化坐标 + 百分比定位；手工矩阵验证 |
| cmaps 遗漏导致中文乱码 | 构建脚本复制并在打包版打开中文 PDF 验证 |

## 12. 批准门

本 spec 与 `tasks.md` 需确认。确认后按 T1→T12 顺序执行：T1/T2 是门，未过不得进入 T3 之后；T10 必须真机手工验收；完成后提交变更清单、命令结果、未覆盖项与风险点。