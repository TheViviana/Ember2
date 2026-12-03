use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
use std::sync::Arc;

use super::test_support;
use super::*;
use crate::recall::embed::{Embedder, ENGINE_LEXICAL, LEXICAL_DIM};
use crate::recall::store::{DocMeta, Manifest, SCHEMA_VERSION};

struct CountingEmbedder {
    query_calls: AtomicUsize,
}

impl CountingEmbedder {
    fn new() -> Self {
        Self {
            query_calls: AtomicUsize::new(0),
        }
    }

    fn query_calls(&self) -> usize {
        self.query_calls.load(AtomicOrdering::SeqCst)
    }
}

impl Embedder for CountingEmbedder {
    fn id(&self) -> &'static str {
        ENGINE_LEXICAL
    }

    fn dim(&self) -> usize {
        LEXICAL_DIM
    }

    fn embed(&self, _texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        Ok(vec![vec![0.0; LEXICAL_DIM]; _texts.len()])
    }

    fn embed_query(&self, _text: &str) -> Result<Vec<f32>, String> {
        self.query_calls.fetch_add(1, AtomicOrdering::SeqCst);
        Ok(vec![1.0; LEXICAL_DIM])
    }
}

fn loaded_index() -> store::LoadedIndex {
    let chunk = Chunk {
        id: "chunk-1".to_string(),
        doc_path: "notes/a.md".to_string(),
        title: "A".to_string(),
        heading: String::new(),
        text: "可检索正文".to_string(),
        start_line: 1,
        end_line: 1,
    };
    let mut docs = BTreeMap::new();
    docs.insert(
        chunk.doc_path.clone(),
        DocMeta {
            sha256: "a".repeat(64),
            bytes: 12,
            modified_ms: 1,
            chunk_count: 1,
            title: chunk.title.clone(),
        },
    );
    store::LoadedIndex {
        manifest: Manifest {
            schema_version: SCHEMA_VERSION,
            engine: ENGINE_LEXICAL.to_string(),
            dim: LEXICAL_DIM,
            model_id: format!("{ENGINE_LEXICAL}:{LEXICAL_DIM}"),
            built_at_ms: 1,
            docs,
        },
        chunks: vec![chunk],
        vectors: vec![vec![1.0; LEXICAL_DIM]],
    }
}

#[test]
fn repeated_queries_embed_each_time_and_reuse_loaded_index() {
    test_support::install_fixture(loaded_index());
    let recall = RecallState::new();
    let embedder = Arc::new(CountingEmbedder::new());
    recall.install_embedder_for_test(ENGINE_LEXICAL, embedder.clone());

    let first = search_from_disk(
        Path::new("unused"),
        &recall,
        "第一次查询".to_string(),
        Some(12),
    )
    .expect("第一次检索");
    let after_first_loads = test_support::load_calls();
    let after_first_query_embeds = embedder.query_calls();
    let second = search_from_disk(
        Path::new("unused"),
        &recall,
        "第二次查询".to_string(),
        Some(12),
    )
    .expect("第二次检索");

    assert_eq!(first.results.len(), 1);
    assert_eq!(second.results.len(), 1);
    assert_eq!(after_first_loads, 1, "首次查询必须加载一次索引");
    assert_eq!(after_first_query_embeds, 1, "第一次查询应编码一次");
    let second_query_embeds = embedder.query_calls() - after_first_query_embeds;
    assert_eq!(second_query_embeds, 1, "第二次查询仍应编码一次");

    // P1-03 回归护栏：第二次查询应复用内存索引，不得再次 store::load。
    let second_query_loads = test_support::load_calls() - after_first_loads;
    assert_eq!(
        second_query_loads, 0,
        "第二次查询不得再次 store::load（未实现缓存时为 1）"
    );
}

#[test]
fn manifest_change_is_the_only_index_invalidation_signal() {
    test_support::install_fixture(loaded_index());
    let recall = RecallState::new();
    let embedder = Arc::new(CountingEmbedder::new());
    recall.install_embedder_for_test(ENGINE_LEXICAL, embedder);

    for _ in 0..2 {
        search_from_disk(Path::new("unused"), &recall, "查询".to_string(), Some(12)).expect("检索");
    }
    assert_eq!(test_support::load_calls(), 1, "第二次应命中缓存");

    test_support::change_manifest_built_at(2);
    search_from_disk(
        Path::new("unused"),
        &recall,
        "manifest 已变化".to_string(),
        Some(12),
    )
    .expect("变更后检索");
    assert_eq!(test_support::load_calls(), 2, "manifest 变化必须重载");

    search_from_disk(
        Path::new("unused"),
        &recall,
        "manifest 未再变化".to_string(),
        Some(12),
    )
    .expect("再次检索");
    assert_eq!(test_support::load_calls(), 2, "新指纹命中后不得重复 load");
}

#[test]
fn snippet_collapses_whitespace_and_truncates_by_char() {
    assert_eq!(snippet("  甲\n\n\t乙   丙  "), "甲 乙 丙");
    let text = "汉".repeat(300);
    let short = snippet(&text);
    assert_eq!(short.chars().count(), 160);
    // 超出部分必须按字符边界截断，不能切坏 UTF-8。
    assert!(std::str::from_utf8(short.as_bytes()).is_ok());
}

#[test]
fn dot_of_identical_unit_vectors_is_one() {
    let vector = vec![0.6f32, 0.8];
    assert!((dot(&vector, &vector) - 1.0).abs() < 1e-6);
}
