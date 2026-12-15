//! Build a source-verified Tantivy passage index from a prepared corpus.
use folio_segmentation::{NormalizationOptions, normalize};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, error::Error, fs, path::Path};
use tantivy::{Index, TantivyDocument, schema::*};

pub type Result<T> = std::result::Result<T, Box<dyn Error>>;
pub const INDEX_VERSION: &str = "folio-tantivy-v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Book {
    pub book_id: String,
    pub split: String,
    pub title: String,
    pub publication_date: Option<i64>,
    #[serde(default)]
    pub authors: Vec<String>,
    #[serde(default)]
    pub subjects: Vec<String>,
    pub language: Option<String>,
    #[serde(default)]
    pub languages: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Source {
    pub book_id: String,
    pub split: String,
    pub sha256: String,
    pub size_bytes: u64,
}

#[derive(Debug, Deserialize)]
pub struct Manifest {
    pub generation: Option<String>,
    pub selected: Vec<Source>,
}

#[derive(Debug, Deserialize)]
pub struct Corpus {
    pub metadata_snapshot: Option<String>,
    pub generation: String,
    pub segmentation_version: Option<String>,
    pub book_records: Vec<Book>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Catalog {
    pub metadata_snapshot: Option<String>,
    pub version: String,
    pub generation: String,
    pub books: Vec<Book>,
    pub sources: Vec<Source>,
}

#[derive(Clone)]
pub struct Fields {
    pub id: Field,
    pub book_id: Field,
    pub title: Field,
    pub authors: Field,
    pub subjects: Field,
    pub chapter_titles: Field,
    pub text: Field,
    pub normalized_text: Field,
    pub year: Field,
    pub language: Field,
    pub split: Field,
    pub start: Field,
    pub end: Field,
    pub sha256: Field,
}

impl Fields {
    pub fn schema() -> Schema {
        let mut s = Schema::builder();
        for name in ["id", "book_id", "language", "split", "sha256"] {
            s.add_text_field(name, STRING | STORED);
        }
        for name in ["title", "authors", "subjects", "chapter_titles", "text"] {
            s.add_text_field(name, TEXT | STORED);
        }
        s.add_text_field("normalized_text", TEXT);
        s.add_i64_field("year", INDEXED | STORED | FAST);
        s.add_u64_field("start", STORED);
        s.add_u64_field("end", STORED);
        s.build()
    }

    pub fn from_schema(s: &Schema) -> Result<Self> {
        Ok(Self {
            id: s.get_field("id")?,
            book_id: s.get_field("book_id")?,
            title: s.get_field("title")?,
            authors: s.get_field("authors")?,
            subjects: s.get_field("subjects")?,
            chapter_titles: s.get_field("chapter_titles")?,
            text: s.get_field("text")?,
            normalized_text: s.get_field("normalized_text")?,
            year: s.get_field("year")?,
            language: s.get_field("language")?,
            split: s.get_field("split")?,
            start: s.get_field("start")?,
            end: s.get_field("end")?,
            sha256: s.get_field("sha256")?,
        })
    }
}

pub fn valid_source(source: &Source) -> bool {
    folio_ingestion_id(&source.book_id)
        && matches!(source.split.as_str(), "train" | "validation" | "test")
        && source.sha256.len() == 64
        && source.sha256.bytes().all(|b| b.is_ascii_hexdigit())
}

fn folio_ingestion_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 8 && id.bytes().all(|b| b.is_ascii_digit())
}

pub fn build(
    manifest_path: &Path,
    corpus_path: &Path,
    raw_root: &Path,
    output: &Path,
) -> Result<()> {
    if output.exists() {
        return Err("Index destination already exists.".into());
    }
    let manifest: Manifest = serde_json::from_slice(&fs::read(manifest_path)?)?;
    let corpus: Corpus = serde_json::from_slice(&fs::read(corpus_path)?)?;
    let mut parts = Vec::new();
    if let Some(version) = &corpus.segmentation_version {
        parts.push(version.as_str());
    }
    parts.extend(manifest.selected.iter().map(|s| s.sha256.as_str()));
    let generation = sha256_hex(parts.join("\n").as_bytes())[..16].to_owned();
    if generation != corpus.generation
        || manifest
            .generation
            .as_ref()
            .is_some_and(|g| g != &generation)
    {
        return Err("Corpus and manifest generations must match.".into());
    }
    let books: HashMap<_, _> = corpus
        .book_records
        .iter()
        .map(|b| ((b.split.as_str(), b.book_id.as_str()), b))
        .collect();
    if books.len() != corpus.book_records.len() {
        return Err("Duplicate book metadata.".into());
    }
    let mut seen = std::collections::HashSet::new();
    for source in &manifest.selected {
        if !valid_source(source)
            || !seen.insert((&source.split, &source.book_id))
            || !books.contains_key(&(source.split.as_str(), source.book_id.as_str()))
        {
            return Err("Invalid, duplicate or unlisted source.".into());
        }
    }
    if seen.len() != books.len() {
        return Err("Corpus contains unlisted books.".into());
    }
    let parent = output
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(parent)?;
    let staging = parent.join(format!(".folio-index-{}", std::process::id()));
    fs::create_dir(&staging)?;
    let result = (|| -> Result<()> {
        let schema = Fields::schema();
        let f = Fields::from_schema(&schema)?;
        let index = Index::create_in_dir(&staging, schema)?;
        let mut writer = index.writer::<TantivyDocument>(50_000_000)?;
        for source in &manifest.selected {
            let book = books[&(source.split.as_str(), source.book_id.as_str())];
            let path = raw_root
                .join(&source.split)
                .join(format!("{}.txt", source.book_id));
            let raw = fs::read(&path)?;
            let checksum = sha256_hex(&raw);
            if raw.len() as u64 != source.size_bytes
                || !checksum.eq_ignore_ascii_case(&source.sha256)
            {
                return Err(
                    format!("Source integrity check failed for {}.", path.display()).into(),
                );
            }
            let text = std::str::from_utf8(&raw)?;
            let offsets = folio_segmentation::SourceIndex::new(text);
            let structure = folio_segmentation::segment(text, &offsets);
            for (ordinal, span) in compatible_spans(text, &offsets)?.into_iter().enumerate() {
                let mut doc = TantivyDocument::default();
                let id = format!("{}-{}-{:05}", source.split, source.book_id, ordinal);
                doc.add_text(f.id, id);
                doc.add_text(f.book_id, &source.book_id);
                doc.add_text(f.split, &source.split);
                doc.add_text(f.sha256, &source.sha256);
                doc.add_text(f.title, &book.title);
                if let Some(year) = book.publication_date {
                    doc.add_i64(f.year, year);
                }
                if let Some(language) = &book.language {
                    doc.add_text(f.language, language);
                }
                for language in &book.languages {
                    doc.add_text(f.language, language);
                }
                for author in &book.authors {
                    doc.add_text(f.authors, author);
                }
                for subject in &book.subjects {
                    doc.add_text(f.subjects, subject);
                }
                for section in &structure.sections {
                    if section.span.start.byte <= span.start.byte
                        && span.start.byte < section.span.end.byte
                        && let Some(heading) = &section.heading
                    {
                        doc.add_text(f.chapter_titles, heading);
                    }
                }
                let passage_text = &text[span.start.byte..span.end.byte];
                doc.add_text(f.text, passage_text);
                doc.add_text(
                    f.normalized_text,
                    normalize(passage_text, NormalizationOptions::default()).text,
                );
                doc.add_u64(f.start, span.start.character as u64);
                doc.add_u64(f.end, span.end.character as u64);
                writer.add_document(doc)?;
            }
        }
        writer.commit()?;
        drop(writer);
        let catalog = Catalog {
            metadata_snapshot: corpus.metadata_snapshot.clone(),
            version: INDEX_VERSION.into(),
            generation,
            books: corpus.book_records.clone(),
            sources: manifest.selected,
        };
        fs::write(staging.join("catalog.json"), serde_json::to_vec(&catalog)?)?;
        fs::rename(&staging, output)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result
}

pub fn open(path: &Path) -> Result<(Index, Catalog)> {
    let catalog: Catalog = serde_json::from_slice(&fs::read(path.join("catalog.json"))?)?;
    if catalog.version != INDEX_VERSION {
        return Err("Unsupported index version.".into());
    }
    let index = Index::open_in_dir(path)?;
    Fields::from_schema(&index.schema())?;
    Ok((index, catalog))
}

// Preserve the existing line-group passage identifiers used by published citations.
fn compatible_spans(
    text: &str,
    index: &folio_segmentation::SourceIndex,
) -> Result<Vec<folio_segmentation::SourceSpan>> {
    use std::sync::OnceLock;
    static BREAKS: OnceLock<regex::Regex> = OnceLock::new();
    let breaks =
        BREAKS.get_or_init(|| regex::Regex::new(r"\r?\n+").expect("valid line break pattern"));
    let mut spans = Vec::new();
    let mut start = 0;
    let mut first = None;
    let mut last = 0;
    let mut words = 0;
    for boundary in breaks.find_iter(text) {
        let raw = &text[start..boundary.start()];
        let cleaned = raw.trim();
        if !cleaned.is_empty() {
            first.get_or_insert(start + raw.len() - raw.trim_start().len());
            last = start + raw.trim_end().len();
            words += cleaned.split_whitespace().count();
            if words >= 180 {
                spans.push(
                    index
                        .span_bytes(first.take().unwrap(), last)
                        .ok_or("Invalid passage span.")?,
                );
                words = 0;
            }
        }
        start = boundary.end();
    }
    let raw = &text[start..];
    if !raw.trim().is_empty() {
        first.get_or_insert(start + raw.len() - raw.trim_start().len());
        last = start + raw.trim_end().len();
    }
    if let Some(first) = first {
        spans.push(
            index
                .span_bytes(first, last)
                .ok_or("Invalid passage span.")?,
        );
    }
    Ok(spans)
}

fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    use std::fmt::Write;
    let mut result = String::with_capacity(64);
    for byte in Sha256::digest(data) {
        write!(&mut result, "{byte:02x}").expect("writing to a string");
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compatible_groups_keep_original_character_offsets() {
        let source = format!("  Café 🦉\r\n\r\n{}\n\nFinal words.  ", "word ".repeat(180));
        let index = folio_segmentation::SourceIndex::new(&source);
        let spans = compatible_spans(&source, &index).unwrap();
        assert_eq!(spans.len(), 2);
        assert!(
            index
                .slice(&source, spans[0])
                .unwrap()
                .starts_with("Café 🦉")
        );
        assert_eq!(index.slice(&source, spans[1]), Some("Final words."));
    }
}
