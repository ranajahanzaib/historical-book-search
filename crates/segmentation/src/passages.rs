use crate::{SourceIndex, SourceSpan, Structure};
use serde::{Deserialize, Serialize};
use std::{error::Error, fmt};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct PassageConfig {
    pub min_tokens: usize,
    pub target_tokens: usize,
    pub max_tokens: usize,
    pub overlap_tokens: usize,
}

impl Default for PassageConfig {
    fn default() -> Self {
        Self {
            min_tokens: 150,
            target_tokens: 220,
            max_tokens: 300,
            overlap_tokens: 30,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Passage {
    pub ordinal: usize,
    pub span: SourceSpan,
    pub text: String,
}

#[derive(Debug)]
pub struct PassageError;
impl fmt::Display for PassageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "require 0 < min <= target <= max and overlap < min")
    }
}
impl Error for PassageError {}

pub fn passages(
    source: &str,
    index: &SourceIndex,
    structure: &Structure,
    config: PassageConfig,
) -> Result<Vec<Passage>, PassageError> {
    if config.min_tokens == 0
        || config.min_tokens > config.target_tokens
        || config.target_tokens > config.max_tokens
        || config.overlap_tokens >= config.min_tokens
    {
        return Err(PassageError);
    }
    let count = index.tokens.len();
    let mut result = Vec::new();
    let mut start = 0;
    let sentence_ends: Vec<usize> = structure
        .sentences
        .iter()
        .map(|s| s.span.tokens.end)
        .collect();
    let paragraph_ends: Vec<usize> = structure
        .paragraphs
        .iter()
        .map(|p| p.span.tokens.end)
        .collect();
    while start < count {
        let remaining = count - start;
        let end = if remaining <= config.max_tokens {
            count
        } else {
            let low = start + config.min_tokens;
            let mut high = start + config.max_tokens;
            // Leave enough tokens for a final passage when possible.
            let tail_limit = count.saturating_sub(config.min_tokens - config.overlap_tokens);
            if tail_limit >= low {
                high = high.min(tail_limit);
            }
            let target = (start + config.target_tokens).clamp(low, high);
            let nearest = |boundaries: &[usize]| {
                let first = boundaries.partition_point(|&n| n < low);
                let last = boundaries.partition_point(|&n| n <= high);
                boundaries[first..last]
                    .iter()
                    .copied()
                    .min_by_key(|n| n.abs_diff(target))
            };
            let paragraph = nearest(&paragraph_ends);
            let sentence = nearest(&sentence_ends);
            match (paragraph, sentence) {
                (Some(p), Some(s)) if p.abs_diff(target) <= s.abs_diff(target) + 20 => p,
                (_, Some(s)) => s,
                (Some(p), None) => p,
                _ => target,
            }
        };
        let first_byte = if start == 0 {
            0
        } else {
            index.tokens[start].start.byte
        };
        let last_byte = if end == count {
            source.len()
        } else {
            let next = index.tokens[end].start.byte;
            source[..next]
                .trim_end()
                .len()
                .max(index.tokens[end - 1].end.byte)
        };
        let span = index
            .span_bytes(first_byte, last_byte)
            .expect("token boundaries");
        result.push(Passage {
            ordinal: result.len(),
            span,
            text: source[first_byte..last_byte].to_owned(),
        });
        if end == count {
            break;
        }
        start = end - config.overlap_tokens;
    }
    Ok(result)
}
