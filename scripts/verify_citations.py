#!/usr/bin/env python3
"""Verify that indexed passage text and recorded character offsets resolve."""
import json
import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
corpus = json.loads((ROOT / "data/processed/corpus-status.json").read_text(encoding="utf-8"))
verified = 0
active_source_key = None
active_source_text = ""
database = sqlite3.connect(ROOT / "data/indexes/pg19-search.sqlite")
database.row_factory = sqlite3.Row
for passage in database.execute("SELECT id, book_id, title, publication_date, split, text, start, end FROM passages ORDER BY split, book_id, start"):
    source = ROOT / "data/raw/pg19" / passage["split"] / f"{passage['book_id']}.txt"
    key = f"{passage['split']}/{passage['book_id']}"
    if key != active_source_key:
        with source.open(encoding="utf-8", newline="") as stream:
            active_source_text = stream.read()
        active_source_key = key
    excerpt = active_source_text[passage["start"]:passage["end"]]
    normalize = lambda value: re.sub(r"\s+", " ", value).strip()
    if normalize(excerpt) != normalize(passage["text"]):
        raise SystemExit(f"Offset mismatch at {passage['id']} ({passage['start']}–{passage['end']})")
    verified += 1
database.close()
print(f"Verified {verified:,} passage offsets across {corpus['books']:,} PG-19 books ({corpus['generation']}).")
