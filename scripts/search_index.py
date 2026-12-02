#!/usr/bin/env python3
"""Query the local FTS5 inverted index; JSON is written to stdout."""
import json
import sqlite3
import sys
from pathlib import Path

query, exact, period, split_csv, database = sys.argv[1:]
splits = [part for part in split_csv.split(",") if part in {"train", "validation", "test"}]
if not splits:
    print(json.dumps({"results": [], "total": 0}))
    raise SystemExit(0)

connection = sqlite3.connect(f"file:{database}?mode=ro", uri=True, timeout=5)
connection.row_factory = sqlite3.Row
where = []
params: list[object] = []
marks = ",".join("?" for _ in splits)
where.append(f"split IN ({marks})")
params.extend(splits)
year_ranges = {"Before 1700": (None, 1699), "1700–1799": (1700, 1799), "1800–1850": (1800, 1850), "1851–1918": (1851, 1918)}
if period in year_ranges:
    low, high = year_ranges[period]
    if low is None:
        where.append("publication_date IS NOT NULL AND publication_date <= ?")
        params.append(high)
    else:
        where.append("publication_date BETWEEN ? AND ?")
        params.extend([low, high])
condition = " AND ".join(where)

if exact == "true":
    count_sql = f"SELECT count(*) FROM passages WHERE instr(lower(text), lower(?)) > 0 AND {condition}"
    total = connection.execute(count_sql, [query, *params]).fetchone()[0]
    sql = f"SELECT id, book_id, title, publication_date, split, text AS passage, start, end, 1.0 AS score FROM passages WHERE instr(lower(text), lower(?)) > 0 AND {condition} ORDER BY book_id, start LIMIT 60"
    rows = connection.execute(sql, [query, *params]).fetchall()
else:
    terms = [term.replace('"', '""') for term in query.split()]
    match = " AND ".join(f'"{term}"' for term in terms if term)
    if not match:
        print(json.dumps({"results": [], "total": 0}))
        raise SystemExit(0)
    count_sql = f"SELECT count(*) FROM passages WHERE passages MATCH ? AND {condition}"
    total = connection.execute(count_sql, [match, *params]).fetchone()[0]
    sql = f"SELECT id, book_id, title, publication_date, split, text AS passage, start, end, -bm25(passages, 0.0, 0.0, 2.0, 0.0, 0.0, 1.0, 0.0, 0.0) AS score FROM passages WHERE passages MATCH ? AND {condition} ORDER BY bm25(passages, 0.0, 0.0, 2.0, 0.0, 0.0, 1.0, 0.0, 0.0) LIMIT 60"
    rows = connection.execute(sql, [match, *params]).fetchall()
connection.close()
results = [dict(row) for row in rows]
if exact == "true":
    root = Path(database).resolve().parents[2]
    source_cache = {}
    for result in results:
        source_key = (result["split"], result["book_id"])
        if source_key not in source_cache:
            source_path = root / "data/raw/pg19" / result["split"] / f"{result['book_id']}.txt"
            with source_path.open(encoding="utf-8", newline="") as source_file:
                source_cache[source_key] = source_file.read()
        source_text = source_cache[source_key]
        match_at = source_text.lower().find(query.lower(), result["start"], result["end"])
        if match_at >= 0:
            result["start"] = match_at
            result["end"] = match_at + len(query)
print(json.dumps({"results": results, "total": total}, ensure_ascii=False))
