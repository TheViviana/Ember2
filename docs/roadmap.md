# Roadmap · 里程碑、验证步骤与状态

> 定位：本文件是**现行的活路线图**；历史重写方案见 [plan-v2-rewrite.md](plan-v2-rewrite.md)，1.5 评审记录见 [roadmap-v1.5.md](roadmap-v1.5.md)。
> 执行流程与交付标准见 [AGENTS.md](../AGENTS.md)；文档-代码一致性矩阵见 [doc-code-map.md](doc-code-map.md)。
> 维护纪律：每个里程碑开工前写 `docs/specs/<feature>/spec.md` 与 `tasks.md`，完成后把状态、验证结果与遗留项回填到本表。

## 当前状态（2026-12-23）

- **版本**：1.7.0（macOS DMG 与 Windows NSIS 安装包均已本地打包，tag `v1.7.0` 推送后待平台流水线/人工发布；上一发布为 `v1.6.1`，2026-12-02）
- **质量基线**：CI `check` 在 macOS + Windows 上跑 `pnpm check`（typecheck / lint / 门禁 / build / verify:spatial / test / audit:deps / cargo fmt / check / clippy / test / audit）；`e2e` job 在 Ubuntu 跑 Playwright 回归；覆盖率硬门槛在独立 `coverage` job（Ubuntu）度量，失败时脚本输出 `::error::` 注解便于匿名定位。
- **已知未清零项（遗留）**：
  - Windows WebView2 实机验收尚未执行（Docker 无法承载 WebView2 桌面应用；发 Windows 正式版前需在 Windows 实机补跑，见 `docs/release-windows.md` §5）。
  - 生产 updater 私钥 `~/.tauri/ember.key` 本机缺失：1.7.0 已用测试密钥完成本地更新链路验证，但正式 `.app.tar.gz.sig` 需恢复私钥后重签；macOS / Windows 均不购买代码签名证书（按用户决策）。
  - 阅读器与网页抓取的已知边界保持显式（ADR 0004：旋转页/跨页 PDF、跨章节 EPUB、书内字体、仅 UTF-8 抓取）。
  - 待用户决策：第二套交互语言（i18n vs VR）、候选新节点清单、React 19 → Vue 3 迁移评估。
- **已清零（2026-12-23）**：
  - ADR `0004-reading-and-annotation`、`0005-version-1.5` 已补写；1.4.0 CHANGELOG 遗留行与 `docs/specs/node-extension/plan.md` 状态已更正。
  - 1.2.0 / 1.1.0 / 1.0.0 CHANGELOG 条目已按 GitHub Release 说明回填。
  - Windows 磁盘空间预检与 exFAT/FAT32 硬链接回退已修；启动失败页已加「切换库…」；依赖审计告警已清理（`paste` 仅剩不可修传递警告）。

## 发布历史

| 版本 | 日期 | 主题 | 详情 |
|---|---|---|---|
| 1.6.1 | 2026-12-02 | DMG 安装快捷方式修复 | [CHANGELOG](../CHANGELOG.md) |
| 1.6.0 | 2026-12-02 | 全局检索节点、检索上下文接入 AI、知识库增强 | [CHANGELOG](../CHANGELOG.md) |
| 1.5.1 | 2026-12-01 | 新手示例、多 AI 串联、AI 节点紧凑落位、棋盘语言 | [CHANGELOG](../CHANGELOG.md) |
| 1.5.0 | 2026-11-30 | PDF / EPUB 阅读器与标注、导入知识库 | [CHANGELOG](../CHANGELOG.md) |
| 1.4.0 | 2026-11-28 | 连线样式、AI 上下文、路由与网页抓取节点、画布格式 v4 | [CHANGELOG](../CHANGELOG.md) |
| 1.3.0 | 2026-11-28 | split / merge 节点、画布格式 v3 | [CHANGELOG](../CHANGELOG.md) |
| 1.2.2 | 2026-11-28 | 冲突副本、IPC 结构化日志 | [CHANGELOG](../CHANGELOG.md) |
| 1.2.1 | 2026-11-26 | Windows 修复、Prompt 自环修复 | [CHANGELOG](../CHANGELOG.md) |
| 1.2.0 | 2026-11-26 | 早期公开版本 | tag `v1.2.0` |
| 1.1.0 | 2026-11-25 | 自动更新首发 | tag `v1.1.0` |
| 1.0.0 | 2026-11-25 | v2.0 重写首个发布 | tag `v1.0.0` |

## 历史里程碑记录（v2.0 重写 → v1.6）

| 阶段 | 范围 | 验证记录 / 规格 | 状态 |
|---|---|---|---|
| P0–P7 | v2.0 重写（仓库骨架 → Rust 存储核 → TS 核 → 应用壳 → 画布引擎 → 浮窗编辑器 → 功能迁移 → 收尾发布） | [plan-v2-rewrite.md](plan-v2-rewrite.md) §6–§7 | 已完成（v1.0.0） |
| M0 | 阅读器技术验证（PDF.js / EPUB 引擎 / CSP / 媒体协议） | [m0-reading-validation.md](m0-reading-validation.md) | 通过（有条件） |
| M1 | 阅读基础：CSP/CORS、EPUB 判型、reading 记录与 IPC | [m1-reading-foundation/spec.md](specs/archive/m1-reading-foundation/spec.md) | 已完成 |
| M2 | PDF 阅读 + 标注 + 侧栏 + 导出前置 | [m2-pdf-reader/spec.md](specs/archive/m2-pdf-reader/spec.md)、[m2-reading-validation.md](m2-reading-validation.md) | 已完成 |
| M3 | EPUB 阅读 + 标注 + 资源预清洗 | [m3-epub-reader/spec.md](specs/archive/m3-epub-reader/spec.md)、[m3-epub-validation.md](m3-epub-validation.md) | 已完成 |
| M4 | 阅读标注导出接入知识库 | [m4-export-integration/spec.md](specs/archive/m4-export-integration/spec.md) | 已完成 |
| M5 | 1.5 发布收尾与双平台产物 | [m5-release/spec.md](specs/archive/m5-release/spec.md) | 已完成 |
| v1.6 | 全局检索节点、知识库增强、示例画布定稿 | [CHANGELOG](../CHANGELOG.md) | 已发布 |

> 其余功能规格（画布交互、看板、设置壳、视觉加固等）见 [docs/specs/](specs/) 与归档目录 [docs/specs/archive/](specs/archive/)。

## 里程碑模板（新里程碑照此填写）

```markdown
### M<n> · <名称>（<状态：规划中 / 进行中 / 已完成>）

- 规格：`docs/specs/<feature>/spec.md`（含目标 / 非目标 / 验收标准）
- 任务：`docs/specs/<feature>/tasks.md`（可勾选清单）
- 影响层：core / data / editor / features / app / windows / src-tauri / packages（列出）
- 交付物：
- 验证步骤：
  1. `pnpm check` 全绿（含 gate:docs-consistency 与 check:rust）
  2. `pnpm test:e2e` 全绿（涉及画布/编辑器/阅读器时必跑）
  3. 手工回归：按 AGENTS.md「回归与验证」对应区域逐条勾选，结果写入 tasks/checklist
  4. 用户可见变更写入 CHANGELOG.md；契约/格式变化同步对应事实源文档
- 遗留 / 风险：
```

## 下一里程碑候选（待用户确认，未承诺）

| 候选 | 来源 | 状态 |
|---|---|---|
| Windows WebView2 实机验收 | 1.5.0 / 1.6.x / 1.7.0 已知限制 | 待执行（需 Windows 实机或 Windows VM） |
| 恢复生产 updater 私钥并签发 1.7.0 更新产物 | 1.7.0 打包记录 | 待恢复 `~/.tauri/ember.key` 或从 CI secret 重跑 |
| 1.5 剩余方案并入正式路线（`roadmap-v1.5.md` 中未确认项） | roadmap-v1.5 §0.3 / §13 | 待评审 |
| 前端框架迁移评估（React 19 → Vue 3） | 2026-12-22 讨论，仅评估未决策 | 若启动需先写 `docs/specs/vue-migration/spec.md` 含渐进共存与验收方案 |