# H13 启动失败重试：实机失效归因与回归护栏

## 结论（已更正）

代码链路没有问题，**失败态与重试界面能正常出现**；两次实机之所以“正常启动”，是两个环境原因叠加：

1. **第一次测试（20:40）读错了库**：当时 `libraries.json` 的 `current` 是 iCloud 库，
   `chmod 000 ~/Documents/EmberVault` 对启动完全无影响。
2. **第二次测试（切到 Documents 后）权限被系统自动改回**：
   `~/Documents` 启用了 iCloud「桌面与文稿文件夹」同步，`chmod 000` 会在
   **约 1 秒内被 CloudDocs/FileProvider 重置为 700**，应用启动时库已经可读。

用 `/tmp` 下权限能稳定保持 000 的库做端到端实测，应用如期显示
「启动失败 · E_IO I/O 失败：Permission denied (os error 13)」+「重试」。

## 证据

### 1. 第一次启动确实读的是 iCloud 库

当时 `libraries.json` 的 `current` = `01M89G3TPD74GCK2CGWAP1MNNM`（iCloud 路径）；
`locks/e5202c…`（iCloud 路径 canonical sha256）里有 lock，`locks/5ac95b…`
（`~/Documents/EmberVault`）为空。日志 12:40–12:44Z 的 `vault_identity` 全部成功，
并伴随 `skippedReadonly` / `E_READONLY`——只读来自旧 dev 实例仍持有 iCloud 库锁，
只读态本来就只降级写入、不阻断启动。

### 2. `chmod 000` 在 iCloud 同步目录会被自动回写

应用完全退出后实测：

| 路径 | chmod 000 后 3 秒 |
| --- | --- |
| `/tmp/permtest-ember` | 仍是 `d---------` |
| `~/Downloads/permtest-ember` | 仍是 `d---------` |
| `~/Documents/permtest-ember`（新建） | 被改回 `drwx------` |
| `~/Library/Mobile Documents/com~apple~CloudDocs/permtest-ember` | 被改回 `drwx------` |
| `~/Documents/EmberVault` | ctime 1 秒后变化，mode 回到 `700` |

系统里 `bird` / `com.apple.CloudDocs.iCloudDriveFileProvider` 常驻，且
`~/Library/Mobile Documents/com~apple~CloudDocs/Documents` 存在，说明
「桌面与文稿文件夹」同步已开启。因此这条路径上的权限实验会被系统撤销。

### 3. 端到端实测（/tmp 不可读库）

临时把 `libraries.json` 指向 `/tmp/EmberBrokenVault` 并 `chmod 000`，启动应用：

```
12:58:14 WARN ipc: ipc.error code="E_IO" I/O 失败：Permission denied (os error 13)
12:58:14 WARN vault::trash: skippedReadonly：会话不可用（E_IO），跳过本次清扫
```

界面显示「Ember 2.0 / 启动失败 · E_IO 失败：Permission denied (os error 13) / 重试」。
证明 `identity` 失败 → `failed_slot` → `vault_identity` 返回错误 → `core.status=failed`
→ 重试 UI 的整条链路是通的，没有静默回退空库。

### 4. 代码链路审计

- `ensure_identity`：`read_to_string` 的 `PermissionDenied` 走
  `Err(error) => Err(error.into())`，不会被当成 NotFound 去 `create_identity`。
- `build_slot` 返回 `failed_slot`（`identity=None` + `failure` 有值）。
- `vault_identity` → `identity_dto` 直接 `Err(failure)`。
- 前端 `core.start()` → `fail('vault_identity', …)` → `failed` + `core:error`。
- 全仓没有“失败后新建/回退空库”的分支。

## 决策

- 不修改生产代码、不重新打包（无用户可感知缺陷）。
- 已补两条回归测试锁住该链路：
  - `src-tauri/src/vault/identity.rs`：不可读 `.workbench` 必须 `Err(Io(PermissionDenied))`，
    且不得重建 `settings.json`。
  - `tests/core/core.test.ts`：identity 失败 → `failed`；再次 `start()` → `ready`，旧错误清空。
- 失败页只有「重试」、没有「切换库」，遇到库权限损坏会一直重试失败，记为长尾优化。

## 验证

`pnpm check` EXIT=0；Rust 361 passed（新增 1 条），TS 全绿（含新增 H13 用例）。

## 正确的实机复现步骤

1. 完全退出所有 Ember / `pnpm tauri dev` 进程。
2. 准备一个**不在 iCloud 同步目录**的库：例如把 `~/Documents/EmberVault` 复制到
   `~/Downloads/EmberBrokenVault`，或直接新建一个目录并放入
   `.workbench/settings.json`，然后在应用内切换到这个库。
3. `chmod 000 <该库路径>`，确认 `stat` 显示 `d---------` 且 `cat` 报 Permission denied。
4. `pnpm tauri dev` → 应看到「启动失败 · E_IO…」+「重试」。
5. `chmod 700 <该库路径>`，点「重试」→ 正常进入。

若坚持用 `~/Documents/EmberVault` 测试，需要先在 系统设置 → Apple ID →
iCloud → 云盘 中关闭「桌面与文稿文件夹」同步，等同步停止后再 chmod。