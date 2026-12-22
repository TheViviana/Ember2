# Ember 库文件格式 v2（骨架 · 随 P1 填充）

> 上位契约：[contract.md](contract.md)；方案：[plan-v2-rewrite.md](plan-v2-rewrite.md)。本文件是磁盘格式的唯一事实源。
> 与旧版 `vault-format.md` 的差异以本文件为准；未提及处沿旧版。

## 1. 库目录结构（沿旧版，新增媒体类型分目录）

```
<库根>/
├── <文档>.md                # 明文 Markdown + frontmatter(id/title/summary/tags/aliases/created/updated)
├── inbox/                   # 收集箱
├── media/
│   ├── image/<sha256 前2位>/<hash>.<ext>   # 图像（沿旧规：20MiB，不收 SVG）
│   ├── audio/<sha256 前2位>/<hash>.<ext>   # P1 新增（500MiB）
│   ├── video/<sha256 前2位>/<hash>.<ext>   # P1 新增（500MiB）
│   └── doc/<sha256 前2位>/<hash>.<ext>     # CR-20261120-26 / M1：只读附件 PDF/HTML/EPUB（500MiB；sniff 判型）
└── .workbench/
    ├── settings.json        # 库设置（schemaVersion 1 沿旧版）
    ├── canvas/<id>.canvas.json   # 画布 v2（见 canvas-format.md）
    ├── history/documents/<docId>/  # 历史版本（默认开，可关，KEEP=20/BUDGET=64MiB）
    ├── reading/<hash>.json  # 阅读记录 sidecar（M1；唯一进入备份的 .workbench 内容）
    ├── trash/<ULID>/        # 仅系统回收站失败时的暂存位，7 天清扫（contract.md I4）
    └── .lock                # 库锁
```

## 2. 兼容性规则（P1 实现并测试）

- 旧版平铺 `media/<hash>.<ext>` 读取完全兼容；新写入一律进类型子目录；
- 旧媒体没有 `.workbench/reading/<hash>.json` 时，媒体库回退 `<hash>.<ext>` 作为标题；不批量补写，新导入时建空记录；
- 旧版 `.workbench/trash` 存量不自动处理，健康面板提示；
- 旧版画布 v1 → v2 自动升级，见 canvas-format.md；
- 数值常量（16MiB/20MiB/500MiB/KEEP/BUDGET/7 天）只在 Rust 定义，`vault_constants` 下发。

## 3. 写路径与 fsync 纪律（P1 已落地）

- 一切库内写入走 `vault/atomic.rs`：临时文件与目标同目录 → `fsync(file)` → rename → `fsync(dir)`；任一步失败清理 temp，原文件不动。
- 文档走 `write_atomic`（整段字节）；媒体走流式入口 `write_stream_to_temp`（1 MiB 缓冲 + 增量 sha256）→ `publish_temp`，不把整份内容读进内存。
- 媒体临时文件命名 `.stream-<pid>-<seq>.tmp`，落在 `media/<kind>/`；去重命中、超限、发布失败、写盘失败都必须删除 temp。
- 媒体最终路径 `media/<kind>/<hash 前2位>/<hash>.<ext>`；目标已存在即去重，返回原路径并标 `deduped: true`。
- 写队列 `WriteGate` 只包住「查重 + rename + fsync(dir)」；大文件流式复制不持队列，避免阻塞文档写入。
- 写入前空间预检：`df` 余量 < 需求 + 1 MiB 即 `E_DISK_FULL`（取不到数值不阻断）。
- 写路径遇 EACCES(13)/EROFS(30) → `E_READONLY` 并点亮进程内 `FilesystemReadonly` 闩锁（不解除，重启复位）。

## 4. 错误码表

以 `contract.md` §II 为唯一来源。写路径补充：`EACCES`/`EROFS` → `E_READONLY`；`ENOSPC` → `E_DISK_FULL`；其余 errno → `E_IO`。媒体判型与大小：`E_MEDIA_TYPE`、`E_MEDIA_TOO_LARGE`。

## 5. magic bytes 判型表

以本节清单为唯一来源（图像 jpg/png/gif/webp/avif/heic，音频 mp3/wav/flac/m4a/ogg，视频 mp4/mov/m4v/webm）。判型只读前缀 64 KiB，只认内容不认扩展名；最终扩展名取判型结果。

EPUB（M1）：ZIP 本地文件头 `PK\x03\x04` + 首个条目为 stored（compression method 0）的 `mimetype`，且内容为 `application/epub+zip`；不只看 `.epub` 扩展名。普通 ZIP、伪装扩展名不判为 EPUB。

## 6. 阅读记录 sidecar（M1）

`<库根>/.workbench/reading/<hash>.json`，`hash` 为对应媒体文件内容的 sha256（64 位小写十六进制）。

```json
{
  "schemaVersion": 1,
  "media": {
    "hash": "<64hex>",
    "path": "media/doc/ab/<64hex>.epub",
    "format": "epub",
    "title": "书名",
    "author": "可选",
    "bytes": 80204,
    "importedAt": "2026-11-29T00:00:00Z"
  },
  "progress": { "cfi": "epubcfi(...)", "percent": 0.42, "updatedAt": "..." },
  "annotations": [],
  "lastExport": { "docPath": "书名.md", "docSha": "<64hex>", "exportedAt": "...", "annotationCount": 0 }
}
```

- 单条上限 4 MiB；写入走 `write_atomic`（temp → fsync → rename）。
- `schemaVersion` 固定 1；`media.hash` 必须与文件名一致，`media.path` 必须位于 `media/doc/`，`format` 为 `pdf` / `epub`，`progress.percent` 为 0..1。
- 未知字段原样保留，Rust 不裁剪；业务规则（标注合并、导出）在应用层。
- `.workbench` 默认不进入扫描、监听与备份；唯一备份例外是 `reading/<64hex>.json`，由 `backup_export` 精确放行并逐层拒绝 symlink。
