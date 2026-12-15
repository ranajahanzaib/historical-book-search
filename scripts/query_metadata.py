#!/usr/bin/env python3
"""Read a book's metadata from a completed catalog snapshot."""
import argparse
import json
import os
import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def query_book(database: Path, generation: str, book_id: str, snapshot: str | None = None) -> dict:
    if not re.fullmatch(r"[0-9]{1,8}", book_id) or not re.fullmatch(r"[0-9a-f]{16}", generation):
        raise ValueError("Invalid book identifier or corpus generation.")
    if snapshot is not None and not re.fullmatch(r"[0-9a-f]{64}", snapshot):
        raise ValueError("Invalid snapshot identifier.")
    db = sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    try:
        row = db.execute(
            "SELECT s.id, m.* FROM dataset_snapshots s "
            "JOIN ingestion_runs r ON r.id=s.id AND r.status='complete' "
            "JOIN book_metadata m ON m.snapshot_id=s.id "
            "WHERE s.corpus_generation=? AND m.book_id=? AND (? IS NULL OR s.id=?) "
            "ORDER BY s.ingested_at DESC, s.id DESC LIMIT 1", (generation, book_id, snapshot, snapshot)).fetchone()
        if not row:
            raise LookupError("No metadata snapshot is available for this book and generation.")
        snapshot_id = row["id"]
        result = dict(row)
        result["snapshot_id"] = snapshot_id
        result.pop("id")
        params = (snapshot_id, book_id)
        result["agents"] = [dict(r) for r in db.execute(
            "SELECT a.author_id AS id, a.role, a.name_as_recorded AS name, b.source_uri "
            "FROM book_agents a JOIN authors b ON b.id=a.author_id "
            "WHERE a.snapshot_id=? AND a.book_id=? ORDER BY a.role, a.name_as_recorded", params)]
        result["subjects"] = [dict(r) for r in db.execute(
            "SELECT s.name, s.scheme FROM book_subjects b JOIN subjects s ON s.id=b.subject_id "
            "WHERE b.snapshot_id=? AND b.book_id=? ORDER BY s.scheme, s.name", params)]
        result["dates"] = [dict(r) for r in db.execute(
            "SELECT kind, value, precision, provenance FROM book_dates "
            "WHERE snapshot_id=? AND book_id=? ORDER BY kind, value", params)]
        result["values"] = {}
        for item in db.execute("SELECT kind, value FROM book_values WHERE snapshot_id=? AND book_id=? "
                               "ORDER BY kind, value", params):
            result["values"].setdefault(item["kind"], []).append(item["value"])
        result["sources"] = [dict(r) for r in db.execute(
            "SELECT kind, url, sha256 FROM source_records WHERE snapshot_id=? AND book_id=? ORDER BY kind", params)]
        return result
    finally:
        db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("id")
    parser.add_argument("--generation")
    parser.add_argument("--snapshot")
    parser.add_argument("--database", type=Path,
                        default=Path(os.environ.get("FOLIO_METADATA_DATABASE", ROOT / "data/indexes/folio-metadata.sqlite")))
    args = parser.parse_args()
    try:
        generation = args.generation
        if not generation:
            generation = json.loads((ROOT / "data/processed/corpus-status.json").read_text())["generation"]
        print(json.dumps(query_book(args.database, generation, args.id, args.snapshot), ensure_ascii=False))
    except ValueError as exc:
        print(json.dumps({"status": 400, "error": str(exc)}))
    except LookupError as exc:
        print(json.dumps({"status": 404, "error": str(exc)}))
    except (OSError, sqlite3.Error, KeyError):
        print(json.dumps({"status": 503, "error": "The metadata store is unavailable."}))


if __name__ == "__main__":
    main()
