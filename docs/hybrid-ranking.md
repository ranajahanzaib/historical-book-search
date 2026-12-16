# Hybrid ranking

Lexical search is the default and requires only the local Tantivy index. Semantic and hybrid modes are optional provider integrations; they are unavailable until a provider URL is configured.

## Candidate providers

The Go API sends the same filtered query, corpus generation, and split/year/language constraints to each configured provider. A provider returns ranked hits, a total, and the active corpus generation. The API rejects results with a different generation or invalid identifiers and offsets. Providers should apply filters before ranking.

In hybrid mode, the API gathers up to 500 eligible candidates from each provider, fetching in batches of at most 100. It deduplicates by passage ID and combines ranks using reciprocal rank fusion with constant 60:

`fusion_score = 1 / (60 + lexical_rank) + 1 / (60 + semantic_rank)`

When a passage occurs in only one result list, it receives only that list's contribution. Results sort by fusion score descending, with passage ID as a deterministic tie-breaker. Provider scores are not added directly because their numeric scales are not comparable.

## Optional reranking

When `FOLIO_RERANK_URL` is configured, the API sends the fused candidate window with the query to the reranker. Returned finite scores are attached by passage ID and reorder candidates descending by reranker score. Candidates without returned scores remain after scored candidates. If reranking fails, the API preserves the fusion order and returns a warning.

The local embedding service implements compatible encoding and reranking endpoints. It does not implement vector indexing or the semantic search endpoint. A separate semantic provider is required for semantic-only or full hybrid search. See [semantic retrieval](semantic-retrieval.md) and the [API provider contract](api.md#hybrid-search).

## Failure behavior and limits

- Lexical mode continues to work when no semantic provider is configured.
- Hybrid mode falls back to lexical results and reports a warning if semantic search fails.
- Semantic-only mode returns `503` when its provider is absent or unavailable.
- A corpus-generation mismatch is treated as provider failure.
- Search requests have an upstream client timeout of eight seconds and an API deadline of ten seconds.
- Cursor pagination walks the fixed candidate window; it is not a claim that the full corpus has been ranked.

The API exposes available lexical, semantic, fusion, and reranker scores when `explain=true`. Missing provider scores remain absent. These fields describe the returned result, not an offline quality evaluation. Use reviewed judgments and the [evaluation CLI](evaluation.md) before making quality comparisons.
