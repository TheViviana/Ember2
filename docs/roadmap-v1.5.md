# Ember 1.5 路线与方案修订（待评审 · 不落代码）

> 状态：草案，等待用户逐项确认后才进入 ADR / 实施。
> 日期：2026-11-29
> 范围：从 1.4.0 之后的维护路线、EPUB / PDF 阅读与标注、知识库导出、本地 AI 方向、实验轨边界。
> 纪律：本轮只改方案，不改代码、不切版本、不打 tag、不触发 Release。

---

## 0. 结论先行

### 0.1 版本结论

| 问题 | 结论 |
|---|---|
| 是否开发 1.4.1 | **不单独开发**。1.4.0 目前没有用户实际报告的缺陷；状态行提示色不统一属于界面一致性打磨，不满足 patch 的紧迫性门槛。 |
| 下一个版本 | **直接进入 1.5.0**，主题为「阅读与标注」。 |
| 什么时候才发 1.4.1 | 仅当 1.4.0 出现**用户实际报告**、影响正常使用且无法等到 1.5.0 的缺陷时，才从 1.4.0 切 patch；按 `docs/adr/release-policy.md` 的例外条款执行。 |
| 1.4.0 CHANGELOG 里的「计划 1.4.1 统一提示色」 | 改为「并入 1.5.0」，不单独发版。 |
| 1.5.0 之后 | 1.5.x 稳定性修复 → 1.6.0 本地 AI 在场 → 1.7.0 知识加工增强 → 2.0.0 实验轨（第二套交互语言 / VR）。 |

### 0.2 1.5.0 一句话目标

让「媒体库-文档」成为 PDF / EPUB 的**可阅读、可标注、可导出**的一等入口：

1. EPUB 与 PDF 一样进入 `media/doc/`，在媒体库「文档」页可见、可打开；
2. PDF / EPUB 都支持**高亮标注 + 备注**，标注随书持久化；
3. 阅读器提供「导入知识库」按钮，**一键**把该书标注生成一篇同名 `.md`；
4. 顺带统一 1.4.0 遗留的节点运行状态提示色。

### 0.3 本方案的关键决策（推荐项）

| # | 决策 | 推荐 | 理由 |
|---|---|---|---|
| K1 | PDF 阅读方式 | 用 PDF.js **legacy build** 替换当前只读 iframe；具体版本由 M0 实测后锁定；HTML 仍保留沙箱 iframe | 原生 PDFKit iframe 无法做 DOM 级文本选区、高亮层与侧栏联动；6.x 默认构建存在旧 Chromium 兼容风险 |
| K2 | EPUB 引擎 | 先做技术验证，优先 `@likecoin/epub-ts`；**禁用 InlineView，只用 IframeView，脚本始终关闭**；CSP 不通则自研轻量渲染 | 它是 epub.js 的 TypeScript 维护分支，BSD-2，API 兼容，自带 CFI 与标注能力；但 iframe 与网络请求有真实安全边界 |
| K3 | 标注存储 | 库内 `.workbench/reading/<hash>.json`，一书记录元数据、进度、标注、上次导出 | 不污染内容寻址媒体目录；不进入文档树；可整体迁移 |
| K4 | 备份 | 扩展 `backup` 只额外纳入 `.workbench/reading/` | 当前备份跳过所有隐藏项，`.workbench` 整目录不备份；不扩展会丢标注 |
| K5 | 导出位置 | 库根，文件名 = 书名；重名自动 `-2` | 最符合「文档名称即为原文章/书籍的名字」，不引入额外目录约定 |
| K6 | 重复导出 | 未手改则静默更新；已手改则三选一（另存 / 覆盖 / 取消） | 保证「一键」的同时不吞用户手写内容 |
| K7 | 1.5.0 标注范围 | 高亮（4 色）+ 高亮备注 + 页/章备注 | 覆盖「标注和备注」；手绘墨迹、区域框选、OCR 后置 |
| K8 | 新节点 | 暂不纳入 1.5.0；建议「书籍/阅读节点」作为 1.6 候选 | 你列的「节点新增」为空，需你补充后再立项；不擅自扩 schema |

### 0.4 评审回执（2026-11-29）

本轮评审确认了 §12 的 1–10 项，并对技术方案提出以下修订，已并入正文：

1. **PDF.js 不收口「当前稳定 minor」**：M0 在 4.x 与 6.x legacy build 之间实测后锁定精确版本；6.x 的旧 Chromium 兼容、API 变更、worker 自托管全部列为 M0 验证项。
2. **EPUB 安全边界升级**：明确 `allowScriptedContent: false`、禁用 InlineView、只用 IframeView；补充「EPUB 资源预清洗」要求，阻断外链图片/字体/CSS 的阅读行为泄露。
3. **多行选区**：PDF 多个矩形必须合并为连续引文；矩形合并与引文拼接在 `src/core` 用单测钉死。
4. **备份文档同步**：`.workbench/reading/` 作为唯一例外，同步更新备份 manifest 说明与 `vault-format.md`。
5. **Readest 作为行为参照**：M0 对比其 iframe 沙箱、worker 加载、标注坐标持久化；**只参考行为，不复制代码**（Readest 为 AGPL-3.0，与本项目许可证不兼容）。
6. **扫描版 PDF 提示时机**：M2 用真实扫描件验收，提示必须在页面渲染完成后、用户尝试选中时出现。
7. **第 11 项仍未决**：第二套语言是 i18n 还是 VR/空间交互，需你明确后再归入对应版本。

---

## 1. 现状核对（代码事实）

| 能力 | 现状 | 证据 |
|---|---|---|
| 媒体库「文档」页 | 已有 `doc` 类型与「文档」tab | [media-groups.ts](../src/features/media/media-groups.ts#L7-L18)、[MediaLibraryWindow.tsx](../src/app/panels/MediaLibraryWindow.tsx#L35-L41) |
| PDF 阅读 | 有，只读；用 iframe 交给系统 PDFKit | [DocViewerOverlay.tsx](../src/app/panels/media/DocViewerOverlay.tsx#L44-L52) |
| HTML 阅读 | 有，沙箱 iframe，协议层带 nosniff + sandbox CSP | [protocol.rs](../src-tauri/src/vault/protocol.rs#L217-L220)、[contract.md](./contract.md) §III |
| EPUB | 完全没有：判型、扩展名、查看器、CSP 均未覆盖 | [media.rs](../src-tauri/src/vault/media.rs#L391-L420)、[doc-viewer.ts](../src/features/media/doc-viewer.ts#L15-L22) |
| 标注 / 备注 | 没有任何数据模型、存储或 UI | 全仓无 annotation 相关业务模块 |
| 媒体原始文件名 | 不保存；列表只显示 `<hash>.<ext>` | [mediaFileName](../src/app/canvas/node-layout.ts#L216-L220)；`MediaEntryDto` 无 title |
| 媒体节点 | PDF/HTML 可作为画布 `media` 节点，双击打开只读查看器 | [CanvasView.tsx](../src/app/canvas/CanvasView.tsx#L613-L619) |
| 备份范围 | 跳过所有隐藏项，`.workbench` 不进入备份 | [backup.rs](../src-tauri/src/vault/backup.rs#L295-L338) 与测试断言 `!target.join(".workbench").exists()` |
| CSP | `media:` 在 `img-src/media-src/frame-src`，不在 `connect-src`；`script-src 'self'` | [tauri.conf.json](../src-tauri/tauri.conf.json#L29-L30) |
| 窗口内容类型 | 只有 `editor` / `media-library` 两种 | [content-types.ts](../src/windows/content-types.ts#L7-L11) |
| 发版策略 | 内部改进不单独发版；用户报告缺陷才例外 patch | [release-policy.md](./adr/release-policy.md#L8-L14) |

**由此推出的硬约束：**

1. EPUB 要进库，必须同时补 **判型 + 扩展名白名单 + 协议 MIME + 查看器入口**，只加扩展名会被 magic bytes 拒绝。
2. 标注不能写进 `media/doc/`：该目录下所有文件都会被 `media_list` 当作文档条目；也不能写进 `.workbench` 后不管备份。
3. PDF 要支持选区标注，必须放弃「原生 iframe」这一条路，换成可控的 PDF 渲染层。
4. 原文件名当前不落盘；「文档名称 = 原文章/书籍名字」必须补一个标题来源与可编辑入口。
5. PDF.js / EPUB 引擎都要在**打包版 CSP** 下验证，不能只验证 dev。

---

## 2. 版本决策

### 2.1 为什么不单独发 1.4.1

按 `docs/adr/release-policy.md`：

- 内部重构、类型铺垫、门禁加固、测试补充 → 不发版；
- 用户可感知变化 → 随功能版本发布；
- 只有**用户已实际报告**的问题才走 patch 例外。

1.4.0 当前唯一遗留项是「各节点状态行提示色语义不统一」。它属于界面一致性打磨：

- 不影响功能正确性；
- 没有用户报告；
- 单独发 1.4.1 只会制造一次无价值下载与重启，并把版本历史稀释成 UI 微调。

因此：**不切 1.4.1，把它并入 1.5.0 的收尾项。**

### 2.2 1.4.1 的保留窗口

只有在以下情况同时成立时才启动 1.4.1：

1. 用户在 1.4.0 上实际报告；
2. 问题影响正常使用（数据、启动、保存、核心阅读/画布流程）；
3. 修复无法安全地等到 1.5.0，或 1.5.0 周期明显拉长。

否则一律走 1.5.0。

### 2.3 1.5.0 的 semver 定位

- 新增 EPUB 支持、标注、导出 → **minor**，`1.5.0`；
- 不破坏画布格式、不破坏知识库格式、不要求迁移旧库；
- 画布 schema 不需要升版（本方案不新增画布节点类型）；
- 旧 PDF/HTML 文档与旧媒体继续可读。

### 2.4 版本路线总览（候选，非承诺）

| 版本 | 主题 | 核心内容 | 立项条件 |
|---|---|---|---|
| 1.5.0 | 阅读与标注 | EPUB 入库与阅读、PDF/EPUB 标注与备注、导入知识库、状态色统一 | 本方案批准 |
| 1.5.x | 稳定修复 | 阅读器兼容性、CSP/打包问题、标注边界修复 | 有用户报告 |
| 1.6.0 | 本地 AI 在场 | 本地向量索引、语义检索、书中问答、标注助手、自动标签 | 1.5.0 稳定后单独评审 |
| 1.7.0 | 知识加工增强 | 标注检索、批量导出、书籍节点、网页抓取表格/图片增强 | 1.6.0 后单独评审 |
| 2.0.0 | 实验轨 | 第二套交互语言 / VR / 空间界面 | 完成 2–3 轮独立方案修订后再定 |

> 1.6.0 之后的内容只给方向，不在本轮锁定范围。每进入一个 minor，都必须重新走「方案 → 批准 → 实施」流程。

---

## 3. 1.5.0 产品方案

### 3.1 支持格式边界（写死）

工作台不追求「什么都能打开」，只覆盖常见且可本地处理的格式：

| 类别 | 支持 | 说明 |
|---|---|---|
| 文档 | `.md`、`.pdf`、`.epub`、`.html/.htm` | 本方案新增 `.epub`；HTML 继续只读沙箱 |
| 图片 | 现有 jpg/png/gif/webp/avif/heic | 不变 |
| 音频 | 现有 mp3/wav/flac/m4a/ogg | 不变 |
| 视频 | 现有 mp4/mov/m4v/webm | 不变 |
| 明确不支持 | docx/xlsx/pptx、mobi/azw3、带 DRM 的 EPUB、加密 PDF | 不做 Office 解析；不接 DRM；加密 PDF 给出可读错误 |

### 3.2 用户流程

```text
Finder / 媒体库「导入文档」
        ↓
media_save → media/doc/<hash>.pdf|.epub
        ↓
媒体库「文档」页：显示书名 / 格式 / 标注数 / 阅读进度
        ↓
双击打开阅读器窗口
        ↓
选中文字 → 高亮 + 备注；或添加页/章备注
        ↓
点「导入知识库」
        ↓
库根生成 <书名>.md（同名自动编号）
        ↓
可在编辑器继续整理，也可回到阅读器继续标注
```

### 3.3 阅读器窗口

新增窗口内容类型 `reader`，单例、按媒体路径切换内容。布局：

```text
┌────────────────────────────────────────────────────────────┐
│ 书名  [PDF/EPUB]      [上一页/页码] [缩放]   [导入知识库] × │
├──────────────────────────────────────────┬─────────────────┤
│                                          │ 标注 (12)       │
│             文档渲染区                    │ [全部][有备注]  │
│        （PDF 页 / EPUB 章节）              │                 │
│                                          │ ▸ 第 3 页       │
│                                          │   “引文…”       │
│                                          │   备注…         │
├──────────────────────────────────────────┴─────────────────┤
│ 第 3 / 128 页 · 缩放 100% · 已保存                          │
└────────────────────────────────────────────────────────────┘
```

- PDF：连续滚动，页间留白；支持页码跳转、缩放、适应宽度。
- EPUB：默认滚动模式；章节导航；字号/行宽沿用应用阅读设置。
- 侧栏：按页/章分组，点条目跳转；支持筛选「全部 / 有备注 / 当前章」。
- 空态：无标注时给一行提示；加载失败时给可读错误 + 「在系统中打开」。
- 关闭：标注已即时保存；不弹「是否保存」。

### 3.4 标注与备注

1.5.0 只做四种动作：

| 动作 | 交互 | 存储 |
|---|---|---|
| 高亮 | 选中文字 → 浮出 4 色 | `kind: highlight` + 选区锚点 |
| 高亮备注 | 点已有高亮 → 编辑备注 | 同一锚点 + `note` |
| 页备注（PDF） | 页工具栏「添加页备注」 | `kind: note` + `page` |
| 章备注（EPUB） | 章节工具栏「添加章备注」 | `kind: note` + `cfiRange`/`chapterHref` |

不做：手绘墨迹、区域框选、下划线/删除线独立样式、跨书聚合搜索。后置到 1.7.0 或更晚。

视觉：

- 4 色固定语义：黄=重点、绿=结论、蓝=概念、粉=疑问；
- 高亮透明度在暗色/浅色下都保持正文可读；
- 选中浮层、侧栏、工具栏复用现有 tokens，不新增裸色值。

### 3.5 「导入知识库」

按钮位置：阅读器顶栏 + 标注侧栏头部。

行为：

1. 取当前书的元数据与全部标注；
2. 生成 Markdown 正文（见 §4.8）；
3. 在库根 `createDoc(<书名>.md)`；重名按 `createDoc` 既有规则自动 `-2`；
4. 写入正文；成功后记录 `lastExport`；
5. 提示「已导入：<书名>.md」，提供「打开」入口。

重复点击：

| 情况 | 行为 |
|---|---|
| 没有 `lastExport` | 新建 |
| `lastExport.docPath` 不存在 | 新建 |
| 文档 SHA 与 `lastExport.docSha` 一致 | 静默覆盖更新（说明没有手改） |
| 文档 SHA 不一致 | 弹三选一：`另存为新笔记` / `覆盖更新` / `取消`；默认「另存为新笔记」 |
| 本次没有任何标注 | 按钮禁用，提示「先添加标注再导入」 |

### 3.6 媒体库「文档」页改动

- 新增「导入文档」按钮：调用已安装的 `@tauri-apps/plugin-dialog` 选择 PDF/EPUB → `mediaApi.save`。
- 卡片显示：书名（可编辑）、格式徽标、标注数、阅读进度；没有阅读记录时回退 `<hash>.<ext>`。
- 双击卡片：打开阅读器，不再走旧的只读 iframe。
- 删除确认：若存在标注，追加一句「同时删除该书标注？」默认勾选；取消勾选则保留孤儿记录（可在后续「清理」里处理）。
- 画布中的 `media/doc` 节点双击：同样打开阅读器。
- 从 Finder 拖入媒体库窗口：1.5.0 可选；若不做，至少保留「拖到画布 / 拖到文档列表」的现有链路。

### 3.7 状态行提示色统一（原 1.4.1 内容）

- 在 `tokens.css` 增加一组节点状态语义 token：`--ember-status-idle / running / success / warning / error`。
- 路由、分块、抓取、AI 卡片的状态行统一改用这组 token，不再各自写颜色。
- 只改视觉，不改运行语义；不新增文案。

---

## 4. 技术方案

### 4.1 模块与分层

遵循现有 `app → features → core → packages` 依赖方向：

| 层 | 新增内容 | 约束 |
|---|---|---|
| `packages/doc-model` | 不新增；导出 Markdown 复用现有 frontmatter 字段 | 无 React / 无 IPC |
| `src/core` | `reading.ts`：标注模型、校验、导出 Markdown 纯函数、书名校验 | 纯逻辑，零 React / 零 IPC |
| `src/features` | `reader/`：分页状态、选区→锚点转换、CFI/页码工具、错误文案 | 零 React / 零 IPC |
| `src/app/panels` | `ReaderWindow.tsx` + `reader/` 子组件 | 只渲染与事件转发 |
| `src/windows` | `READER_WINDOW_CONTENT` 与图标注册 | 窗口类型白名单 |
| `src/data` | `reading-port.ts` / `app-api.ts` 新命令 | 唯一可触 `invoke` |
| `src-tauri/src/vault` | `reading.rs`：薄读写、路径校验、原子写 | 不做业务规则 |
| `src-tauri/src/ipc` | `reading_*` DTO | 与 `contract.md` 同步 |

### 4.2 数据模型

库内路径：`.workbench/reading/<mediaHash>.json`。`mediaHash` 必须是 64 位小写十六进制。

```ts
interface ReadingRecordV1 {
  schemaVersion: 1;
  media: {
    hash: string;
    path: string;              // media/doc/ab/<hash>.pdf|epub
    format: 'pdf' | 'epub';
    title: string;             // 可编辑；默认取 EPUB OPF title 或原文件名
    author?: string;
    bytes: number;
    importedAt: string;        // ISO8601
  };
  progress?: {
    page?: number;             // 1-based，PDF
    cfi?: string;              // EPUB 位置
    percent?: number;          // 0..1
    updatedAt: string;
  };
  annotations: ReadingAnnotationV1[];
  lastExport?: {
    docPath: string;
    docSha: string;
    exportedAt: string;
    annotationCount: number;
  };
}

interface ReadingAnnotationV1 {
  id: string;                  // ULID
  kind: 'highlight' | 'note';
  color?: 'yellow' | 'green' | 'blue' | 'pink';
  note?: string;
  quote?: string;
  createdAt: string;
  updatedAt: string;
  anchor:
    | {
        type: 'pdf';
        page: number;          // 1-based
        rects: { x: number; y: number; w: number; h: number }[]; // 页面归一化 0..1
      }
    | {
        type: 'epub';
        cfiRange: string;
        chapterHref: string;
        chapterLabel?: string;
      };
}
```

规则：

- 一书记录按 `mediaHash` 唯一；同一文件重复导入命中同一条记录。
- 标题可改；改标题不重命名媒体文件，只影响展示与下次导出默认名。
- PDF 锚点用「页号 + 归一化矩形」，缩放不失效；1.5.0 不支持页面旋转后的重锚，旋转时提示或退出标注模式。
- **跨行/跨段选区**：`Range.getClientRects()` 会产生多个矩形，必须先在 `src/core` 合并为「同一标注的矩形集合」；引文取选区 `toString()` 的连续文本，**不得按矩形拆分引文**。矩形合并、排序、去重叠与引文拼接全部用单测钉死。
- EPUB 锚点用 CFI range；书名、作者优先取 OPF 元数据，缺失回退原文件名。
- 只追加/修改/删除单条标注，不重排；导出顺序按页/章 + 创建时间。
- 不引入 `offset/length` 之外的第二套坐标；不为未实现能力预留字段。

### 4.3 IPC 契约增量

新增 4 条薄命令（名字最终以 `contract.md` 为准）：

| 命令 | 请求 | 响应 | 说明 |
|---|---|---|---|
| `reading_read` | `{ hash }` | `ReadingRecordDto` 或 `E_NOT_FOUND` | 不存在表示尚未创建 |
| `reading_write` | `{ hash, record, expectedSha? }` | `{ hash, bytes, sha256 }` | 原子写；`expectedSha` 语义与 `vault_write` 一致 |
| `reading_list` | 无 | `ReadingSummaryDto[]` | 媒体库展示标题/标注数/进度用 |
| `reading_delete` | `{ hash }` | `null` | 删除媒体时清理 |

并发说明：1.5.0 采用「单书单窗口 + `expectedSha`」的乐观并发。若未来出现同一本书多窗口、或画布节点与阅读器同时编辑，需要升级为更细粒度的锁或显式冲突提示；**本限制必须在 `contract.md` 与用户文档中写明**，不能默认多窗口安全。

安全与边界：

- 只接受 `^[0-9a-f]{64}$`；拒绝路径分隔符、`..`、大写、短 hash；
- 固定写入 `.workbench/reading/<hash>.json`，逐级拒绝 symlink；
- 单文件上限建议 4 MiB；超过返回 `E_TOO_LARGE`；
- 只读库返回 `E_READONLY`，不触碰磁盘；
- 写入前 `gate.enter()`，与文档写入共用只读闩锁；
- 不注册目录列举/任意路径读写，避免把 `.workbench` 变成通用文件通道。

### 4.4 EPUB 判型

EPUB 本质是 ZIP，不能按扩展名直接信任。判型规则：

1. 读前 64 KiB；
2. 必须满足 ZIP 本地文件头 `PK\x03\x04`；
3. 第一个条目名必须是 `mimetype`，且其内容为 `application/epub+zip`；
4. 通过则 `MediaKind::Doc`，落盘扩展名 `.epub`；
5. 普通 ZIP、损坏 EPUB、其它容器一律 `E_MEDIA_TYPE`。

同时更新：

- `ATTACHMENT_EXTENSIONS` 增加 `epub`（Finder 分流）；
- `docViewerFor` / `docViewerKind` 增加 `epub`；
- `media://` 协议 `.epub` → `application/epub+zip`；
- 媒体库「文档」tab 自然包含，无需新增 tab。

### 4.5 渲染选型

#### PDF

推荐：`pdfjs-dist@6.5.438`（Apache-2.0），**只用 legacy build**。该版本已通过 M0 打包版验证并锁定。

版本结论（M0，2026-11-29）：

- 已试 `6.5.438` legacy build：打包版 worker 从 `/assets/pdf.worker.min-B5Yc7dP4.mjs` 加载成功；22 页样例冷渲染 61ms、热 30ms；44 个 text span；跨行选区 10 个 raw rects 合并为 6 个，引文连续 91 字符。
- **不需要退 4.x**；`package.json` 按精确版本 `6.5.438` 锁定。
- M2 仍需补 300 页压力、缩放/滚动矩阵、Windows WebView2 验收。
- 评审提示的 6.x 风险已在 M0 实测/处理：
  - `Map.prototype.getOrInsertComputed`：macOS legacy build 启动/渲染通过；Windows WebView2 仍待 M2 验证；
  - `getDocument()` 统一传 `{ data }`（本轮）或 `{ url }`，不传裸字符串；
  - `page.render()` 显式传 `canvas` / `canvasContext`；
  - 矩形换算由我们自己的纯函数实现，不依赖 `convertToViewportRectangle` 等版本私有 API。

实现约束：

- 页面 canvas 渲染 + 官方 TextLayer 做可选中文本；
- 自定义高亮层：把选区 `Range.getClientRects()` 归一化到页面坐标，渲染半透明矩形；
- worker 必须自托管：通过 `?url` 导入 legacy worker 文件并设置 `GlobalWorkerOptions.workerSrc`；打包后验证实际 URL 可加载，禁止远程 worker；
- 动态 import，只在打开阅读器时加载，避免拖慢启动；
- 失败降级：显示可读错误 + 「在系统中打开」，不白屏；worker 加载失败必须明确提示，不能让它表现为「永远渲染中」。

M0 结果（已完成 1–2，其余转 M2）：

1. ✅ 打包版（非 dev）worker 从 self 加载；
2. ✅ 文本层选区可用；跨行选区 10 个 raw rects → 6 个 merged rects，引文连续 91 字符；
3. ⏳ 缩放、滚动、窗口 resize 后高亮矩形对齐 → M2 验收；
4. ⏳ 300 页样例首屏可交互时间与内存曲线 → M2 验收；
5. ⏳ Windows WebView2 的 `getOrInsertComputed` / 渲染卡死 → M2 验收（macOS 已通过）。

备选：`react-pdf-highlighter`（MIT）。它能省选区/高亮层工作，但 API 与样式耦合较强，二次定制成本未必低；**不默认引入**，只在 PDF.js 自研层成本超预期时重新评估。

#### EPUB

推荐：`@likecoin/epub-ts@0.7.4`（BSD-2，epub.js 的 TypeScript 维护分支），已通过 M0 打包版验证并锁定。

基础用法：

- 自带 spine、CFI、rendition、annotations API；
- 高亮用 `rendition.annotations.highlight(cfiRange, …)`；
- 备注通过 `markClicked` 事件回传；
- **归档本身经 `media://` 读取；章节 HTML 与内部图片由引擎从归档解出为 `blob:`，不再走 `media://`**（M0 已验证）；
- 高亮 overlay 渲染在父容器的 SVG 层，不在 iframe 文档内；事件与定位实现要按实际 DOM 处理。

**安全边界（写死）**：

1. `allowScriptedContent: false` 始终显式设置，即使默认就是关闭；
2. **只用默认 `IframeView`，禁用 `InlineView`**。InlineView 直接把书籍 HTML 赋给主文档，`onerror` 等事件属性可执行，不能进入生产；
3. iframe 为生成 CFI / 分页 / 选区映射需要 `allow-same-origin`，但脚本必须保持关闭；一旦未来开启脚本，这层沙箱可被突破，因此「开脚本」不是可选项；
4. **EPUB 资源预清洗**：渲染前把章节 HTML 中的资源改为仅允许 `media:`/`data:`，移除 `http(s)` 图片、远程字体、`@import`、外部 `url()`、表单、脚本与事件属性。原因是 epub.ts 不会替我们注入 CSP，书籍可以靠外链资源泄露阅读行为；
5. 父级 CSP 仍需兜底：`img-src`/`font-src` 不放开远程源，`connect-src` 仅按需加 `media:`；清洗与 CSP 是双保险，不互相替代。

**M0 已验证（macOS 打包版，production CSP）：**

1. ✅ `srcdoc` iframe 创建成功，sandbox 为 `allow-same-origin`，InlineView 未使用；
2. ✅ 章节加载 15 个 `<p>`，CFI `epubcfi(/6/10!/4/4,/1:0,/1:208)`，`markReturned: true`，高亮 SVG 出现在父容器（`containerSvgCount: 1`）；
3. ✅ 合成恶意 EPUB：脚本/事件属性未执行，远程图片 `naturalWidth=0`，外部资源请求为空；但**引擎本身不清洗**（远程 URL 被错误拼成 `https://example.com/blob:...`），应用层预清洗仍必须实现；
4. ✅ `media://` 归档在 CSP `connect-src` 加 `media:` + 协议 CORS 头后可读取；
5. ⏳ 备注点击、章节切换、字号变化/resize 后的高亮位置 → M3 验收。

仍存在跨平台风险：WKWebView 与 WebView2 对 iframe 内选区、CFI、资源加载的行为可能不同；M3 必须双平台验收。

验证不通过时的降级顺序：

1. 调整 CSP（只放行 `media:` 到 `connect-src`、必要的最小 `frame-src`/`worker-src`）；
2. 若仍不通，改为**自研轻量 EPUB 渲染**：JSZip 解包 → 解析 OPF spine → 清洗 HTML → 同 DOM 滚动渲染 → 用文本偏移 + 章节 href 做锚点（放弃 CFI，记录为已知限制）；
3. 最差情况：1.5.0 先交付 EPUB 只读 + PDF 标注，EPUB 标注移到 1.6.0。此降级必须由你确认后才执行，不静默缩范围。

明确不做：DRM（Adobe ADEPT / Apple FairPlay / Readium LCP）、固定版式漫画的完美还原、EPUB 内脚本执行。

**参照对象**：Readest（Tauri v2 + 阅读器）已验证 PDF.js + EPUB 引擎在桌面端可行，并处理过 WebView 拒绝书籍内联脚本/事件处理器的问题。M0 只对照其**行为与安全策略**，不复制代码；Readest 为 AGPL-3.0，与本项目许可证不兼容。

### 4.6 CSP 与打包约束

当前 CSP 只允许 `media:` 出现在 `img-src / media-src / frame-src`，而 PDF.js / EPUB 引擎读取文件通常走 fetch/XHR：

- **`connect-src` 必须加入 `media: http://media.localhost`**。M0 打包版已证实：不加入时 `fetch('media://...')` 被 CSP 拦截；加入后 PDF / EPUB 归档均可读取。`<img src="media://...">` 不受此限制。
- **`media://` 协议必须返回 CORS 头**：仅改 CSP 不够，`fetch/XHR` 会报 `Load failed`。正式实现使用来源白名单（`tauri://localhost`、`http://tauri.localhost`、dev `http://localhost:5173`）+ `Vary: Origin`，并暴露 `Content-Length, Content-Range, Accept-Ranges, Content-Type`。
- M0 已验证 PDF.js worker 通过 `script-src 'self'` 回退加载，**暂不需要新增 `worker-src`**；若后续换 worker 方式再评估；
- EPUB 章节走 `srcdoc` iframe，M0 已验证 `frame-src` 无需补 `blob:`；如后续改用 blob URL 再评估；
- **EPUB 自带字体 1.5.0 默认不加载**，统一使用应用阅读字体；这样 `font-src` 不必放开 `media:`，也避免书籍字体带来的排版与安全问题。后续要支持时单独评估；
- EPUB 章节内联样式在 `srcdoc` 中可渲染，但生产 `style-src` 对排版细节的影响尚未逐项验收 → M3 视觉验收；优先清洗/内联到受控样式，不直接放宽 `unsafe-inline`；
- 不允许 `unsafe-eval` 进入打包版；
- 新增的字体/样式必须走自身资源或允许的 `style-src`；
- 每一项 CSP 放宽都必须有对应的打包版验收记录，不能只跑 `tauri dev`。

验收命令至少包括：

```bash
pnpm build
pnpm tauri build --target universal-apple-darwin
# 打开打包后的 .app，用真实 PDF/EPUB 走完：打开 → 选中 → 高亮 → 备注 → 重启 → 导出
```

### 4.7 存储、备份与删除

- 标注记录：`.workbench/reading/<hash>.json`，原子写（temp → fsync → rename）。
- 备份：`backup` 目前跳过隐藏项，需增加**唯一例外**：额外收集 `.workbench/reading/**`，写入 manifest；其余 `.workbench` 内容仍不备份。同步更新：
  1. `docs/contract.md` 的备份条目；
  2. `docs/vault-format.md` 明确「`.workbench` 默认不备份，唯一例外是 `reading/`」；
  3. 备份 manifest 的格式说明与 `backup_inspect` 的覆盖范围；
  4. Rust 测试钉死「只允许 `reading/`，其它 `.workbench` 子目录不进入备份」。
- 删除：`media_delete` 成功后，前端询问是否 `reading_delete(hash)`；不自动删除，避免误删标注。
- 孤儿记录：媒体已删但记录仍在，`reading_list` 返回时标记 `orphan: true`，便于后续「清理」；1.5.0 只提示，不自动清。
- 媒体文件被替换（内容变化）→ hash 变化 → 新记录；旧记录成为孤儿。文档中明确此行为，不做自动重绑。

### 4.8 导出 Markdown 格式

纯函数 `buildReadingMarkdown(record): string`，放在 `src/core`，单测钉死。

````markdown
---
id: <ULID>
title: <书名>
summary: <N> 条标注
tags: [阅读笔记]
aliases: []
created: <ISO8601>
updated: <ISO8601>
source: media/doc/ab/<hash>.pdf
sourceHash: <hash>
sourceFormat: pdf
---

# <书名>

> 作者：<作者或「未知」>
> 来源：`media/doc/ab/<hash>.pdf`
> 标注：<N> 条 · 导出于 <本地时间>

## 第 3 页

> <选中的原文>

**备注**：<备注内容>

---

## 第 8 页

> <选中的原文>
````

规则：

- 只导出 `highlight` 与 `note`；空备注的高亮也导出（只有引文）。
- PDF 按页号升序；EPUB 按 spine 顺序 + CFI 顺序。
- 引文中的 `>`、换行做安全处理，避免破坏引用块。
- 书名、作者、路径做 Markdown 转义。
- frontmatter 只用现有已知字段 + extras；不引入新语法。
- 同一页多条标注按创建时间排序；页备注放在该页标注末尾。
- 不导出阅读进度、颜色值（避免脏数据）；颜色可在后续版本作为可选标记。

### 4.9 依赖清单（需你批准后才安装）

| 依赖 | 版本策略 | 许可证 | 用途 | 审计要求 |
|---|---|---|---|---|
| `pdfjs-dist` | **6.5.438（legacy build）已锁定** | Apache-2.0 | PDF 渲染 + 文本层 | 已通过 M0 打包版 worker/CSP/文本层验证；继续 `pnpm audit` |
| `@likecoin/epub-ts` | **0.7.4 已锁定** | BSD-2-Clause | EPUB 解析/渲染/CFI | 已通过 M0 iframe/CFI/脚本阻断验证；继续审计传递依赖 |
| 备选 `epubjs` | 仅当 `@likecoin/epub-ts` 验证失败 | BSD-2-Clause | 同上 | 同上 |
| `pdf-lib` | **不引入** | MIT | 未来「导出带标注 PDF」 | 1.7+ 再评估 |

约束：

- 不为阅读器引入 UI 组件库、CSS 框架、状态库；
- 不引入 Rust 新依赖（EPUB 解包在 JS 侧完成，Rust 只做判型）；
- 所有依赖必须写入当阶段复检报告（包名/版本/理由/审计结果）。

### 4.10 安全边界

- EPUB/PDF 内容一律视为不可信输入：
  - PDF 不执行 JS（PDF.js 默认关闭脚本）；
  - EPUB 禁止脚本、外链、表单；资源只允许 `media:` 与内嵌 data；
  - EPUB 渲染前执行资源预清洗：移除远程图片/字体/`@import`/外部 `url()`/事件属性；只用 IframeView，禁用 InlineView；
  - HTML 附件继续使用现有 sandbox CSP。
- 阅读器不发起任何网络请求；离线优先。
- 标注 JSON 只由应用写入，不接受外部路径。
- 导出写入只走 `createDoc` + `writeDocText`，不绕过条件写与只读闩锁。

---

## 5. 实施顺序与验收门

> 顺序原则：先验证不可控风险，再打地基，再做单格式，最后做导出与整合。

| 阶段 | 内容 | 产出 | 验收门（全绿才进下一阶段） |
|---|---|---|---|
| **M0 技术验证** | pdf.js legacy build + epub-ts 在打包版 CSP / WKWebView 下跑通；选区、高亮层、CFI、`media://` 资源、Readest 行为对照 | `docs/m0-reading-validation.md`：**锁定 pdfjs-dist@6.5.438 + @likecoin/epub-ts@0.7.4**、CSP/CORS 结论、降级判断 | **已通过（macOS 打包 debug，production CSP）**：worker 从 self 加载；文本层/CFI 可用；零外部请求；`media://` 需 CSP `media:` + CORS 头 |
| **M1 存储地基** | EPUB 判型、`READER_WINDOW_CONTENT`、`reading` 模型 + 4 条 IPC、备份纳入 `.workbench/reading`、媒体库标题/导入按钮 | 可导入 EPUB；媒体库显示书名/格式；标注记录可读写 | Rust 单测 + TS 单测全绿；只读库拒绝写入；备份含 `reading/`；旧库不受影响 |
| **M2 PDF 阅读 + 标注** | PDF.js 阅读器、页码/缩放、文本选区、高亮/备注、侧栏、进度保存 | PDF 可读可标注 | 真实 300 页 PDF：打开 < 3s（可交互）、滚动流畅、标注重开不丢、缩放后高亮不偏；**扫描版 PDF 在页面渲染完成后尝试选中时给出「该页无可选文本」** |
| **M3 EPUB 阅读 + 标注** | EPUB 阅读器、章节导航、CFI 高亮/备注、进度保存、资源清洗 | EPUB 可读可标注 | 真实 EPUB（含图/中文/多章）：章节切换正常、CFI 重开不丢、字号变化后高亮不偏；带远程资源的样例书零外部请求 |
| **M4 导出 + 整合** | 「导入知识库」、重复导出三选一、画布 doc 节点打开阅读器、删除时清理询问、状态色统一 | 端到端可用 | 首次导出生成同名 `.md`；手改后重复导出不静默覆盖；导出内容顺序/引文/备注正确；画布入口可用 |
| **M5 收尾发版** | 性能、错误态、文档（contract / vault-format / canvas 无关）、CHANGELOG、打包验收 | 1.5.0 | `pnpm check` 全绿；macOS + Windows 打包版验收；无 high/critical 漏洞；用户验收清单通过 |

### 5.1 可并行项

- M4 的导出纯函数可在 M1 后并行开发（不依赖渲染器）。
- 状态色统一可随时插入 M4，不阻塞阅读器。
- Windows 验收从 M2 开始每阶段抽查，不等到 M5。

### 5.2 M0 验证记录模板（写死，先定口径再跑）

M0 记录必须逐项填写，不能只写「通过 / 不通过」：

| 编号 | 记录项 | 必填内容 |
|---|---|---|
| R1 | PDF.js 版本验证 | 先试 6.x legacy build；记录「尝试版本、打包版 worker 是否加载、文本层选区是否可用、失败点、最终锁定版本」。6.x 通过则锁定；失败再退 4.x。 |
| R2 | 预清洗与 CSP 一致性 | 同时列出「资源预清洗放行/阻断清单」与「打包版实际 CSP 配置」，逐项对照；验证不存在「预清洗放行但 CSP 拦截」或反过来的情况。 |
| R3 | EPUB iframe 内 `media://` 解析 | 记录章节在 iframe 中的 base URL、`media://` 相对资源是否可加载；若失败，必须在预清洗/资源重写层修复，不能只靠调 CSP 掩盖。 |
| R4 | Readest 参考声明 | 记录一句「仅参考行为与架构，未复制任何代码」，并列出对照项，供未来 AGPL 审计。 |

补充记录：

- 每项都要有「验前假设 / 实际结果 / 结论 / 后续动作」；
- 失败项必须写清是环境问题、CSP 问题、引擎问题还是样例问题；
- 版本锁定以 `package.json` + `pnpm-lock.yaml` 的实际值为准，不写「最新」；
- 记录文件：`docs/m0-reading-validation.md`。

### 5.3 回滚策略

- 阅读器与标注为**新增路径**，不改旧文档格式；出问题可隐藏入口回退到旧只读查看器。
- `reading` IPC 为新增命令，不改变旧命令语义；可单独下线。
- 备份纳入 `reading/` 是叠加项，失败时不影响旧备份内容。
- 不移动任何既有基线 tag；1.5.0 发版按现有四步流程执行。

---

## 6. 测试与验收矩阵

### 6.1 单元测试（纯逻辑）

- EPUB 判型：合法 EPUB、普通 ZIP、损坏 ZIP、伪装扩展名、超限。
- 书名清洗：非法字符、保留名、超长、空名、重名递增。
- 标注模型：增删改、排序、校验、未知字段保留/拒绝策略。
- 导出 Markdown：单页/多页、EPUB 章节顺序、引文转义、空备注、页备注。
- PDF 矩形归一化：不同缩放、不同 DPR、跨行选区。
- **多行选区矩形合并**：同一标注的多个 rect 排序、去重叠、合并阈值；引文必须是连续文本，不按 rect 拆分；跨页/跨段选区必须有明确拒绝或拆分策略。
- EPUB CFI 序列化与恢复（若使用 CFI）。
- 重复导出判定：无记录 / 记录存在 / 文档被手改 / 文档被删。

### 6.2 Rust 测试

- `reading_read/write/delete`：路径白名单、symlink 拒绝、只读、超限、expectedSha 冲突。
- 备份：包含 `.workbench/reading/**`、仍排除 history/trash/其它 workbench。
- 协议：`.epub` MIME、Range、越界与 symlink 拒绝。

### 6.3 集成与手工验收

- 从 Finder 拖入 PDF/EPUB → 媒体库可见 → 打开 → 标注 → 关闭 → 重开 → 标注还在。
- 从画布 media/doc 节点双击 → 阅读器；标注后回画布再打开。
- 导入知识库 → 编辑器打开笔记 → 标注顺序正确 → 再改标注 → 重复导入按预期。
- 只读库 / 磁盘满 / 文件被外部删除 / 损坏 EPUB / 加密 PDF：都要有可读提示。
- macOS 打包版 + Windows 打包版各跑一遍。

### 6.4 性能门槛（写死）

- PDF 首屏可交互 ≤ 3s（本机 300 页样例）。
- 连续滚动 60 秒无内存持续增长（允许缓存，但不得线性泄漏）。
- 单书 1000 条标注时，侧栏与高亮渲染不卡顿。
- EPUB 20 章切换 ≤ 300ms。
- 标注保存 debounce ≤ 1s，失败必须显式提示，不静默丢失。

### 6.5 安全验收

- 打包版 CSP 无 `unsafe-eval`。
- EPUB 内脚本不执行、外链不发请求。
- PDF.js 不执行 PDF 内嵌 JS。
- 标注路径无法越出 `.workbench/reading/`。
- `pnpm audit --audit-level=high` 与 `cargo audit` 全绿。

---

## 7. 风险与限制

| 风险 | 影响 | 处理 |
|---|---|---|
| PDF.js 版本选错/默认构建兼容性不足 | 页面永远渲染中、标注层不可见 | 已锁定 6.5.438 legacy build；M2 仍要 Windows WebView2 验收 |
| PDF.js worker 在打包 CSP 下被拦 | PDF 无法渲染 | M0 已验证 self-host worker 可加载；继续每阶段打包验收 |
| `media://` fetch 被 CSP/CORS 拦 | PDF/EPUB 打不开，且可能只表现为「加载中」 | M1 同时加 `connect-src media:` 与协议 CORS 头；两者缺一不可 |
| EPUB 引擎 iframe/blob 被 CSP 拦 | EPUB 无法阅读/标注 | M0 验证；降级自研渲染或 EPUB 只读 + 后移标注 |
| EPUB 外链图片/字体/CSS 泄露阅读行为 | 隐私泄漏 | 资源预清洗 + CSP 双保险；M0 用零外部请求验收 |
| 误用 InlineView / 开启书籍脚本 | 书籍脚本触及主文档 | 禁用 InlineView；`allowScriptedContent: false` 写死；代码评审逐项检查 |
| Readest 参考代码许可证不兼容 | 许可证污染 | 只参考行为与安全策略，不复制代码（Readest 为 AGPL-3.0） |
| WKWebView 与 WebView2 行为差异 | Windows 标注偏移/CFI 失效 | 每阶段双平台抽查；锚点用归一化坐标 |
| 扫描版 PDF 无文本层 | 无法选中高亮 | 明确提示「该页无可选文本」；OCR 放到 1.6+ |
| 加密 PDF / DRM EPUB | 打不开 | 可读错误；不绕过保护 |
| 内容寻址导致换文件后标注失联 | 标注变孤儿 | 文档说明；`orphan` 标记；不做自动重绑 |
| 旧 PDF 没有原文件名 | 书名是 hash | 阅读器内可编辑标题；首次导入后持久化 |
| `.workbench` 备份例外被滥用 | 备份边界模糊 | 只允许 `reading/` 子目录，测试钉死 |
| 1.5.0 范围过大 | 延期/质量下降 | M0 设降级门；EPUB 标注可作为 1.6.0 候补，但需你确认 |
| 标注 JSON 并发写 | 覆盖 | 单书单窗口 + `expectedSha`；冲突提示重载 |

---

## 8. 对你列出事项的逐条裁决

| # | 你列的内容 | 裁决 | 版本 |
|---|---|---|---|
| 1 | 网页抓取仅 UTF-8；显式非 UTF-8 报错 | **维持**。现代页面以 UTF-8 为主；编码探测会引入额外依赖与误判，收益低。写进已知限制，不投入 1.5.0。 | 不排期 |
| 2 | 不支持登录态、Cookie、POST、JSON API、RSS、轮询 | **维持**。要支持这些等于内置浏览器会话，违背「受控取字节」边界。 | 不排期 |
| 3 | HTML 表格降级纯文本；图片仅保留 alt | **1.6 候选**。表格转 Markdown、图片转可选的本地下载/占位，需重新评估安全与体积；不在 1.5.0 动抓取链路。 | 1.6.0 候选 |
| 4 | 各节点状态行提示色未统一 | **纳入 1.5.0 收尾**，不单独发 1.4.1。 | 1.5.0 |
| 5 | 「对于节点的新增：」为空 | **无法裁决**。需要你补充具体节点名称/输入/输出/是否写文档。当前建议候选是「书籍/阅读节点」（输出标注 Markdown），但**不默认纳入 1.5.0**。 | 待你补充 |
| 6 | 实验性：第二套语言 / VR | **待明确含义**：若指 VR/空间交互 → 后置到 2.0.0 实验轨（1.5–1.7 稳定后，独立做 2–3 轮方案修订）；若指 i18n → 走既有 X7 预留位。两者都不进入 1.5.0 代码。 | 待明确 |
| 备注 1 | 工作台支持多数格式，但不需要太多 | 采用 §3.1 边界：Markdown / PDF / EPUB / HTML + 现有媒体；不做 Office / MOBI / DRM。 | 1.5.0 |
| 备注 2 | 查看是否已有其它方案 | 见 §9。结论：PDF.js + 侧车标注 + Markdown 导出是成熟组合；EPUB 用 epub.js 系或 Readium；不建议写回 PDF 本体。 | 调研 |

---

## 9. 已有方案调研（你没想到的部分）

### 9.1 PDF 标注的四种路线

| 路线 | 代表 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|
| 原生系统阅读器 | macOS PDFKit / Quick Look / 预览 | 零依赖、渲染最好 | iframe 内无法做应用级标注与导出 | 只保留为「打不开时」的兜底 |
| PDF.js + 自绘高亮层 | Mozilla PDF.js、Obsidian Annotator、PDF++ | 可控、跨平台、能拿文本坐标 | 需要自己做选区/坐标/侧栏 | **采用** |
| 现成 React 高亮组件 | `react-pdf-highlighter` 系 | 起步快 | 样式/状态耦合，二次定制不一定省 | 备选，不默认引入 |
| 写回 PDF 本体 | PDFKit `PDFAnnotation`、`pdf-lib`、Obsidian「导出带标注 PDF」 | 其它阅读器可见、可分享 | 会改原文件；与内容寻址冲突；实现复杂 | 1.7+ 的「另存为带标注 PDF」候选 |

### 9.2 EPUB 的四种路线

| 路线 | 代表 | 许可证 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|---|
| epub.js 系 | `epub.js` / `@likecoin/epub-ts` | BSD-2 | spine/CFI/annotation API 完整；生态成熟 | iframe/CSP 风险；epub.js 原版维护放缓 | **首选验证** |
| Readium Web | `@readium/*` | BSD-3 | 规范覆盖最全、可扩展 LCP | 体量大、学习成本高 | 需要 DRM/复杂出版时再评估 |
| foliate-js | foliate-js | MIT | 现代、功能强 | 官方声明 API 不稳定 | 不作为生产依赖 |
| 自研轻量渲染 | JSZip + OPF + 清洗 HTML | 自有 | CSP 可控、同 DOM 选区简单 | 排版/CFI/脚注要自己补 | **M0 失败时的降级** |

### 9.3 标注数据模型与产品先例

可复用的成熟做法：

- **侧车标注**：Obsidian Annotator / PDF++ / Local PDF Annotator 都把标注放在独立文件或插件目录，不改原 PDF；导出 Markdown 时按页/章节组织引文与备注。
- **W3C Web Annotation**：用 `TextQuoteSelector`（引文 + 前后文）、`TextPositionSelector`、`RangeSelector` 描述锚点；Hypothesis 使用该模型。我们的 PDF 矩形 + EPUB CFI 是其简化变体，未来可映射导出。
- **EPUB CFI**：epub.js/Readium 的标准定位方式；比字符偏移更抗重排。
- **Zotero / Readwise / MarginNote / BookxNote**：都证明「阅读标注 → Markdown/知识库」是高频需求；差异在同步与 PDF 写回。

### 9.4 Tauri v2 先例：Readest

- Readest 是基于 Tauri v2 的开源阅读器，支持 EPUB/PDF/多格式，已有高亮、备注、跨端同步；证明「Tauri v2 + PDF.js + EPUB 引擎」在桌面端可行。
- 它处理过 WebView 拒绝书籍内联脚本/事件处理器的问题，说明安全策略不能只靠 CSP，还要有内容清洗与渲染层约束。
- **许可证：AGPL-3.0**。Ember 只把它作为行为与安全策略的参照，不复制任何代码、样式或资源；M0 对照项仅限：iframe 沙箱策略、worker 加载方式、标注坐标持久化、脚本/事件拦截。
- 参照价值：少走「iframe 能否用、worker 怎么托管、CFI 怎么存」的试错弯路，但最终实现必须是 Ember 自己的模块。

### 9.5 结论

- 不自创标注格式；采用「侧车 JSON + Markdown 导出」这一已被多个 Obsidian 插件验证的组合。
- 不把标注写进 PDF 本体；保持媒体内容寻址的不可变语义。
- EPUB 先用成熟引擎，CSP 不通再自研；不把「自研渲染器」当第一选择。
- 预留未来「导出带标注 PDF」与「W3C Annotation 导出」，但 1.5.0 不实现。

---

## 10. 本地 AI 路线

### 10.1 本地 AI 能走到哪一步

结论：**可以走到「完全离线的个人知识助手」**，瓶颈在模型能力与硬件，不在 Ember 的架构。Ember 已经具备三个关键前提：

1. 明文 Markdown，可索引、可引用、可回滚；
2. Rust 侧已有本地/公网 provider 分流与流式传输；
3. 画布可以把「检索 → 提炼 → 汇总」串成可复用流程。

本地 AI 目前「存在感低」的原因不是能力不够，而是**入口太少**：只有 AI 面板与画布节点，没有进入阅读、搜索、整理这些高频场景。

### 10.2 分层路线

| 层 | 能力 | 依赖 | 建议版本 |
|---|---|---|---|
| L0 当前 | 本地/云端对话、画布 AI 节点、翻译 | Ollama / OpenAI 兼容端点 | 已有 |
| L1 检索增强 | 文档/标注分块向量化、语义搜索、书中问答（带页码/CFI 引用） | Ollama embeddings（如 bge-m3 / nomic-embed-text）+ 本地向量索引 | 1.6.0 |
| L2 多模态 | 扫描版 PDF OCR、图片理解、语音朗读/听写 | macOS Vision / 本地视觉模型 / 系统 TTS | 1.6.x–1.7.0 |
| L3 代理化 | 画布多步代理：检索、读文档、生成笔记、等待确认 | 本地工具调用 + 显式确认 | 2.0.0 前评估 |

### 10.3 与阅读/标注结合的具体功能（1.6.0 候选）

1. **选中即问**：阅读器选中一段 → 「解释 / 翻译 / 生成备注 / 找相关笔记」，全部走本地模型。
2. **书中问答**：基于当前书的分章索引 + 标注，回答时引用页码/CFI，可跳回原文。
3. **跨书语义检索**：搜「我读过的关于注意力机制的内容」，返回文档片段与标注，不依赖关键词。
4. **自动标签 / 关联建议**：读完一章后建议标签与相关旧笔记，用户确认后写入 frontmatter。
5. **标注摘要**：把一本书的标注聚合成主题大纲，作为导出 Markdown 的增强版。
6. **本地校对/改写**：对导出的阅读笔记做本地润色，默认不自动写回。

这些功能的共同点：**AI 出现在阅读与整理的现场**，而不是要求用户先打开一个聊天面板。

### 10.4 硬件与降级

- 统一通过 Ollama / OpenAI 兼容端点接入，不绑定单一模型；
- 启动时探测本地端点与模型列表，未配置时功能隐藏而非报错；
- 向量索引按「每篇文档一个向量 + 每章一个向量」起步，控制内存；不足时再上 sqlite-vec / LanceDB；
- 所有 AI 结果标注「本地生成」或「云端生成」，让用户知道数据是否出本机；
- 本地 AI 永远不是阅读/标注的硬依赖：关掉 AI，阅读器仍完整可用。

### 10.5 版本建议

- **1.6.0** 只做 L1：语义索引 + 书中问答 + 选中即问。先把「本地 AI 在阅读现场」这件事做扎实。
- L2 的 OCR 单独评估：macOS Vision 质量好但需 Rust FFI；本地视觉模型则受显存限制。不要在 1.5.0 混入。
- L3 代理化必须等到画布执行语义、取消、确认、审计都稳定后再谈。

---

## 11. 更远：节点扩展与实验轨

### 11.1 节点新增（你留空的那项）

在没有具体节点定义前，不擅自扩画布 schema。当前唯一与本方案自然相关的候选是：

**书籍/阅读节点（book / reading node）**

- 输入：无（或上游文本作为筛选条件）；
- 输出：该书的标注 Markdown → 文本节点 / 文档节点；
- 用途：把「读一本书 → 标注 → AI 提炼 → 汇总」接进画布；
- 成本：新增节点 = schema + 投影 + 工厂 + 渲染 + 菜单五触点，画布 schema 需升 v5；
- 建议：**1.6.0 候选**，不纳入 1.5.0；等你补充节点清单后再做 ADR。

### 11.2 实验轨：第二套语言 / VR

无论你指的是「第二套交互语言」还是「VR/空间界面」，都不应在 1.5.0 动：

- 它会同时触碰画布引擎、窗口系统、输入模型与视觉规范；
- 需要独立的渲染/交互抽象，不能靠现有 Card/DOM 层硬改；
- 你已明确要求「等一切做完以后进行 2–3 次方案修订」。

因此：

- 归入 **2.0.0 实验轨**；
- 进入条件：1.5–1.7 的核心能力稳定、画布引擎技术债收敛、至少完成 2 轮独立 RFC；
- 不与 1.5.0 的阅读标注共享代码路径，避免把实验风险带进主线。

> 如果你说的「第二套语言」其实是指 i18n（多语言界面），那它属于既有 X7 预留位，应单独立项，不放进 VR 实验轨。请在评审时明确。

---

## 12. 决策登记（2026-11-29 评审后）

| # | 项目 | 结论 | 状态 |
|---|---|---|---|
| 1 | 跳过 1.4.1，直接 1.5.0 | 同意；状态色并入 1.5.0 | 已确认 |
| 2 | PDF 替换 iframe | 同意；改用 **legacy build**，M0 实测后锁定精确版本；打包版 worker 必验 | 已确认 |
| 3 | EPUB 引擎 + M0 降级 | 同意；禁用 InlineView、只用 IframeView、脚本关闭；降级前再次确认 | 已确认 |
| 4 | 标注存储 + 备份例外 | 同意；同步更新 contract / vault-format / manifest 说明 | 已确认 |
| 5 | 导出位置 | 库根；后续若反馈杂乱，1.7.0 再加「导出到指定文件夹」 | 已确认 |
| 6 | 重复导出三选一 | 同意；默认「另存为新笔记」 | 已确认 |
| 7 | 标注范围 | 同意；手绘/区域/OCR 后置 | 已确认 |
| 8 | 依赖批准 | 批准；M0 已锁定 `pdfjs-dist@6.5.438`（legacy）与 `@likecoin/epub-ts@0.7.4` | 已确认并锁定 |
| 9 | 节点新增 | 不纳入 1.5.0；若做「书籍/阅读节点」，1.6.0 先立 ADR，不现在扩画布 schema | 已确认 |
| 10 | 本地 AI L1 | 同意方向；1.6.0 立项前单独评审，本轮不锁定 | 已确认 |
| 11 | 第二套语言 | **仍未决**：i18n（走 X7）还是 VR/空间交互（走 2.0.0 实验轨） | 待明确 |

### 12.1 仍未决 / 需补充

1. **第二套语言**：请明确是 i18n 还是 VR/空间交互。它不影响 1.5.0 开工，但影响 2.0.0 的立项方式。
   - 若为 **i18n**：建议在 **1.7.0 之前单独立项**；它是横向能力，越晚迁移成本越高。
   - 若为 **VR/空间交互**：放入 **2.0.0 实验轨**。
   - 两者不混在同一版本；当前「待明确、不阻塞 1.5.0」的处理保留。
2. **节点新增**：你原本想写的节点名称/输入/输出/是否写文档仍为空；1.5.0 不擅自扩 schema。
3. **M0 后的版本锁**：`pdfjs-dist` 的精确版本要等 M0 实测结果，不在本文件中提前写死。
4. **导出 frontmatter**：`source` / `sourceHash` / `sourceFormat` 若不在 `doc-model` 现有 schema 中，M1 必须确认走 **extras 保留** 还是 **同步扩 schema**，避免导出后编辑器 frontmatter 校验报错或字段被丢弃。

---

## 13. 当前状态与下一步（M0 / M1 / M2 已完成）

M0 已完成，记录见 `docs/m0-reading-validation.md`：

- 锁定 `pdfjs-dist@6.5.438`（legacy build）与 `@likecoin/epub-ts@0.7.4`；
- 打包版 production CSP 下 worker、文本层、CFI、脚本阻断均通过；
- 发现并验证两个必须带入 M1 的运行时改动：
  1. `connect-src` 加入 `media: http://media.localhost`；
  2. `media://` 协议返回 CORS 头（来源白名单，不能用 `*`）。
- 无 CSP 违规、无外部请求；EPUB 引擎本身不清洗远程资源，M1 必须做资源预清洗。

M1 已完成（2026-11-29），记录见 `docs/m0-reading-validation.md` §6：

- CSP / CORS 正式落地：来源白名单、`Vary: Origin`、preflight、暴露 Range 头；非白名单 403；
- EPUB 判型改为 ZIP + stored `mimetype` + `application/epub+zip`，不再只看扩展名；
- `.workbench/reading/<hash>.json` + 4 条 IPC（`reading_read/write/list/delete`）定稳，4 MiB 上限、原子写、symlink 拒绝、`expectedSha` 三态；
- 媒体库「导入文档」支持 PDF/EPUB，标题优先阅读记录、回退文件名；EPUB 打开为占位，不挂坏 iframe；
- 备份唯一例外 `.workbench/reading/`，manifest 版本保持 1；
- `cargo test --lib` 352 passed；`pnpm typecheck` / `pnpm test` / `pnpm build` / `pnpm audit:deps` 全通过。

M2 已完成（2026-11-29），记录见 `docs/m2-reading-validation.md`：

- 阅读器浮窗 `reader/<hash>`（单书单窗口），媒体库文档卡双击 PDF 进入；PDF.js `6.5.438` legacy build 自托管 worker/cmaps/standard_fonts；
- 连续滚动 + 可见页渲染 + 文本层 + 4 色高亮/备注 + 按页分组侧栏 + 页码/缩放/适宽；
- 标注与进度 600 ms 防抖写回，4 MiB 上限、`expectedSha` 三态、`E_CONFLICT` 按 id 合并后重试一次；关闭回收只调 `loadingTask.destroy()`；
- 生产 CSP 补 `font-src 'self' data:`，解决应用 UI data 字体被拦截；
- 静态验证：`pnpm typecheck` / `lint` / `gate` / `test`（1962 passed）/ `build` / `verify:spatial` / `audit:deps`、`cargo test --lib`（352 passed）全通过；`pnpm tauri build --debug --bundles app` 成功（49.99 MiB）；
- 手工矩阵：1 页 PDF 渲染/选区对齐/缩放/重开保留、300 页首屏、中文与内嵌字体通过；300 页跳页与滚动、扫描版提示、只读库、记录冲突、关闭后 worker 释放均已复测；
- M3 入口门 G1–G4 复核完成（2026-11-29，`docs/m2-reading-validation.md` §4）：300 页首次打开到可交互 ≈0.10 s；重开后侧栏 `标注 1` 且 Page 150 高亮可见；`/Rotate 90` 页提示并退出标注模式；适宽 → 放大首档 69% 且页码不漂移；同 id 冲突按 `updatedAt` 较新者胜并给 UI 提示。

下一步：

1. M3：EPUB 渲染与资源预清洗、iframe 隔离复核、EPUB 书名 OPF 回填、DRM/加密 PDF 提示、画布文档节点接入阅读器；任务清单见 `.trae/specs/m3-epub-reader/tasks.md`（G1–G4 已在 M2 收尾完成）。
2. 将本方案中确认的部分并入 `PLAN.md`（§10 扩展点 / 新增路线节），保留本文件作为评审记录；
3. 按需新增 ADR：
   - `docs/adr/0004-reading-and-annotation.md`：阅读器选型（PDF.js legacy / EPUB 引擎 / 安全边界）、标注存储、导出语义；
   - `docs/adr/0005-version-1.5.md`：跳过 1.4.1 的决策与门槛；
4. 更新 `CHANGELOG.md` 1.4.0 的已知限制行：把「计划 1.4.1」改为「并入 1.5.0」；
5. Windows WebView2 实机验证（M5 前）。

---

## 14. 调研来源

- [Readium Project Goals](https://readium.org/about/project_goals.html/) — EPUB 2/3 支持范围与 BSD 许可
- [Readium Web](https://readium.org/web/) — BSD-3 许可
- [foliate-js](https://johnfactotum.github.io/foliate-js/) — MIT，但官方声明 API 不稳定
- [@likecoin/epub-ts](https://likecoin.github.io/epub.ts/) — epub.js 的 TypeScript 维护分支，BSD-2
- [pdfjs-dist (npm)](https://www.npmjs.com/package/pdfjs-dist) — Apache-2.0
- [Obsidian Annotator](https://community.obsidian.md/plugins/obsidian-annotator) — PDF 标注与导出先例
- [PDF Annotator for Obsidian](https://community.obsidian.md/plugins/local-pdf-annotator) — 侧车标注 + Markdown 笔记先例
- [PDF++ Exporter](https://community.obsidian.md/plugins/pdfplus-exporter) — 标注写回 PDF 的另一种路线
- [EPUB CFI 规范](https://idpf.org/epub/linking/cfi/epub-cfi-20140227.html) — EPUB 定位标准
- [epub.js Annotations 文档](https://deepwiki.com/futurepress/epub.js/5.1-annotations-system) — `highlight` / `markClicked` API
- [Readest 官网](https://readest.com/) — Tauri v2 阅读器行为参照（AGPL-3.0，只参考不复制）
- [Readest 介绍](https://readest.com/blog/introducing-readest) — 跨平台 EPUB/PDF 阅读与标注能力
- [PDF.js Getting Started](https://mozilla.github.io/pdf.js/getting_started/index.html) — legacy / modern prebuilt 构建说明