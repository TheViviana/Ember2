//! 库健康检查 IPC 负载。

use serde::Serialize;

use crate::vault::health::{FileIssue, HealthReport, IndexIssue, MissingAttachment};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthFileDto {
    pub path: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingAttachmentDto {
    pub doc_path: String,
    pub target: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexIssueDto {
    pub path: String,
    pub kind: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultHealthReportDto {
    pub docs: usize,
    pub media: usize,
    pub orphan_media: Vec<HealthFileDto>,
    pub missing_attachments: Vec<MissingAttachmentDto>,
    pub index_issues: Vec<IndexIssueDto>,
}

impl From<FileIssue> for HealthFileDto {
    fn from(value: FileIssue) -> Self {
        Self {
            path: value.path,
            bytes: value.bytes,
        }
    }
}

impl From<MissingAttachment> for MissingAttachmentDto {
    fn from(value: MissingAttachment) -> Self {
        Self {
            doc_path: value.doc_path,
            target: value.target,
        }
    }
}

impl From<IndexIssue> for IndexIssueDto {
    fn from(value: IndexIssue) -> Self {
        Self {
            path: value.path,
            kind: value.kind,
            detail: value.detail,
        }
    }
}

impl From<HealthReport> for VaultHealthReportDto {
    fn from(value: HealthReport) -> Self {
        Self {
            docs: value.docs,
            media: value.media,
            orphan_media: value
                .orphan_media
                .into_iter()
                .map(HealthFileDto::from)
                .collect(),
            missing_attachments: value
                .missing_attachments
                .into_iter()
                .map(MissingAttachmentDto::from)
                .collect(),
            index_issues: value
                .index_issues
                .into_iter()
                .map(IndexIssueDto::from)
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payloads_use_camel_case() {
        let dto = serde_json::to_value(VaultHealthReportDto {
            docs: 3,
            media: 2,
            orphan_media: vec![HealthFileDto {
                path: "media/image/aa/x.png".to_string(),
                bytes: 12,
            }],
            missing_attachments: vec![MissingAttachmentDto {
                doc_path: "a.md".to_string(),
                target: "media/image/bb/y.png".to_string(),
            }],
            index_issues: vec![IndexIssueDto {
                path: "a.md".to_string(),
                kind: "doc-invisible".to_string(),
                detail: "略".to_string(),
            }],
        })
        .expect("serialize");
        assert_eq!(dto["orphanMedia"][0]["bytes"], 12);
        assert_eq!(dto["missingAttachments"][0]["docPath"], "a.md");
        assert_eq!(dto["indexIssues"][0]["kind"], "doc-invisible");
    }
}
