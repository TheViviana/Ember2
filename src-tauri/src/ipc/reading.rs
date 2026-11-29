use serde::Serialize;
use serde_json::Value;

use crate::vault::reading::{ReadingRecordFile, ReadingSummary, ReadingWriteResult};

/// `reading_read` 的响应：磁盘 JSON 原样 + 当前内容指纹。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingReadDto {
    pub hash: String,
    pub record: Value,
    pub bytes: u64,
    pub sha256: String,
    pub modified_ms: u64,
}

impl From<ReadingRecordFile> for ReadingReadDto {
    fn from(value: ReadingRecordFile) -> Self {
        Self {
            hash: value.hash,
            record: value.record,
            bytes: value.bytes,
            sha256: value.sha256,
            modified_ms: value.modified_ms,
        }
    }
}

/// `reading_write` 的响应。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingWriteDto {
    pub hash: String,
    pub bytes: u64,
    pub sha256: String,
}

impl From<ReadingWriteResult> for ReadingWriteDto {
    fn from(value: ReadingWriteResult) -> Self {
        Self {
            hash: value.hash,
            bytes: value.bytes,
            sha256: value.sha256,
        }
    }
}

/// `reading_list` 的单项；媒体库只消费这些摘要字段。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingSummaryDto {
    pub hash: String,
    pub media_path: String,
    pub format: String,
    pub title: String,
    pub author: Option<String>,
    pub bytes: u64,
    pub annotation_count: u64,
    pub progress_percent: Option<f64>,
    pub orphan: bool,
    pub modified_ms: u64,
}

impl From<ReadingSummary> for ReadingSummaryDto {
    fn from(value: ReadingSummary) -> Self {
        Self {
            hash: value.hash,
            media_path: value.media_path,
            format: value.format,
            title: value.title,
            author: value.author,
            bytes: value.bytes,
            annotation_count: value.annotation_count,
            progress_percent: value.progress_percent,
            orphan: value.orphan,
            modified_ms: value.modified_ms,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reading_dtos_use_camel_case_and_explicit_nulls() {
        let summary = serde_json::to_value(ReadingSummaryDto::from(ReadingSummary {
            hash: "ab".repeat(32),
            media_path: "media/doc/ab/book.epub".to_string(),
            format: "epub".to_string(),
            title: "书名".to_string(),
            author: None,
            bytes: 7,
            annotation_count: 2,
            progress_percent: None,
            orphan: false,
            modified_ms: 9,
        }))
        .expect("json");
        assert_eq!(summary["mediaPath"], "media/doc/ab/book.epub");
        assert_eq!(summary["annotationCount"], 2);
        assert_eq!(summary["progressPercent"], Value::Null);
        assert_eq!(summary["author"], Value::Null);
        assert_eq!(summary["modifiedMs"], 9);
        assert!(summary.get("media_path").is_none());

        let read = serde_json::to_value(ReadingReadDto {
            hash: "ab".repeat(32),
            record: serde_json::json!({ "schemaVersion": 1 }),
            bytes: 1,
            sha256: "cd".repeat(32),
            modified_ms: 3,
        })
        .expect("json");
        assert_eq!(read["modifiedMs"], 3);
        assert_eq!(read["record"]["schemaVersion"], 1);
    }
}
