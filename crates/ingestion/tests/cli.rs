use std::{
    fs,
    path::PathBuf,
    process::Command,
    sync::atomic::{AtomicUsize, Ordering},
};

struct TempDir(PathBuf);
impl TempDir {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        loop {
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let path =
                std::env::temp_dir().join(format!("folio-ingest-{}-{id}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("Cannot create test directory: {error}"),
            }
        }
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn output_cannot_replace_source() {
    let dir = TempDir::new();
    let source = dir.0.join("42.txt");
    fs::write(&source, "Original text.").unwrap();
    let result = Command::new(env!("CARGO_BIN_EXE_folio-ingest"))
        .args(["file", "--input"])
        .arg(&source)
        .args(["--book-id", "42", "--snapshot", "test", "--output"])
        .arg(&source)
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert_eq!(fs::read_to_string(source).unwrap(), "Original text.");
}

#[test]
fn failed_batch_removes_incomplete_output() {
    let dir = TempDir::new();
    fs::create_dir_all(dir.0.join("train")).unwrap();
    fs::write(dir.0.join("train/42.txt"), "Original text.").unwrap();
    let manifest = dir.0.join("manifest.json");
    fs::write(&manifest, format!(
        r#"{{"generation":"test","selected":[{{"book_id":"42","split":"train","sha256":"{}","size_bytes":14}}]}}"#,
        "0".repeat(64)
    )).unwrap();
    let output = dir.0.join("output.ndjson");
    let result = Command::new(env!("CARGO_BIN_EXE_folio-ingest"))
        .args(["batch", "--manifest"])
        .arg(manifest)
        .args(["--raw-root"])
        .arg(&dir.0)
        .args(["--output"])
        .arg(&output)
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert!(!output.exists());
    assert_eq!(
        fs::read_to_string(dir.0.join("train/42.txt")).unwrap(),
        "Original text."
    );
}
