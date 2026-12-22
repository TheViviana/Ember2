# ADR 0004 · 阅读器选型、标注存储与导出语义

状态：已采纳（补记 2026-12-23，覆盖 1.5.0 阅读与标注能力）

## 背景

1.5.0 需要把 PDF / EPUB 从「只读查看」升级为「可阅读、可标注、可导出」的一等入口。
决策在 [roadmap-v1.5.md](../roadmap-v1.5.md) 评审中形成，实施后未单独沉淀 ADR；本文件补齐。

## 决策

1. **PDF 渲染**：使用 `pdfjs-dist@6.5.438` 的 **legacy build**，自托管 worker / cmaps / standard_fonts。
   放弃系统原生 PDFKit iframe（无法做 DOM 级文本选区与高亮层）；legacy build 覆盖旧 Chromium 兼容。
   生产 CSP 保持 `script-src 'self'`，显式 `isEvalSupported: false`，不放开 `unsafe-eval`。
2. **EPUB 渲染**：使用 `@likecoin/epub-ts@0.7.4`，**只用 IframeView**（`srcdoc`，脚本与弹窗关闭），
   禁用 InlineView；章节 Document 渲染前经应用层远程资源预清洗，阻断外链图片/字体/CSS 泄露。
   书内自带字体默认不加载，统一使用应用阅读字体（避免放开 `font-src media:` 与不可控排版）。
3. **标注与进度存储**：`.workbench/reading/<hash>.json`，单书记录元数据、进度、标注与上次导出。
   不写入 `media/doc/`（会被 `media_list` 当作内容条目），也不进入文档树。
   记录 4 MiB 上限、原子写、symlink 拒绝、`expectedSha` 三态；`E_CONFLICT` 按标注 `id` 合并后重试一次，
   同 id 取 `updatedAt` 较新者。删除写墓碑（`deletedAt`），孤儿记录由知识库「清理孤儿记录」入口回收。
4. **备份**：备份唯一例外地纳入 `.workbench/reading/`，manifest 版本保持 1。
5. **导出**：导出到库根同名 `.md`（重名自动 `-2`）；正文为章节/页码标题 + 引文 + 备注。
   未手改则静默更新；已手改则三选一（另存 / 覆盖 / 取消），不吞用户手写内容。
   不导出阅读进度与颜色值。

## 安全边界（必须保持）

- EPUB iframe 的 `sandbox` 使用 `allow-same-origin` 且**不开启脚本**；一旦开启脚本，沙箱可被突破。
- `connect-src` 必须包含 `media:` 与 `http://media.localhost`（Windows），`media://` 协议返回来源白名单 CORS 头。
- 阅读器单书单窗口（窗口 id `reader/<hash>`）；记录并发是「单书单窗口 + `expectedSha` 乐观并发」，
  不是多窗口安全。若未来出现同书多窗口或画布节点与阅读器同时编辑，需升级为更细粒度锁或显式冲突提示。

## 未采纳 / 暂缓

| 方案 | 结论 | 理由 |
|---|---|---|
| 原生 PDFKit iframe | 不采纳 | 无 DOM 文本层，无法做选区高亮 |
| `react-pdf-highlighter` | 不引入 | API 与样式耦合强，二次定制成本未必低 |
| EPUB InlineView | 禁用 | 脚本与样式污染风险，难与 CSP 对齐 |
| `pdf-lib` / 带标注 PDF 导出 | 1.7+ 再评估 | 当前导出 Markdown 已满足知识库闭环 |
| 阅读记录多窗口并发锁 | 暂缓 | 当前单书单窗口；限制已写入契约与文档 |

## 已知限制（保持显式）

- 旋转页（`page.rotate % 360 !== 0`）不建文本层、不接受选区与标注，显示「该页已旋转，暂不支持标注」。
- PDF 不支持跨页选择（提示按单页选择）；EPUB 不支持跨章节选择（提示分章高亮）。
- 手绘墨迹、区域框选、OCR 后置；OCR 仅 macOS Vision，Windows 回退原生文本层。

## 后果

- 阅读数据与备份、导出、健康检查共享同一 `.workbench/reading/` 事实源。
- 任何放宽 CSP、iframe sandbox 或书内字体加载的改动都必须先改本 ADR 与 `docs/contract.md`。
