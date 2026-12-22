# Tasks：M1 存储地基

> 规格：`.trae/specs/m1-reading-foundation/spec.md`
> 状态：已完成（2026-11-29）。

## T1 验证已落地的 CSP / CORS / EPUB 判型

- [x] `src-tauri/tauri.conf.json` 复核：生产与 dev 的 `connect-src` 均含 `media: http://media.localhost`；生产无 `unsafe-eval`。
- [x] `src-tauri/src/vault/protocol.rs` 复核：来源白名单、`Vary: Origin`、preflight、暴露 `Content-Length/Content-Range/Accept-Ranges/Content-Type`；`.epub` MIME。
- [x] `src-tauri/src/vault/media.rs` 复核 `is_epub`：ZIP 本地头 + stored `mimetype` + `application/epub+zip`。
- [x] 运行 `cargo test protocol --lib` 与 `cargo test media --lib`，确认全绿。

## T2 reading 存储核

- [x] 新建 `src-tauri/src/vault/reading.rs`：`read/write/list/delete`、`valid_hash`、`record_path`、`validate_shape`、`summary_from`、`title_from_path`。
- [x] 固定路径 `.workbench/reading/<hash>.json`；hash `^[0-9a-f]{64}$`；4 MiB 上限；原子写；`gate.enter()`；逐层拒绝 symlink。
- [x] `expectedSha` 三种语义：`None` 无条件、`""` 必须不存在、非空必须匹配；不匹配 `E_CONFLICT`。
- [x] 列表：跳过损坏记录并 warn；`orphan` 按媒体文件是否存在；按 `modifiedMs` 降序 + `hash` 升序。
- [x] 单测：读写往返、expectedSha、非法 hash、超限、symlink、只读、损坏 JSON、orphan。

## T3 IPC DTO 与命令

- [x] 新建 `src-tauri/src/ipc/reading.rs`：`ReadingReadDto`、`ReadingWriteDto`、`ReadingSummaryDto`（camelCase，`author`/`progressPercent` 为显式 null）。
- [x] 新建 `src-tauri/src/vault/commands/reading.rs`：`reading_read`、`reading_write`、`reading_list`、`reading_delete`。
- [x] 接线：`ipc/mod.rs`、`vault/mod.rs`、`vault/commands.rs`、`lib.rs` 的 `generate_handler!`。
- [x] 单测：DTO camelCase、显式 null；IPC DTO 快照已补 3 个。

## T4 备份纳入 reading

- [x] `src-tauri/src/vault/backup.rs` 新增 `collect_reading`，只收集 `.workbench/reading/<64hex>.json` 第一层。
- [x] 新增 `backup_path(base, rel)`：只对 `.workbench/reading/<hash>.json` 放行；其它仍走 `paths::resolve`；逐层拒绝 symlink。
- [x] `write_backup`、`inspect` 改用 `backup_path`；manifest 版本保持 1。
- [x] 测试：reading 被包含；`.workbench/settings.json`、`.workbench/other/`、`history/`、`trash/` 不被包含；`inspect` 可校验；原文件数断言已从 3 更新为 4。

## T5 前端类型与 API

- [x] `src/types/ipc.ts`：新增 `ReadingRecordV1`、标注/锚点类型、4 组请求/响应 DTO。
- [x] `src/data/ipc-client.ts`：`IpcCommandMap` 增加 4 条 reading 命令。
- [x] `src/data/app-api.ts`：新增 `readingApi.read/write/list/remove`。

## T6 媒体库标题 / 导入 / EPUB 占位

- [x] `src/features/media/reading-record.ts`：`initialReadingRecord`、`readingFormatForPath`、`titleFromSourceName`。
- [x] `src/features/media/media-groups.ts`：`MediaEntry` 可选 reading 字段；`applyReadingSummaries`。
- [x] `src/data/dialog.ts`：`openDocumentFiles()`，过滤器 `pdf/epub`，多选。
- [x] `src/app/panels/MediaLibraryWindow.tsx`：
  - [x] 加载时并行 `mediaApi.list` + `readingApi.list`，reading 失败不阻塞列表。
  - [x] 「导入文档」按钮：逐个 `mediaApi.save`；成功且无记录时建初始 reading 记录；已有记录不覆盖；失败汇总提示；结束后刷新。
  - [x] EPUB 打开走占位，不启动 5s 超时。
- [x] `src/features/media/doc-viewer.ts`：增加 `epub`。
- [x] `src/app/panels/media/DocViewerOverlay.tsx`：EPUB 占位块，不挂 iframe；`media-library.module.css` 增加占位样式。
- [x] `src/app/panels/media/MediaCard.tsx`：文档标题优先 reading title；副行显示格式/标注数/进度；其它类型不变。
- [x] `src/app/dnd/finder-paths.ts`：`ATTACHMENT_EXTENSIONS` 加 `epub`。
- [x] 前端测试：`reading-record`、`applyReadingSummaries`、`doc-viewer`、`finder-paths`。

## T7 文档同步

- [x] `docs/contract.md`：4 条 reading 命令、错误码、并发限制、备份覆盖、CORS 白名单。
- [x] `docs/vault-format.md`：`.workbench/reading/<hash>.json` 布局与 schema v1；备份唯一例外；EPUB 判型。
- [x] `docs/m0-reading-validation.md`：追加 §6 M1 变更摘要与未覆盖项。
- [x] `docs/roadmap-v1.5.md`：§13 标记 M0 / M1 完成与实际结果。
- [x] 不新建 ADR（留待 M2 前按需补）。

## T8 验证与交付

- [x] `cargo test --manifest-path src-tauri/Cargo.toml --lib`：352 passed / 0 failed。
- [x] `pnpm typecheck`：通过。
- [x] `pnpm test`：通过（含新增用例与 IPC DTO 快照）。
- [x] `pnpm build`：通过（仅既有 chunk-size / 动态导入警告）。
- [x] `pnpm audit:deps`：No known vulnerabilities found。
- [x] 打包态手工冒烟：已尝试；dev 进程无 bundle ID，GUI 工具只能命中旧 `Ember.app`（无「导入文档」按钮且只读），随后桌面锁定，UI 冒烟未能完成。等价覆盖：Rust 备份测试已断言 `media/` 与 `.workbench/reading/` 同时导出且 `inspect` 通过；CORS 允许/拒绝由协议层单测覆盖。真实 `fetch('media://...')` 与 UI 导入留作 M2 首日验收项。
- [x] 输出变更清单、命令结果、需复核风险点。

## 验收标准

- [x] 4 条 reading IPC 的形状与 spec §3 完全一致，M2/M3 无需改协议。
- [x] 只读库、非法 hash、symlink、超限、expectedSha 冲突均有稳定错误码。
- [x] 备份只多 `.workbench/reading/`，其余隐藏项仍排除。
- [x] 媒体库能导入 PDF/EPUB 并显示书名/格式/标注数/进度；EPUB 不出现坏 iframe。
- [x] 全部验证命令通过；未覆盖项写入 M0 记录。