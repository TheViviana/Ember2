# Tasks：Windows CI 存量债务清零

## Phase 1 — 平台门控（测试代码）

- [x] T1 `src-tauri/src/vault/atomic.rs`：import 307 + 3 个 POSIX 测试加 `#[cfg(unix)]`
- [x] T2 `src-tauri/src/vault/protocol.rs`：import 336 门控 + 450–452 段包 `#[cfg(unix)]`
- [x] T3 `src-tauri/src/vault/backup.rs`：import 509 门控；2 条测试整条门控；744–749 段门控；`collect_reading_rejects_symlinked_workbench` 门控
- [x] T4 `src-tauri/src/vault/reading.rs`：import 412 门控 + 524–532 段门控
- [x] T5 `src-tauri/src/vault/media.rs`：import 520 门控 + 746–750 段门控
- [x] T6 `src-tauri/src/vault/paths.rs`：import 117 门控 + 148–151 段门控
- [x] T7 `src-tauri/src/vault/scan.rs`：import 173 门控 + 200–203 段门控 + `io_errors_carry_the_relative_path` 整条门控
- [x] T8 `src-tauri/src/vault/trash.rs`：`sweep_continues_after_a_single_failure` 整条门控
- [x] T9 `src-tauri/src/vault/import.rs`：228–234 与 257–261 两段门控
- [x] T10 `src-tauri/src/ai/keychain.rs`：import 344 门控 + 2 条测试整条门控
- [x] T11 `src-tauri/src/vault/commands/doc.rs`：2 条 reveal 测试改 `#[cfg(target_os = "macos")]`

## Phase 2 — 本机验证

- [x] T12 `cd src-tauri && cargo test` 全绿（361 passed）
- [x] T13 `cd src-tauri && cargo clippy --all-targets -- -D warnings` 通过
- [x] T14 `pnpm check` 通过

## Phase 3 — 提交与 CI

- [x] T15 提交（`test(rust): gate POSIX-only tests for Windows`）并 `git push origin main`
- [x] T16 轮询 GitHub Actions，macOS 与 Windows 均 success（run 46667615587，commit df06e60）

## Phase 4 — 文档

- [x] T17 将 `.trae/specs/h13-boot-retry-audit/spec.md` 落到 `docs/specs/h13-boot-retry-audit.md`，删除 `.trae` 原件
- [x] T18 提交文档迁移（可并入 T15 或单独 `docs: archive h13 spec`）

## Phase 5 — 后续（本 spec 之外）

- [ ] T19 CI 全绿后另立 spec：全局检索节点（王）UI 壳 + Rust 本地 embedding 索引
      （candle/ort + all-MiniLM-L6-v2 级别；应用支持目录按库 id 隔离；
      默认全选前 5 条；v1 仅语义召回；超预算阻止提交）