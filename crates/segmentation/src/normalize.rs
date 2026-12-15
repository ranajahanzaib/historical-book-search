use crate::{SourceIndex, SourceSpan};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use unicode_segmentation::UnicodeSegmentation;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct NormalizationOptions {
    pub lowercase: bool,
    pub punctuation: bool,
    pub dehyphenate: bool,
}

impl Default for NormalizationOptions {
    fn default() -> Self {
        Self {
            lowercase: true,
            punctuation: true,
            dehyphenate: false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CharRange {
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NormalizedText {
    pub text: String,
    /// One original character range per normalized Unicode scalar.
    pub source_ranges: Vec<CharRange>,
}

impl NormalizedText {
    pub fn source_span(&self, index: &SourceIndex, start: usize, end: usize) -> Option<SourceSpan> {
        if start >= end || end > self.source_ranges.len() {
            return None;
        }
        index.span_chars(
            self.source_ranges[start].start,
            self.source_ranges[end - 1].end,
        )
    }
}

fn punctuation(ch: char) -> char {
    match ch {
        '‘' | '’' | '‚' | '‛' => '\'',
        '“' | '”' | '„' | '‟' => '"',
        '‐' | '‑' | '‒' | '–' | '—' | '−' => '-',
        _ => ch,
    }
}

// Return the end of a line-break hyphen and its whitespace when both sides are letters.
fn join_after_hyphen(source: &str, byte: usize) -> Option<usize> {
    if !source[..byte].chars().next_back()?.is_alphabetic() {
        return None;
    }
    let after = &source[byte + 1..];
    let mut newline = false;
    for (offset, ch) in after.char_indices() {
        if ch.is_whitespace() {
            newline |= ch == '\n' || ch == '\r';
        } else {
            return (newline && ch.is_alphabetic()).then_some(byte + 1 + offset);
        }
    }
    None
}

pub fn normalize(source: &str, options: NormalizationOptions) -> NormalizedText {
    let mut output = NormalizedText {
        text: String::new(),
        source_ranges: Vec::new(),
    };
    let mut character = 0;
    let mut skip_until = 0;
    let mut whitespace: Option<CharRange> = None;
    for (byte, grapheme) in source.grapheme_indices(true) {
        let start = character;
        character += grapheme.chars().count();
        if byte < skip_until {
            continue;
        }
        if options.dehyphenate
            && grapheme == "-"
            && let Some(end) = join_after_hyphen(source, byte)
        {
            skip_until = end;
            continue;
        }
        let range = CharRange {
            start,
            end: character,
        };
        let normalized: String = grapheme.nfkc().collect();
        for ch in normalized.chars().flat_map(|c| {
            if options.lowercase {
                c.to_lowercase().collect::<Vec<_>>()
            } else {
                vec![c]
            }
        }) {
            let ch = if options.punctuation {
                punctuation(ch)
            } else {
                ch
            };
            if ch.is_whitespace() {
                if !output.text.is_empty() {
                    whitespace = Some(CharRange {
                        start: whitespace.map_or(start, |r| r.start),
                        end: character,
                    });
                }
            } else {
                if let Some(space) = whitespace.take() {
                    output.text.push(' ');
                    output.source_ranges.push(space);
                }
                output.text.push(ch);
                output.source_ranges.push(range);
            }
        }
    }
    output
}
