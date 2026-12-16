# Folio Index

**Search the written past.** Folio Index is a research interface for exploring complete historical books in Google DeepMind's PG-19 collection. Search passages, narrow results by publication period and dataset split, open the source at a reproducible text offset, and copy a citation back to the corpus record.

![Folio Index search workspace showing BM25 passage results for "electric light"](docs/screenshots/overview.png)

## Key features

- **Full-text lexical & exact-phrase search:** Queries a local Tantivy index with BM25 ranking and supports case-insensitive literal matching. See [search instructions](docs/search-engine.md).
- **Period & split filtering:** Narrow results by publication period (`Before 1700`, `1700–1799`, `1800–1850`, `1851–1918`) and PG-19 dataset split (`train`, `validation`, `test`).
- **Passages & Books views:** Inspect individual matching passages or deduplicate results by book, with sorting by relevance or publication date.
- **Reproducible Source Reader:** Open any result at its exact Unicode character offset (`/reader/[id]`), adjust reading text size, and copy a formatted source citation.
- **Versioned citations:** Inspect verified passage references and export plain text, Markdown, BibTeX, RIS, CSL-JSON, APA, MLA or Chicago citations. See [citation instructions](docs/citations.md).
- **Corpus analytics:** Build Parquet coverage and quality artifacts, DuckDB queries, and downloadable reports. See [analytics instructions](docs/analytics.md).
- **Catalog metadata:** Enrich the corpus with a normalized Gutenberg metadata store and traceable dates. See [metadata instructions](docs/metadata.md).
- **Rust ingestion:** Normalize and segment complete source books with reproducible offsets. See [ingestion instructions](docs/rust-ingestion.md).
- **Light & dark themes:** Switch between paper-light and dark reading-room themes.
- **Corpus integrity & evaluation tooling:** Verify every indexed passage offset against its raw book file (`scripts/verify_citations.py`) and compute IR ranking metrics from supplied qrels (`scripts/evaluate.py`).

## Interface gallery

| Source Reader | Dark Theme |
| --- | --- |
| ![Folio Index Source Reader displaying Norfolk Annals at character offset 1,478,102](docs/screenshots/reader.png) | ![Folio Index search results in dark theme](docs/screenshots/dark-mode.png) |
| *Source Reader positioned at a cited Unicode character offset with text-size and citation controls.* | *Dark reading-room theme with exact-phrase and split filters.* |

## Working development corpus

The development profile contains 102 PG-19 books: 100 deterministically sampled training books, one validation book, and one test book. Full book files are checked against object size and MD5, and recorded with SHA-256 checksums. The sample contains 36,912 passages.

The development sample is distinct from PG-19's full published counts (28,602 train, 50 validation, 100 test). Semantic and hybrid retrieval are not available. No search benchmark or relevance judgments are included.

## Quick start

Requirements: Node.js, pnpm, Python 3.11 or later, Rust 1.90 or later, Go 1.26 or later, and internet access for corpus acquisition.

```bash
make setup
make download PROFILE=dev COUNT=100
make dev
```

Open [http://localhost:3006](http://localhost:3006). The app defaults to port 3006; choose another available port with `make dev PORT=3000`. The first corpus acquisition downloads complete book files (about 75 MB for the development profile) and can resume interrupted downloads. Imported sources and generated indexes are excluded from Git.

## Corpus provenance

PG-19 contains books extracted from Project Gutenberg and published before 1919. The official repository reports 28,602 train, 50 validation, and 100 test books. Its documented preprocessing removes boilerplate license text and replaces some discriminatory terms with placeholders. This pipeline does not reverse those changes. The metadata CSV is joined using verified PG-19 book IDs; unknown publication dates stay unknown. PG-19 is a language-modeling corpus, not a search relevance benchmark.

- [PG-19 repository and dataset notes](https://github.com/google-deepmind/pg19)
- [PG-19 source bucket](https://console.cloud.google.com/storage/browser/deepmind-gutenberg)
- [PG-19 paper](https://arxiv.org/abs/1911.05507)
- [Project Gutenberg offline catalogs](https://www.gutenberg.org/ebooks/offline_catalogs.html)

To acquire a larger research sample, run `make download PROFILE=research COUNT=3000`. To import every PG-19 split, run `make download PROFILE=full`; this downloads all 28,752 published source objects when available. The full profile ignores `COUNT`. Full-corpus storage, duration, and peak resource use have not been measured, so check available disk space before starting. The importer can resume interrupted downloads. See [corpus ingestion](docs/ingestion.md) for the files it creates and [performance notes](docs/performance.md) for measurement guidance.

## Commands

```bash
make setup
make download PROFILE=dev COUNT=100
make dev
make build
make lint
make typecheck
make verify-citations
make status
```

## Architecture and current limits

The Next.js application serves the interface and a local API. The Go API delegates lexical retrieval to the Rust search service. See [API instructions](docs/api.md). The importer verifies source files and records passage offsets. The reader loads source text on demand and positions by Unicode character offset. Citations refer to the PG-19 transcription and do not imply a printed page number.

```mermaid
flowchart LR
  PG19[PG-19 source bucket] --> Importer[Python corpus importer]
  Importer --> Sources[Raw books and manifest]
  Importer --> Corpus[Corpus metadata JSON]
  Importer --> PassageDB[Passage SQLite]
  Corpus --> Export[Metadata export]
  Catalog[Optional Gutenberg metadata] --> Export
  Export --> Indexer[Rust Tantivy indexer]
  Sources --> Indexer
  Indexer --> SearchIndex[Tantivy index]
  Browser --> Web[Next.js interface]
  Web --> API[Go public API]
  API --> Search[Rust search service]
  Search --> SearchIndex
  API --> Sources
  API --> PassageDB
  API -. optional .-> Embeddings[Embedding and reranking service]
```

See [the component and data flow guide](docs/architecture.md) for service boundaries and generation checks.

## Project guides

- [Architecture](docs/architecture.md) · [Ingestion](docs/ingestion.md) · [Text segmentation](docs/text-segmentation.md)
- [Search engine](docs/search-engine.md) · [Semantic retrieval](docs/semantic-retrieval.md) · [Hybrid ranking](docs/hybrid-ranking.md)
- [Citations](docs/citations.md) · [API](docs/api.md) · [Design system](docs/design-system.md)
- [Deployment](docs/deployment.md) · [Performance](docs/performance.md) · [Attributions](docs/attributions.md)
- [Dataset provenance](docs/dataset.md) · [Known limitations](docs/limitations.md)

The app provides a Next.js interface, a Rust lexical search service and local corpus analytics. Passage encoding and reranking are available through the [local embedding service](docs/semantic-retrieval.md). Semantic retrieval requires a configured provider. Saved passages are stored in browser local storage. See [known limitations](docs/limitations.md).

An evaluation CLI can score explicitly supplied qrels and retrieval runs with standard ranking metrics, but this repository has no reviewed judgments or benchmark results yet. See [evaluation instructions](docs/evaluation.md).

The importer downloads PG-19 metadata and books from their source repositories; those files are excluded from the source tree and retain their source terms. Book texts originate in Project Gutenberg and can have work-specific and jurisdiction-specific terms. PG-19 removes the original license boilerplate during preprocessing, so review [dataset provenance](docs/dataset.md) before redistributing content.

## Attribution & Third-party Licenses

Dependencies are resolved from their package registries during setup. Downloaded dataset files are excluded from the source tree and retain their source terms; see [dataset provenance](docs/dataset.md).
For software, fonts, and optional models, see [attributions and third-party materials](docs/attributions.md).

## License & Custom Work

[![Hire me](https://img.shields.io/badge/Open%20to%20work-work%40withrana.com-brightgreen)](mailto:work@withrana.com) [![LinkedIn](https://img.shields.io/badge/LinkedIn-workwithrana-0A66C2?style=flat&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/workwithrana)
[![Upwork](https://img.shields.io/badge/Upwork-Hire%20Me-14A800?style=flat&logo=upwork&logoColor=white)](https://www.upwork.com/freelancers/~01bbcf6edb91a8df5f)
[![Contra](https://img.shields.io/badge/Contra-Hire%20Me-000000?style=flat)](https://contra.com/ranajahanzaib/)

**License:** MIT, see [LICENSE](LICENSE). Free for personal, academic, and commercial use.

**Author:** Rana Jahanzaib

**Need this built for your stack?** Email me what you're working on: work@withrana.com
