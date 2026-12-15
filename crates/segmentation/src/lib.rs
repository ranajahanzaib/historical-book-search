//! Source-preserving text normalization and structural segmentation.
mod normalize;
mod offsets;
mod passages;
mod structure;

pub use normalize::{CharRange, NormalizationOptions, NormalizedText, normalize};
pub use offsets::{Position, SourceIndex, SourceSpan, Token, TokenRange};
pub use passages::{Passage, PassageConfig, PassageError, passages};
pub use structure::{Paragraph, Section, SectionKind, Sentence, Structure, segment};

pub const PROCESSING_VERSION: &str = "folio-segmentation-v1";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unicode_offsets_and_normalization_map() {
        let source = "🦉 Cafe\u{301} “PUBLICK” inter-\r\n  national.";
        let index = SourceIndex::new(source);
        let normalized = normalize(
            source,
            NormalizationOptions {
                dehyphenate: true,
                ..Default::default()
            },
        );
        assert_eq!(normalized.text, "🦉 café \"publick\" international.");
        assert_eq!(
            normalized.text.chars().count(),
            normalized.source_ranges.len()
        );
        let byte = normalized.text.find("international").unwrap();
        let start = normalized.text[..byte].chars().count();
        let end = start + "international".chars().count();
        let span = normalized.source_span(&index, start, end).unwrap();
        assert_eq!(index.slice(source, span), Some("inter-\r\n  national"));
        assert_eq!(index.position_at_byte(1), None);
        assert_eq!(index.end().utf16, source.encode_utf16().count());
    }

    #[test]
    fn hierarchy_and_passages_preserve_source() {
        let source = "  PART I\r\n\r\nCHAPTER I\r\n\r\nThe first sentence. Another sentence.\n\n\
                      SECTION 1\n\nWords follow here and continue for a while.\n\nCHAPTER II\n\nThe end.";
        let index = SourceIndex::new(source);
        let structure = segment(source, &index);
        assert_eq!(structure.sections.len(), 5);
        assert_eq!(structure.sections[2].parent, Some(1));
        assert_eq!(structure.sections[3].parent, Some(2));
        assert_eq!(structure.sections[4].parent, Some(1));
        assert_eq!(
            structure.sections[2].span.end,
            structure.sections[4].span.start
        );
        for paragraph in &structure.paragraphs {
            assert!(index.slice(source, paragraph.span).is_some());
        }
        let config = PassageConfig {
            min_tokens: 4,
            target_tokens: 6,
            max_tokens: 8,
            overlap_tokens: 2,
        };
        let result = passages(source, &index, &structure, config).unwrap();
        assert!(result.len() > 1);
        for passage in &result {
            assert_eq!(
                index.slice(source, passage.span),
                Some(passage.text.as_str())
            );
            assert!(passage.span.tokens.end - passage.span.tokens.start <= config.max_tokens);
        }
        for pair in result.windows(2) {
            assert_eq!(
                pair[0].span.tokens.end - pair[1].span.tokens.start,
                config.overlap_tokens
            );
        }
    }

    #[test]
    fn recognizes_front_matter_and_named_books() {
        let source = "PART I\n\nVOLUME 1\n\nThe First Book of Moses: Called Genesis\n\nPreface to the Reader\n\nA sentence. Another sentence.\n\nAPPENDIX A\n";
        let index = SourceIndex::new(source);
        let structure = segment(source, &index);
        let kinds: Vec<_> = structure.sections.iter().map(|s| s.kind).collect();
        assert_eq!(
            kinds,
            vec![
                SectionKind::Source,
                SectionKind::Part,
                SectionKind::Volume,
                SectionKind::Book,
                SectionKind::Preface,
                SectionKind::Appendix,
            ]
        );
        let appendix = segment(
            "APPENDIX A\n\nText.",
            &SourceIndex::new("APPENDIX A\n\nText."),
        );
        assert_eq!(appendix.sections[1].kind, SectionKind::Appendix);
        assert!(
            structure
                .sections
                .iter()
                .all(|s| (0.0..=1.0).contains(&s.confidence))
        );
    }

    #[test]
    fn invalid_and_empty_inputs() {
        let index = SourceIndex::new("");
        let structure = segment("", &index);
        assert!(
            passages("", &index, &structure, PassageConfig::default())
                .unwrap()
                .is_empty()
        );
        let invalid = PassageConfig {
            overlap_tokens: 150,
            ..Default::default()
        };
        assert!(passages("", &index, &structure, invalid).is_err());
        assert!(index.span_chars(1, 0).is_none());
    }

    #[test]
    fn normalization_options_preserve_original_distinctions() {
        let source = "  A—B\tC\nD  ";
        let normalized = normalize(
            source,
            NormalizationOptions {
                lowercase: false,
                punctuation: false,
                dehyphenate: false,
            },
        );
        assert_eq!(normalized.text, "A—B C D");
        assert_eq!(
            normalized.source_ranges.len(),
            normalized.text.chars().count()
        );
    }
}
