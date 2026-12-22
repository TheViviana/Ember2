# AGENTS.md · Ember 工程执行手册

本文件是协作者与 AI 代理进入本仓库的**唯一入口**：规格与交付标准、执行指令、常用命令与门禁都在这里。
上位契约与格式事实源见 [docs/contract.md](docs/contract.md)；里程碑与验证步骤见 [docs/roadmap.md](docs/roadmap.md)；
文档 ↔ 代码 ↔ 守卫的对应关系见 [docs/doc-code-map.md](docs/doc-code-map.md)。

## 项目一句话

Ember 是本地优先、以画布为中心的 Markdown 笔记桌面应用，技术栈：
**Tauri 2 + Rust + React 19 + TypeScript + Vite + pnpm workspace**（状态管理 zustand 仅限 app/features 层）。
知识库以明文 `.md` 存在本机，磁盘是唯一真相源。

## 四步工作流（所有变更都走这四步）

1. **规格（Prompt / 契约）**：先写清验收标准。
   - 改变用户可见行为或 IPC / 数据格式前，先改 [docs/contract.md](docs/contract.md)（或对应的格式事实源）并经确认：契约优先，代码与契约不一致时以契约为准，代码是 bug。
   - 新功能/较大改动在 `docs/specs/<feature>/spec.md` 写「目标 / 非目标 / 验收标准」，可参考 [docs/specs/settings-shell/spec.md](docs/specs/settings-shell/spec.md)。
2. **计划（Plan）**：在 `docs/specs/<feature>/tasks.md` 列出可勾选任务、影响的文件、验证步骤与风险；分期归入 [docs/roadmap.md](docs/roadmap.md) 的里程碑。
3. **执行（Implement）**：按下方「执行纪律」做最小完整改动，跑 `pnpm check`，新增/修改的测试先行或同步补齐。
4. **一致性（ChangeLog）**：用户可感知变更写入 [CHANGELOG.md](CHANGELOG.md)（Keep a Changelog）；同步受影响文档，并按 [docs/doc-code-map.md](docs/doc-code-map.md) 确认守卫测试/门禁已覆盖；跑 `pnpm gate` 确认文档与代码一致。

## 规格与交付标准（Definition of Done）

一项变更只有同时满足以下条件才算完成：

- **契约先行**：行为变更已写入/更新 `docs/contract.md` 或对应单一事实源（`docs/canvas-format.md`、`docs/vault-format.md`、`docs/ui-spec.md`、`docs/updater.md`、`docs/design-system.md`）。
- **全量检查全绿**：`pnpm check` 通过，即 `typecheck` + `lint` + `gate`（含 `docs-consistency`）+ `build` + `verify:spatial` + `test` + `audit:deps` + `check:rust`（cargo fmt / check / clippy -D warnings / test / audit）。
- **测试覆盖风险**：纯逻辑改动补 `node --test` 单测；影响布局/交互的改动说明手工验证步骤并记录结果；高风险交互（画布拖拽、编辑器保存/冲突、阅读器）跑 `pnpm test:e2e`（Playwright）。
- **文档-代码一致**：版本号三处一致（`package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json`）；当前版本在 `CHANGELOG.md` 有非空条目；仓库内 Markdown 相对链接全部可解析。
- **发版纪律**：按 [docs/adr/release-policy.md](docs/adr/release-policy.md)，无用户可感知变化的内部改进只合入 `main`，不切版本、不打 tag、不触发 Release/updater。

## 执行纪律（硬性）

1. **分层依赖**：`app → features → core → packages`。`core` / `packages` 不依赖任何 UI 框架、zustand 或 `@tauri-apps/*`；`@tauri-apps/*` 仅 `src/data` 可引；zustand 仅 `app` / `features` 可引；`features` 不得越层直引 `packages`；`data` 不得反向引 `features` / `app`。`app` 对 `features` 的引用只走各 feature 的 `public.ts`（存量深引登记在 `scripts/gates/app-features-deps-allowlist.json`，只减不增）。
2. **画布引擎独立性**：画布编排逻辑（端口连线、节点生命周期、执行状态机）放在与 React 无关的模块中，React 组件只负责渲染与事件转发。
3. **IPC 厚度**：Rust 侧只暴露文件读写、系统能力等必要 IPC；业务规则不下沉 Rust，除非有明确的性能或安全理由。错误码与 IPC 清单以 `docs/contract.md` §II/§III 为准。
4. **共享包纯度**：`packages/canvas-format`、`packages/doc-model` 只被依赖，不反向依赖应用层。
5. **Rust 模块依赖**：跨顶层域依赖受 `gate:rust-module-deps` 允许表约束；默认拒绝新方向，关键边按具体路径前缀窄化。
6. **禁模块级可变导出（I11）**：禁止 `export let/var` 与可变的 `export const` 容器；用函数或实例字段。
7. **常量单源（I8）**：数值上限/周期只在 Rust 定义，经 `vault_constants` 下发，前端不另写数字。
8. **异步零吞错（I12）**：每个回调/事件/写失败必须显式上报；禁止静默忽略写失败。
9. **禁用写法**：全仓禁 `any` 全形态、`@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`、`eslint-disable`、Rust `allow`/`expect` 属性、`TODO` / `FIXME` / `HACK` 注释（由 `gate:bans` 拦截）。
10. **依赖引入**：新依赖必须在变更说明里记录「包名 / 版本 / 引入理由 / 审计结果」；`pnpm audit --audit-level=high` 与 `cargo audit` 有漏洞必须升级或替换。
11. **改方案先改文档**：改规格先改 `docs/contract.md` 或对应事实源，再改代码；报告与说明不得写易漂移的静态计数。

## 目录地图

```text
src/app       应用壳、画布引擎与视图、面板、窗口管理、zustand store
src/core      领域模型与本地存储（零 UI 框架依赖）
src/data      IPC 适配层（唯一可 import @tauri-apps/* 的层）
src/editor    CodeMirror 6 编辑器装配与扩展
src/features  功能模块（ai / board / reading / recall / media / settings 等）
src/windows   浮窗 WindowManager 与错误边界
src/ui        图标与通用 UI hook
src/styles    设计令牌 tokens.css 与全局样式
src/types     IPC DTO 类型
packages      canvas-format / doc-model 共享包
src-tauri     Rust 后端、Tauri 配置与权限
tests         node --test 测试（含契约快照与浏览器验收 harness）
scripts       gates（架构门禁）、release（发布脚本）、bench、recall
docs          契约、格式、UI 规范、设计系统、路线图、ADR、规格归档
```

## 常用命令

```bash
pnpm install            # 安装依赖（Node >= 22.18，pnpm 12）
pnpm tauri dev          # 本地运行桌面应用
pnpm test               # node --test 全量单测
pnpm run typecheck      # tsc 三套 tsconfig
pnpm run lint           # eslint（React hooks + 类型规则）
pnpm run gate           # 架构门禁（含 docs-consistency）
pnpm run build          # vite build
pnpm run verify:spatial # 校验空间工作区异步分包
pnpm run test:coverage  # 单测 + 覆盖率（门槛见 scripts/run-coverage.mjs）
pnpm run test:e2e       # Playwright 浏览器回归（画布拖拽 / 编辑器保存与冲突 / 阅读器）
pnpm run check          # 上列前端检查 + audit:deps + check:rust 全链路
pnpm tauri build --target universal-apple-darwin   # 构建 Universal DMG
```

## 架构门禁一览（`pnpm gate`）

| 门禁 | 守什么 |
|---|---|
| `gate:bans` | 全仓禁用模式（`any`、ts 指令抑制、Rust allow/expect、TODO 类注释） |
| `gate:layers` | 依赖方向与框架隔离（core/packages 零框架、@tauri-apps 仅 data、zustand 仅 app/features） |
| `gate:app-features-deps` | app → features 只经 `public.ts`，存量深引棘轮只减不增 |
| `gate:rust-module-deps` | Rust 跨顶层域依赖只走允许表 |
| `gate:mutable-exports` | 禁模块级可变导出（I11） |
| `gate:cycles` | 模块级循环依赖（SCC）白名单棘轮 |
| `gate:ipc-chokepoint` | `src/data` 之外禁止直接调 `ipcClient` |
| `gate:command-registry` | Rust 命令实现 = `generate_handler!` 注册 = TS `IpcCommandMap` 键 |
| `gate:spacing` / `gate:z-index` | 组件 CSS 间距只用阶梯令牌；禁止裸 z-index |
| `gate:file-size` | 单文件行数上限与存量 baseline 棘轮 |
| `gate:docs-consistency` | 版本号三处一致、当前版本有 CHANGELOG 条目、仓库 Markdown 相对链接可解析 |

## 变更类型速查

| 变更 | 必做 |
|---|---|
| 新增 / 修改 IPC 命令 | 更新 `src-tauri` 实现与 `lib.rs` 注册、`src/data/ipc-client.ts` 的 `IpcCommandMap`、`docs/contract.md` §II/§III；DTO 变化更新快照（`UPDATE_IPC_SNAPSHOTS=1 cargo test --test ipc_dto_snapshot`） |
| 改画布 / 知识库磁盘格式 | 先改 `docs/canvas-format.md` 或 `docs/vault-format.md`，再改 `packages/*`、`src-tauri` 与升级路径 |
| 改界面视觉 / 交互 | 对照 `docs/ui-spec.md` 与 `docs/design-system.md`；组件 CSS 只引用令牌，禁止裸色值、裸 blur、裸 z-index |
| 新增 feature | 建 `src/features/<name>/public.ts` 作为公共出口；内部模块不直连 `src/app` |
| 发版 | 升三处版本号 → 写 `CHANGELOG.md` → 打 tag → 触发 `.github/workflows/release-*.yml` → `release-publish.yml` 双平台校验 |
| 内部重构（无用户可见变化） | 走 [docs/adr/release-policy.md](docs/adr/release-policy.md)：不切版本、不打 tag；CHANGELOG 的 `[Unreleased]` 可记录也可不记 |

## 回归与验证

- **自动化**：`pnpm check`（含 11+1 门禁与 node --test 单测）、`pnpm test:e2e`（Playwright 浏览器回归，CI `e2e` job）。
- **手工回归清单**（改动涉及对应区域时逐条勾选，结果写进 spec 的 tasks/checklist）：
  - 画布：文档树拖入画布生成节点、端口拉线、节点拖动/框选/缩放、撤销重做、滚轮以光标为锚缩放、空格平移、双击自由文本编辑。
  - 编辑器：打开文档编辑 → 自动保存三态显示 → 外部修改触发冲突横幅 → 关窗 flush 不丢内容 → 异常退出恢复。
  - 阅读器：打开 PDF / EPUB → 翻页与选区 → 高亮写入 `.workbench/reading/` → 重启后恢复进度与标注。
  - 知识库：多库切换、回收站、历史版本恢复、备份导出与健康检查。
  - 外观：浅色/深色主题切换、字号切换、减少动态效果。
- 已有验收记录示例：[docs/m0-reading-validation.md](docs/m0-reading-validation.md)、[docs/m2-reading-validation.md](docs/m2-reading-validation.md)、[docs/m3-epub-validation.md](docs/m3-epub-validation.md)。

## 相关文档

- [docs/contract.md](docs/contract.md) — 内核契约（不变量、错误码、IPC 清单）
- [docs/roadmap.md](docs/roadmap.md) — 当前里程碑、验证步骤与状态
- [docs/doc-code-map.md](docs/doc-code-map.md) — 文档 ↔ 代码 ↔ 守卫矩阵
- [docs/plan-v2-rewrite.md](docs/plan-v2-rewrite.md) — v2.0 重写方案基线（历史）
- [docs/design-system.md](docs/design-system.md) — 视觉设计系统（Chessboard 语言）
- [docs/ui-spec.md](docs/ui-spec.md) — UI 硬性约束
- [docs/canvas-format.md](docs/canvas-format.md) / [docs/vault-format.md](docs/vault-format.md) — 磁盘格式事实源
- [docs/updater.md](docs/updater.md) — 自动更新说明
- [docs/specs/](docs/specs/) — 各功能规格归档
- [docs/adr/](docs/adr/) — 架构与环境决策记录
- [CHANGELOG.md](CHANGELOG.md) — 版本变更日志