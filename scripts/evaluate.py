#!/usr/bin/env python3
"""Compute ranking metrics from explicitly supplied TSV run and qrels files.

Qrels columns: query_id, document_id, relevance (0-3)
Run columns: query_id, document_id, rank [, score]
Unjudged results count as non-relevant for ranking metrics. Recall is recall against
known positive judgments only. Queries with no positive judgments are excluded from
macro ranking metrics and counted in the report.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path


def read_tsv(path: Path, expected: tuple[str, ...]) -> list[dict[str, str]]:
    try:
        with path.open(encoding="utf-8", newline="") as stream:
            reader = csv.DictReader(stream, delimiter="\t")
            if reader.fieldnames is None or not set(expected).issubset(reader.fieldnames):
                raise ValueError(f"{path}: required TSV columns are {', '.join(expected)}")
            rows = list(reader)
    except OSError as exc:
        raise ValueError(f"Cannot read {path}: {exc}") from exc
    return rows


def dcg(relevances: list[int]) -> float:
    return sum((2**grade - 1) / math.log2(rank + 1) for rank, grade in enumerate(relevances, start=1))


def calculate(qrels_path: Path, run_path: Path, cutoff: int) -> dict[str, object]:
    qrels: dict[str, dict[str, int]] = defaultdict(dict)
    for row in read_tsv(qrels_path, ("query_id", "document_id", "relevance")):
        query_id, doc_id = row["query_id"].strip(), row["document_id"].strip()
        try:
            grade = int(row["relevance"])
        except (ValueError, TypeError) as exc:
            raise ValueError(f"Invalid relevance for query {query_id!r}, document {doc_id!r}") from exc
        if not query_id or not doc_id or grade not in range(4):
            raise ValueError("Qrels require non-empty IDs and relevance grades from 0 to 3")
        if doc_id in qrels[query_id]:
            raise ValueError(f"Duplicate qrel for query {query_id!r}, document {doc_id!r}")
        qrels[query_id][doc_id] = grade

    runs: dict[str, dict[str, int]] = defaultdict(dict)
    for row in read_tsv(run_path, ("query_id", "document_id", "rank")):
        query_id, doc_id = row["query_id"].strip(), row["document_id"].strip()
        try:
            rank = int(row["rank"])
        except (ValueError, TypeError) as exc:
            raise ValueError(f"Invalid rank for query {query_id!r}, document {doc_id!r}") from exc
        if not query_id or not doc_id or rank < 1:
            raise ValueError("Run rows require non-empty IDs and a positive rank")
        if doc_id in runs[query_id]:
            raise ValueError(f"Duplicate run document for query {query_id!r}, document {doc_id!r}")
        runs[query_id][doc_id] = rank

    per_query: dict[str, dict[str, float | int | None]] = {}
    metric_names = (f"precision@{cutoff}", f"recall@{cutoff}", f"ndcg@{cutoff}", "average_precision", "reciprocal_rank", f"success@{cutoff}", f"judged_coverage@{cutoff}")
    aggregate: dict[str, list[float]] = {name: [] for name in metric_names}
    no_positive = 0
    for query_id in sorted(set(qrels) | set(runs)):
        ranked = sorted(runs.get(query_id, {}).items(), key=lambda item: (item[1], item[0]))
        top = ranked[:cutoff]
        judgments = qrels.get(query_id, {})
        positive = {doc_id: grade for doc_id, grade in judgments.items() if grade > 0}
        relevant_grades = [judgments.get(doc_id, 0) for doc_id, _ in top]
        relevant_binary = [grade > 0 for grade in relevant_grades]
        found = sum(relevant_binary)
        precision = found / cutoff
        recall = found / len(positive) if positive else None
        ideal = sorted(judgments.values(), reverse=True)[:cutoff]
        ndcg = dcg(relevant_grades) / dcg(ideal) if dcg(ideal) else None
        hits = 0
        precision_sum = 0.0
        first_rank = None
        for doc_id, rank in ranked:
            if judgments.get(doc_id, 0) > 0:
                hits += 1
                precision_sum += hits / rank
                first_rank = rank if first_rank is None else first_rank
        ap = precision_sum / len(positive) if positive else None
        success = float(found > 0)
        judged_coverage = sum(doc_id in judgments for doc_id, _ in top) / len(top) if top else 0.0
        metrics: dict[str, float | int | None] = {
            f"precision@{cutoff}": precision,
            f"recall@{cutoff}": recall,
            f"ndcg@{cutoff}": ndcg,
            "average_precision": ap,
            "reciprocal_rank": 1 / first_rank if first_rank else 0.0,
            f"success@{cutoff}": success,
            f"judged_coverage@{cutoff}": judged_coverage,
        }
        per_query[query_id] = metrics
        if positive:
            for name in metric_names:
                if metrics[name] is not None:
                    aggregate[name].append(float(metrics[name]))
        else:
            no_positive += 1

    return {
        "created_at_utc": datetime.now(timezone.utc).isoformat(),
        "cutoff": cutoff,
        "query_count": len(per_query),
        "queries_without_positive_judgments": no_positive,
        "macro_metrics_excluding_queries_without_positive_judgments": {
            name: sum(values) / len(values) if values else None for name, values in aggregate.items()
        },
        "per_query": per_query,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qrels", required=True, type=Path, help="TSV with query_id, document_id, relevance")
    parser.add_argument("--run", required=True, type=Path, help="TSV with query_id, document_id, rank[, score]")
    parser.add_argument("--k", type=int, default=10, help="Ranking cutoff (default: 10)")
    parser.add_argument("--output", type=Path, help="Write JSON output here; stdout if omitted")
    parser.add_argument("--corpus-generation", required=True)
    parser.add_argument("--query-set-version", required=True)
    parser.add_argument("--judgment-version", required=True)
    parser.add_argument("--retrieval-config", required=True)
    args = parser.parse_args()
    if args.k < 1:
        parser.error("--k must be positive")
    try:
        report = calculate(args.qrels, args.run, args.k)
    except ValueError as exc:
        parser.error(str(exc))
    report["provenance"] = {
        "corpus_generation": args.corpus_generation,
        "query_set_version": args.query_set_version,
        "judgment_version": args.judgment_version,
        "retrieval_config": args.retrieval_config,
        "qrels_file": str(args.qrels),
        "run_file": str(args.run),
    }
    rendered = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered, encoding="utf-8")
    else:
        sys.stdout.write(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
