# M2 验收记录（PDF 阅读 + 标注）

> 规格：`.trae/specs/m2-pdf-reader/spec.md`
> 环境：macOS arm64，Tauri 2.12.5，`pdfjs-dist@6.5.438`（legacy），库 `/Users/zero/Documents/EmberVault`。
> 使用构建：`pnpm tauri build --debug --bundles app`（内嵌生产 CSP），
> 可执行文件 `src-tauri/target/debug/bundle/macos/Ember.app/Contents/MacOS/ember`。

## 1. Day-1 门

### G4 dev origin 一致性

静态核对通过：`src-tauri/tauri.conf.json` 的 `build.devUrl = http://localhost:5173`；
`src-tauri/src/vault/protocol.rs` 的 `CORS_ORIGINS` 含 `http://localhost:5173` 与 `http://127.0.0.1:5173`。无需改动。

### G2 M1 UI 冒烟（通过）

| 断言 | 结果 |
|---|---|
| 设置 → 知识库与媒体库 → 媒体库 → 导入 PDF/EPUB | 通过；文件框侧栏 Downloads → `ember-smoke` 选择文件 |
| 文档卡标题 | `smoke`（去扩展名） |
| 文档卡副行 | `PDF · 0 条标注` / `EPUB · 0 条标注`；列表计数 `全部（2）/文档（2）` |
| 错误条 | 无 |
| `.workbench/reading/` 落盘 | 2 个 `<hash>.json`，`schemaVersion: 1`，`media.path` 以 `media/doc/` 开头 |
| EPUB 占位 | 显示「EPUB 已入库」；Console `document.querySelectorAll('iframe').length === 0` |
| PDF 只读查看器 | 加载 `media://localhost/media/doc/60/<hash>.pdf`，显示 `Ember smoke test page` |
| 重开媒体库 | 标题/格式/标注数保持（reading_list 往返） |

落盘证据：

```text
media/doc/60/60d24017…1856.pdf   596 B
media/doc/da/da7c3704…94a5d.epub 1399 B
.workbench/reading/60d24017…1856.json  346 B
.workbench/reading/da7c3704…94a5d.json 349 B
```

导入后 reading 记录标题为源文件名去扩展名（`smoke`），EPUB OPF 书名回填仍按计划留到 M3。

### G1 真实态 `fetch('media://...')`（通过）

Web Inspector（右键 → Inspect Element）Console 执行：

```js
await fetch('media://localhost/media/doc/60/60d240170fe4f18c13076c62752a6e48ed885ac8c592e2a1c6f9985f22971856.pdf')
  .then(async r => console.log('STATUS='+r.status, 'CT='+r.headers.get('content-type'), 'LEN='+(await r.arrayBuffer()).byteLength))
```

结果：`STATUS=200  CT=application/pdf  LEN=596`，与源文件一致；该请求无 CSP/CORS 报错。

补充：

- 首次（文件入库前）同一 URL 返回 404，属未入库，不是协议问题；入库后复测 200。
- Console 仍有一条既有 CSP 报错：应用自身 UI 的 `data:font/woff2;base64,…` 被生产 `font-src 'self'` 拦截。
  该问题在 M2 的 D9 中修复（生产 `font-src 'self' data:`），修复后重跑本页记录。
- Windows WebView2 未实机验证；白名单已预留 `http://tauri.localhost` / `https://tauri.localhost`，留 M5 前补。

## 2. 阅读器手工矩阵

| 项 | 结果 |
|---|---|
| 1 页 PDF 渲染 / 文本层 | 通过：textLayer span 宽度与高亮矩形一致（265.85 vs 265.81 px，SPANRATIO 0.6817） |
| 三击/拖选 → 高亮覆盖整行 | 通过（修复选区读取时机与文本层缩放后）；缩放 144% 仍对齐 |
| 关闭重开后标注/进度保留 | 通过：卡片显示 `PDF · 1 条标注 · 100%`，重开高亮仍在 |
| 300 页 PDF 首屏 | 通过：`1 / 300`，约 1s 内出画面，无长时间白屏 |
| 300 页跳页/滚动 | 通过：页码输入 `150` 回车后内容定位到 Page 150（100% 与 144% 固定比例均验证）；滚动后页码递增到 156，内容跟随；关闭重开定位回 150。 |
| 缩放后页码/对齐 | 通过：1 页 PDF 在 144% 下高亮仍对齐；300 页在 144% 下页面正常渲染、单次回车跳页生效。原「适宽 → 120% 跳变 + 绝对滚动位置漂移」限制已在 M3 入口门 G3 修复（见 §4）。 |
| 扫描版 PDF 提示 | 通过：页面渲染完成后单击灰色区域，≥1.5s 后「该页无可选文本，可能是扫描版」可见（截图与 AX 一致）。 |
| 中文/内嵌字体 PDF | 通过：中文正常渲染、非方框；Console 无 CSP/CORS/worker 报错。CUPS 生成的 PDF 引文含康熙部首，已定向 NFKC 折叠（仅兼容区字符，保留全角标点） |
| 只读库标注 | 通过：第二实例持锁进入只读态（顶栏/状态栏均显示「只读」），阅读器改备注后显示「保存失败」+「知识库为只读，无法保存标注」，磁盘记录 mtime/内容不变。 |
| 记录冲突（外部改记录后再标注） | 通过：阅读器打开后向磁盘记录外部插入 `01JQREMOTE…` 蓝标注，再在阅读器内改备注并保存；保存成功，磁盘同时保留远端标注与新备注，侧栏出现 `remote probe`。 |
| 关闭阅读器后 worker/会话释放 | 代码契约由 `pdf-session` 单测覆盖（只调 `loadingTask.destroy()`、幂等）；运行时多次关闭重开无异常、记录完整。无直接线程级证据，保留为代码契约项。 |

### 2.1 本轮发现并修复的问题

1. **高亮只覆盖行首**：WebKit 多击选区在 `pointerup` 后才最终展开。改为延后一个任务再读 `getClientRects()` 与 `range.toString()`，保证 rects 与引文同源。
2. **文本层宽度小于画布字形**：PDF.js 6 文本层依赖 `--total-scale-factor` / `--min-font-size` / `--font-size` 等 CSS 变量。补齐 tokens 默认值、在 `.page` 内联 `--total-scale-factor = effectiveScale`，并按 pdf.js viewer 规则设置 span 字号与 transform。
3. **工具条跳页不滚动**：`SET_PAGE` 只改状态。跳页统一走 `jumpToken`，并用 `getBoundingClientRect` 计算滚动目标（兼容 offsetParent 不是滚动容器）。
4. **引文兼容字符**：对康熙部首/CJK 兼容表意字做定向 NFKC 折叠，不改变全角标点。

### 2.2 标注记录体量参考（评审非阻塞项）

按当前 `ReadingRecordV1` 形状构造 1000 条 `highlight`，`JSON.stringify` 后按 UTF-8 计字节（含 300 页进度与媒体元数据）：

| 单条内容 | 1000 条总大小 | 每条均 | 4 MiB 约可容纳 |
|---|---|---|---|
| 引文 60 字 / 无备注 / 1 矩形 | 0.40 MiB | 423 B | ≈ 9900 条 |
| 引文 60 字 / 备注 80 字 / 1 矩形 | 0.64 MiB | 673 B | ≈ 6200 条 |
| 引文 200 字 / 备注 200 字 / 3 矩形 | 1.46 MiB | 1531 B | ≈ 2700 条 |

结论：常规摘录远低于 4 MiB；只有「长引文 + 长备注 + 多矩形」同时出现才接近上限。超限时前端只提示不写，不会截断已有记录。

## 3. 未覆盖

- Windows WebView2 实机（M5 前补）。
- DRM / 加密 PDF（不在 1.5.0 范围）。
- EPUB 阅读与 CFI（M3）。
- 观察（非阻塞）：从仍打开着的「知识库与媒体库」设置面板打开阅读器时，阅读器可能位于面板之后且首屏等到首次交互/关闭面板才绘制；关闭面板或点击阅读器后内容立即出现，未复现渲染错误。M3 窗口类型注册时处理层级（置顶阅读器或打开前收起面板）。

## 4. M3 入口门复核（G1–G4，2026-11-29）

环境同 §1；测试库为 `/Users/zero/Documents/EmberVault`，样例 PDF 通过内容寻址直接入库（`media/doc/<2hex>/<sha256>.pdf` + `.workbench/reading/<sha256>.json`），验证后已清理。
计时方法：`AXEnhancedUserInterface` + AX 树轮询（50 ms），从双击卡片第二次 `mouseDown` 起算；「可交互」= 工具栏已就绪且首屏页文本层已出现。

### G1 300 页首次打开 + 重开标注

| 断言 | 结果 |
|---|---|
| 300 页 PDF 首次打开到可交互 | **≈0.10 s**（最终构建冷启动复测 99 ms / 111 ms；样例 101 KB 文本型）。早期构建另两次为 100–146 ms。 |
| 跳页 / 滚动 | 页码输入 150 回车后定位 Page 150；滚动后页码随可见页更新。 |
| 重开定位 | 关闭重开回到 Page 150（保存进度 150），页首位于视口顶部附近（前页余量 ≤ 50 px），页码不漂移。 |
| 重开后标注数 | 侧栏 `标注 1`；媒体库卡片 `PDF · 1 条标注 · 50%`。 |
| 重开后高亮可见 | Page 150 文本行黄色高亮可见，侧栏引文 `age 150 / 300 - Ember read`（截图见下）。 |

证据：`/tmp/g1-highlight.png`（关闭前）、`/tmp/g1-reopened.png`（重开后）；磁盘记录 `annotations.length = 1`、`progress.page = 150`。

### G2 旋转页行为

| 断言 | 结果 |
|---|---|
| 旋转 PDF（`/Rotate 90`）渲染 | 通过：页面按旋转后方向显示（viewport 792×612）。 |
| 提示 | 通过：页内显示「该页已旋转，暂不支持标注」。 |
| 退出标注模式 | 通过：不创建文本层（AX 无文本 span），拖选不出现选区工具条，无法新增高亮；页备注（仅页号锚点）仍可用。 |

证据：`/tmp/g2-rotated.png`。

### G3 缩放状态模型

| 断言 | 结果 |
|---|---|
| 适宽 → 放大首档 | 通过：`fitScale ≈ 0.63` 时首档显示 **69%**（`fitScale × 1.1`），不再跳到 120%。 |
| 缩放后页码漂移 | 修复：Page 150 在 69% 下页码仍为 150；缩放 / 适宽 / 侧栏开合按「可见页 + 页内偏移比例」恢复滚动，不再保留绝对滚动像素。 |
| 双重滚动补偿 | 修复：`.viewport` 设置 `overflow-anchor: none`，避免 WebKit 滚动锚定与自定义锚点叠加导致重开偏移。 |
| 初次定位顺序 | 修复：等视口宽度 / 适宽比例就绪后，在 layout effect 中定位保存页；初次定位完成前 IntersectionObserver 不回报页码，避免「先回报第 1 页」覆盖保存页码。 |
| 备注 | 固定比例之间仍按 1.2 步进；`SET_FIT_SCALE` 由 `PdfViewport` 上报，状态机零 React / 零 IPC。 |

证据：`/tmp/g3-zoom.png`（页码 150 / 69%）。

### G4 同 id 冲突合并

| 断言 | 结果 |
|---|---|
| 合并方向 | 通过：同 id 按 `updatedAt` 较新者胜（last-write-wins），相等时本地优先。 |
| 复现 | 阅读器打开后外部将同一条标注改为 `remote note`（`updatedAt = 08:30:00Z`），阅读器内给同一条加备注 `local note`（`updatedAt` 更早）并触发保存。 |
| 结果 | `E_CONFLICT` → 重读合并 → 磁盘保留 `remote note`；UI 显示「另一窗口修改了同一条标注，已保留较新版本」。 |
| 契约 | `docs/contract.md` §III M2 保存语义已写明方向与提示。 |

### 本轮代码改动

- `pdf-reader-state.ts`：新增 `fitScale` / `SET_FIT_SCALE`；适宽切固定比例首档 `×1.1`。
- `PdfViewport.tsx`：上报 `fitScale`；记录并恢复可见页锚点（滚动采样按帧合并、二分定位）；滚动容器 `overflow-anchor: none`；初次定位等宽度就绪后执行，且定位前不回报页码。
- `PdfPage.tsx`：占位尺寸改为 `scale=1` 基准 × `effectiveScale`（缩放当帧生效）；旋转页提示并退出标注模式。
- `annotation-merge.ts`：同 id `updatedAt` 较新者胜；新增 `sameIdConflicts` 供 UI 提示。
- `ReaderWindow.tsx`：冲突合并后显示一行提示。

### 未覆盖 / 留 M4

- 4 MiB 上限软提示（3 MiB `warning`）或压缩：M4 前决策。
- worker/会话释放 10 次开关观测：M3/M5 性能验收补。
- 同 id 冲突提示仅文本一行，未做「撤销/对比」交互。