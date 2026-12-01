//! Markdown 切片：去 frontmatter、提取标题、按标题栈分段、段落合并与超长硬切。
//!
//! 行号均为「正文行号」：去掉 frontmatter 后从 1 开始计数。

use serde::{Deserialize, Serialize};

use crate::vault::atomic;

/// 单个切片；`chunks.jsonl` 的行格式与之一一对应。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chunk {
    pub id: String,
    pub doc_path: String,
    pub title: String,
    pub heading: String,
    pub text: String,
    pub start_line: u32,
    pub end_line: u32,
}

/// 单篇文档的解析结果（标题在无切片时也要落进 manifest）。
#[derive(Debug, Clone)]
pub struct ParsedDoc {
    pub title: String,
    pub chunks: Vec<Chunk>,
}

/// 目标切片字符数（中文 1 字≈1 token，512 token 上限需留头寸）。
const MAX_CHUNK_CHARS: usize = 480;
/// 过短段的合并阈值。
const MIN_CHUNK_CHARS: usize = 40;
/// 超长段硬切时的重叠字符数。
const OVERLAP_CHARS: usize = 60;

/// 解析一篇 Markdown 为标题与切片；空文档返回 0 个切片。
pub fn parse(doc_path: &str, text: &str) -> ParsedDoc {
    let (front_title, body) = strip_frontmatter(text);
    let title = front_title
        .or_else(|| first_h1(&body))
        .unwrap_or_else(|| file_stem(doc_path));
    let mut chunks = Vec::new();
    for section in sections(&body) {
        for draft in section_drafts(&section) {
            chunks.push(Chunk {
                id: chunk_id(doc_path, draft.start, &draft.text),
                doc_path: doc_path.to_string(),
                title: title.clone(),
                heading: section.heading.clone(),
                text: draft.text,
                start_line: draft.start,
                end_line: draft.end,
            });
        }
    }
    ParsedDoc { title, chunks }
}

/// 去掉 `---` 包裹的 frontmatter，返回其中的 `title:` 与正文行。
fn strip_frontmatter(text: &str) -> (Option<String>, Vec<&str>) {
    let lines: Vec<&str> = text.lines().collect();
    let Some(first) = lines.first() else {
        return (None, lines);
    };
    if first.trim().trim_start_matches('\u{feff}').trim() != "---" {
        return (None, lines);
    }
    let mut end = None;
    for (index, line) in lines.iter().enumerate().skip(1) {
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." {
            end = Some(index);
            break;
        }
    }
    // 没有闭合分隔线：按无 frontmatter 处理，避免吞掉正文。
    let Some(end) = end else {
        return (None, lines);
    };
    let title = lines[1..end].iter().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        if key.trim() != "title" {
            return None;
        }
        let value = value
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .trim()
            .to_string();
        if value.is_empty() {
            None
        } else {
            Some(value)
        }
    });
    (title, lines[end + 1..].to_vec())
}

/// 第一个一级标题（跳过代码围栏内的内容）。
fn first_h1(lines: &[&str]) -> Option<String> {
    let mut fence = false;
    for line in lines {
        let trimmed = line.trim();
        if is_fence(trimmed) {
            fence = !fence;
            continue;
        }
        if fence {
            continue;
        }
        if let Some((level, text)) = parse_heading(trimmed) {
            if level == 1 && !text.is_empty() {
                return Some(text.to_string());
            }
        }
    }
    None
}

/// 文件名去 `.md`；取不到文件名时回退整段路径。
fn file_stem(doc_path: &str) -> String {
    let name = doc_path.rsplit('/').next().unwrap_or(doc_path);
    if name.len() > 3 && name.to_ascii_lowercase().ends_with(".md") {
        name[..name.len() - 3].to_string()
    } else {
        name.to_string()
    }
}

fn is_fence(trimmed: &str) -> bool {
    trimmed.starts_with("```") || trimmed.starts_with("~~~")
}

/// `#`/`##`… + 空白 + 标题文本；`#tag` 这类不算标题。
fn parse_heading(line: &str) -> Option<(usize, &str)> {
    if !line.starts_with('#') {
        return None;
    }
    let level = line.chars().take_while(|ch| *ch == '#').count();
    if level == 0 || level > 6 {
        return None;
    }
    let rest = &line[level..];
    if rest.is_empty() {
        return Some((level, ""));
    }
    if !rest.starts_with(' ') && !rest.starts_with('\t') {
        return None;
    }
    let text = rest.trim().trim_end_matches('#').trim();
    Some((level, text))
}

/// 一个标题段：标题路径 + 正文行（1-based 正文行号）。
struct Section {
    heading: String,
    lines: Vec<(u32, String)>,
}

fn sections(lines: &[&str]) -> Vec<Section> {
    let mut out = vec![Section {
        heading: String::new(),
        lines: Vec::new(),
    }];
    let mut stack: Vec<(usize, String)> = Vec::new();
    let mut fence = false;
    for (index, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        if is_fence(trimmed) {
            fence = !fence;
        } else if !fence {
            if let Some((level, text)) = parse_heading(trimmed) {
                while stack.last().is_some_and(|last| last.0 >= level) {
                    stack.pop();
                }
                stack.push((level, text.to_string()));
                let heading = stack
                    .iter()
                    .map(|(_, text)| text.as_str())
                    .filter(|text| !text.is_empty())
                    .collect::<Vec<_>>()
                    .join(" > ");
                out.push(Section {
                    heading,
                    lines: Vec::new(),
                });
                continue;
            }
        }
        if let Some(current) = out.last_mut() {
            current
                .lines
                .push(((index + 1) as u32, (*line).to_string()));
        }
    }
    out
}

/// 标题段内的原始段落。
struct Block {
    text: String,
    start: u32,
    end: u32,
}

fn blocks(lines: &[(u32, String)]) -> Vec<Block> {
    let mut out = Vec::new();
    let mut current: Vec<(u32, &str)> = Vec::new();
    for (line_no, content) in lines {
        if content.trim().is_empty() {
            flush_block(&mut current, &mut out);
        } else {
            current.push((*line_no, content.as_str()));
        }
    }
    flush_block(&mut current, &mut out);
    out
}

fn flush_block(current: &mut Vec<(u32, &str)>, out: &mut Vec<Block>) {
    if current.is_empty() {
        return;
    }
    let start = current[0].0;
    let end = current[current.len() - 1].0;
    let text = current
        .iter()
        .map(|(_, text)| *text)
        .collect::<Vec<_>>()
        .join("\n");
    out.push(Block {
        text: text.trim().to_string(),
        start,
        end,
    });
    current.clear();
}

/// 单个段落超过上限时硬切，保留重叠。
fn pieces(block: &Block) -> Vec<String> {
    if block.text.chars().count() <= MAX_CHUNK_CHARS {
        return vec![block.text.clone()];
    }
    split_hard(&block.text)
}

fn split_hard(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut start = 0;
    while start < chars.len() {
        let end = (start + MAX_CHUNK_CHARS).min(chars.len());
        out.push(chars[start..end].iter().collect());
        if end == chars.len() {
            break;
        }
        start = end - OVERLAP_CHARS;
    }
    out
}

/// 合并中的切片草稿。
struct Draft {
    text: String,
    start: u32,
    end: u32,
}

fn section_drafts(section: &Section) -> Vec<Draft> {
    let mut drafts: Vec<Draft> = Vec::new();
    for block in blocks(&section.lines) {
        for piece in pieces(&block) {
            let length = piece.chars().count();
            let fits = drafts
                .last()
                .is_some_and(|draft| draft.text.chars().count() + 2 + length <= MAX_CHUNK_CHARS);
            if fits {
                if let Some(draft) = drafts.last_mut() {
                    draft.text.push_str("\n\n");
                    draft.text.push_str(&piece);
                    draft.end = block.end;
                }
            } else {
                drafts.push(Draft {
                    text: piece,
                    start: block.start,
                    end: block.end,
                });
            }
        }
    }
    merge_short(drafts)
}

/// 短于 40 字的段并入相邻段（优先前一段）；仅一段时不丢弃。
fn merge_short(mut drafts: Vec<Draft>) -> Vec<Draft> {
    let mut index = 0;
    while index < drafts.len() {
        if drafts[index].text.chars().count() >= MIN_CHUNK_CHARS {
            index += 1;
            continue;
        }
        if index > 0 {
            let removed = drafts.remove(index);
            let previous = &mut drafts[index - 1];
            previous.text.push_str("\n\n");
            previous.text.push_str(&removed.text);
            previous.end = removed.end;
        } else if drafts.len() > 1 {
            let removed = drafts.remove(0);
            let next = &mut drafts[0];
            next.text = format!("{}\n\n{}", removed.text, next.text);
            next.start = removed.start;
        } else {
            break;
        }
    }
    drafts
}

fn chunk_id(doc_path: &str, start_line: u32, text: &str) -> String {
    let digest = atomic::hex_sha256(format!("{doc_path}:{start_line}:{text}").as_bytes());
    digest[..16].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft_texts(parsed: &ParsedDoc) -> Vec<&str> {
        parsed
            .chunks
            .iter()
            .map(|chunk| chunk.text.as_str())
            .collect()
    }

    #[test]
    fn multi_level_headings_build_paths() {
        let text = "# 数据库\n\n## 备份\n\n备份说明：每日全量加增量，保留七天。\n\n## 恢复\n\n恢复说明：先校验完整性，再回放日志。\n";
        let parsed = parse("notes/db.md", text);
        assert_eq!(parsed.title, "数据库");
        let headings: Vec<&str> = parsed
            .chunks
            .iter()
            .map(|chunk| chunk.heading.as_str())
            .collect();
        assert_eq!(headings, vec!["数据库 > 备份", "数据库 > 恢复"]);
        assert_eq!(parsed.chunks.len(), 2);
        assert_eq!(parsed.chunks[0].start_line, 5);
        assert_eq!(parsed.chunks[0].end_line, 5);
    }

    #[test]
    fn long_paragraph_is_hard_split_with_overlap() {
        let body = "测".repeat(2000);
        let parsed = parse("a.md", &format!("# 长文\n\n{body}\n"));
        assert!(parsed.chunks.len() >= 3);
        for chunk in &parsed.chunks {
            assert!(chunk.text.chars().count() <= MAX_CHUNK_CHARS);
        }
        let first: Vec<char> = parsed.chunks[0].text.chars().collect();
        let second: Vec<char> = parsed.chunks[1].text.chars().collect();
        assert_eq!(
            &first[first.len() - OVERLAP_CHARS..],
            &second[..OVERLAP_CHARS],
            "硬切必须保留重叠"
        );
    }

    #[test]
    fn empty_document_produces_no_chunks() {
        let parsed = parse("notes/空.md", "---\ntitle: 空文档\n---\n\n");
        assert!(parsed.chunks.is_empty());
        assert_eq!(parsed.title, "空文档");

        let fallback = parse("notes/空.md", "");
        assert!(fallback.chunks.is_empty());
        assert_eq!(fallback.title, "空");
    }

    #[test]
    fn frontmatter_title_wins_over_heading() {
        let text = "---\ntitle: \"正式标题\"\ntags: [a]\n---\n\n# 另一个标题\n\n正文内容。\n";
        let parsed = parse("notes/a.md", text);
        assert_eq!(parsed.title, "正式标题");
        assert_eq!(parsed.chunks[0].heading, "另一个标题");
        assert_eq!(parsed.chunks[0].start_line, 4);
    }

    #[test]
    fn short_segments_merge_into_neighbor() {
        // 前一段占满上限，短段无法并入同一片，必须并回前一片。
        let long = "长".repeat(MAX_CHUNK_CHARS);
        let parsed = parse("a.md", &format!("# 标题\n\n{long}\n\n尾注\n"));
        assert_eq!(parsed.chunks.len(), 1);
        assert!(parsed.chunks[0].text.ends_with("尾注"));

        let only_short = parse("b.md", "# 标题\n\n很短\n");
        assert_eq!(only_short.chunks.len(), 1, "只有一段时不得丢弃");
        assert_eq!(only_short.chunks[0].text, "很短");
    }

    #[test]
    fn chunk_ids_are_stable_and_unique() {
        let parsed = parse("a.md", "# 标题\n\n第一段内容足够长，用于生成稳定 id。\n");
        let again = parse("a.md", "# 标题\n\n第一段内容足够长，用于生成稳定 id。\n");
        assert_eq!(parsed.chunks[0].id, again.chunks[0].id);
        assert_eq!(parsed.chunks[0].id.len(), 16);
        assert_eq!(draft_texts(&parsed), draft_texts(&again));
    }

    #[test]
    fn code_fence_content_is_not_a_heading() {
        let parsed = parse(
            "a.md",
            "# 真标题\n\n```\n# 假标题\n```\n\n正文内容足够长，用于验证代码块内不切段。\n",
        );
        assert_eq!(parsed.title, "真标题");
        assert_eq!(parsed.chunks.len(), 1);
        assert_eq!(parsed.chunks[0].heading, "真标题");
    }
}
