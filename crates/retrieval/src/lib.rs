//! Explicit query parsing and ranked retrieval over a Folio Tantivy index.
use folio_indexer::Fields;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, error::Error, ops::Bound};
use tantivy::{
    Index, IndexReader, TantivyDocument,
    collector::{Count, DocSetCollector, TopDocs},
    query::{
        AllQuery, BooleanQuery, BoostQuery, FuzzyTermQuery, Occur, PhraseQuery, Query, RangeQuery,
        RegexPhraseQuery, RegexQuery, TermQuery,
    },
    schema::{Field, IndexRecordOption, Term, Value},
    tokenizer::TokenStream,
};
pub type Result<T> = std::result::Result<T, Box<dyn Error>>;
type Q = Box<dyn Query>;

#[derive(Debug, Clone, Deserialize)]
pub struct SearchRequest {
    pub query: String,
    #[serde(default)]
    pub exact: bool,
    #[serde(default)]
    pub splits: Vec<String>,
    pub year_from: Option<i64>,
    pub year_to: Option<i64>,
    pub language: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
    #[serde(default)]
    pub variants: HashMap<String, Vec<String>>,
    #[serde(default)]
    pub explain: bool,
}
fn default_limit() -> usize {
    60
}

#[derive(Debug, Clone, Serialize)]
pub struct Hit {
    pub id: String,
    pub book_id: String,
    pub title: String,
    pub publication_date: Option<i64>,
    pub split: String,
    pub passage: String,
    pub start: u64,
    pub end: u64,
    pub score: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bm25_score: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_terms: Option<Vec<String>>,
}
#[derive(Debug, Serialize)]
pub struct SearchResponse {
    pub results: Vec<Hit>,
    pub total: usize,
}

#[derive(Debug, Clone, PartialEq)]
enum Lex {
    Word(String),
    Phrase(String, u32),
    Left,
    Right,
    And,
    Or,
    Not,
}

fn lex(input: &str) -> Result<Vec<Lex>> {
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    let mut out = Vec::new();
    while i < chars.len() {
        match chars[i] {
            c if c.is_whitespace() => i += 1,
            '(' => {
                out.push(Lex::Left);
                i += 1;
            }
            ')' => {
                out.push(Lex::Right);
                i += 1;
            }
            '"' => {
                i += 1;
                let mut value = String::new();
                while i < chars.len() && chars[i] != '"' {
                    if chars[i] == '\\' {
                        i += 1;
                        if i == chars.len() {
                            return Err("Incomplete escape.".into());
                        }
                    }
                    value.push(chars[i]);
                    i += 1;
                }
                if i == chars.len() {
                    return Err("Unclosed quotation.".into());
                }
                i += 1;
                let mut slop = 0;
                if i < chars.len() && chars[i] == '~' {
                    i += 1;
                    let start = i;
                    while i < chars.len() && chars[i].is_ascii_digit() {
                        i += 1;
                    }
                    slop = chars[start..i].iter().collect::<String>().parse()?;
                    if slop > 8 {
                        return Err("Phrase proximity must be 0–8.".into());
                    }
                }
                out.push(Lex::Phrase(value, slop));
            }
            _ => {
                let start = i;
                while i < chars.len()
                    && !chars[i].is_whitespace()
                    && !matches!(chars[i], '(' | ')' | '"')
                {
                    if chars[i] == '[' {
                        i += 1;
                        while i < chars.len() && chars[i] != ']' {
                            i += 1;
                        }
                        if i == chars.len() {
                            return Err("Unclosed date range.".into());
                        }
                    }
                    i += 1;
                }
                let word: String = chars[start..i].iter().collect();
                out.push(match word.as_str() {
                    "AND" => Lex::And,
                    "OR" => Lex::Or,
                    "NOT" => Lex::Not,
                    _ => Lex::Word(word),
                });
            }
        }
    }
    if out.len() > 64 {
        return Err("Query has too many clauses.".into());
    }
    Ok(out)
}

struct Parser<'a> {
    tokens: Vec<Lex>,
    pos: usize,
    index: &'a Index,
    fields: &'a Fields,
    variants: &'a HashMap<String, Vec<String>>,
    patterns: Vec<MatchPattern>,
    negative: bool,
}

struct MatchPattern {
    field: Field,
    term: String,
    prefix: bool,
    fuzzy: Option<u8>,
}
impl Parser<'_> {
    fn peek(&self) -> Option<&Lex> {
        self.tokens.get(self.pos)
    }
    fn take(&mut self) -> Option<Lex> {
        let value = self.peek()?.clone();
        self.pos += 1;
        Some(value)
    }
    fn parse(&mut self) -> Result<Q> {
        let q = self.or(0)?;
        if self.peek().is_some() {
            return Err("Unexpected query token.".into());
        }
        Ok(q)
    }
    fn or(&mut self, depth: usize) -> Result<Q> {
        let mut qs = vec![(Occur::Should, self.and(depth)?)];
        while self.peek() == Some(&Lex::Or) {
            self.take();
            qs.push((Occur::Should, self.and(depth)?));
        }
        Ok(if qs.len() == 1 {
            qs.pop().unwrap().1
        } else {
            Box::new(BooleanQuery::new(qs))
        })
    }
    fn and(&mut self, depth: usize) -> Result<Q> {
        let mut qs = vec![(Occur::Must, self.unary(depth)?)];
        loop {
            match self.peek() {
                Some(Lex::And) => {
                    self.take();
                }
                None | Some(Lex::Or | Lex::Right) => break,
                _ => {}
            }
            qs.push((Occur::Must, self.unary(depth)?));
        }
        Ok(if qs.len() == 1 {
            qs.pop().unwrap().1
        } else {
            Box::new(BooleanQuery::new(qs))
        })
    }
    fn unary(&mut self, depth: usize) -> Result<Q> {
        if depth > 12 {
            return Err("Query nesting is too deep.".into());
        }
        match self.take().ok_or("Missing query clause.")? {
            Lex::Not => {
                self.negative = !self.negative;
                let child = self.unary(depth + 1);
                self.negative = !self.negative;
                Ok(Box::new(BooleanQuery::new(vec![
                    (Occur::Must, Box::new(AllQuery)),
                    (Occur::MustNot, child?),
                ])))
            }
            Lex::Left => {
                let q = self.or(depth + 1)?;
                if self.take() != Some(Lex::Right) {
                    return Err("Unclosed group.".into());
                }
                Ok(q)
            }
            Lex::Word(word) => {
                let (field, value) = match word.split_once(':') {
                    Some((f, v)) => (Some(f.to_owned()), v.to_owned()),
                    None => (None, word),
                };
                if value.is_empty() && field.is_some() {
                    match self.take() {
                        Some(Lex::Phrase(v, slop)) => self.atom(field.as_deref(), &v, Some(slop)),
                        _ => Err("Expected a quoted field value.".into()),
                    }
                } else {
                    self.atom(field.as_deref(), &value, None)
                }
            }
            Lex::Phrase(value, slop) => self.atom(None, &value, Some(slop)),
            _ => Err("Unexpected query token.".into()),
        }
    }
    fn atom(&mut self, name: Option<&str>, value: &str, phrase: Option<u32>) -> Result<Q> {
        let f = self.fields;
        if name == Some("year") {
            if phrase.is_some() {
                return Err("Year must be numeric.".into());
            }
            if let Some(range) = value.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
                let (a, b) = range.split_once(" TO ").ok_or("Use year:[FROM TO TO].")?;
                let low: i64 = a.parse()?;
                let high: i64 = b.parse()?;
                return year_range(f.year, Some(low), Some(high));
            }
            let year: i64 = value.parse()?;
            return Ok(Box::new(TermQuery::new(
                Term::from_field_i64(f.year, year),
                IndexRecordOption::Basic,
            )));
        }
        let fields: Vec<(Field, f32)> = match name {
            None => vec![
                (f.text, 1.0),
                (f.normalized_text, 0.5),
                (f.title, 2.0),
                (f.authors, 1.5),
                (f.subjects, 1.5),
                (f.chapter_titles, 1.5),
            ],
            Some(n) => vec![(
                match n {
                    "text" => f.text,
                    "normalized_text" => f.normalized_text,
                    "title" => f.title,
                    "authors" => f.authors,
                    "subjects" => f.subjects,
                    "chapter_titles" => f.chapter_titles,
                    "book_id" => f.book_id,
                    "split" => f.split,
                    "language" => f.language,
                    _ => return Err(format!("Unknown field: {n}").into()),
                },
                1.0,
            )],
        };
        let (value, prefix, fuzzy) = if phrase.is_none() && value.ends_with('*') {
            (&value[..value.len() - 1], true, None)
        } else if phrase.is_none() && value.contains('~') {
            let (word, distance) = value.rsplit_once('~').unwrap();
            let distance: u8 = distance.parse()?;
            if !(1..=2).contains(&distance) {
                return Err("Fuzzy distance must be 1–2.".into());
            }
            (word, false, Some(distance))
        } else {
            (value, false, None)
        };
        if value.is_empty() || value.contains('*') || value.contains('~') {
            return Err("Invalid query term.".into());
        }
        let mut queries = Vec::new();
        for (field, boost) in fields {
            let mut tokenizer = self.index.tokenizer_for_field(field)?;
            let mut stream = tokenizer.token_stream(value);
            let mut terms = Vec::new();
            while stream.advance() {
                let token = stream.token();
                terms.push((token.position, Term::from_field_text(field, &token.text)));
            }
            drop(stream);
            if terms.is_empty() {
                continue;
            }
            if !prefix && fuzzy.is_none() {
                let mut expanded = Vec::new();
                for (position, term) in terms {
                    let token = std::str::from_utf8(term.serialized_value_bytes())?;
                    let alternatives = self.variants.get(token);
                    expanded.push((position, term.clone()));
                    if let Some(alternatives) = alternatives {
                        for alternative in alternatives {
                            let mut stream = tokenizer.token_stream(alternative);
                            while stream.advance() {
                                expanded.push((
                                    position,
                                    Term::from_field_text(field, &stream.token().text),
                                ));
                            }
                        }
                    }
                }
                terms = expanded;
            }
            if !self.negative {
                for (_, term) in &terms {
                    self.patterns.push(MatchPattern {
                        field,
                        term: std::str::from_utf8(term.serialized_value_bytes())?.to_owned(),
                        prefix,
                        fuzzy,
                    });
                }
            }
            let q: Q = if prefix || fuzzy.is_some() {
                if terms.len() != 1 {
                    return Err("Prefix and fuzzy queries require one token.".into());
                }
                let term = terms.remove(0).1;
                if prefix {
                    let text = std::str::from_utf8(term.serialized_value_bytes())?;
                    if text.chars().count() < 2 {
                        return Err("Prefix requires at least two characters.".into());
                    }
                    Box::new(RegexQuery::from_pattern(
                        &format!("{}.*", regex::escape(text)),
                        field,
                    )?)
                } else {
                    Box::new(FuzzyTermQuery::new(term, fuzzy.unwrap(), true))
                }
            } else if phrase.is_some() && terms.first().map(|t| t.0) != terms.last().map(|t| t.0) {
                let unique_positions = terms
                    .iter()
                    .map(|t| t.0)
                    .collect::<std::collections::BTreeSet<_>>();
                if unique_positions.len() == terms.len() {
                    Box::new(PhraseQuery::new_with_offset_and_slop(
                        terms,
                        phrase.unwrap(),
                    ))
                } else {
                    let mut positions: Vec<(usize, Vec<String>)> = Vec::new();
                    for (position, term) in terms {
                        let token =
                            regex::escape(std::str::from_utf8(term.serialized_value_bytes())?);
                        if let Some((last, group)) = positions.last_mut()
                            && *last == position
                        {
                            group.push(token);
                        } else {
                            positions.push((position, vec![token]));
                        }
                    }
                    let patterns = positions
                        .into_iter()
                        .map(|(position, group)| {
                            (
                                position,
                                if group.len() == 1 {
                                    group[0].clone()
                                } else {
                                    format!("({})", group.join("|"))
                                },
                            )
                        })
                        .collect();
                    Box::new(RegexPhraseQuery::new_with_offset_and_slop(
                        field,
                        patterns,
                        phrase.unwrap(),
                    ))
                }
            } else {
                let mut positions: Vec<(usize, Vec<Term>)> = Vec::new();
                for (position, term) in terms {
                    if let Some((last, group)) = positions.last_mut()
                        && *last == position
                    {
                        group.push(term);
                    } else {
                        positions.push((position, vec![term]));
                    }
                }
                let mut qs: Vec<_> = positions
                    .into_iter()
                    .map(|(_, group)| {
                        let mut alternatives: Vec<_> = group
                            .into_iter()
                            .map(|term| {
                                (
                                    Occur::Should,
                                    Box::new(TermQuery::new(
                                        term,
                                        IndexRecordOption::WithFreqsAndPositions,
                                    )) as Q,
                                )
                            })
                            .collect();
                        let query = if alternatives.len() == 1 {
                            alternatives.pop().unwrap().1
                        } else {
                            Box::new(BooleanQuery::new(alternatives)) as Q
                        };
                        (Occur::Must, query)
                    })
                    .collect();
                if qs.len() == 1 {
                    qs.pop().unwrap().1
                } else {
                    Box::new(BooleanQuery::new(qs))
                }
            };
            queries.push((Occur::Should, Box::new(BoostQuery::new(q, boost)) as Q));
        }
        if queries.is_empty() {
            return Err("Query has no searchable tokens.".into());
        }
        Ok(if queries.len() == 1 {
            queries.pop().unwrap().1
        } else {
            Box::new(BooleanQuery::new(queries))
        })
    }
}

fn year_range(field: Field, low: Option<i64>, high: Option<i64>) -> Result<Q> {
    if low.zip(high).is_some_and(|(a, b)| a > b) {
        return Err("Invalid year range.".into());
    }
    let bound = |v: Option<i64>| {
        v.map_or(Bound::Unbounded, |n| {
            Bound::Included(Term::from_field_i64(field, n))
        })
    };
    Ok(Box::new(RangeQuery::new(bound(low), bound(high))))
}

// Match the same bounded edit distance used for fuzzy terms, including transpositions.
fn close_term(a: &str, b: &str, limit: u8) -> bool {
    let a: Vec<_> = a.chars().collect();
    let b: Vec<_> = b.chars().collect();
    if a.len().abs_diff(b.len()) > usize::from(limit) {
        return false;
    }
    let mut rows = vec![vec![0usize; b.len() + 1]; a.len() + 1];
    for (i, row) in rows.iter_mut().enumerate() {
        row[0] = i;
    }
    for (j, value) in rows[0].iter_mut().enumerate() {
        *value = j;
    }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            rows[i][j] = (rows[i - 1][j] + 1)
                .min(rows[i][j - 1] + 1)
                .min(rows[i - 1][j - 1] + usize::from(a[i - 1] != b[j - 1]));
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                rows[i][j] = rows[i][j].min(rows[i - 2][j - 2] + 1);
            }
        }
    }
    rows[a.len()][b.len()] <= usize::from(limit)
}

pub struct Searcher {
    index: Index,
    reader: IndexReader,
    fields: Fields,
}
impl Searcher {
    pub fn new(index: Index) -> Result<Self> {
        let fields = Fields::from_schema(&index.schema())?;
        let reader = index.reader()?;
        Ok(Self {
            index,
            reader,
            fields,
        })
    }
    pub fn search(&self, request: &SearchRequest) -> Result<SearchResponse> {
        if request.query.trim().is_empty()
            || request.query.chars().count() > 300
            || !(1..=100).contains(&request.limit)
            || request.offset > 10_000
            || request
                .splits
                .iter()
                .any(|s| !matches!(s.as_str(), "train" | "validation" | "test"))
        {
            return Err("Invalid search query, filters or pagination.".into());
        }
        let valid_word = |word: &str| {
            (2..=64).contains(&word.chars().count())
                && word.chars().all(|c| {
                    c.is_alphanumeric() || unicode_normalization::char::is_combining_mark(c)
                })
        };
        if request.variants.len() > 12
            || request.variants.iter().any(|(key, values)| {
                !valid_word(key) || values.len() > 4 || values.iter().any(|v| !valid_word(v))
            })
            || (request.exact && !request.variants.is_empty())
        {
            return Err("Invalid spelling variants.".into());
        }
        let f = &self.fields;
        let tokens = if request.exact {
            Vec::new()
        } else {
            lex(&request.query)?
        };
        let mut parser = Parser {
            tokens,
            pos: 0,
            index: &self.index,
            fields: f,
            variants: &request.variants,
            patterns: Vec::new(),
            negative: false,
        };
        let mut clauses = vec![(
            Occur::Must,
            if request.exact {
                Box::new(AllQuery) as Q
            } else {
                parser.parse()?
            },
        )];
        if !request.splits.is_empty() {
            let splits = request
                .splits
                .iter()
                .map(|s| {
                    (
                        Occur::Should,
                        Box::new(TermQuery::new(
                            Term::from_field_text(f.split, s),
                            IndexRecordOption::Basic,
                        )) as Q,
                    )
                })
                .collect();
            clauses.push((Occur::Must, Box::new(BooleanQuery::new(splits))));
        }
        if request.year_from.is_some() || request.year_to.is_some() {
            clauses.push((
                Occur::Must,
                year_range(f.year, request.year_from, request.year_to)?,
            ));
        }
        if let Some(language) = &request.language {
            clauses.push((
                Occur::Must,
                Box::new(TermQuery::new(
                    Term::from_field_text(f.language, language),
                    IndexRecordOption::Basic,
                )),
            ));
        }
        let query = BooleanQuery::new(clauses);
        let searcher = self.reader.searcher();
        let to_hit = |doc: TantivyDocument, score: f32| {
            let string = |field| {
                doc.get_first(field)
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_owned()
            };
            let number = |field| {
                doc.get_first(field)
                    .and_then(|v| v.as_u64())
                    .unwrap_or_default()
            };
            let matched_terms = request.explain.then(|| {
                if request.exact {
                    return vec![request.query.clone()];
                }
                let mut matches = std::collections::BTreeSet::new();
                for pattern in &parser.patterns {
                    let mut tokenizer = self.index.tokenizer_for_field(pattern.field).unwrap();
                    let normalized;
                    let values: Vec<&str> = if pattern.field == f.normalized_text {
                        normalized = folio_segmentation::normalize(
                            doc.get_first(f.text)
                                .and_then(|v| v.as_str())
                                .unwrap_or_default(),
                            Default::default(),
                        )
                        .text;
                        vec![normalized.as_str()]
                    } else {
                        doc.get_all(pattern.field)
                            .filter_map(|v| v.as_str())
                            .collect()
                    };
                    for value in values {
                        let mut stream = tokenizer.token_stream(value);
                        while stream.advance() {
                            let term = &stream.token().text;
                            let found = if pattern.prefix {
                                term.starts_with(&pattern.term)
                            } else if let Some(distance) = pattern.fuzzy {
                                close_term(term, &pattern.term, distance)
                            } else {
                                term == &pattern.term
                            };
                            if found {
                                matches.insert(term.clone());
                            }
                        }
                    }
                }
                matches.into_iter().collect()
            });
            Hit {
                id: string(f.id),
                book_id: string(f.book_id),
                title: string(f.title),
                publication_date: doc.get_first(f.year).and_then(|v| v.as_i64()),
                split: string(f.split),
                passage: string(f.text),
                start: number(f.start),
                end: number(f.end),
                score,
                bm25_score: (request.explain && !request.exact).then_some(score),
                matched_terms,
            }
        };
        if request.exact {
            let addresses = searcher.search(&query, &DocSetCollector)?;
            let needle = request.query.to_lowercase();
            let mut hits = Vec::new();
            let mut total = 0;
            let keep = request.offset + request.limit;
            for address in addresses {
                let hit = to_hit(searcher.doc(address)?, 1.0);
                if hit.passage.to_lowercase().contains(&needle) {
                    total += 1;
                    hits.push(hit);
                    if hits.len() >= keep * 2 {
                        hits.sort_by(|a, b| a.id.cmp(&b.id));
                        hits.truncate(keep);
                    }
                }
            }
            hits.sort_by(|a, b| a.id.cmp(&b.id));
            return Ok(SearchResponse {
                results: hits
                    .into_iter()
                    .skip(request.offset)
                    .take(request.limit)
                    .collect(),
                total,
            });
        }
        let total = searcher.search(&query, &Count)?;
        let top = searcher.search(
            &query,
            &TopDocs::with_limit(request.limit)
                .and_offset(request.offset)
                .order_by_score(),
        )?;
        let mut results = Vec::with_capacity(top.len());
        for (score, address) in top {
            results.push(to_hit(searcher.doc(address)?, score));
        }
        Ok(SearchResponse { results, total })
    }
}
