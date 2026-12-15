#!/usr/bin/env python3
"""Export a corpus with metadata from a completed catalog snapshot for indexing."""
import argparse
import json
import sqlite3
from pathlib import Path


def export(corpus_path: Path, database: Path, output: Path) -> str:
    corpus = json.loads(corpus_path.read_text(encoding="utf-8"))
    snapshot = "base"
    if database.exists():
        with sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True) as db:
            row = db.execute(
                "SELECT s.id FROM dataset_snapshots s JOIN ingestion_runs r ON r.id=s.id "
                "WHERE s.corpus_generation=? AND r.status='complete' "
                "ORDER BY s.ingested_at DESC, s.id DESC LIMIT 1",
                (corpus["generation"],),
            ).fetchone()
            if not row:
                raise ValueError("No completed metadata snapshot matches the corpus generation.")
            snapshot = row[0]
            authors = {}
            for book, name in db.execute(
                "SELECT book_id, name_as_recorded FROM book_agents "
                "WHERE snapshot_id=? AND role='author' AND name_as_recorded IS NOT NULL "
                "ORDER BY book_id, name_as_recorded", (snapshot,),
            ):
                authors.setdefault(book, []).append(name)
            subjects = {}
            for book, name in db.execute(
                "SELECT b.book_id, s.name FROM book_subjects b JOIN subjects s ON s.id=b.subject_id "
                "WHERE b.snapshot_id=? ORDER BY b.book_id, s.name", (snapshot,),
            ):
                subjects.setdefault(book, []).append(name)
            languages = {}
            for book, value in db.execute(
                "SELECT book_id, value FROM book_values WHERE snapshot_id=? AND kind='language' "
                "ORDER BY book_id, value", (snapshot,),
            ):
                languages.setdefault(book, []).append(value)
            for book in corpus["book_records"]:
                key = book["book_id"]
                book["authors"] = authors.get(key, [])
                book["subjects"] = subjects.get(key, [])
                book["languages"] = languages.get(key, [])
            corpus["metadata_snapshot"] = snapshot
    output.write_text(json.dumps(corpus, ensure_ascii=False), encoding="utf-8")
    return snapshot


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path)
    parser.add_argument("database", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print(export(args.corpus, args.database, args.output))
