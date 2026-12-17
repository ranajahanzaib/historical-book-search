# Public API

The Go service is the public backend for Folio Index. The web app forwards its `/api/*` requests to the versioned `/api/v1/*` routes. The Rust search service remains internal.

## Run locally

Install Go 1.26 or later and follow the [search setup](search-engine.md). The normal development command starts the search service, Go API and web app.

```bash
make dev
```

To run the API separately, start the Rust service and then run:

```bash
cd services/api
go run ./cmd/server -root ../.. -listen 127.0.0.1:3020
```

The default listener is `127.0.0.1:3020`. Set `FOLIO_API_ADDR` to change it. Set `FOLIO_API_URL` to connect the web app to an existing API. `FOLIO_SEARCH_URL` identifies the Rust service origin. Configure `FOLIO_PUBLIC_ORIGIN` for citation permalinks and `FOLIO_CORS_ORIGINS` as a comma-separated list of allowed browser origins. The optional `FOLIO_METADATA_DATABASE` points to the read-only catalog store.

## Endpoints

The OpenAPI document is available at `GET /api/v1/openapi.json` and in [the contracts package](../packages/contracts/openapi.json).

- `/health`, `/corpus` and `/system` report corpus and service information.
- `/search` accepts `q`, `mode`, `split`, `period`, `year_from`, `year_to`, `language`, `exact`, `diversity`, `limit` and `cursor`.
- `/books` lists books. `/books/{id}` reads source text around the Unicode character offsets `offset` and `end`.
- `/passages/{id}`, `/passages/{id}/citation` and `/citations/{id}` resolve verified citations. Versioned requests require `generation`, `source` and `ref` together.
- `/metadata/{id}`, `/authors`, `/authors/{id}`, `/subjects` and `/subjects/{id}` read completed catalog snapshots.
- `/evaluation` and `/evaluation/{id}` expose stored evaluation runs and metrics.
- `/analytics/report` downloads the current report using `format=md|json` and `document=report|limitations`.
- `/research/atlas` reports corpus coverage and catalog subject frequencies.
- `/research/authors/{id}` and `/research/subjects/{id}` return indexed works, shared subjects and related records. Subject records also include co-occurrence edges.
- `/research/frequency?q=term` counts literal occurrences and words in indexed passages by year. Overlapping passages contribute independently.
- `/research/quality?issue=missing_dates` lists books for a quality issue. Supported issues also include `missing_authors`, `missing_subjects`, `unmatched`, `duplicate_sources` and `missing_checksums`. Use `offset` to page through results.
- Author and subject directories accept `q` for name filtering. Search accepts `skip_rerank=true` to retain the hybrid ranking before reranking.

Search and directory lists return an opaque `next_cursor` when more results are available. Reuse the same query and limit with that cursor. Search permits a maximum limit of 100. Book diversity limits passages per book within the candidate window.

## Hybrid search

The provider and ranking behavior is documented in [hybrid ranking](hybrid-ranking.md).

Lexical mode is the default. Hybrid mode requests the same filters from each provider before reciprocal rank fusion. Each provider contributes up to 500 candidates. The reported total is the size of the resulting candidate window. When the semantic provider is unavailable, hybrid mode returns lexical results and a warning. Semantic-only requests return 503 when the provider is unavailable.

Set `FOLIO_SEMANTIC_URL` to a provider's full search endpoint. It receives the same JSON request as the Rust service and must return `results`, `total` and `generation`, with each result matching the public search hit schema. A semantic result can include `similarity`. The provider must apply the requested split, year and language filters before ranking. The generation must match the active corpus.

The [local embedding service](semantic-retrieval.md) provides a compatible reranking endpoint. An optional `FOLIO_RERANK_URL` receives a JSON object with `query` and `results`. Return `{"scores":[{"id":"…","score":0.5}]}` to reorder candidates. Failed reranking produces a warning and preserves the previous ordering. No semantic or reranker scores are invented when a provider is unavailable.

## Operations

The server propagates request cancellation and applies a ten-second deadline. It supports gzip responses, configured CORS origins, per-address rate limiting, structured request logs and graceful shutdown. Set `FOLIO_RATE_PER_MINUTE` to change the default limit of 120 requests per minute. Rate limiting uses the direct peer address and does not trust forwarded headers. Deployments behind a shared proxy should enforce their own client limits at the proxy.

Set `FOLIO_EMBEDDING_URL` to the embedding service origin to enable its health probe on the system page. When unset, the probe uses the configured reranker origin if available.

## Verification

```bash
cd services/api
go vet ./...
go test -race ./...
```
