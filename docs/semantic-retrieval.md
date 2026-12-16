# Local passage embeddings

The embedding service encodes queries and passages with Sentence Transformers. The pipeline stores normalized float32 passage vectors in a versioned SQLite database. The optional cross-encoder reranks candidate passages for the public API.

How provider results combine with lexical ranking is documented in [hybrid ranking](hybrid-ranking.md).

## Setup

Install uv and Python 3.12. From the repository root run

```bash
uv sync --locked --project services/embeddings --python 3.12
```

The default encoder is [E5 small v2](https://huggingface.co/intfloat/e5-small-v2), distributed under the MIT license. The default reranker is [MS Marco MiniLM L6 v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2), distributed under Apache 2.0. Both defaults use pinned model revisions. Model files are downloaded on first use and stored in the model cache.

Device selection defaults to CUDA, then Apple MPS, then CPU when available. Set `--device cpu|cuda|mps` to require a specific device. Unsupported explicit devices fail at startup. Use `--local-only` with a cached commit revision for offline operation.

## Build or resume vectors

Import the corpus and create its passage catalog first. Then run

```bash
uv run --locked --project services/embeddings python pipelines/embeddings/build.py \
  --source data/indexes/pg19-search.sqlite \
  --output data/indexes/folio-vectors.sqlite
```

The pipeline reads passages in identifier order, batches encoding, and commits each batch and its checkpoint together. Run the same command after an interruption to resume. Identical text reuses cached vectors for the same encoder configuration. A different generation, model revision, profile, sequence length or dimension creates a separate manifest. Only manifests marked `complete` are ready for use.

The `manifests` table records the corpus generation, segmentation version, model identity and resolved revision, encoding profile, maximum sequence length, dimension and progress. The `passages` table contains the manifest ID, passage ID, text hash and little-endian float32 vector. The `vector_cache` table is keyed by encoder configuration and text hash. Keep the database and its WAL files together while a build is running.

The default `e5` profile prefixes queries with `query: ` and passages with `passage: `. Use `--profile plain` for models that do not require those prefixes. Custom models accept `--model`, `--revision` and `--max-length`. A branch revision is resolved to a commit before loading. The same settings must be used when encoding queries.

## Run the service

```bash
uv run --locked --project services/embeddings folio-embeddings --device auto
```

The default listener is `127.0.0.1:3040`. Set `--host`, `--port`, `--batch-size`, `--model`, `--revision`, `--profile`, `--reranker` or `--reranker-revision` as needed. Use `--without-reranker` to load only the encoder.

```bash
curl -s http://127.0.0.1:3040/health
curl -s http://127.0.0.1:3040/encode/query \
  -H 'Content-Type: application/json' -d '{"queries":["historical music"]}'
curl -s http://127.0.0.1:3040/encode/passages \
  -H 'Content-Type: application/json' -d '{"passages":["A passage to encode."]}'
curl -s http://127.0.0.1:3040/rerank \
  -H 'Content-Type: application/json' \
  -d '{"query":"historical music","results":[{"id":"p1","passage":"A passage about music."}]}'
```

Encoding responses include `vectors` and the encoder configuration. Query vectors are cached in a bounded in-memory cache. Reranking returns `scores` with the supplied IDs and raw cross-encoder scores. Set `FOLIO_RERANK_URL=http://127.0.0.1:3040/rerank` for the public API. Vector indexing and nearest-neighbor search require a separate provider. The encoding endpoints do not implement the public API's semantic search contract.

The service is intended for local use. It limits request size, batch size and concurrent inference requests. Model inference errors return 503. Do not expose it directly to the public internet.

## Verification

```bash
uv run --locked --project services/embeddings python -m pytest tests/embeddings
uv run --locked --project services/embeddings ruff check services/embeddings/src pipelines/embeddings tests/embeddings
```

Set `FOLIO_TEST_MODELS=1` when running pytest to also load both real models on CPU. This test downloads model files if they are not cached. The default tests exercise checkpoint recovery, caching, validation and the HTTP contract without downloading models.
