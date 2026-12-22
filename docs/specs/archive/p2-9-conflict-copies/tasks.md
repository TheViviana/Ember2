# P2-9 冲突副本（A 方案）任务

> 依赖：spec.md 获批准后开始。
> 顺序：先契约/后端，再前端，最后门禁与全量验证。

## T1 Rust 契约与后端命令

- [x] 新增 `src-tauri/src/ipc/conflict.rs`：`ConflictCopyDto { path, bytes, sha256 }`，serde camelCase。
- [x] `src-tauri/src/ipc/mod.rs` 导出。
- [x] 新增 `src-tauri/src/vault/conflict.rs`：
  - `validate_stamp`（19 位形状 + 月/日/时/分/秒/毫秒范围）；
  - `prepare_conflict_dir` / `conflict_file_name`（镜像目录 + `-N` 命名，实际冲突交给 create-only 重试）；
  - `ensure_real_dir` 逐级目录校验（拒绝 symlink）；
  - `save`：写闸门 → 校验 → 目标路径 → 失败重试 `-2..-100`。
- [x] `src-tauri/src/vault/mod.rs` 加 `pub mod conflict;`。
- [x] `src-tauri/src/vault/commands/conflict.rs` 加 `conflict_save` 命令（沿用子模块风格；从 `VaultState` 取 root 与 gate，错误统一 `ErrorPayload::new` / `From`）。
- [x] `src-tauri/src/lib.rs` 注册命令。
- [x] 验收：`cargo fmt --check && cargo clippy -- -D warnings && cargo test` 通过；新增单测覆盖 spec §7 Rust 清单。

## T2 前端端口与状态

- [x] `src/types/ipc.ts`：`ConflictCopyDto` / `ConflictSaveRequest` + `IpcCommandMap['conflict_save']`。
- [x] `src/data/ipc-client.ts`：登记命令映射（走统一泛型 invoke，无需专用包装函数）。
- [x] `src/core/ports.ts`：`VaultPort.saveConflictCopy`。
- [x] `src/data/vault-port.ts`：实现并透传。
- [x] `src/core/conflict.ts`：新增并导出 `conflictStamp(nowMs)`；`conflictCopyPath` 改为复用。
- [x] `src/core/doc-state.ts`：`MutableDoc.conflictCopy` / `conflictCopyFor`；`DocState.conflictCopy`；`makeDoc` 初始化；`toState` 透传。
- [x] `src/core/doc-store.ts`：
  - 新增 `noteConflict(doc, key)`；
  - `markExternal` 后 fire-and-forget 调用（`updated` 用 sha，`removed` 用 `'removed'`）；
  - 冲突解除路径统一清空副本字段；
  - 失败静默。
- [x] 验收：`pnpm run typecheck` 通过。

## T3 UI 文案与透传

- [x] `src/app/panels/EditorWindow.tsx` + `src/editor/host.ts`：把 `conflictCopyPath` 传入编辑器快照。
- [x] `src/editor/EditorView.tsx` + `src/editor/EditorOverlays.tsx`：按 spec §2 文案渲染，副本存在时才显示该行。
- [x] 验收：typecheck + lint 通过；人工检查两种 external 分支文案。

## T4 契约与门禁

- [x] `docs/contract.md`：新增 `conflict_save` 入参、返回、错误码、路径与 create-only 语义。
- [x] 门禁计数无需手改：`command-registry.mjs` 动态比对，实测 45 == 45 == 45。
- [x] 验收：`pnpm run gate` 通过。

## T5 测试补齐

- [x] Rust：spec §7 全部用例（symlink 用例 `#[cfg(unix)]`）。
- [x] `tests/kernel/fakes.ts`：fake vault 增加 `saveConflictCopy`，可注入失败。
- [x] TS：冲突只存一次、同 sha 去重、失败降级、reload 清空、removed 也存、stamp 形状。
- [x] IPC DTO 契约：补 `ConflictCopyDto` Rust 快照 + TS 样本 + fixture。
- [x] 验收：`cargo test` 与 `pnpm test` 全绿。

## T6 全量验证与汇报

- [x] 运行 spec §8 全部命令。
- [x] 汇总 diff 面、测试结果、已知边界，提交前等用户确认。

## 非目标

- 磁盘版本快照（B）；
- 冲突列表 / 恢复 UI；
- 自动清理与保留期；
- 版本号与 Release 流程。