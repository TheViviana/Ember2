//! 嵌入引擎：本地 candle BGE 中文模型（512 维）与确定性词法降级（256 维）。
//!
//! 任何模型缺失或加载失败都只回退，不 panic、不联网。

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use candle_core::{DType, Device, Tensor};
use candle_nn::VarBuilder;
use candle_transformers::models::bert::{BertModel, Config};
use tauri::{AppHandle, Manager};

use crate::vault::paths;

/// 引擎标识（写进 manifest 的 `engine`）。
pub const ENGINE_LOCAL: &str = "bge-zh";
pub const ENGINE_LEXICAL: &str = "lexical";
/// 本地 BGE 模型输出维度。
pub const LOCAL_DIM: usize = 512;
/// 词法降级向量维度。
pub const LEXICAL_DIM: usize = 256;
/// 本地模型必须同时具备的三个文件。
pub const MODEL_FILES: [&str; 3] = ["model.safetensors", "config.json", "vocab.txt"];

/// 嵌入器：`id`/`dim` 决定索引空间，`embed` 按输入顺序返回同维向量。
pub trait Embedder: Send + Sync {
    fn id(&self) -> &'static str;
    fn dim(&self) -> usize;
    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String>;

    /// 检索查询的嵌入入口：默认与文档同构，模型引擎可覆盖为「查询指令 + 文本」。
    fn embed_query(&self, text: &str) -> Result<Vec<f32>, String> {
        Ok(self
            .embed(&[text.to_string()])?
            .into_iter()
            .next()
            .unwrap_or_default())
    }
}

/// 模型目录解析顺序：环境变量 → 应用资源 → 编译期资源 → 应用支持目录。
/// 只返回三个模型文件齐全的第一个目录；都不齐全时返回 `None`。
pub fn model_dir(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(value) = std::env::var_os("EMBER_RECALL_MODEL_DIR") {
        if !value.is_empty() {
            candidates.push(PathBuf::from(value));
        }
    }
    if let Ok(resource) = app.path().resource_dir() {
        // 打包时 `bundle.resources: ["resources/recall"]` 会保留相对路径，
        // 因此先找 `Resources/recall`，再找 `Resources/resources/recall`。
        candidates.push(resource.join("recall"));
        candidates.push(resource.join("resources").join("recall"));
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("recall"),
    );
    candidates.push(paths::app_support_dir().join("models").join("recall"));
    candidates.into_iter().find(|dir| model_available(dir))
}

/// 仅检查三个文件是否存在，不加载模型。
pub fn model_available(dir: &Path) -> bool {
    MODEL_FILES.iter().all(|name| dir.join(name).is_file())
}

/// 当前首选引擎：模型齐全走 BGE 中文模型，否则词法降级。
///
/// 返回 `(engine, dim, model_available, model_dir)`。
pub fn resolve_engine(app: &AppHandle) -> (String, usize, bool, Option<PathBuf>) {
    match model_dir(app) {
        Some(dir) => (ENGINE_LOCAL.to_string(), LOCAL_DIM, true, Some(dir)),
        None => (ENGINE_LEXICAL.to_string(), LEXICAL_DIM, false, None),
    }
}

/// 确定性词法向量：FNV-1a 哈希到固定维度并带符号，最后 L2 归一化。
#[derive(Debug, Default)]
pub struct LexicalEmbedder;

impl LexicalEmbedder {
    pub fn new() -> Self {
        Self
    }
}

impl Embedder for LexicalEmbedder {
    fn id(&self) -> &'static str {
        ENGINE_LEXICAL
    }

    fn dim(&self) -> usize {
        LEXICAL_DIM
    }

    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        Ok(texts.iter().map(|text| lexical_vector(text)).collect())
    }
}

fn lexical_vector(text: &str) -> Vec<f32> {
    let mut vector = vec![0f32; LEXICAL_DIM];
    let mut word = String::new();
    let mut previous_cjk: Option<char> = None;
    for ch in text.chars() {
        for lower in ch.to_lowercase() {
            if is_cjk(lower) {
                if !word.is_empty() {
                    add_feature(&mut vector, &word);
                    word.clear();
                }
                add_feature(&mut vector, &lower.to_string());
                if let Some(previous) = previous_cjk {
                    add_feature(&mut vector, &format!("{previous}{lower}"));
                }
                previous_cjk = Some(lower);
            } else if lower.is_alphanumeric() {
                previous_cjk = None;
                word.push(lower);
            } else {
                previous_cjk = None;
                if !word.is_empty() {
                    add_feature(&mut vector, &word);
                    word.clear();
                }
                if !lower.is_whitespace() {
                    add_feature(&mut vector, &lower.to_string());
                }
            }
        }
    }
    if !word.is_empty() {
        add_feature(&mut vector, &word);
    }
    normalize_vector(vector)
}

fn add_feature(vector: &mut [f32], feature: &str) {
    let hash = fnv1a(feature.as_bytes());
    let index = (hash % LEXICAL_DIM as u64) as usize;
    let sign = if (hash >> 63) & 1 == 1 { -1.0 } else { 1.0 };
    vector[index] += sign;
}

fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

fn normalize_vector(mut vector: Vec<f32>) -> Vec<f32> {
    let norm = vector.iter().map(|value| value * value).sum::<f32>().sqrt();
    if norm > 0.0 {
        for value in &mut vector {
            *value /= norm;
        }
    }
    vector
}

/// BGE 查询指令：检索查询侧前缀，文档侧不加。
const QUERY_INSTRUCTION: &str = "为这个句子生成表示以用于检索相关文章：";

/// 本地 BGE 中文推理器：BERT forward + CLS 池化 + L2 归一化。
pub struct CandleEmbedder {
    model: BertModel,
    tokenizer: WordPiece,
    device: Device,
    dim: usize,
}

impl CandleEmbedder {
    /// 加载模型；任一文件缺失或解析失败都返回可上抛的错误文案。
    pub fn load(dir: &Path) -> Result<Self, String> {
        let config_bytes = fs::read(dir.join("config.json"))
            .map_err(|error| format!("读取 config.json 失败（{}）：{error}", dir.display()))?;
        let config: Config = serde_json::from_slice(&config_bytes)
            .map_err(|error| format!("解析 config.json 失败：{error}"))?;
        let dim = config.hidden_size;
        let vocab_text = fs::read_to_string(dir.join("vocab.txt"))
            .map_err(|error| format!("读取 vocab.txt 失败（{}）：{error}", dir.display()))?;
        let tokenizer = WordPiece::new(&vocab_text)?;
        let weights = fs::read(dir.join("model.safetensors")).map_err(|error| {
            format!("读取 model.safetensors 失败（{}）：{error}", dir.display())
        })?;
        safetensors::SafeTensors::deserialize(&weights)
            .map_err(|error| format!("模型文件校验失败：{error}"))?;

        let device = Device::Cpu;
        let tensors = candle_core::safetensors::load_buffer(&weights, &device)
            .map_err(|error| format!("读取模型权重失败：{error}"))?;
        let vars = VarBuilder::from_tensors(tensors, DType::F32, &device);
        let model = BertModel::load(vars, &config)
            .map_err(|error| format!("加载 BERT 模型失败：{error}"))?;
        Ok(Self {
            model,
            tokenizer,
            device,
            dim,
        })
    }

    fn forward_batch(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        if texts.is_empty() {
            return Ok(Vec::new());
        }
        let encoded: Vec<Vec<u32>> = texts
            .iter()
            .map(|text| self.tokenizer.encode(text))
            .collect();
        let batch_size = encoded.len();
        let max_len = encoded.iter().map(Vec::len).max().unwrap_or(1).max(1);
        let mut ids = Vec::with_capacity(batch_size * max_len);
        let mut mask = Vec::with_capacity(batch_size * max_len);
        for sequence in &encoded {
            for position in 0..max_len {
                ids.push(sequence.get(position).copied().unwrap_or(0));
                mask.push(u32::from(position < sequence.len()));
            }
        }

        let input_ids = Tensor::from_vec(ids, (batch_size, max_len), &self.device).map_err(err)?;
        let token_type_ids =
            Tensor::zeros((batch_size, max_len), DType::U32, &self.device).map_err(err)?;
        let attention_mask =
            Tensor::from_vec(mask, (batch_size, max_len), &self.device).map_err(err)?;
        let hidden = self
            .model
            .forward(&input_ids, &token_type_ids, Some(&attention_mask))
            .map_err(err)?;

        // BGE 使用 CLS 池化：取首 token 的隐藏状态，[PAD] 不参与。
        let pooled = hidden
            .narrow(1, 0, 1)
            .map_err(err)?
            .squeeze(1)
            .map_err(err)?;
        let squared = (&pooled * &pooled).map_err(err)?;
        let norm = squared
            .sum(1)
            .and_then(|tensor| tensor.sqrt())
            .map_err(err)?;
        let denominator = (norm + 1e-12).map_err(err)?.unsqueeze(1).map_err(err)?;
        let normalized = pooled.broadcast_div(&denominator).map_err(err)?;
        normalized.to_vec2::<f32>().map_err(err)
    }
}

fn err(error: candle_core::Error) -> String {
    format!("BGE 推理失败：{error}")
}

impl Embedder for CandleEmbedder {
    fn id(&self) -> &'static str {
        ENGINE_LOCAL
    }

    fn dim(&self) -> usize {
        self.dim
    }

    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        let mut out = Vec::with_capacity(texts.len());
        for batch in texts.chunks(8) {
            out.extend(self.forward_batch(batch)?);
        }
        Ok(out)
    }

    fn embed_query(&self, text: &str) -> Result<Vec<f32>, String> {
        let with_instruction = format!("{QUERY_INSTRUCTION}{text}");
        Ok(self
            .embed(&[with_instruction])?
            .into_iter()
            .next()
            .unwrap_or_default())
    }
}

/// BERT 最大序列长度（含 [CLS]/[SEP]）。
const MAX_SEQ_LEN: usize = 512;
/// WordPiece 单 token 最大字符数，超过直接判 [UNK]。
const MAX_TOKEN_CHARS: usize = 100;

/// 自实现 BERT WordPiece：小写、去重音、CJK 逐字、标点单独切、贪心最长匹配。
struct WordPiece {
    vocab: HashMap<String, u32>,
    unk: u32,
    cls: u32,
    sep: u32,
}

impl WordPiece {
    fn new(vocab_text: &str) -> Result<Self, String> {
        let mut vocab = HashMap::new();
        for (index, line) in vocab_text.lines().enumerate() {
            vocab.insert(line.trim_end_matches('\r').to_string(), index as u32);
        }
        if vocab.is_empty() {
            return Err("词表为空".to_string());
        }
        Ok(Self {
            unk: *vocab.get("[UNK]").unwrap_or(&100),
            cls: *vocab.get("[CLS]").unwrap_or(&101),
            sep: *vocab.get("[SEP]").unwrap_or(&102),
            vocab,
        })
    }

    fn encode(&self, text: &str) -> Vec<u32> {
        let normalized = normalize_text(text);
        let mut ids = Vec::with_capacity(MAX_SEQ_LEN);
        ids.push(self.cls);
        for token in basic_tokens(&normalized) {
            if ids.len() >= MAX_SEQ_LEN - 1 {
                break;
            }
            ids.extend(self.wordpiece(&token));
        }
        ids.truncate(MAX_SEQ_LEN - 1);
        ids.push(self.sep);
        ids
    }

    fn wordpiece(&self, token: &str) -> Vec<u32> {
        let chars: Vec<char> = token.chars().collect();
        if chars.len() > MAX_TOKEN_CHARS {
            return vec![self.unk];
        }
        let mut out = Vec::new();
        let mut start = 0;
        while start < chars.len() {
            let mut end = chars.len();
            let mut matched = None;
            while start < end {
                let piece: String = chars[start..end].iter().collect();
                let candidate = if start > 0 {
                    format!("##{piece}")
                } else {
                    piece
                };
                if let Some(id) = self.vocab.get(&candidate) {
                    matched = Some(*id);
                    break;
                }
                end -= 1;
            }
            match matched {
                Some(id) => {
                    out.push(id);
                    start = end;
                }
                // 标准 WordPiece：任一段无法匹配时整词判 [UNK]。
                None => return vec![self.unk],
            }
        }
        out
    }
}

/// 小写、去重音、控制符与空白归一。
fn normalize_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last_space = false;
    for ch in text.chars() {
        for lower in ch.to_lowercase() {
            if lower.is_control() || lower.is_whitespace() {
                if !last_space && !out.is_empty() {
                    out.push(' ');
                    last_space = true;
                }
                continue;
            }
            out.push(strip_accent(lower));
            last_space = false;
        }
    }
    out.trim().to_string()
}

fn basic_tokens(normalized: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut word = String::new();
    for ch in normalized.chars() {
        if is_cjk(ch) {
            flush_word(&mut word, &mut tokens);
            tokens.push(ch.to_string());
        } else if ch.is_alphanumeric() {
            word.push(ch);
        } else if ch.is_whitespace() {
            flush_word(&mut word, &mut tokens);
        } else {
            flush_word(&mut word, &mut tokens);
            tokens.push(ch.to_string());
        }
    }
    flush_word(&mut word, &mut tokens);
    tokens
}

fn flush_word(word: &mut String, tokens: &mut Vec<String>) {
    if !word.is_empty() {
        tokens.push(std::mem::take(word));
    }
}

/// 常用拉丁扩展字母去重音；不在表内的字符原样返回。
fn strip_accent(ch: char) -> char {
    match ch {
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' | 'ǎ' | 'ǟ' | 'ǡ' | 'ǻ' => {
            'a'
        }
        'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' | 'ƈ' => 'c',
        'ď' | 'đ' | 'ð' | 'ɖ' => 'd',
        'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' | 'ȅ' | 'ȇ' => 'e',
        'ĝ' | 'ğ' | 'ġ' | 'ģ' | 'ǧ' => 'g',
        'ĥ' | 'ħ' => 'h',
        'ì' | 'í' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' | 'ı' | 'ǐ' => 'i',
        'ĵ' => 'j',
        'ķ' | 'ǩ' => 'k',
        'ĺ' | 'ļ' | 'ľ' | 'ŀ' | 'ł' => 'l',
        'ñ' | 'ń' | 'ņ' | 'ň' | 'ŉ' | 'ŋ' => 'n',
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ŏ' | 'ő' | 'ǒ' | 'ǫ' | 'ǭ' => 'o',
        'ŕ' | 'ŗ' | 'ř' | 'ȑ' | 'ȓ' => 'r',
        'ś' | 'ŝ' | 'ş' | 'š' | 'ș' => 's',
        'ţ' | 'ť' | 'ŧ' | 'ț' => 't',
        'ù' | 'ú' | 'û' | 'ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' | 'ǔ' | 'ǖ' | 'ǘ' | 'ǚ' | 'ǜ' => {
            'u'
        }
        'ŵ' | 'ẁ' | 'ẃ' | 'ẅ' => 'w',
        'ý' | 'ÿ' | 'ŷ' | 'ȳ' => 'y',
        'ź' | 'ż' | 'ž' | 'ƶ' => 'z',
        other => other,
    }
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x2_0000..=0x2_FA1F
    )
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    fn norm(value: &[f32]) -> f32 {
        value.iter().map(|item| item * item).sum::<f32>().sqrt()
    }

    #[test]
    fn lexical_embedder_is_deterministic() {
        let embedder = LexicalEmbedder::new();
        let text = vec!["数据库备份与恢复".to_string()];
        let first = embedder.embed(&text).expect("embed");
        let second = embedder.embed(&text).expect("embed");
        assert_eq!(first, second);
        assert_eq!(first[0].len(), LEXICAL_DIM);
    }

    #[test]
    fn lexical_vectors_are_unit_length_and_differ_by_text() {
        let embedder = LexicalEmbedder::new();
        let vectors = embedder
            .embed(&["hello world".to_string(), "完全不同的中文内容".to_string()])
            .expect("embed");
        assert!((norm(&vectors[0]) - 1.0).abs() < 1e-5);
        assert!((norm(&vectors[1]) - 1.0).abs() < 1e-5);
        assert_ne!(vectors[0], vectors[1]);
    }

    #[test]
    fn empty_text_yields_zero_vector_without_nan() {
        let embedder = LexicalEmbedder::new();
        let vectors = embedder.embed(&["".to_string()]).expect("embed");
        assert_eq!(vectors[0].len(), LEXICAL_DIM);
        assert!(vectors[0].iter().all(|value| *value == 0.0));
    }

    #[test]
    fn model_available_requires_all_three_files() {
        let dir = tempdir().expect("tempdir");
        assert!(!model_available(dir.path()));
        fs::write(dir.path().join("config.json"), b"{}").expect("write");
        fs::write(dir.path().join("vocab.txt"), b"[PAD]\n").expect("write");
        assert!(!model_available(dir.path()));
        fs::write(dir.path().join("model.safetensors"), b"").expect("write");
        assert!(model_available(dir.path()));
    }

    #[test]
    fn candle_embedder_load_reports_missing_model() {
        let dir = tempdir().expect("tempdir");
        let error = CandleEmbedder::load(dir.path())
            .err()
            .expect("缺模型必须失败");
        assert!(error.contains("config.json"), "错误需带文件名：{error}");
    }

    #[test]
    fn wordpiece_uses_continuation_prefix() {
        let vocab = "[PAD]\n[UNK]\n[CLS]\n[SEP]\nun\n##aff\n##able\nhello\nworld\n";
        let tokenizer = WordPiece::new(vocab).expect("vocab");
        assert_eq!(tokenizer.encode("hello world"), vec![2, 7, 8, 3]);
        assert_eq!(tokenizer.encode("unaffable"), vec![2, 4, 5, 6, 3]);
        assert_eq!(tokenizer.encode("unknown"), vec![2, 1, 3]);
    }

    #[test]
    fn normalize_lowercases_and_strips_accents() {
        let normalized = normalize_text("Héllo\tWörld\n数据库");
        assert_eq!(normalized, "hello world 数据库");
        assert_eq!(
            basic_tokens(&normalized),
            vec!["hello", "world", "数", "据", "库"]
        );
    }
}
