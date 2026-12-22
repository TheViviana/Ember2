# 1.7.0 发布前加固（Windows / 启动失败 / 文档 / 依赖）

状态：已完成（2026-12-23；验证证据见 [report.md](report.md)）

## 目标

1. 修复 Windows 平台的已知限制：磁盘可用空间预检、exFAT/FAT32 无硬链接场景。
2. 启动失败页补「切换库」出口（H13 长尾），不再只能反复重试。
3. 清理依赖审计告警：升级被撤回（yanked）的 Rust crate、修 minimatch low 漏洞。
4. 补齐文档欠账：ADR 0004 / 0005、过期的规格状态与 CHANGELOG 历史行。
5. 评估 Windows WebView2 实机验收在 Docker 中的可行性并留痕。
6. 全量检测通过后进入 1.7.0 打包与本地更新验证。

## 非目标

- 不购买 Apple / Windows 代码签名证书（用户 2026-12-23 决策：需花钱即不做）。
- 不实现阅读器已知限制（旋转页/跨页/跨章节选择、EPUB 书内字体、非 UTF-8 抓取）：
  这些是 ADR 0004 记录的产品边界，不在本轮扩大范围。
- 不替用户裁决「第二套语言」（i18n vs VR）与「新节点清单」等产品方向。
- 不引入新的 IPC 命令或磁盘格式。

## 验收标准

- Windows 目标（`x86_64-pc-windows-gnu`）`cargo check` / `clippy -D warnings` 通过；
  `available_bytes` 在 Windows 走 `GetDiskFreeSpaceExW`；硬链接不可用时以 `O_EXCL` 复制回退且绝不覆盖。
- 启动失败页显示「重试」与「切换库…」，可列出库并切到可用库后重建内核启动；单测覆盖渲染与 App 接线。
- `pnpm audit` 无已知漏洞；`cargo audit` 仅剩无法升级的传递警告（`paste` unmaintained）。
- 新增 ADR 0004、0005；`docs/specs/node-extension/plan.md` 状态与 1.4.0 CHANGELOG 行同步。
- `pnpm check`、`pnpm test:e2e`、`pnpm test:coverage` 全绿；版本三处一致；CHANGELOG 1.7.0 非空。
- 打包产物（DMG + 本地 updater 清单/签名）存在且校验通过；本地更新链路的验证结果写入 `report.md`。
