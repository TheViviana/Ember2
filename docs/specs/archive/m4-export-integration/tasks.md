# Tasks：M4 导出 + 整合

> 规格：`docs/roadmap-v1.5.md` §3.5 / §4.8 / §5 M4；M4a 细则见 `./spec.md`。
> 拆分为 M4a（纯函数地基）与 M4b（入口整合与 UI 收尾）。M4a 验收通过后才进 M4b。

## M4a：导出地基（纯函数）

- [x] **A1 实现 `buildReadingMarkdown`**
  - 文件：`src/core/reading/export-markdown.ts`
  - frontmatter 键顺序、`deriveReadingNoteId` 确定性 ULID、`yaml.stringify({ lineWidth: 0 })`。
  - PDF 按页 / EPUB 按 `chapterOrder` + `compareEpubCfi` 排序；备注排在 `highlight` 之后。
  - 墓碑、格式不符、空内容条目过滤；引文逐行 `> `；书名/作者/路径转义。
  - 空标注返回空串。
- [x] **A2 实现 `decideReadingExport`**
  - 五种分支：`disabled` / `create`（无记录、记录缺失）/ `overwrite`（SHA 一致）/ `prompt`（SHA 不同）。
- [x] **A3 单测** `tests/core/reading/export-markdown.test.ts`
  - PDF 顺序、EPUB 章节顺序与 CFI 排序、转义、frontmatter、空标注、决策五分支 + `currentDocSha === null`。
- [x] **A4 门禁**
  - 定向测试、`pnpm typecheck`、`pnpm lint`、`pnpm test` 全绿；产出格式样例供验收。

## M4b：入口整合与收尾（在 M4a 验收后启动）

- [x] 阅读器顶栏「导入知识库」按钮：未手改静默覆盖、已手改三选一（默认另存）、0 标注禁用。
  - 共享流程：`src/app/panels/reading/use-reading-export.ts`；冲突框：`ExportConflictDialog.tsx`。
  - 新笔记 `createDoc` 占位 + `writeDocText` 条件写；覆盖仅走 `writeDocText` 条件写。
- [x] 画布 `media/doc` 节点双击打开阅读器（PDF/EPUB；HTML 仍走只读查看器）。
- [x] 媒体删除时询问是否清理标注；PDF 删除墓碑化，与 EPUB 统一；orphan 记录清理入口。
- [x] 状态行提示色统一（1.4.0 遗留，`--ember-status-*`）。
- [x] 路由 / 抓取改为节点内联编辑：规则与 HTTPS 链接直接在卡片输入，双击不再进入旧编辑覆盖层。
  - 输入框补 `user-select: text` / `pointer-events: auto`，可直接聚焦与选中文字。
  - 媒体节点重命名改为卡片底部文件名位置的原位输入，不再铺满整张节点的大编辑框。
- [x] 删除 EPUB 占位提示（「EPUB 已入库 / M3 提供」）；EPUB 一律由 `openMediaReader` 打开阅读器，只读查看器只保留 PDF/HTML。
  - `openMediaReader` 打开前检测阅读记录：画布/Finder 导入的 PDF/EPUB 缺记录时补建初始记录，EPUB 先回填 OPF 书名再开窗。
- [x] UI-1 ～ UI-4（见下）。

## 收尾：UI 布局缺陷修复

> 来源：P4b 期间用户提供的四张界面截图（2026-11-29）。
> 优先级：A 档（现象与修法明确）。
> 安排：M4b 的 UI 收尾阶段。

- [x] **UI-1 文章节点文字断行过早**（截图 1）
  - 行动：`.docText` 改 `width:100%; max-width:none`，去掉 `text-wrap: pretty` 的提前换行。
- [x] **UI-2 切换知识库确认框按钮竖向排列**（截图 2）
  - 行动：确认框改 wrap 布局，文案独占一行；取消在左、确定在右，按钮 `nowrap + flex-shrink:0`。
- [x] **UI-3 快捷键面板显示不全**（截图 3）
  - 行动：行网格改 `minmax(0,1fr) minmax(96px,130px) max-content`；左侧省略号，右侧按钮组不收缩。
- [x] **UI-4 特殊节点初始尺寸过大**（截图 4）
  - 行动：AI 360×140、提示词 280×116、分块 264×124、汇总 264×100、路由 280×128、抓取 280×128；卡片内边距与间距同步收紧（CSS 与 `node-layout.ts` 一致）。
- [x] **EPUB 正文支持滚轮上下翻阅，连续滚动可翻到书末**
  - 结论：分页 flow 下的 wheel 监听依赖 iframe 内 DOM 事件，在 WKWebView + srcdoc 下不可靠（同环境 selectionchange/mouseup 已实测不派发）。
  - 最终方案：`epub-session.ts` 改为 `flow:'scrolled'` + `manager:'continuous'`，用原生纵向连续滚动；删除自定义 `epub-wheel-pager.ts` 及其单测。
  - 实测：滚轮从第一章连续滚过 9 章到书末停住，可回退；跨章处上一章结尾与下一章标题同屏。
- [x] **扫描版 PDF 页面 OCR：图片页也能选区并标注文本**
  - 触发：原生文本层为空**或非空白字符少于 160**（整页图片 + 一行标题/页码的页面）；旋转页仍只提示不 OCR。实测「演讲嘉宾」页仅有 32 字页眉，整页是图片，旧规则会漏掉。
  - 兜底：OCR 无结果或失败时仍渲染原生文本层，并显示失败原因，不阻塞阅读。
  - Rust：`ocr_image`（`src-tauri/src/ocr.rs`）走 macOS Vision `VNRecognizeTextRequest`（Accurate + 语言校正 + 简繁/英提示），返回归一化到左上原点的文本行；阻塞调用放线程池；其它平台返回 `E_OCR_FAILED`。
  - 前端：`src/features/reading/pdf-ocr.ts` 以约 1600px 宽重渲染该页为 JPEG 调用识别，按「文档 + 页码」缓存；`PdfPage` 把识别行渲染成透明可选文本层，选区/高亮/引文沿用既有 PDF 坐标，识别失败只提示不阻塞阅读。
  - 契约：`OcrLineDto` 双侧快照；`docs/contract.md` 增补命令与 `E_OCR_FAILED`。
  - 复查补丁：识别本身正常，真正卡点是 PDF 文本层不可选。`global.css` 在 `body` 上设了 `-webkit-user-select: none`，而 `reader.module.css` 的 `.page` / `.textLayer span` 只写标准 `user-select: text`（WKWebView 不认），禁选被继承。已补 `-webkit-user-select: text`；实测第 4 页 OCR 文本与第 1 页原生文本均可拖选并生成高亮。
- [x] **PDF OCR 文本层选区精度：逐字定位，行尾不再多出一截**
  - 根因：OCR 层每行一个 span，选区盒取整行识别框；识别框比文字宽时行尾整截被选中，上下行框重叠时还会选到上一行。
  - 修复：新增纯函数 `layoutOcrGlyphs`（`src/core/reading/pdf-ocr.ts`）按视觉顺序（上→下、左→右）拆字，用 Canvas `measureText` 分配字宽；文字短于识别框时行尾留白不生成选区，超出时才横向压缩；字形盒上下各内缩 4% 减少相邻行重叠。`PdfPage.renderOcrTextLayer` 改为逐字 span。
  - 实测：第 4 页长行拖到 "Scaling" 中间松手，选区停在松手字上；「李建忠」只选中三字；起点在下方行上半部时选中下方行。单测覆盖排序、行尾留白、超宽压缩、垂直内缩。
- [x] **阅读器选区改橙色 + PDF/EPUB 标注侧栏可拖拽调宽**
  - 选区：新增 `--ember-reading-selection`（浅橙 rgba(234,88,12,.28) / 深色 rgba(251,146,60,.35)），`.textLayer ::selection` 改用它；白纸上的白色选区问题消失（实测取样 `#F0A96E`/`#F5C39A`）。
  - 侧栏：新增 `use-annotation-sidebar-width.ts`（220–560px、指针捕获、localStorage `ember.reader.annotationSidebarWidth` 持久化）；`AnnotationSidebar` 与 `EpubReaderView` 的标注栏左边缘都加 6px 拖拽条，悬停/拖拽显示主题橙细线。
  - 实测：PDF 220→320pt 可拖宽、关闭重开保持；EPUB 同步共享宽度并可拖宽；单测覆盖宽度夹取与非法值回退。
- [x] **画布媒体节点沿用媒体库展示名（修复 EPUB 节点显示一串 hash）**
  - 根因：库内路径是内容寻址的 `media/doc/<2位>/<hash>.<ext>`，从媒体库拖入/右键新建节点时把文件名直接当 label。
  - 修复：新增 `mediaDisplayTitle`（PDF/EPUB 取阅读记录标题，缺失回退文件名）；拖动、右键新建统一走 `addMediaNodeWithDisplayTitle`；挂载时对旧画布中「label 仍是库内文件名/哈希」的占位节点做一次静默修正，用户改过名的不动。

## 验收

- M4a：定向测试与全量门禁全绿；给出 PDF/EPUB 完整导出样例与决策分支表。
- M4b：首次导出生成同名 `.md`；手改后重复导出不静默覆盖；画布入口可用；四项 UI 按截图场景复验通过。
- 不改动节点数据模型与已有文档布局持久化语义；仅调整布局常量/CSS 的项优先。