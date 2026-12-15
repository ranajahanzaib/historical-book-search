use crate::{SourceIndex, SourceSpan};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;
use unicode_segmentation::UnicodeSegmentation;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SectionKind {
    Source,
    Part,
    Volume,
    Book,
    Chapter,
    Section,
    Preface,
    Appendix,
}

impl SectionKind {
    fn rank(self) -> usize {
        match self {
            Self::Source => 0,
            Self::Part => 1,
            Self::Volume => 2,
            Self::Book => 3,
            Self::Chapter | Self::Preface | Self::Appendix => 4,
            Self::Section => 5,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Section {
    pub kind: SectionKind,
    pub heading: Option<String>,
    pub parent: Option<usize>,
    pub span: SourceSpan,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Paragraph {
    pub section: usize,
    pub span: SourceSpan,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Sentence {
    pub paragraph: usize,
    pub span: SourceSpan,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Structure {
    pub sections: Vec<Section>,
    pub paragraphs: Vec<Paragraph>,
    pub sentences: Vec<Sentence>,
}

fn heading(line: &str) -> Option<(SectionKind, f32)> {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    static BOOK_TITLE: OnceLock<Regex> = OnceLock::new();
    static FRONT_MATTER: OnceLock<Regex> = OnceLock::new();
    let pattern = PATTERN.get_or_init(|| Regex::new(
        r"(?i)^(part|volume|book|chapter|section|preface|appendix)(?:\s+([0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|[a-z])(?:\s*[.:—-]\s*.*)?)?[.:]?$"
    ).expect("valid heading pattern"));
    if line.chars().count() > 120 {
        return None;
    }
    let book_title = BOOK_TITLE.get_or_init(|| Regex::new(
        r"(?i)^the\s+(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+book\s+of\s+\S.+$"
    ).expect("valid book heading pattern"));
    if book_title.is_match(line) {
        return Some((SectionKind::Book, 0.8));
    }
    let front_matter = FRONT_MATTER.get_or_init(|| {
        Regex::new(r"(?i)^(preface|appendix)\s+(?:to|on|of)\s+\S.+$")
            .expect("valid front matter pattern")
    });
    if let Some(captures) = front_matter.captures(line) {
        let kind = if captures[1].eq_ignore_ascii_case("preface") {
            SectionKind::Preface
        } else {
            SectionKind::Appendix
        };
        return Some((kind, 0.75));
    }
    let captures = pattern.captures(line)?;
    let kind = match captures[1].to_lowercase().as_str() {
        "part" => SectionKind::Part,
        "volume" => SectionKind::Volume,
        "book" => SectionKind::Book,
        "chapter" => SectionKind::Chapter,
        "section" => SectionKind::Section,
        "preface" => SectionKind::Preface,
        "appendix" => SectionKind::Appendix,
        _ => return None,
    };
    Some((kind, if captures.get(2).is_some() { 0.9 } else { 0.65 }))
}

fn trimmed_span(source: &str, index: &SourceIndex, start: usize, end: usize) -> Option<SourceSpan> {
    let raw = source.get(start..end)?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let first = start + raw.len() - raw.trim_start().len();
    index.span_bytes(first, first + trimmed.len())
}

pub fn segment(source: &str, index: &SourceIndex) -> Structure {
    let whole = index
        .span_chars(0, index.end().character)
        .expect("source bounds");
    let mut sections = vec![Section {
        kind: SectionKind::Source,
        heading: None,
        parent: None,
        span: whole,
        confidence: 1.0,
    }];
    let mut stack = vec![0usize];
    let mut byte = 0;
    for line in source.split_inclusive('\n') {
        let trimmed = line.trim();
        if let Some((kind, confidence)) = heading(trimmed) {
            let start = byte + line.len() - line.trim_start().len();
            while stack.len() > 1 && sections[*stack.last().unwrap()].kind.rank() >= kind.rank() {
                let previous = stack.pop().unwrap();
                let old = sections[previous].span.start.byte;
                sections[previous].span = index.span_bytes(old, start).expect("heading boundary");
            }
            let parent = stack.last().copied();
            sections.push(Section {
                kind,
                heading: Some(trimmed.to_owned()),
                parent,
                span: index
                    .span_bytes(start, source.len())
                    .expect("heading boundary"),
                confidence,
            });
            stack.push(sections.len() - 1);
        }
        byte += line.len();
    }

    let mut paragraphs = Vec::new();
    let mut sentences = Vec::new();
    let mut add_paragraph = |start: usize, end: usize, section: usize| {
        if let Some(span) = trimmed_span(source, index, start, end) {
            let paragraph = paragraphs.len();
            paragraphs.push(Paragraph {
                section,
                span,
                confidence: 0.85,
            });
            let text = &source[span.start.byte..span.end.byte];
            for (offset, sentence) in text.split_sentence_bound_indices() {
                let first = span.start.byte + offset;
                if let Some(span) = trimmed_span(source, index, first, first + sentence.len()) {
                    sentences.push(Sentence {
                        paragraph,
                        span,
                        confidence: 0.7,
                    });
                }
            }
        }
    };
    // Split at headings and blank lines while preserving wrapped prose.
    let mut section = 0;
    let mut start = 0;
    let mut byte = 0;
    for line in source.split_inclusive('\n') {
        let content_byte = byte + line.len() - line.trim_start().len();
        while section + 1 < sections.len() && sections[section + 1].span.start.byte <= content_byte
        {
            let boundary = sections[section + 1].span.start.byte;
            add_paragraph(start, boundary, section);
            start = boundary;
            section += 1;
        }
        if line.trim().is_empty() {
            add_paragraph(start, byte, section);
            start = byte + line.len();
        }
        byte += line.len();
    }
    add_paragraph(start, source.len(), section);
    Structure {
        sections,
        paragraphs,
        sentences,
    }
}
