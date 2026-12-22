# Spec：Windows CI 存量债务清零（POSIX-only 测试平台门控）

## 背景与结论

Windows CI 的失败全部来自 **Rust 测试编译期**：测试代码直接使用
`std::os::unix::fs::{symlink, PermissionsExt}` 与 `Permissions::from_mode`，
在 `x86_64-pc-windows-msvc` 上不存在，触发 E0433 / E0599。

生产代码已在此前提交中完成 Windows 适配（`/usr/bin/open`、`df`、`mkfifo`、
`/bin/kill` 均已有 cfg 分支）。本次只改测试代码，不触碰生产逻辑。

本机无法完成 Windows 目标交叉校验：`cargo check --target x86_64-pc-windows-msvc`
在 `ring` 的 C 构建脚本处因缺少 MSVC 头文件失败，因此以 GitHub Actions 的
`windows-latest` 作业作为最终验证。

## 变更清单（精确到函数）

统一规则：

- 整条测试依赖 POSIX 语义 → 测试函数上方加 `#[cfg(unix)]`（Windows 上即“跳过”）。
- 测试内只有一段依赖 POSIX → 仅把该段包进 `#[cfg(unix)] { ... }`，其余断言语义保留在 Windows 上继续运行。
- 模块级 `use std::os::unix::...` → 该 `use` 加 `#[cfg(unix)]`。

### 1. `src-tauri/src/vault/atomic.rs`

- 第 307 行 `use std::os::unix::fs::PermissionsExt;` → 加 `#[cfg(unix)]`。
- `failed_write_keeps_original_and_leaves_no_temp` → `#[cfg(unix)]`。
- `exclusive_create_refuses_preseeded_symlink` → `#[cfg(unix)]`。
- `write_atomic_does_not_follow_target_symlink` → `#[cfg(unix)]`。

### 2. `src-tauri/src/vault/protocol.rs`

- 测试模块第 336 行 `use std::os::unix::fs::symlink;` → 加 `#[cfg(unix)]`。
- `protocol_serves_media_and_rejects_escapes` 中第 450–452 行
  （symlink + `linked` 断言）包进 `#[cfg(unix)] { ... }`。

### 3. `src-tauri/src/vault/backup.rs`

- 第 509 行 `use std::os::unix::fs::PermissionsExt;` → 加 `#[cfg(unix)]`。
- `check_destination_probes_writability` → `#[cfg(unix)]`。
- `check_destination_never_writes_through_preseeded_symlink` → `#[cfg(unix)]`。
- `backup_path_only_opens_reading_exception` 中第 744–749 行（symlink + 断言）
  包进 `#[cfg(unix)] { ... }`。
- `collect_reading_rejects_symlinked_workbench` → `#[cfg(unix)]`。

### 4. `src-tauri/src/vault/reading.rs`

- 第 412 行 `use std::os::unix::fs::symlink;` → 加 `#[cfg(unix)]`。
- symlink 相关段（第 524–532 行）包进 `#[cfg(unix)] { ... }`。

### 5. `src-tauri/src/vault/media.rs`

- 第 520 行 `use std::os::unix::fs::symlink;` → 加 `#[cfg(unix)]`。
- `list` 测试中第 746–750 行 symlink 段包进 `#[cfg(unix)] { ... }`。

### 6. `src-tauri/src/vault/paths.rs`

- 第 117 行 `use std::os::unix::fs::symlink;` → 加 `#[cfg(unix)]`。
- `accepts_normal_and_blocks_symlink_escape` 中第 148–151 行 symlink 段
  包进 `#[cfg(unix)] { ... }`。

### 7. `src-tauri/src/vault/scan.rs`

- 第 173 行 `use std::os::unix::fs::symlink;` → 加 `#[cfg(unix)]`。
- `scan_skips_hidden_symlinks_media_and_deep_entries` 中第 200–203 行 symlink 段
  包进 `#[cfg(unix)] { ... }`。
- `io_errors_carry_the_relative_path`（chmod 000）→ `#[cfg(unix)]`。

### 8. `src-tauri/src/vault/trash.rs`

- `sweep_continues_after_a_single_failure`（chmod 500）→ `#[cfg(unix)]`。
  （其余 `trash.rs` 的 POSIX 测试已在 916/1289 行门控，不动。）

### 9. `src-tauri/src/vault/import.rs`

- `rejects_non_markdown_directory_bad_utf8_oversize_and_symlink` 中
  第 228–234 行 symlink 段包进 `#[cfg(unix)] { ... }`。
- `rejects_target_escape_reserved_paths_and_symlinked_directory` 中
  第 257–261 行 symlink 段包进 `#[cfg(unix)] { ... }`。

### 10. `src-tauri/src/ai/keychain.rs`

- 测试模块第 344 行 `use std::os::unix::fs::PermissionsExt;` → 加 `#[cfg(unix)]`。
- `unwritable_dir_falls_back_to_memory` → `#[cfg(unix)]`。
- `delete_reports_file_failure_but_still_clears_memory` → `#[cfg(unix)]`。

### 11. `src-tauri/src/vault/commands/doc.rs`

- `reveal_uses_open_argument_array_without_shell` → `#[cfg(target_os = "macos")]`
  （断言程序为 `/usr/bin/open`）。
- `reveal_checks_child_exit_status` → `#[cfg(target_os = "macos")]`
  （依赖 `/usr/bin/true` / `/usr/bin/false`）。
- `reveal_rejects_escape_reserved_missing_non_markdown_and_directory` 保持全平台运行。

## 非目标

- 不修改任何生产代码路径、不调整行为。
- 不为 Windows 补写等价测试（v1 以“跳过 + CI 绿”收口）。
- 不动已门控的 `identity.rs`、`conflict.rs`、`history.rs`、`canvas.rs`、
  `watch.rs`、`doc.rs` 既有 cfg。
- 检索节点功能另立 spec，本 spec 通过后再开。

## 验证

1. `cd src-tauri && cargo test`：本机（macOS aarch64）全部通过，确认 cfg 门控未误伤。
2. `cd src-tauri && cargo clippy --all-targets -- -D warnings`：无新增告警。
3. `pnpm check`：JS 侧不回退。
4. 提交并 push（建议 `test(rust): gate POSIX-only tests for Windows`）。
5. `gh run list --branch main --limit 3` + `gh run view <id>` 轮询，
   直到 `macos-latest` 与 `windows-latest` 均为 `success`。
6. CI 若暴露新的运行时差异（非编译错误），按实际失败逐条修，不盲目放宽断言。

## 文档迁移（同批提交）

- `mkdir -p docs/specs`
- 将 `.trae/specs/h13-boot-retry-audit/spec.md` 复制为
  `docs/specs/h13-boot-retry-audit.md`（`.trae` 被 gitignore，文件未跟踪，
  无法 `git mv`），然后从 `.trae` 删除原文件。
- 一并 `git add docs/specs/h13-boot-retry-audit.md` 提交。

## 风险

- 本机没有 Windows 运行时，门控位置若遗漏，CI 会再次失败；以 CI 结果为准，
  允许 1–2 轮修正。
- 部分测试被整条跳过，Windows 覆盖率下降，属于有意接受的债务；
  后续如需可补 Windows 专用等价测试。