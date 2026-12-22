# 1.7.0 发布前加固 · 任务清单

- [x] Windows 可用空间预检改 `GetDiskFreeSpaceExW`（`vault/atomic.rs`）
- [x] 硬链接不可用回退 `O_EXCL` 复制（atomic / lock / doc 改名）
- [x] 启动失败页「切换库…」入口（`BootFailure.tsx` + App + app.css + 单测）
- [x] 升级 yanked Rust 依赖（serde 1.0.230 / pin-project-lite 0.2.19）
- [x] 修 `minimatch` low 告警（pnpm-workspace override → 11.0.10）
- [x] ADR 0004（阅读器与标注）、ADR 0005（跳过 1.4.1）
- [x] 更新 `docs/specs/node-extension/plan.md` 状态、1.4.0 CHANGELOG 遗留行
- [x] `docs/release-windows.md` 更新 Windows 限制与 Docker 可行性结论
- [x] `docs/updater.md` 更新本地更新验证结论
- [x] 全量检测（pnpm check / e2e / coverage）
- [x] 1.7.0 版本号三处 + CHANGELOG
- [x] 打包 DMG + 本地更新产物/清单验证
- [x] `report.md` 记录验证证据与遗留项
