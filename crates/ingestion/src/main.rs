use folio_ingestion::{IngestOptions, SourceSpec, ingest_file, valid_book_id};
use serde::Deserialize;
use std::{
    collections::BTreeMap,
    env,
    error::Error,
    fs::{self, OpenOptions},
    io::{self, BufWriter, Write},
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
struct Manifest {
    generation: Option<String>,
    selected: Vec<ManifestSource>,
}
#[derive(Deserialize)]
struct ManifestSource {
    book_id: String,
    split: String,
    sha256: String,
    size_bytes: u64,
    generation: Option<String>,
    source_url: Option<String>,
}

fn usage() -> &'static str {
    "folio-ingest file --input PATH --book-id ID --snapshot ID [--sha256 HEX]\n\
     folio-ingest batch --manifest PATH --raw-root DIR [--snapshot ID]\n\
     Options: --output NEW_PATH, --min-tokens N, --target-tokens N, --max-tokens N,\n\
     --overlap-tokens N, --dehyphenate, --case-sensitive, --keep-punctuation,\n\
     --include-map, --include-tokens"
}

fn run() -> Result<(), Box<dyn Error>> {
    let mut args = env::args().skip(1);
    let command = args.next().ok_or(usage())?;
    if command == "--help" || command == "-h" {
        println!("{}", usage());
        return Ok(());
    }
    if command != "file" && command != "batch" {
        return Err(usage().into());
    }
    let mut values = BTreeMap::new();
    let mut flags = BTreeMap::new();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--dehyphenate" | "--case-sensitive" | "--keep-punctuation" | "--include-map"
            | "--include-tokens" => {
                if flags.insert(arg, true).is_some() {
                    return Err("Duplicate flag.".into());
                }
            }
            "--input" | "--book-id" | "--snapshot" | "--sha256" | "--manifest" | "--raw-root"
            | "--output" | "--min-tokens" | "--target-tokens" | "--max-tokens"
            | "--overlap-tokens" => {
                let value = args
                    .next()
                    .ok_or_else(|| format!("Missing value for {arg}"))?;
                if value.starts_with("--") || values.insert(arg, value).is_some() {
                    return Err("Missing or duplicate option value.".into());
                }
            }
            _ => return Err(format!("Unknown option {arg}\n{}", usage()).into()),
        }
    }
    let required = |key: &str| -> Result<String, Box<dyn Error>> {
        values
            .get(key)
            .cloned()
            .ok_or_else(|| format!("Missing {key}").into())
    };
    let mut options = IngestOptions::default();
    for (key, slot) in [
        ("--min-tokens", &mut options.passages.min_tokens),
        ("--target-tokens", &mut options.passages.target_tokens),
        ("--max-tokens", &mut options.passages.max_tokens),
        ("--overlap-tokens", &mut options.passages.overlap_tokens),
    ] {
        if let Some(value) = values.get(key) {
            *slot = value.parse()?;
        }
    }
    options.normalization.dehyphenate = flags.contains_key("--dehyphenate");
    options.normalization.lowercase = !flags.contains_key("--case-sensitive");
    options.normalization.punctuation = !flags.contains_key("--keep-punctuation");
    options.include_map = flags.contains_key("--include-map");
    options.include_tokens = flags.contains_key("--include-tokens");
    let forbidden = if command == "file" {
        vec!["--manifest", "--raw-root"]
    } else {
        vec!["--input", "--book-id", "--sha256"]
    };
    if forbidden.iter().any(|key| values.contains_key(*key)) {
        return Err("An option does not apply to this command.".into());
    }
    let mut jobs: Vec<(PathBuf, SourceSpec)> = Vec::new();
    if command == "file" {
        jobs.push((
            PathBuf::from(required("--input")?),
            SourceSpec {
                book_id: required("--book-id")?,
                snapshot: required("--snapshot")?,
                source_revision: None,
                source_url: None,
                expected_sha256: values.get("--sha256").cloned(),
                expected_bytes: None,
            },
        ));
    } else {
        let manifest_path = PathBuf::from(required("--manifest")?);
        let raw_root = PathBuf::from(required("--raw-root")?);
        let manifest: Manifest = serde_json::from_slice(&fs::read(&manifest_path)?)?;
        let snapshot = values
            .get("--snapshot")
            .cloned()
            .or(manifest.generation)
            .ok_or("Manifest has no generation; supply --snapshot.")?;
        for item in manifest.selected {
            if !valid_book_id(&item.book_id)
                || !matches!(item.split.as_str(), "train" | "validation" | "test")
            {
                return Err("Manifest contains an invalid book ID or split.".into());
            }
            let path = raw_root
                .join(&item.split)
                .join(format!("{}.txt", item.book_id));
            jobs.push((
                path,
                SourceSpec {
                    book_id: item.book_id,
                    snapshot: snapshot.clone(),
                    source_revision: item.generation,
                    source_url: item.source_url,
                    expected_sha256: Some(item.sha256),
                    expected_bytes: Some(item.size_bytes),
                },
            ));
        }
    }
    let output = values.get("--output").map(PathBuf::from);
    let writer: Box<dyn Write> = match &output {
        Some(path) => Box::new(OpenOptions::new().write(true).create_new(true).open(path)?),
        None => Box::new(io::stdout()),
    };
    let result = (|| -> Result<(), Box<dyn Error>> {
        let mut writer = BufWriter::new(writer);
        for (path, spec) in jobs {
            let document = ingest_file(Path::new(&path), spec, options)?;
            serde_json::to_writer(&mut writer, &document)?;
            writeln!(&mut writer)?;
        }
        writer.flush()?;
        Ok(())
    })();
    if result.is_err()
        && let Some(path) = output
    {
        let _ = fs::remove_file(path);
    }
    result
}

fn main() {
    if let Err(error) = run() {
        eprintln!("Ingestion failed: {error}");
        std::process::exit(1);
    }
}
