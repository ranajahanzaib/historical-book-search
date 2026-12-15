//! Verify quotations against immutable source bytes, including passage boundaries.
use folio_segmentation::{NormalizationOptions, SourceIndex, SourceSpan, normalize};
use serde::{Deserialize, Serialize};
use std::{error::Error, fs, path::Path};

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchMode {
    Exact,
    Approximate,
}

#[derive(Debug, Clone, Serialize)]
pub struct QuoteMatch {
    pub span: SourceSpan,
    pub text: String,
    pub distance: usize,
}

pub fn read_verified(path: &Path, checksum: &str, bytes: u64) -> Result<String, Box<dyn Error>> {
    let raw = fs::read(path)?;
    if raw.len() as u64 != bytes || !sha256_hex(&raw).eq_ignore_ascii_case(checksum) {
        return Err("Source integrity check failed.".into());
    }
    Ok(String::from_utf8(raw)?)
}

// Banded Levenshtein distance, stopping when no path can meet the limit.
fn distance(a: &[char], b: &[char], limit: usize) -> Option<usize> {
    if a.len().abs_diff(b.len()) > limit {
        return None;
    }
    let inf = limit + 1;
    let mut prev = vec![inf; b.len() + 1];
    for (i, v) in prev.iter_mut().enumerate().take(limit + 1) {
        *v = i;
    }
    let mut next = vec![inf; b.len() + 1];
    for (i, &ca) in a.iter().enumerate() {
        next.fill(inf);
        if i < limit {
            next[0] = i + 1;
        }
        let low = (i + 1).saturating_sub(limit).max(1);
        let high = (i + 1 + limit).min(b.len());
        for j in low..=high {
            next[j] = (prev[j] + 1)
                .min(next[j - 1] + 1)
                .min(prev[j - 1] + usize::from(ca != b[j - 1]));
        }
        if next.iter().all(|&n| n > limit) {
            return None;
        }
        std::mem::swap(&mut prev, &mut next);
    }
    (prev[b.len()] <= limit).then_some(prev[b.len()])
}

pub fn find_quotes(
    source: &str,
    quote: &str,
    mode: MatchMode,
    max_distance: usize,
    limit: usize,
) -> Result<Vec<QuoteMatch>, Box<dyn Error>> {
    if quote.trim().is_empty()
        || quote.chars().count() > 256
        || max_distance > 3
        || !(1..=100).contains(&limit)
    {
        return Err(
            "Require a nonempty quote of at most 256 characters, distance 0–3 and limit 1–100."
                .into(),
        );
    }
    let index = SourceIndex::new(source);
    let mut matches = Vec::new();
    match mode {
        MatchMode::Exact => {
            for (byte, _) in source.match_indices(quote).take(limit) {
                let span = index
                    .span_bytes(byte, byte + quote.len())
                    .ok_or("Invalid source boundary.")?;
                matches.push(QuoteMatch {
                    span,
                    text: quote.into(),
                    distance: 0,
                });
            }
        }
        MatchMode::Approximate => {
            let options = NormalizationOptions {
                dehyphenate: true,
                ..Default::default()
            };
            let normalized = normalize(source, options);
            let needle: Vec<char> = normalize(quote, options).text.chars().collect();
            if needle.is_empty() {
                return Err("Quote has no searchable characters.".into());
            }
            let chars: Vec<char> = normalized.text.chars().collect();
            let mut previous = None;
            for start in 0..chars.len() {
                // Candidate starts are word boundaries in the normalized text.
                if start > 0 && chars[start - 1].is_alphanumeric() && chars[start].is_alphanumeric()
                {
                    continue;
                }
                let mut best: Option<(usize, usize)> = None;
                for len in
                    needle.len().saturating_sub(max_distance).max(1)..=needle.len() + max_distance
                {
                    if start + len > chars.len() {
                        continue;
                    }
                    if let Some(d) = distance(&needle, &chars[start..start + len], max_distance)
                        && best.is_none_or(|(old, old_len)| {
                            (d, len.abs_diff(needle.len())) < (old, old_len.abs_diff(needle.len()))
                        })
                    {
                        best = Some((d, len));
                    }
                }
                if let Some((d, len)) = best
                    && let Some(span) = normalized.source_span(&index, start, start + len)
                    && previous != Some((span.start.byte, span.end.byte))
                {
                    previous = Some((span.start.byte, span.end.byte));
                    matches.push(QuoteMatch {
                        text: source[span.start.byte..span.end.byte].into(),
                        span,
                        distance: d,
                    });
                    if matches.len() >= limit * 2 {
                        matches.sort_by_key(|m| (m.distance, m.span.start.byte, m.span.end.byte));
                        matches.truncate(limit);
                    }
                }
            }
            matches.sort_by_key(|m| (m.distance, m.span.start.byte, m.span.end.byte));
            matches.truncate(limit);
        }
    }
    Ok(matches)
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
    fn verifies_across_boundaries_and_normalizes() {
        let source = "🦉 The publick\n\nrecord survives. Café.";
        let exact = find_quotes(source, "publick\n\nrecord", MatchMode::Exact, 0, 5).unwrap();
        assert_eq!(exact[0].text, "publick\n\nrecord");
        let fuzzy = find_quotes(source, "PUBLIC record", MatchMode::Approximate, 1, 5).unwrap();
        assert!(
            fuzzy
                .iter()
                .any(|m| m.text == "publick\n\nrecord" && m.distance == 1)
        );
        assert!(find_quotes(source, "", MatchMode::Exact, 0, 1).is_err());
    }
}
