# Performance and capacity

No full-corpus throughput, latency, or storage benchmark is currently published. Development-profile counts are not performance measurements, and timings from different machines or corpus generations are not directly comparable.

## Factors that affect work

- Corpus profile and book count determine source reading, indexing, and storage volume.
- Tantivy indexing processes one book at a time and uses a 50 MB writer buffer. A complete generation creates a separate index directory.
- Lexical queries use the on-disk Tantivy index. Exact literal searches scan matching stored passages and can be slower than normal indexed queries.
- Hybrid search requests up to 500 candidates from each provider in batches of up to 100, then fuses and optionally reranks them.
- The embedding service defaults to batch size 32 and limits a batch to 512 encoded inputs; model inference depends on model revision, sequence length, and selected CPU/CUDA/MPS device.
- The Go API sets an eight-second provider client timeout and a ten-second request deadline. The web search request times out after 15 seconds.

The search API returns `elapsed_ms` for individual searches. This value does not include a complete corpus build, browser rendering, or external request time.

## Reproducible local measurements

Record the commit, corpus generation/profile, selected book count, OS, CPU, memory, storage type, runtime versions, and whether model files were already cached. Use a separate fresh corpus generation for a cold build and the existing generation for a warm startup comparison.

```bash
/usr/bin/time -p make search-index
curl -sS -w '\nrequest_seconds=%{time_total}\n' \
  'http://localhost:3006/api/search?q=public+record&limit=20'
```

For more useful latency numbers, repeat the same query set and report count, median, p95, errors, and corpus generation. Avoid sharing raw times without machine details. Do not compare ranking quality using latency; use versioned judgments and the [evaluation procedure](evaluation.md).

## Storage and memory

The downloader stores complete source books, a SQLite passage database, manifests, and one Tantivy index per active corpus/metadata snapshot. Metadata enrichment creates a separate SQLite database. Embedding generation can add a vector database and cached model files; both are optional. The full profile's disk and peak-memory requirements have not been measured. Check free space before acquisition and keep original source files available for reader and citation verification.
