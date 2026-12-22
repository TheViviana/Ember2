# M5 收尾发版验收（1.5.0）

> 目标：完成 M4 收口后的发版前验收，输出可复核的验收报告；能自动化的必须跑，不能在本机完成的必须标注 BLOCKED 并给出复现步骤。
> 环境事实：当前仅有 macOS（Apple Silicon）开发机；无 Windows 实机、无 WKWebView 帧分析器。

## 1. 验收矩阵与方法

| 类别 | 验收项 | 本机方法 | 判定 |
| --- | --- | --- | --- |
| 性能 | 300 页 PDF 打开 ≤ 3s | 生成 300 页 PDF；Node + pdfjs-dist 测「载入文档 + 取首页 + 文本层」耗时作为打开管线代理；应用内人工开图计时 | 代理 PASS/FAIL；端到端计时为人工项 |
| 性能 | 连续滚动 60s 无掉帧 | 无帧分析器，改为应用内连续滚动观察 + 记录已知边界 | BLOCKED（需 Instruments/DevTools 录制） |
| 性能 | 1000 条标注侧栏不卡 | 纯逻辑：1000 条标注的合并/分组/导出耗时；侧栏渲染与拖拽在应用内用 1000 条合成记录点检 | 纯逻辑 PASS/FAIL；交互为人工项 |
| 性能 | EPUB 20 章切换 ≤300ms | 应用内用现有 EPUB 逐章跳转并记录体感；精确值需埋点 | 人工项（当前书 9 章，不足 20 章时说明） |
| 跨平台 | Windows WebView2 实机 | 无实机 | BLOCKED（附执行清单与静态审计） |
| 跨平台 | macOS Universal 打包 | `tauri build` 产物检查；无 `unsafe-eval`；CSP 检查 | PASS/FAIL |
| 异常态 | 超大 PDF | 生成超大页数 PDF 打开，检查内存/错误提示/可重试 | PASS/FAIL |
| 异常态 | 加密/DRM EPUB | 构造带 `META-INF/encryption.xml` 的 EPUB，检查错误是否可读、不白屏 | PASS/FAIL |
| 异常态 | 文件被外部删除 | 打开后删除库内文件，触发保存/重试，检查错误横幅与重试入口 | PASS/FAIL |
| 发版 | 版本号统一 | package.json / Cargo.toml / tauri.conf.json 均为 1.5.0 | PASS/FAIL |
| 发版 | CHANGELOG 1.5.0 | 按 Keep a Changelog 写入 Added/Changed/Fixed/Known Limitations | PASS/FAIL |
| 发版 | contract.md 无遗漏 | 提取 Rust `generate_handler!` 命令名，逐个在 docs/contract.md 检索 | PASS/FAIL |
| 发版 | 依赖安全 | `pnpm audit --audit-level=high`、`cargo audit` | PASS/FAIL |
| 发版 | 测试库清空 | 仅清理本轮生成的 QA 临时资产；用户库 `~/Documents/EmberVault` 与阅读记录不得删除 | PASS/说明 |

## 2. 约束

- 不修改用户真实库内容；验收产生的标注、进度、临时文件在结束前还原/删除。
- 性能数字必须注明测量方法与是否端到端，禁止把代理指标写成端到端结论。
- 无法在本机完成的项，必须在报告中给出「为什么不能」「需要什么环境」「怎么复现」。

## 3. 交付物

- `.trae/specs/m5-release/tasks.md`：逐项勾选与证据。
- `.trae/specs/m5-release/report.md`：最终验收报告（PASS / FAIL / BLOCKED + 证据 + 后续动作）。
- `docs/specs/theme-refactor-outline.md`：主题重构大纲（1.6.0 北极星）。