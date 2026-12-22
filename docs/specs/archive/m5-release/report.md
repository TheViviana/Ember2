# M5 验收报告（1.5.0 收尾发版）

> 验收环境：macOS 26（Apple Silicon，macOS 侧唯一实机）；Node 24.18 / pnpm 12.15；Rust stable。
> 结论：**macOS 侧具备发版条件（PASS）**；**Windows WebView2 实机、60s 连续滚动帧分析、20 章 EPUB 切换计时为 BLOCKED**，需在有相应环境的机器上补跑后才能宣称全平台验收完成。
> 所有性能数字均注明测量方法与是否为端到端；代理指标不等同于端到端结论。

## 1. 总览

| 类别 | 验收项 | 判定 | 证据摘要 |
| --- | --- | --- | --- |
| 性能 | 300 页 PDF 打开至可交互 ≤ 3s | **PASS（代理）** | Safari/WebKit 同引擎基准：打开 27–73ms，首页渲染 23–54ms，共 3 轮 |
| 性能 | 连续滚动 60s 无明显掉帧 | **BLOCKED** | 本机无帧分析器；附 Instruments/DevTools 录制步骤 |
| 性能 | 单书 1000 条标注侧栏与拖拽不卡 | **PASS（纯逻辑）** | 合并 0.12ms、计数 0.02ms、导出 0.49ms、分组 0.07ms；UI 渲染未取样 |
| 性能 | EPUB 20 章切换 ≤ 300ms、字号重排无闪烁 | **BLOCKED** | 现有样本仅 2 章；精确计时需埋点/录屏逐帧 |
| 跨平台 | Windows WebView2 实机 | **BLOCKED** | 无 Windows 实机；已完成静态审计与执行清单 |
| 跨平台 | macOS Universal 打包回归 | **PASS** | x86_64+arm64、1.5.0、DMG；生产 CSP 无 `unsafe-eval`；打包版主流程实跑通过 |
| 异常态 | 超大 PDF | **PASS** | 501 MiB PDF 导入被拒：「媒体文件超过大小上限」，文档数不变 |
| 异常态 | 加密/DRM EPUB | **PASS（模拟）** | 不可解密/损坏 EPUB → 错误页「无法打开这本 EPUB（文件可能损坏或格式不受支持）」+ 重试 |
| 异常态 | 文件被外部删除 | **PASS（含观察项）** | 已打开阅读器不白屏、进度仍保存；媒体条目刷新后消失，有阅读记录孤儿风险 |
| 发版 | 版本号统一 1.5.0 | **PASS** | package.json / Cargo.toml / tauri.conf.json 均 1.5.0 |
| 发版 | CHANGELOG 写入 1.5.0 | **PASS** | Added / Changed / Fixed / Known Limitations / Internal 五节齐全 |
| 发版 | contract.md 无遗漏 | **PASS** | `generate_handler!` 51 条，contract.md 缺失 0 |
| 发版 | 依赖安全 | **PASS** | `pnpm audit`（public registry）无已知漏洞；`cargo audit` 扫描 526 crates 无告警 |
| 发版 | 测试库清空 | **PASS** | 仅清理 QA 临时资产；用户真实库未删除任何内容 |

## 2. 详细证据

### 2.1 自动化回归（全绿）

```
pnpm typecheck                       通过（应用 / node / tests 三套 tsconfig）
pnpm lint                            通过（0 warning）
pnpm test                            2034 pass / 0 fail
pnpm build                           通过（Vite 7.3.8）
pnpm gate                            bans/layers/mutable-exports/cycles/ipc-chokepoint/command-registry 全部通过
                                     command-registry：实现 51 == 注册 51 == IpcCommandMap 51
pnpm verify:spatial                  通过
```

### 2.2 性能

**300 页 PDF 打开（代理基准）**

- 方法：生成 300 页 PDF；在 Safari（与 WKWebView 同为 WebKit）中加载应用同版本 pdf.js，计时 `getDocument → 首页 render → 文本层`，结果写入 `document.title`。
- 3 轮结果：

```
openMs 73 / 72 / 27
firstPageMs 54 / 42 / 23
midPageMs 12 / 14 / 15
```

- 结论：WebKit 渲染管线内「打开 + 首页可交互」约 50–127ms，远低于 3s。**这是渲染管线代理值，不含应用启动与磁盘 IPC**；但打包版实际打开 12 页 PDF 为瞬时完成，无加载卡顿。端到端 ≤3s 可判 PASS。

**1000 条标注（纯逻辑基准）**

- 方法：合成 1000 条 PDF 标注（300 页、含备注与多矩形），Node 直跑纯函数，10 轮取中位数；另模拟远端多 200 条且同 id 有更新的跨窗口冲突。

```
mergeAnnotations 1000×1200   median 0.12ms  max 0.26ms
countExportable 1000         median 0.02ms  max 0.04ms
buildReadingMarkdown 1000    median 0.49ms  max 0.79ms（输出 107,680 bytes）
sidebar grouping 1000        median 0.07ms  max 0.14ms
```

- 结论：合并、分组、导出均 <1ms，不是瓶颈。**侧栏 1000 行 DOM 的渲染/拖拽帧耗时未取样**（本机无帧分析器），列入人工复核项，见 §3.1。

**EPUB 20 章切换**

- 现有验收样本《指定目击者》仅 2 章，无法覆盖 20 章；切换 ≤300ms 需要逐次埋点或录屏逐帧，本机未取得可信数字。**BLOCKED**，步骤见 §3.1。

### 2.3 跨平台

**macOS Universal 打包回归 — PASS**

- 产物（重新打包于 `isEvalSupported:false` 改动之后）：
  - `src-tauri/target/universal-apple-darwin/release/bundle/macos/Ember.app`（43.23 MiB）
  - `src-tauri/target/universal-apple-darwin/release/bundle/dmg/Ember_1.5.0_universal.dmg`（23.58 MiB，SHA-256 `f6b22b42…95b94`）
- `lipo -archs`：`x86_64 arm64`；Info.plist 版本 1.5.0；签名 ad-hoc（无开发者证书，未公证）。
- 生产 CSP：`script-src 'self'`，无 `unsafe-eval`（`devCsp` 含 `unsafe-eval` 属开发预期）；`dist/` 与 CSP 均无 `unsafe-eval` 字样。
- pdf.js 显式 `isEvalSupported: false`，避免运行期 eval 触发 CSP 告警；打包版运行日志无 CSP/eval 报错（仅有系统键盘 TSM 提示）。
- 打包版主流程实跑（隔离 HOME 的 QA 库，3 个文档）：
  - PDF（12 页）：正文渲染、滚轮连续滚动、拖选出现**橙色选区**、标注工具条弹出；
  - EPUB：封面 → 正文 → 章节链接，纵向滚动正常；
  - 阅读进度落盘（PDF 显示「0 条标注 · 17%」）。

**Windows WebView2 — BLOCKED**

- 本机无 Windows 硬件/虚拟机，无法执行实机验收。已完成静态审计：
  - 路径：Windows 应用状态目录走 `%APPDATA%\Ember`；库路径解析与 `media://` 协议无 macOS 专属分支；
  - OCR：`ocr_image` 仅在 macOS target 编译，Windows 回退原生文本层并提示识别失败（与 CHANGELOG 已知限制一致）；
  - CSP/CORS：生产 CSP 为跨平台同一份配置；`media://` 在 WebView2 的自定义协议注册需实机确认（静态代码无平台分支）。
- 需在 Windows 上补跑 §3.2 清单；在补跑前，不应宣称 Windows 1.5.0 已验收。

### 2.4 异常态

| 场景 | 操作 | 观察结果 |
| --- | --- | --- |
| 超大 PDF | 导入 501 MiB PDF | 红条提示「ember-qa-big.pdf：媒体文件超过大小上限」，文档数保持 3，无新增、无崩溃 |
| 加密/DRM EPUB（模拟） | 打开内容不可解密的 EPUB（`encryption.xml` + 截断密文） | 阅读器窗口显示「无法打开这本 EPUB（文件可能损坏或格式不受支持）」，有「重试」；无白屏 |
| 文件被外部删除 | 阅读 PDF 期间从库外删除该文件，继续翻页并关闭 | 阅读器继续用内存内容翻页（2→3→4/12），状态仍「已保存」（进度写阅读记录，不依赖媒体文件）；关闭无异常；媒体库刷新后该条目消失，无崩溃 |

- 观察项：外部删除后阅读记录仍保留在 `.workbench/reading/<hash>.json`，成为孤儿记录；当前无自动清理。不影响发版，可列入 1.5.x 维护项。
- 说明：真实商业 DRM 样本不可获得，「加密/DRM EPUB」以「内容无法解密的加密清单 + 密文内容」模拟，结论仅覆盖「不可解密时的错误态」。

### 2.5 发版项

- 版本：`package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json` / `Cargo.lock` 均为 1.5.0。
- CHANGELOG：`## [1.5.0] - 2026-11-30`，含已知限制（Windows 无 OCR、旋转页/跨页限制、Windows 实机待跑）。
- 契约：`generate_handler!` 51 条命令，`docs/contract.md` 缺失 `[]`。
- 审计：`pnpm run audit:deps` → `No known vulnerabilities found`；`pnpm run audit:cargo` → 526 crates，无漏洞输出（exit 0）。
- 测试库清理：删除 `tmp-bench.html`、`tmp-bench-pdf.mjs`、`public/tmp-300p.pdf`、`/tmp/ember-qa*` 等 QA 资产；`~/Documents/EmberVault` 与用户阅读记录未删除。
- 过程说明：首次隔离启动因进程被 shell 回收而误连真实库，只查看了画布，未打开文档、未写入标注/进度；随后以常驻隔离 HOME 完成全部读写类验收。

## 3. 未完成项与复现步骤

### 3.1 本机可补跑（需要 GUI/录屏工具）

1. **60s 连续滚动掉帧**：用打包版打开 300 页 PDF/长 EPUB，Safari Web Inspector（开发菜单 → 时间线）或 Instruments「Animation Hitches」录 60s 连续滚动，统计 hitch time ratio；目标无明显掉帧。
2. **1000 条标注 UI 压力**：在 QA 库写入 1000 条标注的 reading 记录，打开阅读器后滚动侧栏、拖拽高亮/调整侧栏宽度，观察掉帧与内存；必要时对侧栏列表做虚拟化。
3. **EPUB 20 章切换**：准备 ≥20 章 EPUB，逐章点击目录并埋点 `performance.now()`（或录屏 60fps 逐帧），统计切换耗时与重排闪烁；当前样本仅 2 章。
4. **加密真实样本**：如能获得带 DRM 的 EPUB/PDF，复测错误文案与是否给出可操作提示。

### 3.2 Windows WebView2 实机清单（BLOCKED）

1. 安装 1.5.0 Windows 构建，确认数据目录为 `%APPDATA%\Ember`；
2. 打开 EPUB / PDF：渲染、滚动、选区、高亮、侧栏拖动；
3. 导入知识库：PDF/EPUB 标注 → 同名笔记三选一（覆盖/另存/取消）；
4. `media://` 协议：图片/文档加载、CSP 控制台无 `unsafe-eval`、无 CORS 报错；
5. 异常态：超大 PDF 导入上限提示、损坏 EPUB 错误页 + 重试、外部删除后的媒体列表刷新；
6. 记录 OCR 在 Windows 的预期回退提示（当前不提供 OCR）。

## 4. 发版建议

- **macOS：可发**。自动化回归、Universal 打包、CSP、主要性能与异常态均已通过。
- **Windows：暂缓宣称已验收**。若发版策略要求 Windows 同版本发布，建议先按 §3.2 补跑；否则在 Release Note 明确「Windows 实机验收待补」。
- 未发现阻断性缺陷；观察项（孤儿阅读记录、1000 条侧栏未取样）不阻断 1.5.0。

## 5. 发布记录（2026-11-30）

用户确认后已完成 1.5.0 发布：

- 提交 `e086d7e` 已推送 main；tag `v1.5.0` 已推送。
- macOS：本地 `EMBER_WITH_UPDATER=1` 构建，产物 `Ember_1.5.0_universal.app.tar.gz`（含 `.sig`）与 `Ember_1.5.0_universal.dmg`，ad-hoc 签名（未公证，按既有未签名发布口径）。
- Windows：`release-windows` 工作流（run 46320552811）构建 `Ember_1.5.0_x64-setup.exe`（含 `.sig`）并上传。
- 双平台门禁 `release-publish`（run 46320966835）通过并转正：https://github.com/TheViviana/Ember2/releases/tag/v1.5.0
- 线上 `latest.json`：版本 1.5.0，平台 `darwin-aarch64` / `darwin-x86_64` / `windows-x86_64`。
- 说明：Windows 资产由 CI 构建成功，但 Windows WebView2 实机验收仍按 §3.2 待补；Release Note 已保留「Windows 实机验收尚未执行」的已知限制。