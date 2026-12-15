CREATE TABLE IF NOT EXISTS dataset_snapshots (
  id TEXT PRIMARY KEY, corpus_generation TEXT NOT NULL, catalog_sha256 TEXT NOT NULL,
  schema_version INTEGER NOT NULL, ingested_at TEXT NOT NULL, date_metadata_sha256 TEXT
);
CREATE TABLE IF NOT EXISTS ingestion_runs (
  id TEXT PRIMARY KEY REFERENCES dataset_snapshots(id), status TEXT NOT NULL,
  started_at TEXT NOT NULL, completed_at TEXT NOT NULL, books INTEGER NOT NULL, unmatched INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY, pg19_title TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS book_metadata (
  snapshot_id TEXT NOT NULL REFERENCES dataset_snapshots(id), book_id TEXT NOT NULL REFERENCES books(id),
  split TEXT NOT NULL, pg19_title TEXT NOT NULL, catalog_title TEXT, catalog_match INTEGER NOT NULL CHECK(catalog_match IN (0,1)),
  PRIMARY KEY(snapshot_id, book_id)
);
CREATE TABLE IF NOT EXISTS book_dates (
  snapshot_id TEXT NOT NULL, book_id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL,
  precision TEXT NOT NULL, provenance TEXT NOT NULL,
  PRIMARY KEY(snapshot_id, book_id, kind, value, provenance),
  FOREIGN KEY(snapshot_id, book_id) REFERENCES book_metadata(snapshot_id, book_id)
);
CREATE TABLE IF NOT EXISTS authors (
  id TEXT PRIMARY KEY, source_uri TEXT, name TEXT
);
CREATE TABLE IF NOT EXISTS author_aliases (
  author_id TEXT NOT NULL REFERENCES authors(id), alias TEXT NOT NULL, PRIMARY KEY(author_id, alias)
);
CREATE TABLE IF NOT EXISTS book_agents (
  snapshot_id TEXT NOT NULL, book_id TEXT NOT NULL, author_id TEXT NOT NULL REFERENCES authors(id),
  role TEXT NOT NULL, name_as_recorded TEXT,
  PRIMARY KEY(snapshot_id, book_id, author_id, role),
  FOREIGN KEY(snapshot_id, book_id) REFERENCES book_metadata(snapshot_id, book_id)
);
CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY, scheme TEXT NOT NULL, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS book_subjects (
  snapshot_id TEXT NOT NULL, book_id TEXT NOT NULL, subject_id TEXT NOT NULL REFERENCES subjects(id),
  PRIMARY KEY(snapshot_id, book_id, subject_id),
  FOREIGN KEY(snapshot_id, book_id) REFERENCES book_metadata(snapshot_id, book_id)
);
CREATE TABLE IF NOT EXISTS book_values (
  snapshot_id TEXT NOT NULL, book_id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY(snapshot_id, book_id, kind, value),
  FOREIGN KEY(snapshot_id, book_id) REFERENCES book_metadata(snapshot_id, book_id)
);
CREATE TABLE IF NOT EXISTS source_records (
  snapshot_id TEXT NOT NULL, book_id TEXT NOT NULL, kind TEXT NOT NULL, url TEXT,
  sha256 TEXT NOT NULL, metadata_json TEXT NOT NULL,
  PRIMARY KEY(snapshot_id, book_id, kind),
  FOREIGN KEY(snapshot_id, book_id) REFERENCES book_metadata(snapshot_id, book_id)
);
CREATE TABLE IF NOT EXISTS index_generations (
  id TEXT PRIMARY KEY, segmentation_version TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chapters (
  generation TEXT NOT NULL REFERENCES index_generations(id), book_id TEXT NOT NULL REFERENCES books(id),
  ordinal INTEGER NOT NULL, kind TEXT NOT NULL, heading TEXT, start_char INTEGER NOT NULL, end_char INTEGER NOT NULL,
  PRIMARY KEY(generation, book_id, ordinal)
);
CREATE TABLE IF NOT EXISTS paragraphs (
  generation TEXT NOT NULL, book_id TEXT NOT NULL, ordinal INTEGER NOT NULL, chapter_ordinal INTEGER NOT NULL,
  start_char INTEGER NOT NULL, end_char INTEGER NOT NULL,
  PRIMARY KEY(generation, book_id, ordinal),
  FOREIGN KEY(generation, book_id, chapter_ordinal) REFERENCES chapters(generation, book_id, ordinal)
);
CREATE TABLE IF NOT EXISTS passages (
  generation TEXT NOT NULL, id TEXT NOT NULL, book_id TEXT NOT NULL, chapter_ordinal INTEGER NOT NULL,
  start_char INTEGER NOT NULL, end_char INTEGER NOT NULL, text TEXT NOT NULL,
  PRIMARY KEY(generation, id),
  FOREIGN KEY(generation, book_id, chapter_ordinal) REFERENCES chapters(generation, book_id, ordinal)
);
CREATE TABLE IF NOT EXISTS passage_paragraphs (
  generation TEXT NOT NULL, passage_id TEXT NOT NULL, book_id TEXT NOT NULL, paragraph_ordinal INTEGER NOT NULL,
  PRIMARY KEY(generation, passage_id, paragraph_ordinal),
  FOREIGN KEY(generation, passage_id) REFERENCES passages(generation, id),
  FOREIGN KEY(generation, book_id, paragraph_ordinal) REFERENCES paragraphs(generation, book_id, ordinal)
);
CREATE TABLE IF NOT EXISTS evaluation_runs (
  id TEXT PRIMARY KEY, generation TEXT NOT NULL REFERENCES index_generations(id),
  query_set_version TEXT NOT NULL, judgment_version TEXT NOT NULL, configuration_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS evaluation_queries (
  run_id TEXT NOT NULL REFERENCES evaluation_runs(id), query_id TEXT NOT NULL, query_text TEXT NOT NULL,
  PRIMARY KEY(run_id, query_id)
);
CREATE TABLE IF NOT EXISTS evaluation_judgments (
  run_id TEXT NOT NULL, query_id TEXT NOT NULL, passage_id TEXT NOT NULL, relevance REAL NOT NULL,
  PRIMARY KEY(run_id, query_id, passage_id),
  FOREIGN KEY(run_id, query_id) REFERENCES evaluation_queries(run_id, query_id)
);
CREATE TABLE IF NOT EXISTS evaluation_results (
  run_id TEXT NOT NULL, query_id TEXT NOT NULL, rank INTEGER NOT NULL, passage_id TEXT NOT NULL, score REAL,
  PRIMARY KEY(run_id, query_id, rank),
  FOREIGN KEY(run_id, query_id) REFERENCES evaluation_queries(run_id, query_id)
);
CREATE TABLE IF NOT EXISTS evaluation_metrics (
  run_id TEXT NOT NULL REFERENCES evaluation_runs(id), query_id TEXT NOT NULL, metric TEXT NOT NULL,
  value REAL NOT NULL, PRIMARY KEY(run_id, query_id, metric)
);
CREATE INDEX IF NOT EXISTS book_agents_author ON book_agents(author_id, role);
CREATE INDEX IF NOT EXISTS book_subjects_subject ON book_subjects(subject_id);
CREATE INDEX IF NOT EXISTS passages_book ON passages(generation, book_id, start_char);
CREATE INDEX IF NOT EXISTS paragraphs_location ON paragraphs(generation, book_id, start_char);
