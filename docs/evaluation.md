# Search evaluation

`python3 scripts/evaluate.py` computes ranking metrics from supplied relevance judgments and a retrieval run. It does not create queries, judgments, or search results. PG-19 is a language-modeling corpus and does not include relevance judgments, so this tool alone does not produce a Folio benchmark.

## Input files

Both inputs are UTF-8 TSV files with a header. Qrels use graded relevance from 0 (not relevant) through 3 (highly relevant):

```text
query_id\tdocument_id\trelevance
q001\ttrain-123-00001\t3
q001\ttrain-456-00002\t1
```

Runs provide a one-based rank. An optional `score` column is accepted but ordering comes from `rank`:

```text
query_id\tdocument_id\trank\tscore
q001\ttrain-123-00001\t1\t7.42
```

## Run

```bash
python3 scripts/evaluate.py \
  --qrels data/evaluation/qrels.tsv \
  --run data/evaluation/bm25-run.tsv \
  --k 10 \
  --corpus-generation YOUR_GENERATION \
  --query-set-version YOUR_QUERY_SET_VERSION \
  --judgment-version YOUR_JUDGMENT_VERSION \
  --retrieval-config bm25-default \
  --output data/evaluation/bm25-report.json
```

The same command is available through `make evaluate` by providing `QRELS`, `RUN`, `CORPUS_GENERATION`, `QUERY_SET_VERSION`, `JUDGMENT_VERSION`, and `RETRIEVAL_CONFIG`. `K` and `OUTPUT` are optional Make variables.

The JSON report records inputs, timestamp, corpus generation, query and judgment versions, retrieval configuration, per-query scores, and macro metrics. It includes Precision@K, Recall@K against known positive judgments, nDCG@K, average precision, reciprocal rank, Success@K, and judged coverage@K.

Unjudged retrieved documents count as non-relevant for ranking metrics and reduce judged coverage. Recall is explicitly against the supplied positive judgments, not all potentially relevant books. Queries with no positive judgments are reported and excluded from macro ranking metrics; do not interpret that exclusion as a successful search. No metric is a probability or confidence score.

No reviewed query judgments or retrieval runs are included, so the repository makes no benchmark claims. Generate reports only from actual, versioned inputs with documented query and judgment provenance.
