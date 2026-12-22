//! IPC DTO 快照：`src/types/ipc.ts` 与 Rust `*Dto` 字段级一致性的锚点（ADR 0003 决策一）。
//!
//! 每个 DTO 用「完整结构体字面量」构造样本：Rust 新增字段时这里编译失败，这是强制的同步点。
//! 序列化结果与 `tests/fixtures/ipc/<Name>.json` 比对；TS 侧 `tests/contract/ipc-dto.test.ts`
//! 读同一批快照并做双侧键集合校验，两侧同时通过才放行。
//!
//! 更新快照（仅在三侧字段都同步改完后执行）：
//!
//! ```text
//! UPDATE_IPC_SNAPSHOTS=1 cargo test --test ipc_dto_snapshot
//! ```

use std::fs;
use std::path::{Path, PathBuf};

use ember_lib::ipc::backup::BackupRestoreReportDto;
use ember_lib::ipc::conflict::ConflictCopyDto;
use ember_lib::ipc::doc::{
    DirEntryDto, EntryKindDto, ReadDocDto, ScanDocDto, ScanMetaDto, ScanPageDto, StatDto,
    WriteDocDto,
};
use ember_lib::ipc::health::{
    HealthFileDto, IndexIssueDto, MissingAttachmentDto, VaultHealthReportDto,
};
use ember_lib::ipc::ocr::OcrLineDto;
use ember_lib::ipc::reading::{ReadingReadDto, ReadingSummaryDto, ReadingWriteDto};
use ember_lib::ipc::trash::{TrashResultDto, TrashViaDto};
use ember_lib::ipc::watch::{FileChangeDto, FileChangeKindDto, FileChangedDto};
use ember_lib::ipc::{ErrorPayload, ReadonlyReason, VaultConstantsDto, VaultIdentityDto};
use ember_lib::net::fetch::WebFetchDto;
use ember_lib::recall::commands::{
    RecallBuildDto, RecallEngineDto, RecallEvidenceDto, RecallProgressDto, RecallSearchDto,
    RecallStatusDto,
};
use serde::Serialize;
use serde_json::Value;

const SHA: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const MODIFIED_MS: u64 = 1_763_000_000_000;

fn fixtures_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("tests")
        .join("fixtures")
        .join("ipc")
}

/// 序列化样本并与快照比对；`UPDATE_IPC_SNAPSHOTS=1` 时改为写入快照。
fn snapshot(name: &str, sample: impl Serialize) {
    let actual = serde_json::to_value(sample).expect("DTO 序列化失败");
    let path = fixtures_dir().join(format!("{name}.json"));
    if std::env::var("UPDATE_IPC_SNAPSHOTS").as_deref() == Ok("1") {
        fs::create_dir_all(fixtures_dir()).expect("创建快照目录失败");
        let mut text = serde_json::to_string_pretty(&actual).expect("快照格式化失败");
        text.push('\n');
        fs::write(&path, text).expect("写入快照失败");
        return;
    }
    let expected_text = fs::read_to_string(&path).unwrap_or_else(|error| {
        panic!(
            "读不到快照 {}：{error}；先运行 UPDATE_IPC_SNAPSHOTS=1 cargo test --test ipc_dto_snapshot",
            path.display()
        )
    });
    let expected: Value = serde_json::from_str(&expected_text).expect("快照不是合法 JSON");
    assert_eq!(actual, expected, "{name} 的 Rust 序列化结果与快照不一致");
}

#[test]
fn vault_identity_dto() {
    snapshot(
        "VaultIdentityDto",
        VaultIdentityDto {
            vault_id: "01J8Z9K3Q7V5N2M4X6C8B0D1F2".to_string(),
            root: "/Users/zero/EmberVault".to_string(),
            schema_version: 2,
            readonly: false,
            readonly_reason: Some(ReadonlyReason::FilesystemReadonly),
        },
    );
}

#[test]
fn vault_constants_dto() {
    snapshot(
        "VaultConstantsDto",
        VaultConstantsDto {
            max_doc_bytes: 16_777_216,
            max_image_bytes: 33_554_432,
            max_media_bytes: 209_715_200,
            history_keep: 50,
            history_budget_bytes: 52_428_800,
            trash_retention_days: 7,
            watcher_debounce_ms: 200,
            max_scan_depth: 32,
        },
    );
}

#[test]
fn read_doc_dto() {
    snapshot(
        "ReadDocDto",
        ReadDocDto {
            path: "documents/note.md".to_string(),
            text: "# 标题\n正文\n".to_string(),
            bytes: 24,
            sha256: SHA.to_string(),
            modified_ms: MODIFIED_MS,
        },
    );
}

#[test]
fn write_doc_dto() {
    snapshot(
        "WriteDocDto",
        WriteDocDto {
            path: "documents/note.md".to_string(),
            bytes: 24,
            sha256: SHA.to_string(),
        },
    );
}

#[test]
fn conflict_copy_dto() {
    snapshot(
        "ConflictCopyDto",
        ConflictCopyDto {
            path: ".workbench/conflicts/documents/note.conflict-20261127-101530-123.md".to_string(),
            bytes: 24,
            sha256: SHA.to_string(),
        },
    );
}

#[test]
fn stat_dto() {
    snapshot(
        "StatDto",
        StatDto {
            path: "documents/note.md".to_string(),
            bytes: 24,
            sha256: SHA.to_string(),
            modified_ms: MODIFIED_MS,
        },
    );
}

#[test]
fn dir_entry_dto() {
    snapshot(
        "DirEntryDto",
        DirEntryDto {
            name: "note.md".to_string(),
            path: "documents/note.md".to_string(),
            kind: EntryKindDto::File,
            bytes: 24,
            modified_ms: MODIFIED_MS,
        },
    );
}

#[test]
fn scan_doc_dto() {
    snapshot(
        "ScanDocDto",
        ScanDocDto {
            path: "documents/note.md".to_string(),
            bytes: 24,
            sha256: SHA.to_string(),
            modified_ms: MODIFIED_MS,
        },
    );
}

#[test]
fn scan_page_dto() {
    snapshot(
        "ScanPageDto",
        ScanPageDto {
            items: vec![ScanDocDto {
                path: "documents/note.md".to_string(),
                bytes: 24,
                sha256: SHA.to_string(),
                modified_ms: MODIFIED_MS,
            }],
            next_cursor: Some("v1.c2Nhbi12MToy".to_string()),
        },
    );
}

#[test]
fn scan_meta_dto() {
    snapshot(
        "ScanMetaDto",
        ScanMetaDto {
            path: "documents/note.md".to_string(),
            bytes: 24,
            modified_ms: MODIFIED_MS,
        },
    );
}

#[test]
fn trash_result_dto() {
    snapshot(
        "TrashResultDto",
        TrashResultDto {
            via: TrashViaDto::Workbench,
            trash_id: "01J8Z9K3Q7V5N2M4X6C8B0D1F2".to_string(),
        },
    );
}

#[test]
fn file_changed_dto() {
    snapshot(
        "FileChangedDto",
        FileChangedDto {
            changes: vec![
                FileChangeDto {
                    kind: FileChangeKindDto::Renamed,
                    path: "documents/b.md".to_string(),
                    from: Some("documents/a.md".to_string()),
                    bytes: Some(24),
                    sha256: Some(SHA.to_string()),
                    modified_ms: Some(MODIFIED_MS),
                },
                FileChangeDto {
                    kind: FileChangeKindDto::Removed,
                    path: "documents/c.md".to_string(),
                    from: None,
                    bytes: None,
                    sha256: None,
                    modified_ms: None,
                },
            ],
        },
    );
}

#[test]
fn web_fetch_dto() {
    snapshot(
        "WebFetchDto",
        WebFetchDto {
            url: "https://example.com/post".to_string(),
            status: 200,
            content_type: "text/html; charset=utf-8".to_string(),
            text: "# 标题\n\n正文\n".to_string(),
            bytes: 20,
            truncated: false,
        },
    );
}

#[test]
fn watch_error_payload() {
    snapshot(
        "WatchErrorPayload",
        ErrorPayload {
            code: "E_IO",
            message: "I/O 失败：permission denied".to_string(),
        },
    );
}

#[test]
fn reading_read_dto() {
    snapshot(
        "ReadingReadDto",
        ReadingReadDto {
            hash: SHA.to_string(),
            record: serde_json::json!({
                "schemaVersion": 1,
                "media": {
                    "hash": SHA,
                    "path": "media/doc/ab/book.pdf",
                    "format": "pdf",
                    "title": "书名",
                    "bytes": 24,
                    "importedAt": "2026-11-29T00:00:00Z"
                },
                "annotations": []
            }),
            bytes: 128,
            sha256: SHA.to_string(),
            modified_ms: MODIFIED_MS,
        },
    );
}

#[test]
fn reading_write_dto() {
    snapshot(
        "ReadingWriteDto",
        ReadingWriteDto {
            hash: SHA.to_string(),
            bytes: 128,
            sha256: SHA.to_string(),
        },
    );
}

#[test]
fn ocr_line_dto() {
    snapshot(
        "OcrLineDto",
        OcrLineDto {
            text: "扫描文字".to_string(),
            confidence: 0.98,
            x: 0.1,
            y: 0.2,
            w: 0.3,
            h: 0.04,
        },
    );
}

#[test]
fn reading_summary_dto() {
    snapshot(
        "ReadingSummaryDto",
        ReadingSummaryDto {
            hash: SHA.to_string(),
            media_path: "media/doc/ab/book.epub".to_string(),
            format: "epub".to_string(),
            title: "书名".to_string(),
            author: None,
            bytes: 24,
            annotation_count: 2,
            progress_percent: None,
            orphan: false,
            modified_ms: MODIFIED_MS,
        },
    );
}

#[test]
fn recall_status_dto() {
    snapshot(
        "RecallStatusDto",
        RecallStatusDto {
            state: "building".to_string(),
            engine: "bge-zh".to_string(),
            dim: 512,
            docs_total: 8,
            docs_indexed: 3,
            stale_docs: 0,
            built_at_ms: None,
            progress: Some(RecallProgressDto { done: 3, total: 8 }),
            error: None,
            model_available: true,
            rebuild_required: false,
        },
    );
}

#[test]
fn recall_progress_dto() {
    snapshot("RecallProgressDto", RecallProgressDto { done: 3, total: 8 });
}

#[test]
fn recall_build_dto() {
    snapshot(
        "RecallBuildDto",
        RecallBuildDto {
            started: true,
            reason: None,
        },
    );
}

#[test]
fn recall_evidence_dto() {
    snapshot(
        "RecallEvidenceDto",
        RecallEvidenceDto {
            chunk_id: "chunk-001".to_string(),
            doc_path: "documents/note.md".to_string(),
            title: "笔记".to_string(),
            heading: Some("背景".to_string()),
            snippet: "检索命中的片段".to_string(),
            score: 0.5,
        },
    );
}

#[test]
fn recall_search_dto() {
    snapshot(
        "RecallSearchDto",
        RecallSearchDto {
            results: vec![RecallEvidenceDto {
                chunk_id: "chunk-001".to_string(),
                doc_path: "documents/note.md".to_string(),
                title: "笔记".to_string(),
                heading: Some("背景".to_string()),
                snippet: "检索命中的片段".to_string(),
                score: 0.5,
            }],
            took_ms: 12,
            engine: "bge-zh".to_string(),
        },
    );
}

#[test]
fn recall_engine_dto() {
    snapshot(
        "RecallEngineDto",
        RecallEngineDto {
            engine: "bge-zh".to_string(),
            dim: 512,
            model_available: true,
        },
    );
}

#[test]
fn backup_restore_report_dto() {
    snapshot(
        "BackupRestoreReportDto",
        BackupRestoreReportDto {
            path: "/Users/zero/EmberVault".to_string(),
            snapshot_path: "/Users/zero/EmberVault-restore-snapshot-1763000000000".to_string(),
            backup_created_at: "2026-11-30T00:00:00Z".to_string(),
            files: 12,
            added: 2,
            overwritten: 10,
            bytes: 4096,
            created_at: "2026-12-23T00:00:00Z".to_string(),
        },
    );
}

#[test]
fn health_file_dto() {
    snapshot(
        "HealthFileDto",
        HealthFileDto {
            path: "media/ab/cd.png".to_string(),
            bytes: 24,
        },
    );
}

#[test]
fn missing_attachment_dto() {
    snapshot(
        "MissingAttachmentDto",
        MissingAttachmentDto {
            doc_path: "documents/note.md".to_string(),
            target: "media/ab/cd.png".to_string(),
        },
    );
}

#[test]
fn index_issue_dto() {
    snapshot(
        "IndexIssueDto",
        IndexIssueDto {
            path: "documents/note.md".to_string(),
            kind: "doc-missing".to_string(),
            detail: "磁盘存在但索引缺失".to_string(),
        },
    );
}

#[test]
fn vault_health_report_dto() {
    snapshot(
        "VaultHealthReportDto",
        VaultHealthReportDto {
            docs: 3,
            media: 2,
            orphan_media: vec![HealthFileDto {
                path: "media/ab/cd.png".to_string(),
                bytes: 24,
            }],
            missing_attachments: vec![MissingAttachmentDto {
                doc_path: "documents/note.md".to_string(),
                target: "media/ab/cd.png".to_string(),
            }],
            index_issues: vec![IndexIssueDto {
                path: "documents/note.md".to_string(),
                kind: "doc-missing".to_string(),
                detail: "磁盘存在但索引缺失".to_string(),
            }],
        },
    );
}
