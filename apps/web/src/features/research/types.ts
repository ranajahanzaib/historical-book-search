import type { BookRecord } from "../../lib/api";

export type DirectoryRecord = {
  id: string;
  name: string;
  scheme?: string;
  source_uri?: string;
  books?: number;
  shared?: number;
};
export type Period = { year: number; books: number; authors: number };
export type Atlas = {
  generation: string;
  profile: string;
  source: string;
  books: number;
  passages: number;
  characters: number;
  checksum_records: number;
  unknown_year: number;
  metadata_available: boolean;
  periods: Period[];
  subjects?: DirectoryRecord[];
  languages?: DirectoryRecord[];
  coverage?: { authors: number; subjects: number; unmatched: number };
};
export type Explore = {
  record: DirectoryRecord;
  books: BookRecord[];
  subjects: DirectoryRecord[];
  related: DirectoryRecord[];
  edges?: Array<{ source: string; target: string; books: number }>;
  snapshot_id: string;
};
export type Directory = {
  results: DirectoryRecord[];
  total: number;
  next_cursor?: string;
  snapshot_id: string;
};
export type Citation = {
  book: { book_id: string; title: string; publication_date: number | null };
  passage: { id: string; text: string; start: number; end: number };
  formats: Record<string, string>;
  permalink: string;
};
