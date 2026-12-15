//! Immutable UTF-8 source ingestion for Folio Index.
use folio_segmentation::{
    CharRange, NormalizationOptions, PROCESSING_VERSION, PassageConfig, SourceIndex, SourceSpan,
    Structure, Token, normalize, passages, segment,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{error::Error, fmt, fs, path::Path};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceSpec {
    pub book_id: String,
    pub snapshot: String,
    pub source_revision: Option<String>,
    pub source_url: Option<String>,
    pub expected_sha256: Option<String>,
    pub expected_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceRecord {
    pub book_id: String,
    pub snapshot: String,
    pub source_revision: Option<String>,
    pub source_url: Option<String>,
    pub sha256: String,
    pub encoding: String,
    pub bytes: u64,
    pub characters: usize,
    pub processing_version: String,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct IngestOptions {
    pub normalization: NormalizationOptions,
    pub passages: PassageConfig,
    pub include_map: bool,
    pub include_tokens: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexedPassage {
    pub id: String,
    pub ordinal: usize,
    pub span: SourceSpan,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Document {
    pub source: SourceRecord,
    pub options: IngestOptions,
    pub normalized_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub normalized_source_ranges: Option<Vec<CharRange>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tokens: Option<Vec<Token>>,
    pub structure: Structure,
    pub passages: Vec<IndexedPassage>,
}

#[derive(Debug)]
pub struct IngestError(pub String);
impl fmt::Display for IngestError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
impl Error for IngestError {}

fn sha256_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 15) as usize] as char);
    }
    output
}

pub fn valid_book_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 8 && id.bytes().all(|b| b.is_ascii_digit())
}

pub fn ingest_file(
    path: &Path,
    spec: SourceSpec,
    options: IngestOptions,
) -> Result<Document, IngestError> {
    let raw = fs::read(path).map_err(|e| IngestError(format!("{}: {e}", path.display())))?;
    ingest(&raw, spec, options)
}

pub fn ingest(
    raw: &[u8],
    spec: SourceSpec,
    options: IngestOptions,
) -> Result<Document, IngestError> {
    if !valid_book_id(&spec.book_id) || spec.snapshot.trim().is_empty() {
        return Err(IngestError(
            "A numeric book ID and nonempty snapshot are required.".into(),
        ));
    }
    let sha256 = sha256_hex(raw);
    if let Some(expected) = &spec.expected_sha256
        && (expected.len() != 64
            || !expected.bytes().all(|b| b.is_ascii_hexdigit())
            || !sha256.eq_ignore_ascii_case(expected))
    {
        return Err(IngestError(
            "Source SHA-256 does not match the expected checksum.".into(),
        ));
    }
    if spec.expected_bytes.is_some_and(|n| n != raw.len() as u64) {
        return Err(IngestError(
            "Source byte length does not match the manifest.".into(),
        ));
    }
    let source =
        std::str::from_utf8(raw).map_err(|e| IngestError(format!("Source is not UTF-8: {e}")))?;
    let index = SourceIndex::new(source);
    let structure = segment(source, &index);
    let passages = passages(source, &index, &structure, options.passages)
        .map_err(|e| IngestError(e.to_string()))?;
    let config =
        serde_json::to_string(&options.passages).map_err(|e| IngestError(e.to_string()))?;
    let indexed = passages
        .into_iter()
        .map(|p| {
            // Identity includes the snapshot, source, segmentation version, configuration and offsets.
            let identity = serde_json::to_vec(&(
                &spec.book_id,
                &spec.snapshot,
                &sha256,
                PROCESSING_VERSION,
                &config,
                p.span.start.character,
                p.span.end.character,
            ))
            .expect("serializable passage identity");
            let id = format!("{}-{}", spec.book_id, sha256_hex(&identity));
            IndexedPassage {
                id,
                ordinal: p.ordinal,
                span: p.span,
                text: p.text,
            }
        })
        .collect();
    let normalized = normalize(source, options.normalization);
    let record = SourceRecord {
        book_id: spec.book_id,
        snapshot: spec.snapshot,
        source_revision: spec.source_revision,
        source_url: spec.source_url,
        sha256,
        encoding: "UTF-8".into(),
        bytes: raw.len() as u64,
        characters: index.end().character,
        processing_version: PROCESSING_VERSION.into(),
    };
    Ok(Document {
        source: record,
        options,
        normalized_text: normalized.text,
        normalized_source_ranges: options.include_map.then_some(normalized.source_ranges),
        tokens: options.include_tokens.then_some(index.tokens),
        structure,
        passages: indexed,
    })
}
