# Architecture

Folio Index is a local-first research application. The web interface, public API, lexical search service, corpus files, and optional embedding service are separate processes with explicit data contracts.

```mermaid
flowchart LR
  GCS[PG-19 object store] --> Prep[Python corpus importer]
  Prep --> Raw[Raw UTF-8 books and manifest]
  Prep --> Corpus[Corpus metadata JSON]
  Prep --> SQLite[Passage SQLite catalog]
  Metadata[Optional metadata SQLite] --> Export[Metadata export]
  Corpus --> Export
  Export --> Indexer[Rust Tantivy indexer]
  Raw --> Indexer
  Indexer --> Tantivy[Tantivy index and catalog]
  Browser[Browser] --> Web[Next.js web app]
  Web --> API[Go public API]
  API --> TantivySvc[Rust search service]
  TantivySvc --> Tantivy
  API --> Raw
  API --> SQLite
  API --> Metadata
  API -. optional semantic provider .-> Embeddings[Embedding and reranking service]
```

## Components

- `scripts/prepare_corpus.py` downloads PG-19 sources and metadata, verifies object generations and checksums, and writes the manifest, corpus description, status file, and passage SQLite database.
- `crates/segmentation` provides Unicode-aware source offsets, normalization maps, structural spans, and passage utilities. `crates/indexer` builds a generation-specific Tantivy index and catalog from the manifest and original files.
- `services/search` exposes internal lexical search and source quotation verification over the Tantivy index.
- `services/api` exposes the public versioned HTTP API. It validates requests, checks source identity, reads original text, and combines configured retrieval providers.
- `apps/web` is the Next.js interface. Its `/api/*` route forwards requests to the Go API; the browser does not call the Rust search service directly.
- `services/embeddings` encodes text and optionally reranks results. It does not provide a vector database or a complete semantic-search provider.

## Data and generation boundaries

Downloaded books live below `data/raw/pg19/`; manifests and generated indexes live below `data/`. These files are ignored by Git. The manifest pins each source object's generation, size, and SHA-256. Corpus and index generations are checked when services start and when providers return search results. A mismatch prevents results from being presented as belonging to the active corpus.

The SQLite passage catalog supports source lookup and citations. The Tantivy index serves lexical ranking. The indexer receives a temporary corpus JSON export; when a completed Gutenberg snapshot matches the active generation, the export includes its authors, subjects, and languages. See [corpus ingestion](ingestion.md), [search](search-engine.md), [API](api.md), and [metadata](metadata.md).

## Local development

`make dev` prepares the lexical index, starts the Rust and Go services on loopback interfaces, waits for their health endpoints, and starts Next.js. `scripts/dev.sh` stops the services it started when the development server exits. The service addresses and data paths are described in [deployment](deployment.md).
