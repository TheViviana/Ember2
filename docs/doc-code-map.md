# 文档-代码一致性追踪（Doc ↔ Code ↔ Guard）

本文件回答三个问题：**哪份文档是某类事实的唯一来源、对应哪块代码、由哪个自动化守卫兜底**。
改代码前先看对应行；新增契约/文档/守卫时同步更新本表（本表本身不参与自动校验，但已列入 `AGENTS.md` 的交付标准）。

> 维护规则：任何「文档写了、代码做了、却没人守」的条目都算欠账——要么补守卫（测试 / 门禁 / 脚本），要么在「已知无自动化守卫」一节显式登记并写明人工核对方式。

## 1. 版本、发布与变更记录

| 事实 | 唯一来源文档 | 代码 / 配置 | 自动化守卫 |
|---|---|---|---|
| 当前版本号 | `package.json`（并以 `CHANGELOG.md` 记录） | `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` | `gate:docs-consistency`：三处版本必须一致，且当前版本在 `CHANGELOG.md` 有非空条目 |
| 版本变更记录 | `CHANGELOG.md`（Keep a Changelog） | 每次用户可感知变更 | `gate:docs-consistency`（存在性 + 非空） |
| 是否发版 / 切版本 | `docs/adr/release-policy.md` | 版本号三处、git tag、`.github/workflows/release-*.yml` | `scripts/release/verify-release.mjs`、`tests/release/verify-release.test.ts`、`tests/release/latest-json.test.ts`；发版由人判断 |
| 自动更新配置 | `docs/updater.md` | `src-tauri/tauri.conf.json`（`plugins.updater`）、`scripts/release/latest-json.mjs` | `tests/updater-config.test.ts`（配置漂移守卫）、`tests/updater-errors.test.ts`、`src-tauri/tests/updater_local_e2e.rs`（本地 HTTP 清单 + 验签） |
| 发布脚本与产物 | `docs/release-windows.md`、`docs/updater.md` | `scripts/release/*.sh`、`scripts/release/verify-release.mjs` | 发布 workflow 内 `verify-artifact.sh` + `verify-release.mjs` |
| 包内相对链接 | 全部 Markdown | `README.md`、`AGENTS.md`、`PRODUCT.md`、`CHANGELOG.md`、`docs/**/*.md` | `gate:docs-consistency`：相对链接目标必须存在 |

## 2. 架构与分层

| 事实 | 唯一来源文档 | 代码 | 自动化守卫 |
|---|---|---|---|
| 依赖方向 `app → features → core → packages`；core/packages 零框架；`@tauri-apps/*` 仅 `src/data`；zustand 仅 app/features | `docs/contract.md` §0 + `AGENTS.md` | `src/**`、`packages/**` | `gate:layers`（AST 级，`tests/gates.test.ts` 覆盖多轮漏检回归） |
| app → features 只经 `public.ts`；存量深引棘轮 | `docs/contract.md` §0 | `src/features/*/public.ts`、`scripts/gates/app-features-deps-allowlist.json` | `gate:app-features-deps` |
| Rust 跨顶层模块依赖允许表 | `docs/contract.md` §0 | `src-tauri/src/**`、`scripts/gates/rust-module-deps-allowlist.json` | `gate:rust-module-deps` |
| 禁模块级可变导出（I11） | `docs/contract.md` §I | `src/**`、`packages/**` | `gate:mutable-exports` |
| 模块级循环依赖棘轮 | `docs/contract.md` §0 | `scripts/gates/cycles-allowlist.json` | `gate:cycles` |
| 禁用写法（`any`、ts 指令抑制、Rust allow/expect、TODO 类注释） | `docs/contract.md` §0（原 PLAN §1.1） | 全仓 `.ts/.tsx/.mjs/.mts/.cts/.rs` | `gate:bans` |
| 单文件行数上限与存量 baseline | `AGENTS.md`、`docs/contract.md` §0 | `scripts/gates/file-size-baseline.json`、`tests/architecture/limits.json` | `gate:file-size`、`tests/architecture/size-budget.test.ts` |
| TypeScript 严格度 | `docs/contract.md` §0 | `tsconfig.base.json`、`tsconfig.json`、`tsconfig.node.json` | `pnpm typecheck`、`pnpm lint` |
| `#` 别名唯一权威源（`package.json#imports`） | `docs/contract.md` §0 | `package.json`、`tsconfig*.json`、`vite.config.ts` | `tests/aliases.test.ts`、`gate:layers`（未登记别名 fail-closed） |
| 装配文件 shape 约束 | `docs/contract.md` §0 | `tests/architecture/limits.json`、`tests/architecture/known-violations.json` | `tests/architecture/source-shape.test.ts` |

## 3. IPC 契约（Rust ↔ TS）

| 事实 | 唯一来源文档 | 代码 | 自动化守卫 |
|---|---|---|---|
| IPC 命令清单、请求/响应字段、错误码 | `docs/contract.md` §II / §III | `src-tauri/src/**/commands.rs`、`src-tauri/src/lib.rs`、`src/data/ipc-client.ts`（`IpcCommandMap`） | `gate:command-registry`：Rust 命令实现数 = `generate_handler!` 注册数 = TS `IpcCommandMap` 键；`gate:ipc-chokepoint`：`src/data` 之外禁止直调 `ipcClient`（逐点白名单） |
| IPC DTO 结构（字段名 / 类型） | `docs/contract.md` §III、`src/types/ipc.ts` | `src-tauri/src/ipc/dto.rs`（及领域 DTO） | `tests/contract/ipc-dto.test.ts` + `src-tauri/tests/ipc_dto_snapshot.rs` 双侧快照（更新命令：`UPDATE_IPC_SNAPSHOTS=1 cargo test --test ipc_dto_snapshot`） |
| 常量单源（I8：16 MiB / 20 MiB / 500 MiB / history KEEP=20 等） | `docs/contract.md` §0 + §I | `src-tauri/src/vault/constants.rs`（经 `vault_constants` 下发） | `tests/architecture/contract-constants.test.ts`（contract §0 ↔ Rust 常量双向对账） |
| `contract.md` 正文命令表（§III 文本表）逐行与实现一致 | `docs/contract.md` | 同上 | **无自动化守卫**（依赖人工核对；`gate:command-registry` 只守注册名，不解析 §III 文本表） |

## 4. 磁盘格式与数据安全

| 事实 | 唯一来源文档 | 代码 | 自动化守卫 |
|---|---|---|---|
| 知识库目录布局、回收站、媒体寻址 | `docs/vault-format.md` | `src-tauri/src/vault/**`、`src/core/**` | **部分**：Rust 单测覆盖判型/回收站/原子写/路径越界；文档文本与实现逐条一致靠人工 |
| 画布文件格式（schemaVersion 4：节点 / 连线 / 校验 / 可逆命令） | `docs/canvas-format.md` | `packages/canvas-format/src/**`、`src/app/canvas/format.ts` | `tests/smoke.test.ts`（schemaVersion === 4）、`tests/packages/canvas-format/*`、`tests/app/canvas/*` |
| 阅读标注格式（`.workbench/reading/<hash>.json`） | `docs/roadmap-v1.5.md` 相关节 + 实现类型 | `src/core/reading/**`、`src-tauri/src/**` 阅读读写命令 | `tests/core/reading/*`、`tests/features/reading/*` |
| 历史版本 / 备份 / 冲突副本 | `docs/contract.md` §III（history / backup / conflict 条目） | `src-tauri/src/vault/{history,backup,conflict}` 等 | Rust 单测 + `tests/data/*`、`tests/app/*` |
| 写入安全纪律（原子写、只读降级、磁盘空间预检、零吞错 I12） | `docs/contract.md` §0 / §I | `src-tauri/src/vault/atomic.rs`、前端写路径 | Rust 单测 + `tests/app/*` 写路径测试；**无跨层端到端守卫** |

## 5. 界面、设计系统与样式

| 事实 | 唯一来源文档 | 代码 | 自动化守卫 |
|---|---|---|---|
| UI 硬性约束（同心圆角、热区、浮窗默认位置等 11 条） | `docs/ui-spec.md` | `src/styles/tokens.css`、各组件 CSS Modules | `tests/smoke.test.ts`（令牌根作用域定义、裸色值扫描）、`gate:spacing`、`gate:z-index`、`scripts/audit-tokens.mjs`（`--ci` 死令牌门禁） |
| 视觉设计系统（Chessboard 语言、开屏、棋子六图标、应用图标） | `docs/design-system.md` | `src/styles/**`、`src/ui/piece-icons.tsx`、`src/app/**` | `tests/ui/icon-spec.test.ts`（图标描边/尺寸源码断言）、`tests/app/canvas/*css*.test.ts` 等局部样式断言 |
| 组件 CSS 间距阶梯 / 禁止裸 z-index | `docs/contract.md` §0（原 PLAN §4.1 / §4.2） | `src/**/*.css` | `gate:spacing`（baseline 棘轮）、`gate:z-index` |
| CSP 与内联样式哈希 | `docs/contract.md` §III（frontend 相关）、`src-tauri/tauri.conf.json` | `index.html`、`src/editor/csp-nonce.ts` | `tests/csp.test.ts` |

## 6. 功能规格与验收记录

| 内容 | 位置 | 说明 |
|---|---|---|
| 规格（目标 / 非目标 / 验收标准） | `docs/specs/<feature>/spec.md` | 新功能先写；历史规格已从 `.trae/specs` 归档至 `docs/specs/` |
| 任务清单与验收勾选 | `docs/specs/<feature>/tasks.md`、`checklist.md` | 逐项勾选，作为人工验收记录 |
| 验证与验收记录 | `docs/m0-reading-validation.md`、`docs/m2-reading-validation.md`、`docs/m3-epub-validation.md` 等 | 手工验收的「假设 / 实际 / 结论 / 后续动作」 |
| 路线与里程碑 | `docs/roadmap.md`（现行）、`docs/roadmap-v1.5.md`（1.5 评审记录） | 里程碑、验证步骤、状态 |
| 历史方案基线 | `docs/plan-v2-rewrite.md` | 2026-11-15 定稿的 v2.0 重写方案，已由 `docs/contract.md` §0 提炼生效约束 |
| 架构决策 | `docs/adr/*.md`（含 0004 阅读器与标注、0005 跳过 1.4.1） | 每个重要取舍一篇，含未采纳理由 |

## 7. 测试与回归体系（守卫地图）

| 层 | 工具 / 位置 | 说明 |
|---|---|---|
| 类型检查 | `tsc -p tsconfig.json / tsconfig.node.json / tests/tsconfig.json` | `pnpm typecheck` |
| Lint | ESLint 9 flat config（`eslint.config.mjs`） | `react-hooks`、`typescript-eslint` 类型规则、`dangerouslySetInnerHTML` 禁例 |
| 架构门禁 | `scripts/gates/all.mjs` | 11 个原有门禁 + `docs-consistency` |
| 单元 / 契约测试 | `tests/**/*.test.ts`（node --test，无第三方框架） | 316+ 文件，含纯函数、AST/源码结构断言、DTO 快照 |
| 覆盖率 | `pnpm test:coverage`（`scripts/run-coverage.mjs`） | 见脚本内门槛；CI 作为硬门禁 |
| 浏览器 e2e | `pnpm test:e2e`（Playwright，`tests/e2e/`） | 画布拖拽、编辑器保存/冲突、阅读器渲染；CI `e2e` job |
| 发布校验 | `scripts/release/verify-release.mjs` | 双平台资产与 `latest.json` 齐备才允许发布 |
| CI | `.github/workflows/check.yml` | `pnpm check`：push 只跑 Windows（macOS runner 排队拿不到实例会被取消），PR / 夜间 schedule / 手动 dispatch 加跑 macOS；Ubuntu 跑 e2e 与 coverage |

## 8. 已知无自动化守卫（人工核对）

- `docs/contract.md` §III 文本表逐条与 Rust / TS 实现的一致性（注册名有门禁，字段表与错误码表靠人工）。
- `docs/vault-format.md` 与 Rust 实现的逐条一致性（关键不变量有单测，文档同步靠人工）。
- `docs/design-system.md` 中的视觉规范（颜色、动效、图标语义）除图标源码断言与令牌审计外，其余靠人工评审与截图抽查。
- 手工回归清单见 `AGENTS.md`「回归与验证」节。

## 9. 2026-12-22 一致性梳理记录

- 补写 `CHANGELOG.md` 的 `1.5.1` / `1.6.0` / `1.6.1` 条目（此前停在 `1.5.0`，与三处 1.6.1 版本号不一致）。
- 将原先只在本机的 `PLAN.md`、`DESIGN.md`、`.trae/rules/*.md` 沉淀为仓库内文档：`docs/plan-v2-rewrite.md`、`docs/design-system.md`、`AGENTS.md`。
- 将 `.trae/specs/` 17 组历史规格归档进 `docs/specs/`，根目录过期的 `spec.md` / `tasks.md` 迁入 `docs/specs/archive/`。
- 修正 `PRODUCT.md` 的当前版本（1.5.0 → 1.6.1）与失效的 `docs/article-v1.1.0.md` 引用；修正 `docs/specs/settings-shell/spec.md` 指向不存在的 `ui-cinematic-ember.md` 的链接。
- 新增 `scripts/gates/docs-consistency.mjs` 并接入 `gate:all` 与 CI：版本三处一致、当前版本有非空 CHANGELOG 条目、Markdown 相对链接可解析。

## 10. 2026-12-23 1.7.0 发布前加固记录

- 补写 `docs/adr/0004-reading-and-annotation.md`、`docs/adr/0005-version-1.5.md`；回填 1.2.0 / 1.1.0 / 1.0.0 CHANGELOG。
- 新增 `docs/specs/release-hardening-2026-12/{spec,tasks,report}.md`，记录 Windows 修复、启动失败切换库、依赖清理、打包与本地更新验证。
- 新增 Rust 集成测试 `src-tauri/tests/updater_local_e2e.rs`（本地清单 + minisign 验签）；`startup_scan_bench` 移至 `examples/` 以解除 Tauri bundler 误收集导致的打包失败。