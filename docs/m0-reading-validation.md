# M0 阅读器技术验证记录

> 状态：**通过（有条件）**
> 日期：2026-11-29
> 范围：PDF.js legacy build、EPUB 引擎、打包版 CSP、`media://` 资源、Readest 行为对照。
> 纪律：M0 只做验证与版本锁定，不写生产代码；本文件记录「假设 / 实际 / 结论 / 后续动作」。

## 0. 环境

| 项 | 值 |
|---|---|
| macOS | 26.x（本机） |
| 芯片 | Apple Silicon（arm64） |
| Node | v24 |
| pnpm | v12 |
| Tauri | v2.12.5 |
| 构建类型 | `tauri build --debug --bundles app`，production CSP（非 `devCsp`） |
| 样例 PDF | 浙江省人工智能标准化建设指南（2026 版），22 页，296,996 bytes |
| 样例 EPUB | 目标与利润_中文版，80,204 bytes，16 个 spine 项 |
| 合成 EPUB | `evil.epub`：含脚本、`onerror`、远程图片、远程字体、`@import`、本地 1×1 PNG |

## 1. R1：PDF.js 版本验证

**假设**：先试 6.x legacy build；打包版 worker 可加载、文本层可选、标注矩形对齐则锁定；否则退 4.x。

| 记录项 | 结果 |
|---|---|
| 尝试版本 | `pdfjs-dist@6.5.438`（legacy build） |
| 构建入口 | `pdfjs-dist/legacy/build/pdf.mjs` + `pdf.worker.min.mjs` |
| worker 加载方式 | `?url` 导入 + `GlobalWorkerOptions.workerSrc` |
| 打包版 worker 路径 | `/assets/pdf.worker.min-B5Yc7dP4.mjs`（self-hosted） |
| 打包版 worker 是否加载 | **是** |
| 文本层选区是否可用 | **是**；44 个 text span，可生成 Range |
| 跨行选区矩形合并 | **是**；10 个 raw rects → 6 个 merged rects，引文连续 91 字符 |
| 缩放/滚动后矩形是否对齐 | 本次未做缩放/滚动矩阵；矩形坐标基于 viewport 归一化，M1 继续验证 |
| 首屏渲染耗时 | 冷 61ms / 热 30ms（22 页样例，debug 包，非 300 页压力值） |
| 失败点 | 无阻断项；`pdf.destroy()` 不存在，清理应使用 `task.destroy()`（实现注意点） |
| 最终锁定版本 | **`pdfjs-dist@6.5.438`，legacy build** |
| 是否需要退 4.x | **否** |

**结论**：6.x legacy build 在 macOS WKWebView + 生产 CSP 下通过；锁定 6.5.438。M2 仍需补 300 页压力、缩放/滚动矩阵、Windows WebView2 验收。

## 2. R2：预清洗与 CSP 一致性

**假设**：预清洗是应用层阻断，CSP 是最后防线；两者必须行为一致。

### 2.1 预清洗清单（M1 必须实现）

| 资源 | 放行 | 阻断 | 处理方式 |
|---|---|---|---|
| 章节 HTML 相对图片 | 是 | — | 由 epub 引擎从归档解出为 `blob:`；不直接走 `media://` |
| `data:` 内联图片 | 是 | — | 保留 |
| `http(s)` 远程图片 | — | 是 | 移除 / 替换占位；引擎自身不会清洗 |
| 远程字体 / `@font-face` | — | 是 | 移除；使用应用阅读字体 |
| `@import` / 外部 CSS | — | 是 | 移除 |
| 脚本 / 事件属性 / 表单 | — | 是 | 移除；引擎默认不执行脚本 |
| `javascript:` / `file:` URL | — | 是 | 移除 |

### 2.2 打包版 CSP 实际配置（已验证）

- 基线：生产 `csp` 的 `connect-src` **不包含** `media:`。
- 结果：`fetch('media://...')` 被 CSP 拦截，`securitypolicyviolation` 报 `connect-src`；`<img src="media://...">` 可以加载。
- 加入 `connect-src 'self' media: http://media.localhost ipc: http://ipc.localhost` 后：PDF 296,996 bytes、EPUB 80,204 bytes 均可 `fetch`，无 CSP 违规。

**结论**：`fetch/XHR` 读取 `media://` 必须同时满足：

1. 生产 CSP `connect-src` 加入 `media: http://media.localhost`；
2. `media://` 协议响应带 CORS 头（否则报 `Load failed`，且不一定产生 CSP 违规）。

### 2.3 一致性验证

| 场景 | 预清洗行为 | CSP 行为 | 是否一致 |
|---|---|---|---|
| 远程图片 | 引擎未清洗；URL 被错误拼接为 `https://example.com/blob:...` | CSP 拦截；`naturalWidth=0`；无外部请求 | 结果一致（都阻断），但预清洗仍必须做，不能依赖引擎 |
| 本地图片 | 从归档解出为 `blob:` | 放行；`naturalWidth=1` | 一致 |
| 远程字体 | 引擎未清洗；CSP 拦截 | 通过 | 需在 M1 预清洗中移除 |
| 脚本 / 事件属性 | `allowScriptedContent:false` + sandbox 阻断 | 未执行（`__m0Pwned` 为 null） | 一致 |
| `media://` 章节 | 不走该路径；章节以 `srcdoc` 渲染 | — | 需按实际架构记录 |

## 3. R3：EPUB iframe 内 `media://` 解析

**假设**：epub.ts 在 iframe 中渲染章节时，`media://` 相对资源能在 iframe 文档的 base URL 下正确解析。

| 记录项 | 结果 |
|---|---|
| 引擎版本 | `@likecoin/epub-ts@0.7.4` |
| iframe 类型 | `srcdoc` iframe；无 `src` |
| iframe sandbox | `allow-same-origin`（脚本未开启） |
| InlineView | **未使用**（`isInlineView: false`） |
| iframe base URL | `tauri://localhost/EPUB/chapter_01.xhtml`（`srcdoc` 继承应用 origin） |
| 章节 HTML 加载 | **是**；`chapter_01.xhtml` 15 个 `<p>` |
| 章节图片加载 | **是**；本地图片被解出为 `blob:tauri://localhost/...`，`naturalWidth=1` |
| CFI 高亮 | **是**；`epubcfi(/6/10!/4/4,/1:0,/1:208)`，`markReturned: true` |
| 高亮渲染位置 | **父容器 SVG overlay**（`containerSvgCount: 1`），不在 iframe 文档内；实现时不能只在 iframe 内查询 `.m0-hl` |
| 备注点击回传 | 未验证点击事件；M3 用 `markClicked` 补测 |
| 字号变化后高亮位置 | 未验证；M3 补测 |
| `media://` 归档加载 | 加入 CSP `media:` + CORS 后可 `fetch`；章节资源不再走 `media://` |
| 失败点 | 无阻断项；`new URL('chapter_01.xhtml', 'media://.../sample.epub')` 会得到 `.../m0/chapter_01.xhtml`，但这不是 epub.ts 的资源加载方式 |

**结论**：

- `media://` 只用于**读取 `.epub` / `.pdf` 归档本身**；EPUB 内部资源由引擎从归档解出为 `blob:`，不需要 `media://` 相对路径。
- EPUB 高亮 overlay 在父容器，不在 iframe；事件与定位实现要按引擎实际 DOM 来。
- 仍需应用层预清洗；引擎不会替我们清洗远程资源。

## 4. R4：Readest 参考声明

- 参考对象：Readest（Tauri v2 阅读器）。
- 参考范围：iframe 沙箱策略、worker 加载方式、标注坐标持久化、脚本/事件拦截。
- **声明：仅参考行为与架构，未复制任何代码、样式或资源。**
- Readest 许可证：AGPL-3.0；与本项目许可证不兼容，后续审计如发现相似代码需立即回溯。

## 5. M0 结论

**通过，但有 2 个必须带入 M1 的运行时改动：**

1. 生产 CSP `connect-src` 加入 `media: http://media.localhost`；
2. `media://` 协议响应增加 CORS 头；不能只改 CSP。正式实现必须使用**来源白名单**（`tauri://localhost`、`http://tauri.localhost`、dev 的 `http://localhost:5173`），并加 `Vary: Origin`；`Access-Control-Expose-Headers` 至少包含 `Content-Length, Content-Range, Accept-Ranges, Content-Type`。

**已锁定版本：**

- `pdfjs-dist@6.5.438`（legacy build）
- `@likecoin/epub-ts@0.7.4`

**带入 M1 / M2 / M3 的注意项：**

- PDF 清理用 `loadingTask.destroy()`，不是 `pdf.destroy()`。
- PDF 跨行选区：raw rects 需合并；引文连续，不能按 rect 拆分。
- EPUB 只用 `IframeView`，禁用 `InlineView`，`allowScriptedContent: false` 写死。
- EPUB 资源预清洗必须实现；引擎对绝对远程 URL 的改写不可信。
- EPUB 高亮 overlay 在父容器；不要只在 iframe 内查询。
- Production CSP 的 `style-src` 对 EPUB 内联样式的实际影响仍需 M3 视觉验收；本次样例可渲染，但未逐项检查排版。
- Windows WebView2、300 页 PDF、扫描版 PDF、字号变化/滚动矩阵均未覆盖，列入 M2/M3 验收。

## 6. M1 变更摘要（2026-11-29）

**状态：已完成。** M1 只落存储地基，不含阅读器与标注 UI。

| 项 | 实现 |
|---|---|
| CSP | 生产 / dev `connect-src` 均加入 `media: http://media.localhost`；生产无 `unsafe-eval` |
| `media://` CORS | 来源白名单（`tauri://localhost`、`http://tauri.localhost`、`https://tauri.localhost`、dev `http://localhost:5173`、`http://127.0.0.1:5173`），非白名单 403；`Vary: Origin`；`OPTIONS` preflight；暴露 `Content-Length/Content-Range/Accept-Ranges/Content-Type` |
| EPUB 判型 | ZIP 本地头 + stored `mimetype` 条目 + `application/epub+zip`；`.epub` 响应 `application/epub+zip` |
| 阅读记录 | `.workbench/reading/<64hex>.json`，schema v1，4 MiB 上限，原子写，逐层拒绝 symlink |
| 4 条 IPC | `reading_read` / `reading_write` / `reading_list` / `reading_delete`，协议已定稳；`expectedSha` 三态，冲突 `E_CONFLICT` |
| 媒体库 | 「导入文档」支持 PDF/EPUB；标题优先阅读记录、回退文件名；显示格式/标注数/进度；EPUB 打开为占位，不挂 iframe |
| 备份 | 唯一例外 `.workbench/reading/<64hex>.json`；其它隐藏项、`history/`、`trash/` 仍排除；manifest 版本保持 1 |

**验证结果（2026-11-29）：**

- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：352 passed / 0 failed。
- `pnpm typecheck`：通过。
- `pnpm test`：通过（含新增 `reading-record`、`applyReadingSummaries`、EPUB 判型与 Finder 用例）。
- `pnpm build`：通过（仅既有 chunk-size / 动态导入警告）。
- `pnpm audit:deps`：No known vulnerabilities found。

**M1 未覆盖（继续留在 M2/M3）：**

- 真实打包态 `fetch('media://...')` 回归：M1 只有协议层单测 + 手工冒烟；**已由 M2 门补验通过（200 / application/pdf / 596 B，无 CSP/CORS 报错），见 [m2-reading-validation.md](m2-reading-validation.md) §1。**
- Windows WebView2 的 Origin 与 CORS 实机验证；白名单已预留 `http://tauri.localhost` / `https://tauri.localhost`。
- 300 页 PDF 压力、扫描版 PDF、字号变化 / 滚动矩阵、DRM / 加密 PDF。
- EPUB 渲染、预清洗与 iframe 视觉验收；M1 的 CORS 只放行 `media://` fetch，未放松 EPUB iframe 的 `sandbox=allow-same-origin`。
- 旧媒体不批量补 reading 记录；未记录时标题回退 `<hash>.<ext>`。

## 7. 未决 / 后续

- `source` / `sourceHash` / `sourceFormat` 的 frontmatter 归属：M1 确认 extras 或扩 schema。
- 标注存储与备份：`.workbench/reading/` + 备份唯一例外，M1 实施。
- i18n 若成立，1.7.0 前单独立项；VR/空间交互归 2.0.0 实验轨。