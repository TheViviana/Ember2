# P2-9 冲突副本（A 方案）规格

> 状态：待批准（批准后才进入实现）
> 范围：A 方案 —— 冲突发生时只快照「本地草稿」；磁盘版本留在原路径，不额外快照。
> 发布规则：内部改进，不切版本、不打 tag、不触发 Release。

## 1. 目标

外部修改导致冲突时，把「冲突发生那一刻的本地草稿」另存到库内保留目录
`.workbench/conflicts/`，确保用户即使选择「重新加载」也不会丢失未落盘文本。

不做的事（明确排除）：

- 不快照磁盘版本（B 方案，留作迭代）；
- 不做冲突列表 / 恢复 UI；
- 不做自动清理 / 保留期策略；
- 不改现有 overwrite 流程在同目录生成磁盘副本的行为；
- 不改版本号。

## 2. 用户可见行为

冲突横幅出现时：

- 若副本写入成功，横幅追加一行：
  - 外部修改：`冲突发生时的本地草稿已另存为 <相对路径>；磁盘版本可能在原路径（可能已再次变化）。`
  - 外部删除：`冲突发生时的本地草稿已另存为 <相对路径>。`
- 若副本写入失败，横幅保持现状，不弹错、不阻断冲突裁决。
- 「重新加载 / 保留本地」两个按钮及语义完全不变。
- 措辞不得承诺「磁盘版本仍在原路径」；必须是「可能在原路径」。

## 3. 接口契约

### 3.1 新 IPC 命令

命令名：`conflict_save`

入参（camelCase 由前端传入，Rust 端为 snake_case 字段）：

| 字段 | 类型 | 约束 |
|---|---|---|
| `path` | string | 源文档库内相对路径，正斜杠；经 `paths::resolve` 校验，必须 `.md`（扩展名大小写不敏感） |
| `text` | string | 冲突时刻的本地草稿；UTF-8 字节数 ≤ `constants::MAX_DOC_BYTES`（16 MiB） |
| `stamp` | string | 严格 19 位 `YYYYMMDD-HHmmss-SSS` |

返回 `ConflictCopyDto`：

| 字段 | 类型 | 说明 |
|---|---|---|
| `path` | string | 副本的库内相对路径（正斜杠） |
| `bytes` | number | 写入字节数 |
| `sha256` | string | 副本内容 sha256 |

### 3.2 错误码

- `E_INVALID_ARG`：stamp 形状/范围非法、源路径非 `.md`、正文超限、stamp 冲突重试耗尽。
- 路径越界 / 保留路径：沿用 `paths::resolve` 的 `E_PATH_ESCAPE` / `E_RESERVED_PATH`。
- 只读：沿用写闸门返回的只读原因。
- IO 失败：`E_IO`（含 symlink 目录检查失败）。

### 3.3 TypeScript 端口

- `VaultPort.saveConflictCopy(path: string, text: string, stamp: string): Promise<ConflictCopyDto>`
- `IpcCommandMap['conflict_save'] = { args: { path; text; stamp }; result: ConflictCopyDto }`
- `DocState` / `MutableDoc` 新增：`conflictCopy: ConflictCopyDto | null`

## 4. 落盘路径与安全约束

### 4.1 目标路径

```
.workbench/conflicts/<源相对目录镜像>/<stem>.conflict-<stamp>.md
```

- 源 `notes/daily/a.md` → `.workbench/conflicts/notes/daily/a.conflict-20261127-101530-123.md`
- 源在库根 `a.md` → `.workbench/conflicts/a.conflict-<stamp>.md`
- 目标已存在时依次尝试 `-2`、`-3` … `-100`，仍冲突则 `E_INVALID_ARG`。

### 4.2 防逃逸

- 源路径必须走 `paths::resolve`（拒绝任何点开头组件与 `..` 越界）。
- `.workbench`、`.workbench/conflicts` 以及镜像目录的每一级：
  - 已存在：`symlink_metadata` 必须是目录且不是 symlink，否则 `E_PATH_ESCAPE`；
  - 不存在：在已校验的父目录下逐级 `create_dir`（不用 `create_dir_all`，避免跟随中间链接）。
- 写入使用 `write_atomic_create_new`，绝不覆盖既有文件。

### 4.3 为什么该目录安全

`.workbench` 被 `paths::resolve` 判为保留路径，scan/watch 均跳过点目录，
因此副本不会进入索引，也不会触发文档事件。

## 5. 前端数据流

1. `markExternal(doc, target)` 是唯一冲突标记入口；在 `publish()` 后调用
   `void noteConflict(doc, key)`（fire-and-forget）。
2. `key`：`updated` 用外部 `sha256`；`removed` 用字面量 `'removed'`。
3. `noteConflict` 去重：`doc.conflictCopyFor === key` 时直接返回。
4. 读取当前 `doc.text` 作为快照正文；stamp 由 `conflictStamp(clock.now())` 生成。
5. 成功后写回 `doc.conflictCopy` / `doc.conflictCopyFor` 并 `publish()`；
   失败静默（不 `onError`、不抛错）。
6. 冲突解除路径（`scheduleReload` 成功、`applyChange` 命中 `baseSha`、
   `resolveExternal('reload')`）统一清空 `conflictCopy` 与 `conflictCopyFor`。
7. `EditorWindow` 从快照透传，`EditorOverlays` 渲染文案。

编辑器在冲突横幅期间仍可输入，因此副本定义为「冲突发生时的草稿」，
不是「点击裁决时的最新文本」——文案已按此约束书写。

## 6. 文件清单（精确）

Rust：

1. 新增 `src-tauri/src/vault/conflict.rs`
   - `pub fn validate_stamp(stamp: &str) -> bool`
   - `pub(crate) fn conflict_target(root: &Path, rel: &str, stamp: &str) -> VaultResult<PathBuf>`
   - `pub fn save(root: &Path, gate: &gate::WriteGate, rel: &str, text: &str, stamp: &str) -> VaultResult<ConflictCopyDto>`
2. 新增 `src-tauri/src/ipc/conflict.rs`：`ConflictCopyDto`（serde camelCase）
3. 修改 `src-tauri/src/ipc/mod.rs`：导出新模块
4. 修改 `src-tauri/src/vault/mod.rs`：`pub mod conflict;`
5. 修改 `src-tauri/src/vault/commands.rs`：`conflict_save` 命令
6. 修改 `src-tauri/src/lib.rs`：注册 `vault::commands::conflict_save`

TypeScript：

7. `src/types/ipc.ts`：DTO + `IpcCommandMap`
8. `src/data/ipc-client.ts`：命令封装
9. `src/core/ports.ts`：`VaultPort.saveConflictCopy`
10. `src/data/vault-port.ts`：适配实现
11. `src/core/doc-state.ts`：`MutableDoc` / `DocState` 增字段 + `toState` / `makeDoc`
12. `src/core/conflict.ts`：导出 `conflictStamp(nowMs)`，`conflictCopyPath` 复用它
13. `src/core/doc-store.ts`：`noteConflict` + 冲突标记/解除接线
14. `src/editor/EditorWindow.tsx`：快照透传（以实际 props 结构为准）
15. `src/editor/EditorOverlays.tsx`：横幅文案
16. `tests/kernel/fakes.ts`：fake vault 增加 `saveConflictCopy`

契约与门禁：

17. `docs/contract.md`：新增 `conflict_save` 段落
18. `scripts/gates/command-registry.mjs`：期望命令数 44 → 45

测试：

19. `src-tauri/src/vault/conflict.rs` 内 `#[cfg(test)]`
20. 新增/扩展 `tests/kernel/` 下的 doc-store 冲突测试（按现有测试文件组织）

## 7. 测试清单

Rust（tempdir）：

- 正常保存：路径镜像、字节数、sha256 正确；
- 同 stamp 第二次 → `-2` 后缀；
- 非法 stamp（长度/分隔/越界日期）→ `E_INVALID_ARG`；
- 非 `.md` → `E_INVALID_ARG`；
- `../` 越界与点目录 → 沿用 resolve 错误；
- 正文超 `MAX_DOC_BYTES` → `E_INVALID_ARG`；
- 只读闸门 → 只读错误；
- `.workbench` 为 symlink（`#[cfg(unix)]`）→ `E_PATH_ESCAPE`，库外目标零改动。

TS：

- 首次冲突写入一次，重复同 sha 事件不重复写；
- 不同外部 sha 会再次写；
- 写入失败时冲突状态保留、`conflictCopy` 为 null、不调用 `onError`；
- `reload` 成功后清空 `conflictCopy`；
- `removed` 冲突也会写一次副本；
- `conflictStamp` 输出 19 位且与 `conflictCopyPath` 一致。

## 8. 验证命令

```bash
cd src-tauri
cargo fmt --check
cargo clippy -- -D warnings
cargo test

cd ..
pnpm run typecheck
pnpm run lint
pnpm run gate
pnpm test
```

## 9. 验收标准

- 所有验证命令通过，门禁计数 45；
- 冲突横幅能看到副本相对路径，措辞为「可能在原路径」；
- 副本确实落在 `.workbench/conflicts/` 且不进入索引；
- 副本写入失败时冲突裁决流程完全不受影响；
- 无磁盘版本快照、无 UI 列表、无版本号变更。

## 10. 已知边界

- 副本是冲突发生时刻的快照，之后继续输入的内容不在其中；
- 外部二次修改会使原路径内容与冲突时刻不同（A 方案接受）；
- 副本不自动清理，体积随冲突次数增长（后续迭代处理）。