#!/usr/bin/env python3
"""Acquire full-book PG-19 source files and build a reproducible passage catalog.

The dev profile chooses 100 IDs at evenly spaced positions in the sorted train
split. Downloads are resumable and checked against the MD5 supplied by GCS;
SHA-256 is recorded in the manifest for local verification.
"""
from __future__ import annotations

import argparse
import base64
import csv
import hashlib
import json
import os
import re
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from citations import SEGMENTATION_VERSION

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw/pg19"
META = ROOT / "data/metadata"
OUTPUT = ROOT / "data/processed/corpus.json"
API = "https://storage.googleapis.com/storage/v1/b/deepmind-gutenberg/o"
MEDIA = "https://storage.googleapis.com/download/storage/v1/b/deepmind-gutenberg/o/"


def request_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "FolioIndex/0.1 corpus-acquisition"})
    with urllib.request.urlopen(req, timeout=60) as response:
        return json.load(response)


def list_split(split: str) -> list[dict]:
    snapshot = ROOT / "data/manifests" / f"pg19-{split}-objects.json"
    if snapshot.exists():
        return json.loads(snapshot.read_text(encoding="utf-8"))
    token = None
    objects = []
    while True:
        params = {"prefix": f"{split}/", "maxResults": "1000"}
        if token:
            params["pageToken"] = token
        page = request_json(f"{API}?{urllib.parse.urlencode(params)}")
        objects.extend(x for x in page.get("items", []) if x["name"].endswith(".txt"))
        token = page.get("nextPageToken")
        if not token:
            snapshot.parent.mkdir(parents=True, exist_ok=True)
            snapshot.write_text(json.dumps(objects, separators=(",", ":")), encoding="utf-8")
            return sorted(objects, key=lambda x: int(Path(x["name"]).stem))


def download(obj: dict, split: str) -> tuple[Path, str]:
    dest = RAW / split / Path(obj["name"]).name
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    if dest.exists() and dest.stat().st_size == int(obj["size"]):
        with dest.open("rb") as stream:
            md5 = hashlib.md5()
            sha256 = hashlib.sha256()
            while chunk := stream.read(1024 * 1024):
                md5.update(chunk)
                sha256.update(chunk)
        if base64.b64encode(md5.digest()).decode() == obj["md5Hash"]:
            return dest, sha256.hexdigest()
    escaped = urllib.parse.quote(obj["name"], safe="")
    url = f"{MEDIA}{escaped}?alt=media&generation={obj['generation']}"
    offset = part.stat().st_size if part.exists() else 0
    headers = {"User-Agent": "FolioIndex/0.1 corpus-acquisition"}
    if offset:
        headers["Range"] = f"bytes={offset}-"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=180) as response:
            if offset and response.status != 206:
                offset = 0
                part.unlink(missing_ok=True)
            mode = "ab" if offset else "wb"
            with part.open(mode) as stream:
                while chunk := response.read(1024 * 1024):
                    stream.write(chunk)
    except (urllib.error.URLError, TimeoutError) as exc:
        raise RuntimeError(f"Download interrupted for {obj['name']}; rerun to resume: {exc}") from exc
    if part.stat().st_size != int(obj["size"]):
        raise RuntimeError(f"Size mismatch for {obj['name']}: {part.stat().st_size} != {obj['size']}")
    md5 = hashlib.md5(part.read_bytes()).digest()
    if base64.b64encode(md5).decode() != obj["md5Hash"]:
        raise RuntimeError(f"GCS MD5 mismatch for {obj['name']}")
    sha = hashlib.sha256(part.read_bytes()).hexdigest()
    part.replace(dest)
    return dest, sha


def paragraphs(text: str):
    # Keep source character offsets exact. Stream source lines into passages so
    # memory use is bounded by one passage rather than every passage in a book.
    start = 0
    group: list[tuple[int, int, str]] = []
    words = 0
    # PG-19 texts commonly wrap prose at line boundaries without consistently
    # preserving paragraph gaps. Grouping source lines yields bounded passages
    # while retaining exact source offsets across both wrapped paragraphs and
    # blank-line section breaks.
    for boundary in re.finditer(r"\r?\n+", text):
        left = text[start:boundary.start()]
        cleaned = left.strip()
        if cleaned:
            lead = len(left) - len(left.lstrip())
            tail = len(left.rstrip())
            block = (start + lead, start + tail, cleaned)
            group.append(block)
            words += len(cleaned.split())
            if words >= 180:
                yield group
                group, words = [], 0
        start = boundary.end()
    left = text[start:]
    cleaned = left.strip()
    if cleaned:
        lead = len(left) - len(left.lstrip())
        tail = len(left.rstrip())
        group.append((start + lead, start + tail, cleaned))
    if group:
        yield group


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile", choices=("dev", "research", "full"), default="dev")
    parser.add_argument("--count", type=int, default=100, help="Book count for dev/research profiles")
    parser.add_argument("--gutenberg-catalog", type=Path, help="Enrich the completed import from a Gutenberg RDF catalog")
    parser.add_argument("--date-metadata", type=Path, help="Sourced original and edition dates for enrichment")
    args = parser.parse_args()
    if args.count < 1:
        parser.error("--count must be positive")
    if args.date_metadata and not args.gutenberg_catalog:
        parser.error("--date-metadata requires --gutenberg-catalog")
    if args.gutenberg_catalog and not args.gutenberg_catalog.exists():
        parser.error("--gutenberg-catalog must exist")
    if args.date_metadata and not args.date_metadata.is_file():
        parser.error("--date-metadata must be a file")
    META.mkdir(parents=True, exist_ok=True)
    RAW.mkdir(parents=True, exist_ok=True)
    meta_path = META / "pg19-metadata.csv"
    if not meta_path.exists():
        urllib.request.urlretrieve("https://raw.githubusercontent.com/google-deepmind/pg19/master/metadata.csv", meta_path)
    metadata = {}
    with meta_path.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.reader(stream):
            if len(row) >= 3:
                metadata[row[0]] = {"book_id": row[0], "short_book_title": row[1], "publication_date": row[2], "source_url": row[3] if len(row) > 3 else ""}

    splits = {split: list_split(split) for split in ("train", "validation", "test")}
    if args.profile == "full":
        selected = [(split, obj) for split, objects in splits.items() for obj in objects]
    else:
        count = args.count if args.profile == "research" else min(args.count, 300)
        train = splits["train"]
        selected = [("train", train[round(i * (len(train) - 1) / max(count - 1, 1))]) for i in range(count)]
        # Preserve a few held-out books in the development corpus while keeping
        # original split identifiers visible.
        if args.profile == "dev":
            selected.extend((split, arr[0]) for split, arr in splits.items() if split != "train" and arr)

    manifest_path = ROOT / "data/manifests" / f"pg19-{args.profile}.json"
    manifest = {"dataset": "Google DeepMind PG-19", "source": "https://github.com/google-deepmind/pg19", "bucket": "gs://deepmind-gutenberg", "profile": args.profile, "snapshot": "bucket-object-generation-pinned-per-file", "source_counts": {k: len(v) for k, v in splits.items()}, "selected": [], "downloaded_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    books = []
    index_path = ROOT / "data/indexes/pg19-search.sqlite"
    index_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_index = index_path.with_suffix(".sqlite.tmp")
    temporary_index.unlink(missing_ok=True)
    database = sqlite3.connect(temporary_index)
    database.execute("PRAGMA journal_mode=DELETE")
    database.execute("PRAGMA synchronous=NORMAL")
    database.execute("CREATE VIRTUAL TABLE passages USING fts5(id UNINDEXED, book_id UNINDEXED, title, publication_date UNINDEXED, split UNINDEXED, text, start UNINDEXED, end UNINDEXED, tokenize='unicode61 remove_diacritics 2')")
    database.execute("CREATE TABLE corpus_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    insert_sql = "INSERT INTO passages (id, book_id, title, publication_date, split, text, start, end) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    selected_sha256 = []
    for number, (split, obj) in enumerate(selected, start=1):
        target, sha = download(obj, split)
        book_id = target.stem
        row = metadata.get(book_id, {})
        title = row.get("short_book_title") or f"PG-19 book {book_id}"
        raw = target.read_bytes()
        text = raw.decode("utf-8", errors="strict")
        selected_sha256.append(sha)
        manifest["selected"].append({"book_id": book_id, "split": split, "source_url": f"https://storage.googleapis.com/deepmind-gutenberg/{obj['name']}", "generation": obj["generation"], "size_bytes": len(raw), "sha256": sha})
        books.append({"book_id": book_id, "split": split, "title": title, "publication_date": int(row["publication_date"]) if row.get("publication_date", "").isdigit() else None, "source_characters": len(text), "source_sha256": sha})
        passage_count = 0
        batch = []
        for index, group in enumerate(paragraphs(text)):
            start, end = group[0][0], group[-1][1]
            passage_text = "\n\n".join(block[2] for block in group)
            batch.append((f"{split}-{book_id}-{index:05d}", book_id, title, books[-1]["publication_date"], split, passage_text, start, end))
            passage_count += 1
            if len(batch) >= 1000:
                database.executemany(insert_sql, batch)
                database.commit()
                batch.clear()
        if batch:
            database.executemany(insert_sql, batch)
            database.commit()
        books[-1]["passage_count"] = passage_count
        print(f"[{number}/{len(selected)}] {split}/{book_id}.txt — {len(raw):,} bytes — {title}", flush=True)

    generation = hashlib.sha256("\n".join([SEGMENTATION_VERSION, *selected_sha256]).encode()).hexdigest()[:16]
    database.executemany("INSERT INTO corpus_meta VALUES (?, ?)", [("generation", generation), ("profile", args.profile), ("source", manifest["dataset"]), ("segmentation_version", SEGMENTATION_VERSION)])
    database.execute("INSERT INTO passages(passages) VALUES ('optimize')")
    database.commit()
    database.close()
    temporary_index.replace(index_path)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    payload = {"profile": args.profile, "source": manifest["dataset"], "generation": generation, "segmentation_version": SEGMENTATION_VERSION, "books": len(books), "book_records": books}
    OUTPUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest["generation"] = generation
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    status = {key: payload[key] for key in ("profile", "source", "generation", "books")}
    status["passages"] = sum(book["passage_count"] for book in books)
    (ROOT / "data/processed/corpus-status.json").write_text(json.dumps(status), encoding="utf-8")
    print(f"Imported {len(books)} full books into {status['passages']} passages; generation {generation}")
    if args.gutenberg_catalog:
        from gutenberg_metadata import enrich
        database_path = Path(os.environ.get("FOLIO_METADATA_DATABASE", ROOT / "data/indexes/folio-metadata.sqlite"))
        snapshot = enrich(ROOT, args.gutenberg_catalog, database_path, args.date_metadata)
        print(f"Imported metadata snapshot {snapshot}")


if __name__ == "__main__":
    main()
