use super::doc::{read_many_root, validate_read_many_paths, MAX_READ_MANY_PATHS};

#[test]
fn rejects_more_than_32_paths_before_touching_disk() {
    let error = validate_read_many_paths(MAX_READ_MANY_PATHS + 1).unwrap_err();
    assert_eq!(error.code, "E_INVALID_ARG");
    assert!(error.message.contains("32"));
    assert!(validate_read_many_paths(MAX_READ_MANY_PATHS).is_ok());
    assert!(validate_read_many_paths(0).is_ok());
}

#[test]
fn read_many_preserves_order_and_fails_whole_batch() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    std::fs::write(root.join("a.md"), "A").unwrap();
    std::fs::write(root.join("b.md"), "B").unwrap();

    let docs = read_many_root(root, &["b.md".to_string(), "a.md".to_string()]).unwrap();
    assert_eq!(
        docs.iter().map(|doc| doc.path.as_str()).collect::<Vec<_>>(),
        ["b.md", "a.md"]
    );

    let error = read_many_root(root, &["a.md".to_string(), "missing.md".to_string()]).unwrap_err();
    assert_eq!(error.code, "E_NOT_FOUND");
}
