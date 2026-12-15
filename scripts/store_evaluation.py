#!/usr/bin/env python3
"""Store explicitly supplied evaluation inputs and metrics in the metadata store."""
from __future__ import annotations

import argparse
import json
import math
import re
import sqlite3
from pathlib import Path

try:
    from .evaluate import calculate, read_tsv
    from .gutenberg_metadata import file_hash, open_database, stable_id
except ImportError:
    from evaluate import calculate, read_tsv
    from gutenberg_metadata import file_hash, open_database, stable_id


def store_evaluation(database: Path, generation: str, queries: Path, qrels: Path, run: Path,
                     query_set_version: str, judgment_version: str, retrieval_config: str, cutoff: int) -> str:
    if not database.is_file() or not re.fullmatch(r"[0-9a-f]{16}", generation):
        raise ValueError("An existing metadata database and valid generation are required.")
    if cutoff < 1 or not all(v.strip() for v in (query_set_version, judgment_version, retrieval_config)):
        raise ValueError("A positive cutoff and nonempty version and configuration values are required.")
    report = calculate(qrels, run, cutoff)
    query_rows = read_tsv(queries, ("query_id", "query_text"))
    qrel_rows = read_tsv(qrels, ("query_id", "document_id", "relevance"))
    run_rows = read_tsv(run, ("query_id", "document_id", "rank"))
    query_map = {}
    for row in query_rows:
        key, value = (row["query_id"] or "").strip(), (row["query_text"] or "").strip()
        if not key or not value or key in query_map:
            raise ValueError("Query IDs and text must be nonempty and IDs must be unique.")
        query_map[key] = value
    if not query_map:
        raise ValueError("At least one query is required.")
    if any((r["query_id"] or "").strip() not in query_map for r in qrel_rows + run_rows):
        raise ValueError("Every judgment and result must reference a supplied query.")
    ranks = set()
    results = []
    for row in run_rows:
        query_id, doc_id = row["query_id"].strip(), row["document_id"].strip()
        rank = int(row["rank"])
        if (query_id, rank) in ranks:
            raise ValueError("Result ranks must be unique within each query.")
        ranks.add((query_id, rank))
        score = float(row["score"]) if row.get("score") else None
        if score is not None and not math.isfinite(score):
            raise ValueError("Result scores must be finite.")
        results.append((query_id, rank, doc_id, score))
    judgments = [(r["query_id"].strip(), r["document_id"].strip(), int(r["relevance"])) for r in qrel_rows]
    config = {"cutoff": cutoff, "retrieval_config": retrieval_config,
              "queries_sha256": file_hash(queries), "qrels_sha256": file_hash(qrels), "run_sha256": file_hash(run)}
    config_json = json.dumps(config, sort_keys=True, separators=(",", ":"))
    run_id = stable_id(json.dumps([generation, query_set_version, judgment_version, config], sort_keys=True))
    db = open_database(database)
    try:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM index_generations WHERE id=?", (generation,)).fetchone():
            raise ValueError("The generation has not been imported.")
        for doc_id in {d for _, d, _ in judgments} | {d for _, _, d, _ in results}:
            if not db.execute("SELECT 1 FROM passages WHERE generation=? AND id=?", (generation, doc_id)).fetchone():
                raise ValueError(f"Unknown passage in this generation: {doc_id}")
        db.execute("INSERT OR IGNORE INTO evaluation_runs VALUES (?,?,?,?,?)",
                   (run_id, generation, query_set_version, judgment_version, config_json))
        db.executemany("INSERT OR IGNORE INTO evaluation_queries VALUES (?,?,?)",
                       ((run_id, key, value) for key, value in query_map.items()))
        db.executemany("INSERT OR IGNORE INTO evaluation_judgments VALUES (?,?,?,?)",
                       ((run_id, key, doc, grade) for key, doc, grade in judgments))
        db.executemany("INSERT OR IGNORE INTO evaluation_results VALUES (?,?,?,?,?)",
                       ((run_id, key, rank, doc, score) for key, rank, doc, score in results))
        metrics = [(run_id, key, name, value) for key, values in report["per_query"].items()
                   for name, value in values.items() if value is not None]
        metrics.extend((run_id, "", name, value)
                       for name, value in report["macro_metrics_excluding_queries_without_positive_judgments"].items()
                       if value is not None)
        db.executemany("INSERT OR IGNORE INTO evaluation_metrics VALUES (?,?,?,?)", metrics)
        db.commit()
        return run_id
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("database", "queries", "qrels", "run"):
        parser.add_argument("--" + name, required=True, type=Path)
    for name in ("generation", "query-set-version", "judgment-version", "retrieval-config"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--k", type=int, default=10)
    args = parser.parse_args()
    try:
        print(store_evaluation(args.database, args.generation, args.queries, args.qrels, args.run,
                               args.query_set_version, args.judgment_version, args.retrieval_config, args.k))
    except (OSError, ValueError, sqlite3.Error) as exc:
        raise SystemExit(f"Evaluation import failed: {exc}") from exc


if __name__ == "__main__":
    main()
