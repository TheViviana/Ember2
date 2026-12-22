# Spec：M3 EPUB 阅读 + 标注（P2 定稿）

> 依据：`docs/roadmap-v1.5.md` §4（EPUB 判型 / 渲染选型 / CSP / 数据模型）与 §5.3 M3；M0 验证记录与 P1 验收结论。
> 范围：本 spec 只覆盖 **P2（IframeView + `media://` + CSP + 阅读壳）**；P3+ 的 CFI 高亮、侧栏、导出沿用本 spec 的锚点与数据契约定稿，不在本轮实现。

## 1. 目标与硬约束

- EPUB 在独立阅读窗口（contentType `reader`，窗口 id `reader/<hash>`）中渲染，与 PDF 共用窗口壳与记录文件。
- 渲染只走 **IframeView**（`view: 'iframe', method: 'srcdoc'`），`allowScriptedContent: false`。
- **零外部请求**：归档内脚本、远程图片/字体/@import/CSS url() 一律在交给引擎前剥离。
- 生产 CSP 下工作：样式只能来自 `'self'` 资产（Vite `?url`），不放宽 `unsafe-inline`，不加 `unsafe-eval`。
- 画布 schema、文档格式、EPUB/PDF 本体均不改；不新增依赖；不切版本/打 tag。

## 2. 文件与职责

### 2.1 新增：`src/core/reading/epub-sanitize.ts`（纯 DOM，零 React/IPC）

导出：

```ts
export interface SanitizeStats { removed: number; blockedRemote: number }
export function sanitizeEpubDocument(doc: Document, opts?: { baseUrl?: string }): SanitizeStats
```

清洗规则（对 `doc` 就地修改）：

| 目标 | 处理 |
|---|---|
| `script` / `iframe` / `object` / `embed` / `form` / `base` / `meta[http-equiv=refresh]` | 直接移除节点 |
| 任意元素 `on*` 属性 | 移除 |
| `img` / `source` / `video` / `audio` 的 `src`、`srcset`、`poster`；SVG `xlink:href` / `href` | 非 `blob:` / `data:` / 相对路径（解析后非 `media:`）一律移除该属性 |
| `link[rel=stylesheet]` | 移除节点（样式统一由宿主注入） |
| `<style>` | 含 `@import` / `@font-face` / `url(http…)` 时移除整节点 |
| `href` 为 `javascript:` / `http(s):` | 移除该属性（保留文本） |
| `srcset` 含远程候选 | 移除整个 `srcset` |

约定：相对路径不当作远程（EPUB 内部资源）；`media:` 视为内部。统计值只用于日志/测试断言，不写 UI。

单测：`tests/core/reading/epub-sanitize.test.ts`，用 jsdom `new DOMParser().parseFromString(...)` 断言各条规则与统计计数。

### 2.2 新增：`src/features/reading/epub-book.ts`（features 层，零 React）

从 `epub-metadata.ts` 抽出打开/销毁逻辑，供元数据读取与阅读器复用。

```ts
export type EpubReplacements = 'none' | 'blobUrl' | 'base64'
export interface OpenEpubBookOptions {
  readonly timeoutMs?: number
  readonly replacements?: EpubReplacements
}
export async function openEpubBook(url: string, opts?: OpenEpubBookOptions): Promise<Book>
export function disposeEpubBook(book: Book): void
```

- 默认 `replacements: 'blobUrl'`（归档内图片需经引擎改写为 blob URL）；P1 元数据路径显式传 `'none'`。
- 内部 fetch → `ArrayBuffer` → `new Book(undefined, { replacements })` → `book.open(data, 'binary')`；读取失败抛错由调用方回退。
- `disposeEpubBook` 保留 P1 修复：先 `book.loaded.navigation.catch(() => undefined)` 落地，再 `book.destroy()`。
- `epub-metadata.ts` 改为调用 `openEpubBook(url, { timeoutMs, replacements: 'none' })`，行为与 P1 等价（失败/超时返回空值）；删除其内部 `disposeBook`。

### 2.3 新增：`src/features/reading/epub-session.ts`（编排，零 React）

```ts
export interface EpubSessionOptions {
  readonly mount: HTMLElement
  readonly cssUrl: string
  readonly width: number
  readonly height: number
  readonly onRelocated: (cfi: string) => void
}
export interface EpubSession {
  readonly rendition: Rendition
  display(cfi?: string): Promise<void>
  resize(width: number, height: number): void
  destroy(): void
}
export async function createEpubSession(
  bookUrl: string,
  opts: EpubSessionOptions,
): Promise<EpubSession>
```

- `openEpubBook` → 包装 `book.load`（**必须在 `renderTo` 之前**：`Rendition.start` 会 `book.load.bind(book)` 捕获引用）：
  - 原实现返回 `Document` 且 `documentElement.localName === 'html'` 时，先 `sanitizeEpubDocument(doc, { baseUrl })` 再返回；
  - 其它返回类型原样透传。
- `book.renderTo(mount, { view: 'iframe', method: 'srcdoc', flow: 'paginated', allowScriptedContent: false, allowPopups: false, width: `${w}px`, height: `${h}px` })`。
- `themes.registerUrl('ember', cssUrl)` + `themes.select('ember')`；正文样式为 light/dark 两份静态资产
  （`epub-content-light.css` / `epub-content-dark.css`，`new URL(..., import.meta.url)` + `?no-inline`）——
  Vite 作为独立文件发出，`?no-inline` 防止内联成 `data:`（生产 CSP `style-src-elem 'self'` 不允许 data 样式）。
- 主题解析源是**应用解析后的主题**（`ThemePreference` + `prefers-color-scheme` → `resolveTheme`），
  不是 iframe 自己的 OS 偏好。切换时保持主题名 `ember` 不变、只换 URL：
  `themes.registerUrl('ember', 新URL)` 走 `update → addStylesheet`，按同一 link id 替换已注入样式，
  **无需重建 rendition**；新章节 inject 使用当前 URL（P2 收口已用最小探针确认 0.7.4 调用链）。
- `rendition.on('relocated', loc => loc.start?.cfi && onRelocated(cfi))`。
- `destroy()`：解绑 relocated → `rendition.destroy()` → `disposeEpubBook`（等 navigation 落地）。

### 2.4 新增：`src/app/panels/reading/EpubReaderView.tsx` + `epub-content-{light,dark}.css`

- Props：`{ hash: string; record: ReadingRecordV1 }`。
- 挂载后：`readingApi.read(hash)` 已由父级完成则不重复读；用 `record.media.path` 经 `mediaUrlForPath` 打开会话。
- 状态：`loading | ready | error`；错误态给出可读文案（损坏/不支持）。
- 首开异步回填一次：`useRef` 标记本会话已尝试；调用 `backfillEpubTitle(hash)`，成功则忽略（窗口标题由父级刷新），失败静默。
- 进度：`onRelocated` 防抖 600ms 写 `progress.cfi`；`E_CONFLICT` 时重读一次、重判后补写一次；仍失败则停止重试并记一条非阻塞提示。
- resize：`ResizeObserver` → `session.resize(w, h)`。
- `epub-content-light.css` / `epub-content-dark.css`：正文排版（行宽、行高、中文字体回退、具体色值），
  只含静态规则，不含 `url()`；各自由 `new URL(..., import.meta.url)` + `?no-inline` 注入 iframe。
  `EpubReaderView` 订阅 `data-theme`（MutationObserver）与系统深浅（matchMedia），变化时调用
  `session.setTheme(url)` 热切换；主题在会话创建期间变化时，创建完成后再补一次。

### 2.5 修改：`src/app/panels/reading/ReaderWindow.tsx`

- 读出记录后按 `record.media.format` 分支：
  - `pdf`：维持现状（现有 PDF 全流程不动）。
  - `epub`：渲染 `EpubReaderView`，不初始化 PdfSession；工具条/侧栏本阶段可隐藏（P3 接入）。
- 窗口标题：沿用 `media.title || mediaFileName`。

### 2.6 修改：设置面板透传（H4）

- `SettingsShellHost` → `LibrarySettingsBody` → `MediaLibraryBody` 增加可选 `onCloseSettings?: () => void`。
- `MediaLibraryBody.handleOpen` 中，EPUB 与 PDF 打开阅读器前调用 `onCloseSettings?.()`，再 `openWindow(readerId, READER_WINDOW_CONTENT)`。
- EPUB 由 `docViewerFor` 占位改为打开阅读器窗口。

### 2.7 修改：`src/core/reading/epub-meta.ts` 注释

- 顶部补一句：候选集含「未命名文档」「裸 hash」属**对方案候选集的防御性扩展**，用于兼容 M1 早期记录形态；单测描述同步一句。

## 3. 数据契约

- 记录文件不变：`format: 'epub'`，新增写入仅 `progress.cfi`（既有可选字段）。
- 标注：`anchor.type: 'epub'` + CFI range，P3 落地；本阶段不写标注。
- 4 MiB 上限与 `E_CONFLICT` 语义复用 M2。

## 4. 验收门（按序执行，真实 debug 包 + 生产 CSP）

| 门 | 内容 | 失败处理 |
|---|---|---|
| **P2-G1** | 真实 EPUB（含图/中文/多章）在打包版下：iframe 创建、`media://` 取归档、CFI 生成；记录与 M0 `srcdoc` 路径差异 | 失败即停下报告，不进 CFI 高亮实现 |
| **P2-G2** | 预清洗阻断远程 img/@font-face/@import/CSS url()；含远程资源 EPUB 在打包版零外部请求 | 失败即停下报告 |
| **P2-G3** | iframe 计数：导入路径 0、阅读器 1、关闭后 0 | 记录证据 |
| **P2-G4** | `pnpm build` 产物无 `node:` 前缀 import；IframeView 路径无 Node API 调用 | 记录证据 |
| **P2-G5** | H2 样式策略实测（字体、行宽、暗色透传） | 与预期不符先停下报告，不硬改 CSS 绕过 |

命令：`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm gate`、`pnpm build`、`pnpm tauri build --debug --bundles app`。

## 5. 交付报告格式

改动清单（含「PDF 分支无行为变化」一句）+ 测试 + 每门验证结果 + 未覆盖项 + 是否触碰 M2。

## 6. 明确不做

- CFI 高亮/选区/备注/侧栏 TOC/导出（P3+）。
- 字号调整 UI（P4）。
- Rust 侧新增 IPC 或改动 `media://` 协议实现（如 G1 暴露必要缺口，先停下报告再议）。