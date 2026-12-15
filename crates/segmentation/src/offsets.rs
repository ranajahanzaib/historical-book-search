use serde::{Deserialize, Serialize};
use unicode_segmentation::UnicodeSegmentation;

/// Zero-based offsets in the original UTF-8 source. All ranges are half-open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Position {
    pub byte: usize,
    pub character: usize,
    pub utf16: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenRange {
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceSpan {
    pub start: Position,
    pub end: Position,
    pub tokens: TokenRange,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Token {
    pub start: Position,
    pub end: Position,
}

#[derive(Debug, Clone)]
pub struct SourceIndex {
    positions: Vec<Position>,
    pub tokens: Vec<Token>,
}

impl SourceIndex {
    pub fn new(source: &str) -> Self {
        let mut positions = Vec::with_capacity(source.chars().count() + 1);
        let mut utf16 = 0;
        for (character, (byte, ch)) in source.char_indices().enumerate() {
            positions.push(Position {
                byte,
                character,
                utf16,
            });
            utf16 += ch.len_utf16();
        }
        positions.push(Position {
            byte: source.len(),
            character: positions.len(),
            utf16,
        });
        let mut index = Self {
            positions,
            tokens: Vec::new(),
        };
        index.tokens = source
            .unicode_word_indices()
            .map(|(byte, word)| Token {
                start: index.position_at_byte(byte).expect("word boundary"),
                end: index
                    .position_at_byte(byte + word.len())
                    .expect("word boundary"),
            })
            .collect();
        index
    }

    pub fn position_at_byte(&self, byte: usize) -> Option<Position> {
        self.positions
            .binary_search_by_key(&byte, |p| p.byte)
            .ok()
            .map(|i| self.positions[i])
    }

    pub fn position_at_char(&self, character: usize) -> Option<Position> {
        self.positions.get(character).copied()
    }

    pub fn end(&self) -> Position {
        *self
            .positions
            .last()
            .expect("source has a terminal position")
    }

    pub fn span_chars(&self, start: usize, end: usize) -> Option<SourceSpan> {
        if start > end {
            return None;
        }
        let start = self.position_at_char(start)?;
        let end = self.position_at_char(end)?;
        let first = self
            .tokens
            .partition_point(|token| token.end.character <= start.character);
        let last = if start == end {
            first
        } else {
            self.tokens
                .partition_point(|token| token.start.character < end.character)
        };
        Some(SourceSpan {
            start,
            end,
            tokens: TokenRange {
                start: first,
                end: last,
            },
        })
    }

    pub fn span_bytes(&self, start: usize, end: usize) -> Option<SourceSpan> {
        let start = self.position_at_byte(start)?;
        let end = self.position_at_byte(end)?;
        self.span_chars(start.character, end.character)
    }

    pub fn slice<'a>(&self, source: &'a str, span: SourceSpan) -> Option<&'a str> {
        let checked = self.span_chars(span.start.character, span.end.character)?;
        if checked != span {
            return None;
        }
        source.get(span.start.byte..span.end.byte)
    }
}
