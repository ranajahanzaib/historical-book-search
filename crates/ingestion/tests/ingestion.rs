use folio_ingestion::{IngestOptions, SourceSpec, ingest};

fn spec() -> SourceSpec {
    SourceSpec {
        book_id: "42".into(),
        snapshot: "snapshot-1".into(),
        source_revision: None,
        source_url: None,
        expected_sha256: None,
        expected_bytes: None,
    }
}

#[test]
fn source_tracking_and_ids_are_deterministic() {
    let source = "CHAPTER I\n\nCafé 🦉 and history. More words follow.".as_bytes();
    let options = IngestOptions {
        include_map: true,
        include_tokens: true,
        ..Default::default()
    };
    let first = ingest(source, spec(), options).unwrap();
    let second = ingest(source, spec(), options).unwrap();
    assert_eq!(first.source.bytes, source.len() as u64);
    assert_eq!(first.source.sha256.len(), 64);
    assert_eq!(first.passages[0].id, second.passages[0].id);
    assert_eq!(
        first.normalized_source_ranges.as_ref().unwrap().len(),
        first.normalized_text.chars().count()
    );
    let mut changed = spec();
    changed.snapshot = "snapshot-2".into();
    assert_ne!(
        first.passages[0].id,
        ingest(source, changed, options).unwrap().passages[0].id
    );
}

#[test]
fn rejects_invalid_source_and_manifest() {
    assert!(ingest(&[0xff], spec(), IngestOptions::default()).is_err());
    let mut wrong_hash = spec();
    wrong_hash.expected_sha256 = Some("0".repeat(64));
    assert!(ingest(b"Text", wrong_hash, IngestOptions::default()).is_err());
    let mut wrong_size = spec();
    wrong_size.expected_bytes = Some(999);
    assert!(ingest(b"Text", wrong_size, IngestOptions::default()).is_err());
    let mut wrong_id = spec();
    wrong_id.book_id = "../42".into();
    assert!(ingest(b"Text", wrong_id, IngestOptions::default()).is_err());
}
