//! 库健康检查三件套：孤立媒体 / 缺失附件 / 索引一致性。
//!
//! 全部**只读**（不持写闸、不改任何文件），供设置页「健康」手工触发。
//! 判定口径：
//! - **孤立媒体**：`media/` 下存在、但没有任何文档正文、画布 JSON 或阅读记录引用它；
//! - **缺失附件**：文档正文里写成 `media/...` 的引用，磁盘上找不到对应文件；
//! - **索引一致性**：磁盘上的 `.md` 与 `scan::scan` 的结果双向比对（谁没收录谁），
//!   外加画布 JSON 里引用的库内路径是否还真实存在。

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use crate::ipc::VaultResult;
use crate::vault::canvas::{CANVAS_DIR, CANVAS_SUFFIX};
use crate::vault::{media, paths, scan};

/// 单个文件的引用信息（孤立媒体、缺失附件共用）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileIssue {
    pub path: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MissingAttachment {
    pub doc_path: String,
    pub target: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndexIssue {
    pub path: String,
    /// `doc-missing`（磁盘有、扫描无）/ `doc-invisible`（扫描有、磁盘无）/ `canvas-ref`（画布引用失效）。
    pub kind: String,
    pub detail: String,
}

#[derive(Debug, Clone)]
pub struct HealthReport {
    pub docs: usize,
    pub media: usize,
    pub orphan_media: Vec<FileIssue>,
    pub missing_attachments: Vec<MissingAttachment>,
    pub index_issues: Vec<IndexIssue>,
}

/// 跑一次全库健康检查。`scan` 只枚举路径，正文按需读，避免把整库常驻内存。
pub fn check(root: &Path) -> VaultResult<HealthReport> {
    let docs = scan::scan(root)?;
    let media_entries = media::list(root)?;
    let canvases = read_canvases(root)?;

    // 所有「被引用」的文本，只拼一次：文档正文 + 画布 JSON + 阅读记录。
    let mut corpus = String::new();
    let mut missing_attachments = Vec::new();
    for doc in &docs {
        let text = match fs::read_to_string(root.join(&doc.path)) {
            Ok(text) => text,
            // 单文件读失败不该让整次体检失败：按「无法读取」计入索引问题。
            Err(error) => {
                missing_attachments.push(MissingAttachment {
                    doc_path: doc.path.clone(),
                    target: format!("（无法读取：{error}）"),
                });
                continue;
            }
        };
        for target in media_references(&text) {
            if !root.join(&target).is_file() {
                missing_attachments.push(MissingAttachment {
                    doc_path: doc.path.clone(),
                    target,
                });
            }
        }
        corpus.push_str(&text);
        corpus.push('\n');
    }
    for (_, text) in &canvases {
        corpus.push_str(text);
        corpus.push('\n');
    }
    corpus.push_str(&read_reading_texts(root)?);

    let mut orphan_media = Vec::new();
    for entry in &media_entries {
        if corpus.contains(&entry.path) {
            continue;
        }
        orphan_media.push(FileIssue {
            path: entry.path.clone(),
            bytes: entry.bytes,
        });
    }
    orphan_media.sort_by(|left, right| left.path.cmp(&right.path));
    missing_attachments.sort_by(|left, right| {
        left.doc_path
            .cmp(&right.doc_path)
            .then(left.target.cmp(&right.target))
    });
    missing_attachments.dedup();

    let index_issues = index_issues(root, &docs, &canvases)?;

    Ok(HealthReport {
        docs: docs.len(),
        media: media_entries.len(),
        orphan_media,
        missing_attachments,
        index_issues,
    })
}

/// 索引一致性：磁盘 `.md` ↔ 扫描结果双向比对，再核对画布引用的库内路径。
fn index_issues(
    root: &Path,
    docs: &[scan::ScanDoc],
    canvases: &[(String, String)],
) -> VaultResult<Vec<IndexIssue>> {
    let mut issues = Vec::new();
    let scanned: BTreeSet<&str> = docs.iter().map(|doc| doc.path.as_str()).collect();
    let on_disk = walk_markdown(root)?;
    for rel in &on_disk {
        if !scanned.contains(rel.as_str()) {
            issues.push(IndexIssue {
                path: rel.clone(),
                kind: "doc-missing".to_string(),
                detail: "磁盘上有这个 Markdown，但文档扫描没有收录（目录口径与被忽略项不一致）"
                    .to_string(),
            });
        }
    }
    for path in &scanned {
        if !on_disk.iter().any(|item| item == path) {
            issues.push(IndexIssue {
                path: (*path).to_string(),
                kind: "doc-invisible".to_string(),
                detail: "扫描列出了这份文档，但磁盘上已不存在".to_string(),
            });
        }
    }
    for (name, text) in canvases {
        for target in media_references(text) {
            if !root.join(&target).is_file() {
                issues.push(IndexIssue {
                    path: name.clone(),
                    kind: "canvas-ref".to_string(),
                    detail: format!("画布引用的文件已不存在：{target}"),
                });
            }
        }
    }
    issues.sort_by(|left, right| left.path.cmp(&right.path).then(left.kind.cmp(&right.kind)));
    Ok(issues)
}

/// 递归找磁盘上所有 `.md`（大小写不敏感），跳过隐藏项、符号链接与顶层 `media/`、`history/`、`trash/`。
fn walk_markdown(root: &Path) -> VaultResult<Vec<String>> {
    let mut out = Vec::new();
    walk_dir(root, root, true, &mut out)?;
    out.sort();
    Ok(out)
}

fn walk_dir(root: &Path, dir: &Path, top: bool, out: &mut Vec<String>) -> VaultResult<()> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    for item in entries {
        let item = item?;
        let name = item.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let file_type = item.file_type()?;
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            if top && matches!(name.as_str(), "media" | "history" | "trash") {
                continue;
            }
            walk_dir(root, &item.path(), false, out)?;
            continue;
        }
        if !file_type.is_file() {
            continue;
        }
        if name.to_ascii_lowercase().ends_with(".md") {
            out.push(paths::to_rel(root, &item.path())?);
        }
    }
    Ok(())
}

/// 从正文里抽 `media/...` 引用（Markdown 链接与 HTML src 都覆盖），只保留库内路径。
fn media_references(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(index) = rest.find("media/") {
        let candidate = &rest[index..];
        let end = candidate
            .find(|ch: char| {
                ch.is_whitespace() || matches!(ch, ')' | '"' | '\'' | '>' | ']' | '?' | '#')
            })
            .unwrap_or(candidate.len());
        let target = candidate[..end].trim_end_matches(['.', ',', ':', ';']);
        if is_vault_media_path(target) {
            out.push(target.to_string());
        }
        rest = &candidate[end..];
    }
    out.sort();
    out.dedup();
    out
}

/// 只认 `media/<一层或多层>`，且拒绝 `..`：正文是外部输入，不能凭它跳出库外。
fn is_vault_media_path(target: &str) -> bool {
    let Some(rest) = target.strip_prefix("media/") else {
        return false;
    };
    if rest.is_empty() || rest.contains("..") || rest.contains('\\') {
        return false;
    }
    !rest
        .split('/')
        .any(|segment| segment.is_empty() || segment.starts_with('.'))
}

/// 画布 JSON：`(库内相对路径, 正文)`。画布结构由前端维护，这里只当文本看待。
fn read_canvases(root: &Path) -> VaultResult<Vec<(String, String)>> {
    let mut out = Vec::new();
    let dir = root.join(CANVAS_DIR);
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(error) => return Err(error.into()),
    };
    for item in entries {
        let item = item?;
        let name = item.file_name().to_string_lossy().to_string();
        if !name.ends_with(CANVAS_SUFFIX) || name.starts_with('.') {
            continue;
        }
        let file_type = item.file_type()?;
        if file_type.is_symlink() || !file_type.is_file() {
            continue;
        }
        // 解析失败不阻断体检：读不到的画布不参与引用判定。
        if let Ok(text) = fs::read_to_string(item.path()) {
            out.push((format!("{CANVAS_DIR}/{name}"), text));
        }
    }
    out.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(out)
}

/// 阅读记录正文（`.workbench/reading/<hash>.json`），用于判断媒体是否被引用。
fn read_reading_texts(root: &Path) -> VaultResult<String> {
    let mut out = String::new();
    let dir = root.join(".workbench").join("reading");
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(error) => return Err(error.into()),
    };
    for item in entries {
        let item = item?;
        if item
            .file_type()
            .map(|kind| kind.is_symlink())
            .unwrap_or(false)
        {
            continue;
        }
        if let Ok(text) = fs::read_to_string(item.path()) {
            out.push_str(&text);
            out.push('\n');
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    fn seed(root: &Path, rel: &str, bytes: &[u8]) {
        let path = root.join(rel);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("parent");
        }
        fs::write(path, bytes).expect("seed");
    }

    fn vault() -> tempfile::TempDir {
        let dir = tempdir().expect("root");
        seed(dir.path(), "a.md", b"# A\n\n![](media/image/aa/used.png)\n");
        seed(dir.path(), "sub/b.md", b"# B\n\nno refs\n");
        seed(dir.path(), "media/image/aa/used.png", b"\x89PNG");
        seed(dir.path(), "media/image/bb/orphan.png", b"\x89PNG");
        dir
    }

    #[test]
    fn detects_orphan_media_and_missing_attachments() {
        let dir = vault();
        seed(dir.path(), "c.md", b"![](media/image/cc/gone.png)\n");

        let report = check(dir.path()).expect("check");

        assert_eq!(report.docs, 3);
        assert_eq!(report.media, 2);
        let orphans: Vec<_> = report
            .orphan_media
            .iter()
            .map(|item| item.path.clone())
            .collect();
        assert_eq!(orphans, vec!["media/image/bb/orphan.png".to_string()]);
        assert_eq!(report.missing_attachments.len(), 1);
        assert_eq!(report.missing_attachments[0].doc_path, "c.md");
        assert_eq!(
            report.missing_attachments[0].target,
            "media/image/cc/gone.png"
        );
        assert!(report.index_issues.is_empty(), "口径一致时不该有索引问题");
    }

    #[test]
    fn media_referenced_only_from_canvas_is_not_orphan() {
        let dir = vault();
        seed(
            dir.path(),
            ".workbench/canvas/c1.canvas.json",
            br#"{"nodes":[{"data":{"src":"media/image/bb/orphan.png"}}]}"#,
        );

        let report = check(dir.path()).expect("check");
        assert!(
            report.orphan_media.is_empty(),
            "画布引用也算引用：{:?}",
            report.orphan_media
        );
    }

    #[test]
    fn canvas_ref_to_missing_file_is_index_issue() {
        let dir = vault();
        seed(
            dir.path(),
            ".workbench/canvas/c1.canvas.json",
            br#"{"nodes":[{"data":{"src":"media/image/zz/gone.png"}}]}"#,
        );

        let report = check(dir.path()).expect("check");
        let kinds: Vec<_> = report
            .index_issues
            .iter()
            .map(|item| item.kind.as_str())
            .collect();
        assert!(kinds.contains(&"canvas-ref"), "{:?}", report.index_issues);
    }

    /// 扩展名大小写不该制造假问题：扫描与体检的可见性口径必须一致。
    #[test]
    fn uppercase_extension_matches_scan_visibility() {
        let dir = vault();
        seed(dir.path(), "SHOUT.MD", b"# shout\n");

        let report = check(dir.path()).expect("check");
        assert!(report.index_issues.is_empty(), "{:?}", report.index_issues);
    }

    #[test]
    fn media_reference_filters_escapes_and_hidden_segments() {
        assert!(is_vault_media_path("media/image/aa/x.png"));
        assert!(is_vault_media_path("media/x.png"));
        assert!(!is_vault_media_path("media/../etc/passwd"));
        assert!(!is_vault_media_path("media/.hidden/x.png"));
        assert!(!is_vault_media_path("media/"));
        assert!(!is_vault_media_path("Media/image/x.png"));
        assert_eq!(
            media_references(r#"a ![](media/image/aa/x.png) b <img src="media/image/bb/y.png">"#),
            vec![
                "media/image/aa/x.png".to_string(),
                "media/image/bb/y.png".to_string()
            ]
        );
    }
}
