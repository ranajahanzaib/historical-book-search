export type Split = "train" | "validation" | "test";
export type SearchMode = "lexical" | "semantic" | "hybrid";
export type CorpusStatus = {
  profile: string;
  source: string;
  books: number;
  passages: number;
  generation: string;
};
export type SearchHit = {
  id: string;
  book_id: string;
  title: string;
  publication_date: number | null;
  split: Split;
  passage: string;
  start: number;
  end: number;
  score: number;
  bm25_score?: number;
  matched_terms?: string[];
  similarity?: number;
  lexical_rank?: number;
  semantic_rank?: number;
  fusion_score?: number;
  reranker_score?: number;
};
export type SearchResponse = {
  corpus: CorpusStatus;
  results: SearchHit[];
  total: number;
  elapsed_ms: number;
  warnings: string[];
  next_cursor?: string;
  candidate_limit?: number;
  applied_filters?: {
    splits: Split[];
    year_from: number | null;
    year_to: number | null;
    language: string;
    exact: boolean;
    mode: SearchMode;
    variants: Record<string, string[]> | null;
  };
};
export type ReaderResponse = {
  book: { book_id: string; title: string; publication_date: number | null; split: Split };
  text: string;
  offset: number;
  start: number;
  end: number;
  focus_start: number;
  focus_end: number;
  source_length: number;
};
export type CitationResponse = {
  book: ReaderResponse["book"];
  passage: { id: string; text: string; start: number; end: number; paragraph: number; reference: string };
  generation: string;
  segmentation_version: string;
  source_checksum: string;
  source_url: string;
  permalink: string;
  formats: Record<"text" | "markdown" | "bibtex" | "ris" | "csl-json" | "apa" | "mla" | "chicago", string>;
};
