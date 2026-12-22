# 1.7.0 发布前加固 · 验证报告（2026-12-23）

## 结论

代码修复、文档补齐、依赖审计、全量检测与本地打包均通过；**未**完成的两件事已在
`docs/roadmap.md` 与下文「遗留」中显式登记：Windows WebView2 实机验收（Docker 不可替代）、
生产 updater 签名私钥缺失导致 1.7.0 正式更新产物无法在本机签发。

## 1. 修复与验证

| 项 | 改动 | 验证 |
|---|---|---|
| Windows 磁盘空间预检 | `vault/atomic.rs` Windows 分支用 `GetDiskFreeSpaceExW`（`windows-sys` 增 `Win32_Storage_FileSystem`） | `cargo check/clippy --target x86_64-pc-windows-gnu -D warnings` 通过 |
| exFAT/FAT32 无硬链接 | `link_or_copy_exclusive`：`hard_link` 失败回退 `O_EXCL` 流式复制，已存在仍 `AlreadyExists` 不覆盖；接入新建文档、库锁、文档改名 | Rust 单测 `link_or_copy_publishes_and_refuses_existing`、`copy_exclusive_fallback_writes_and_refuses_existing` 通过；Windows 目标编译通过 |
| 启动失败页切换库 | 新增 `src/app/chrome/BootFailure.tsx`：重试 + 切换库列表，`library_current` 后重建内核；App 委托该组件；样式走 token | `tests/app/chrome/boot-failure.test.ts`（SSR 断言 + App 接线）通过；`pnpm test:coverage` 通过 |
| 依赖告警 | `serde`/`serde_core`/`serde_derive` → 1.0.230，`pin-project-lite` → 0.2.19，minimatch override → 11.0.10 | `pnpm audit`：0 漏洞；`cargo audit`：仅 `paste`（RUSTSEC-2024-0436，无修复版，`candle` 传递依赖）；`cargo check` 无 yanked 警告 |
| 文档欠账 | ADR 0004/0005；1.4.0 遗留行；`node-extension/plan.md` 状态；1.2.0/1.1.0/1.0.0 CHANGELOG 回填；`release-windows.md`、`updater.md`、`roadmap.md` 同步 | `pnpm gate`（含 `docs-consistency`）通过 |
| 打包阻塞 | `startup_scan_bench` 从 `src/bin` 移至 `examples`，`scripts/bench/startup-scan.sh` 改用 `--example` | `cargo build --release --example startup_scan_bench` 通过；`build-macos.sh` 打包成功 |
| 本地更新链路 | 测试密钥构建 1.7.0 基座 + 1.7.1 更新包 + 本地 `latest.json`；新增 `updater_local_e2e` | `cargo test --test updater_local_e2e`：`check → download → minisign 验签` 通过，篡改内容被拒绝 |

## 2. 全量检测证据（本机 macOS aarch64，2026-12-23）

- `pnpm check`：exit 0。含 typecheck、lint、12 项 gate（含 docs-consistency）、build、verify:spatial、
  node --test 2221 passed / 0 failed、audit:deps、cargo fmt、cargo check、cargo clippy -D warnings、
  cargo test（lib 432 + 契约快照 29 + 各集成测试，含新增 updater_local_e2e）、cargo audit。
- `pnpm test:e2e`：3 passed（画布拖拽、编辑器保存/冲突、PDF 阅读器）。
- `pnpm test:coverage`：通过；all files 84.95% lines / 83.82% branches / 84.97% functions。
- Windows 目标：`cargo check --target x86_64-pc-windows-gnu` 与 `cargo clippy --target x86_64-pc-windows-gnu -- -D warnings` 通过。
- 基准脚本：`cargo build --release --example startup_scan_bench` 产出可执行文件。

## 3. 打包产物

- `_local/安装包/Ember_1.7.0_universal.dmg`（27 MB，sha256 `c5bbf677cdf17ced18bccaf9a217e39943693239d70180d37609e8a4cf11caa6`）
  - 已挂载校验：`Ember.app` 版本 1.7.0；Mach-O universal（x86_64 + arm64）；含 `Applications` 快捷方式；
    ad-hoc/linker-signed（无证书签名与公证，按决策不购买）。
- `_local/安装包/Ember_1.7.0_x64-setup.exe`（18 MB，sha256 `6d2eb3fd938ad3e9826e4642bbe82921a6c057fd11fe4d86e217b43da247b3d6`）
  - 在 macOS 上交叉编译：`cargo build --release --target x86_64-pc-windows-gnu`（MinGW-w64）+ `pnpm tauri build --target x86_64-pc-windows-gnu --bundles nsis --no-sign`（NSIS 3.13）；
    PE32+ 应用二进制（61 MB）与 NSIS 自解压安装包均已产出；未签名（按决策不购买证书）。
  - 交叉编译为实验路径，运行时（WebView2 实机）仍需在 Windows 设备按 §4 清单补验。
- 本地更新验证产物：`_local/安装包/本地更新验证-1.7.0/`（测试密钥签名，仅验证机制，不可用于生产发布）。

## 4. Windows 实机验收 × Docker 的可行性结论

**不可行**：

1. Docker Desktop for macOS 只能运行 Linux 容器（本机 Docker daemon 也未启动）；
2. 即使在 Windows 主机上切到 Windows 容器模式，Windows 容器也不支持 GUI/WebView2 桌面应用交互；
3. 因此 `docs/release-windows.md` §4 的 WebView2 实机清单无法用 Docker 代替。

替代：Windows 上的 `cargo check/clippy` 已由交叉目标在本机验证；运行时验收仍需 Windows 实机或 Windows VM，
CI 的 `check`（windows-latest）与 `release-windows` 只能覆盖构建/单测层面。

## 5. 工程化流程核验（AGENTS 四步）

- **规格/契约**：新增 `docs/specs/release-hardening-2026-12/{spec,tasks}.md`；`docs/contract.md` §III 补充启动失败页复用
  `library_list`/`library_current`（未新增 IPC / 磁盘格式）；阅读器边界写入 ADR 0004。
- **执行**：按分层约束实现（BootFailure 在 app 层、调用 data 层 `libraryApi`，未越层）；无禁用写法；
  行数/门禁/样式 token 均通过。
- **一致性**：CHANGELOG 1.7.0 非空；版本三处一致（1.7.0）；`docs/doc-code-map.md` 已同步；
  `.md` 相对链接可解析；新增依赖无（仅升级/调整 override；`windows-sys` 仅启用已有 crate 的新 feature）。
- **回归**：自动化全绿；未做人工 GUI 回归（本机无桌面控制能力），需在实机补看：启动失败页「切换库」
  交互与样式、更新面板点击安装流程。

## 6. 遗留（未清零，已登记 roadmap）

1. Windows WebView2 实机验收（需 Windows 设备/VM）。
2. 生产 updater 私钥 `~/.tauri/ember.key` 缺失：正式发布前需恢复后执行
   `EMBER_WITH_UPDATER=1 TAURI_SIGNING_PRIVATE_KEY=... ./scripts/release/build-macos.sh`；
   本机已完成 1.7.0 DMG 与测试密钥下的本地更新链路验证。
3. 代码签名 / 公证：按用户决策不购买证书，macOS 与 Windows 均保持未签名。
4. 阅读器与抓取的产品边界（ADR 0004）与待用户裁决的产品方向（第二套交互语言、新节点清单、Vue 迁移评估）。
