# Spec：M1 存储地基（EPUB 判型 / reading 记录 / 4 条 IPC / 备份）

> 来源：`docs/roadmap-v1.5.md` §4.3、§4.4、§4.7、§5（M1）与用户 2026-11-29 的 M1 指令。
> 状态：待批准；批准后才改生产代码。

## 1. 目标与范围

M1 只做「存储地基」，不做阅读器、不做标注 UI、不做导出：

1. `media://` 的 CSP 与 CORS 正式化（来源白名单，不用 `*`）。
2. EPUB 判型（ZIP + `mimetype` 内容，不只看扩展名）。
3. `.workbench/reading/<hash>.json` 的读写删列，以及 4 条 IPC；协议在 M1 定稳，M2/M3 不再改。
4. 媒体库「文档」页：导入 PDF/EPUB、显示书名/格式/标注数/进度；EPUB 打开给可读占位，不挂坏 iframe。
5. 备份只额外纳入 `.workbench/reading/`，其余隐藏项仍排除。
6. 文档同步 + 全部验证。

明确不做：PDF.js / EPUB 渲染、标注交互、导出 Markdown、画布节点、DRM/加密 PDF、Windows 实机验收。

## 2. 已落地（当前工作树，待验证）

| 项 | 文件 | 现状 |
|---|---|---|
| 生产/开发 CSP `connect-src` | `src-tauri/tauri.conf.json` | 已含 `media: http://media.localhost`；生产无 `unsafe-eval` |
| `media://` CORS 白名单 / preflight / `Vary: Origin` | `src-tauri/src/vault/protocol.rs` | 已实现；单测 `cors_allows_whitelisted_origins_only`、`cors_preflight_and_no_origin_requests` |
| `.epub` MIME | `src-tauri/src/vault/protocol.rs` | 已返回 `application/epub+zip` |
| EPUB magic bytes 判型 | `src-tauri/src/vault/media.rs` | 已实现 `is_epub`，待 `cargo test media` |
| 锁定依赖 | `package.json` / `pnpm-lock.yaml` | `pdfjs-dist@6.5.438`、`@likecoin/epub-ts@0.7.4` |

白名单固定为：`tauri://localhost`、`http://tauri.localhost`、`https://tauri.localhost`、`http://localhost:5173`、`http://127.0.0.1:5173`。`tauri://localhost` 与 `http://tauri.localhost` 覆盖 macOS/Linux 与 Windows WebView2，后续 Windows 验证不再改协议。

## 3. IPC 契约（M1 定稳）

命令名、参数名、返回字段一律按此表；M2/M3 只消费，不改名、不改形状。

### 3.1 `reading_read`

请求：`{ hash: string }`

响应：

```ts
interface ReadingReadDto {
  hash: string;
  record: ReadingRecordV1; // 磁盘 JSON 原样
  bytes: number;
  sha256: string;          // 当前记录内容哈希，供 expectedSha
  modifiedMs: number;
}
```

不存在 → `E_NOT_FOUND`；记录非法 → `E_INVALID_ARG`；超过 4 MiB → `E_TOO_LARGE`。

### 3.2 `reading_write`

请求：`{ hash: string, record: ReadingRecordV1, expectedSha?: string | null }`

响应：`{ hash: string, bytes: number, sha256: string }`

`expectedSha` 语义与 `vault_write` 一致：

- 缺省 / `null`：无条件写；
- `""`：目标必须不存在；
- 非空：当前记录哈希必须等于它；
- 不满足 → `E_CONFLICT`（前端重新 `reading_read` 后裁决）。

只读库 → `E_READONLY`，不触盘；非法 hash → `E_INVALID_ARG`；超 4 MiB → `E_TOO_LARGE`。

### 3.3 `reading_list`

请求：无。

响应：

```ts
interface ReadingSummaryDto {
  hash: string;
  mediaPath: string;
  format: 'pdf' | 'epub';
  title: string;                 // 空串由前端回退文件名
  author: string | null;
  bytes: number;
  annotationCount: number;
  progressPercent: number | null; // 0..1
  orphan: boolean;               // mediaPath 已不存在
  modifiedMs: number;
}
```

按 `modifiedMs` 降序、`hash` 升序。损坏/非法记录跳过并记 warn，不让整个列表失败。

### 3.4 `reading_delete`

请求：`{ hash: string }`；响应：`null`。

幂等：记录不存在也返回成功。只删除 `.workbench/reading/<hash>.json`，不删媒体。

### 3.5 存储与校验

- 路径固定 `.workbench/reading/<hash>.json`；`hash` 必须匹配 `^[0-9a-f]{64}$`。
- 写入前 `gate.enter()`；`atomic::write_atomic`（temp → fsync → rename）。
- `.workbench` 与 `.workbench/reading` 任一层是 symlink → `E_PATH_ESCAPE`；记录文件本身是 symlink → `E_PATH_ESCAPE`。
- 记录必须是 JSON 对象，且：
  - `schemaVersion === 1`；
  - `media.hash === hash`；
  - `media.path` 以 `media/doc/` 开头；
  - `media.format` 为 `pdf` / `epub`；
  - `media.title` 为字符串，`media.bytes` 为整数，`media.importedAt` 为字符串；
  - `annotations` 为数组；`progress.percent`（若存在）为 0..1 数字。
- 未知字段原样保留（不在 Rust 侧裁剪）。
- 上限 4 MiB（序列化后的 UTF-8 字节数）。

## 4. Rust 改动

### 4.1 新增 `src-tauri/src/vault/reading.rs`

实现：

```rust
pub struct ReadingRecordFile { pub hash, pub record: serde_json::Value, pub bytes, pub sha256, pub modified_ms }
pub struct ReadingWriteResult { pub hash, pub bytes, pub sha256 }
pub struct ReadingSummary { pub hash, pub media_path, pub format, pub title, pub author: Option<String>, pub bytes, pub annotation_count, pub progress_percent: Option<f64>, pub orphan, pub modified_ms }

pub fn read(root: &Path, hash: &str) -> VaultResult<ReadingRecordFile>
pub fn write(gate: &WriteGate, root: &Path, hash: &str, record: serde_json::Value, expected_sha: Option<&str>) -> VaultResult<ReadingWriteResult>
pub fn list(root: &Path) -> VaultResult<Vec<ReadingSummary>>
pub fn delete(gate: &WriteGate, root: &Path, hash: &str) -> VaultResult<()>
pub(crate) fn valid_hash(hash: &str) -> bool
```

内部辅助：

- `reading_dir(root) = paths::workbench(root).join("reading")`
- `record_path(root, hash)`：校验 hash、逐层拒绝 symlink、返回 `<hash>.json`
- `validate_record(hash, &Value) -> VaultResult<Vec<u8>>`：按 §3.5 校验并 `serde_json::to_vec_pretty`
- `summary_from(hash, root, record, modified_ms)`：构造 `ReadingSummary`，`orphan` 通过 `paths::resolve(root, media.path)` + `symlink_metadata().is_file()` 判断
- `title_from_path`：`mediaPath` 文件名去扩展名，作为空标题回退

单测覆盖：合法读写往返、expectedSha 三种情况、hash 非法、超限、symlink、只读、损坏 JSON 跳过列表、orphan 标记。

### 4.2 新增 `src-tauri/src/ipc/reading.rs`

DTO：`ReadingReadDto`、`ReadingWriteDto`、`ReadingSummaryDto`，全部 `#[serde(rename_all = "camelCase")]`；`author` / `progressPercent` 为 `Option`，序列化为 `null`。加 camelCase 与显式 null 的单测。

### 4.3 命令与注册

新增 `src-tauri/src/vault/commands/reading.rs`：

```rust
#[tauri::command] pub fn reading_read(state, hash: String) -> Result<ReadingReadDto, ErrorPayload>
#[tauri::command] pub fn reading_write(state, hash: String, record: serde_json::Value, expected_sha: Option<String>) -> Result<ReadingWriteDto, ErrorPayload>
#[tauri::command] pub fn reading_list(state) -> Result<Vec<ReadingSummaryDto>, ErrorPayload>
#[tauri::command] pub fn reading_delete(state, hash: String) -> Result<(), ErrorPayload>
```

接线：

- `src-tauri/src/ipc/mod.rs`：`pub mod reading;`
- `src-tauri/src/vault/mod.rs`：`pub mod reading;`
- `src-tauri/src/vault/commands.rs`：`mod reading; pub use reading::*;`
- `src-tauri/src/lib.rs`：4 个 handler 加入 `generate_handler!`。

## 5. 备份纳入 `.workbench/reading/`

`src-tauri/src/vault/backup.rs`：

1. `collect` 在 `walk` 后调用 `collect_reading(root, &mut out)`。
2. `collect_reading` 只读 `.workbench/reading/` 目录第一层：
   - 跳过 `.` 开头、symlink、目录、非 `.json`、非 64 位小写十六进制文件名；
   - 记录相对路径为 `.workbench/reading/<hash>.json`。
3. 新增 `fn backup_path(base: &Path, rel: &str) -> VaultResult<PathBuf>`：
   - 若 `rel` 以 `.workbench/reading/` 开头且剩余为单段 `<hash>.json`，允许 `base.join(...)`，并逐层拒绝 symlink；
   - 其它路径继续走 `paths::resolve`（仍拒绝所有隐藏路径）。
4. `write_backup` 与 `inspect` 改用 `backup_path`，不再直接用 `paths::resolve`。
5. manifest 版本保持 `1`；只增加文件条目，不改结构。

测试：

- 备份包含 `.workbench/reading/<hash>.json`；
- 不包含 `.workbench/settings.json`、`.workbench/other/x.json`、`history/`、`trash/`；
- `inspect` 能校验含 reading 条目的备份；
- 原有「3 个文件」断言按新 seed 调整。

## 6. 前端改动

### 6.1 类型与 API

`src/types/ipc.ts` 新增：

```ts
type ReadingFormat = 'pdf' | 'epub';
type ReadingAnnotationColor = 'yellow' | 'green' | 'blue' | 'pink';

interface ReadingPdfAnchor { type: 'pdf'; page: number; rects: { x: number; y: number; w: number; h: number }[] }
interface ReadingEpubAnchor { type: 'epub'; cfiRange: string; chapterHref: string; chapterLabel?: string }
type ReadingAnchorV1 = ReadingPdfAnchor | ReadingEpubAnchor;

interface ReadingAnnotationV1 {
  id: string;
  kind: 'highlight' | 'note';
  color?: ReadingAnnotationColor;
  note?: string;
  quote?: string;
  createdAt: string;
  updatedAt: string;
  anchor: ReadingAnchorV1;
}

interface ReadingRecordV1 {
  schemaVersion: 1;
  media: { hash: string; path: string; format: ReadingFormat; title: string; author?: string; bytes: number; importedAt: string };
  progress?: { page?: number; cfi?: string; percent?: number; updatedAt: string };
  annotations: ReadingAnnotationV1[];
  lastExport?: { docPath: string; docSha: string; exportedAt: string; annotationCount: number };
}

interface ReadingReadDto { hash: string; record: ReadingRecordV1; bytes: number; sha256: string; modifiedMs: number }
interface ReadingWriteRequest { hash: string; record: ReadingRecordV1; expectedSha?: string | null }
interface ReadingWriteDto { hash: string; bytes: number; sha256: string }
interface ReadingSummaryDto { hash: string; mediaPath: string; format: ReadingFormat; title: string; author: string | null; bytes: number; annotationCount: number; progressPercent: number | null; orphan: boolean; modifiedMs: number }
```

`src/data/ipc-client.ts`：`IpcCommandMap` 增加 `reading_read` / `reading_write` / `reading_list` / `reading_delete`。
`src/data/app-api.ts`：新增 `readingApi.read(hash)`、`write(hash, record, expectedSha?)`、`list()`、`remove(hash)`。

### 6.2 媒体库标题 / 导入 / EPUB 占位

1. `src/features/media/media-groups.ts`
   - `MediaEntry` 增加可选：`hash?: string`、`title?: string`、`format?: ReadingFormat | null`、`annotationCount?: number`、`progressPercent?: number | null`。
   - 新增纯函数 `applyReadingSummaries(entries, summaries)`：按 `entry.hash` 合并标题/格式/标注数/进度；无记录保持 undefined。
2. `src/features/media/reading-record.ts`（新，纯逻辑）
   - `initialReadingRecord({ hash, path, bytes, sourceName, format, now })`：生成 `schemaVersion:1`、空 `annotations`、标题取源文件名去扩展名。
   - `readingFormatForPath(path): 'pdf' | 'epub' | null`。
3. `src/data/dialog.ts`
   - 新增 `openDocumentFiles(): Promise<readonly string[]>`，过滤器 `extensions: ['pdf','epub']`，多选；取消返回空数组。
4. `src/app/panels/MediaLibraryWindow.tsx`
   - 列表加载改为 `Promise.all([mediaApi.list(), readingApi.list()])`；`reading_list` 失败不阻塞媒体列表（空数组 + console.warn）。
   - 用 `applyReadingSummaries` 生成展示条目。
   - 工具栏新增「导入文档」按钮：`openDocumentFiles()` → 逐个 `mediaApi.save(path)`；成功项若 `readingApi.read(hash)` 为 `E_NOT_FOUND`，用 `initialReadingRecord` + `readingApi.write` 建初始记录；已有记录不覆盖。失败项收集为可读错误条，未成功的文件不产生半截媒体（Rust 原子清理），成功项保留，重试即可。
   - 导入中禁用按钮与列表操作；结束后 `LOAD_START` 刷新。
   - EPUB 打开仍走 `DocViewerOverlay` 占位，不启动 5s 超时（`docViewer.viewer.kind !== 'epub'` 才计时）。
5. `src/features/media/doc-viewer.ts`
   - `DocViewerKind` 增加 `'epub'`；`docViewerFor` 识别 `.epub`。
6. `src/app/panels/media/DocViewerOverlay.tsx`
   - `viewer.kind === 'epub'` 时渲染占位块（说明 M3 提供阅读器、显示路径），不创建 iframe。
   - `media-library.module.css` 增加 `.docViewerPlaceholder`（复用现有 tokens，不新增裸色值）。
7. `src/app/panels/media/MediaCard.tsx`
   - 文档卡片标题：`item.title?.trim() || mediaFileName(item.path)`。
   - 文档副行：格式徽标（PDF/EPUB）+ 标注数 + 进度百分比；无记录回退原有字节/时间。
   - 图片/音频/视频行为不变。
8. `src/app/dnd/finder-paths.ts`
   - `ATTACHMENT_EXTENSIONS` 增加 `'epub'`。

### 6.3 前端测试

- `reading-record.test.ts`：初始记录形状、标题回退、PDF/EPUB 判定。
- `media-groups.test.ts`：`applyReadingSummaries` 有记录/无记录/孤儿/进度为 null。
- 更新 `doc-viewer`、`finder-paths` 现有测试加入 epub。

## 7. 文档同步

1. `docs/contract.md`：新增 4 条命令、请求/响应、错误码、单书单窗口 + `expectedSha` 限制、`.workbench/reading/` 备份覆盖。
2. `docs/vault-format.md`：新增 `.workbench/reading/<hash>.json` 布局、记录 schema v1、`.workbench` 默认不备份、唯一例外 `reading/`。
3. `docs/m0-reading-validation.md`：追加「M1 变更摘要」与未覆盖项（Windows WebView2、300 页、扫描版、字号/滚动矩阵、DRM、真实 fetch 打包态冒烟）。
4. `docs/roadmap-v1.5.md`：§13 标记 M1 已完成，记录实际命令与结果。
5. 不新建 ADR；ADR 0004/0005 留到 M1 评审后按需补。

## 8. 验证

```bash
cargo test --manifest-path src-tauri/Cargo.toml --lib
pnpm typecheck
pnpm test
pnpm build
pnpm audit:deps
```

重点用例：

- `cargo test protocol --lib`：允许来源成功、非白名单 403、preflight、无 Origin 不加 ACAO。
- `cargo test media --lib`：合法 EPUB、普通 ZIP、伪装扩展名。
- `cargo test reading --lib`：读写、expectedSha、只读、超限、symlink、列表 orphan。
- `cargo test backup --lib`：只纳入 `reading/`。
- 打包态手工冒烟：导入 PDF/EPUB → 媒体库显示书名/格式 → `reading` 文件落盘 → 备份含 `.workbench/reading/` → `backup_inspect` 通过 → 非白名单 Origin 的协议请求 403。
- 说明：`fetch('media://...')` 的真实打包态回归依赖 M2 PDF.js 首次读取；M1 以协议层单测 + 手工冒烟为准，M2 必须补真实 fetch 记录。

## 9. 风险 / 需复核

| 风险 | 处理 |
|---|---|
| Windows WebView2 的 Origin 可能与 macOS 不同 | 白名单已含 `http://tauri.localhost` / `https://tauri.localhost`；M2 实机验证，不在 M1 改协议 |
| 备份 manifest 版本仍为 1，旧消费者不认识 reading 条目 | 只增文件条目；文档写明覆盖范围；`backup_inspect` 同步支持 |
| 旧媒体没有 reading 记录 | 前端回退 `<hash>.<ext>`；导入新文件时建初始记录；不批量补写 |
| 书名只取源文件名，未读 EPUB OPF | M1 明确限制；M3 阅读器打开后可改标题（走 `reading_write`） |
| 单书单窗口 + expectedSha 不覆盖多窗口并发 | contract 写明；冲突时前端重读重试，M2 再做冲突提示 |
| EPUB 仍不可读 | M1 只入库 + 占位；阅读器与标注在 M3，符合路线 |
| 损坏 reading JSON 导致列表失败 | 列表跳过并 warn；单条读取仍返回 `E_INVALID_ARG` |
| 真实 `media://` fetch 未在打包态回归 | M1 记录为未覆盖项；M2 PDF.js 首次读取必须验证并回填 |

## 10. 批准门

本 spec 与 `tasks.md` 需用户确认后才能改生产代码。确认后按 tasks 顺序执行，完成后提交：变更清单、验证命令结果、风险点。