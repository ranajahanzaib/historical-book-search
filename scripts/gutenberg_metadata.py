#!/usr/bin/env python3
"""Enrich a PG-19 import from the official Gutenberg RDF catalog."""
from __future__ import annotations

import argparse
import bisect
import hashlib
import itertools
import json
import os
import re
import sqlite3
import sys
import tarfile
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import urljoin

try:
    from .citations import CitationError, CitationStore, ROOT, digest
except ImportError:
    from citations import CitationError, CitationStore, ROOT, digest

SCHEMA_VERSION = 1
CATALOG_URL = "https://www.gutenberg.org/cache/epub/feeds/rdf-files.tar.bz2"
NS = {
    "rdf": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    "dc": "http://purl.org/dc/terms/",
    "pg": "http://www.gutenberg.org/2009/pgterms/",
    "dcam": "http://purl.org/dc/dcam/",
    "marcrel": "http://id.loc.gov/vocabulary/relators/",
}
RDF = "{" + NS["rdf"] + "}"
HEADING = re.compile(r"^\s*(?P<kind>CHAPTER|PART|BOOK|VOLUME|SECTION|PREFACE|APPENDIX)"
                     r"(?:\s+[\wIVXLCDM]+[.:]?)?\s*$", re.IGNORECASE)


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def file_hash(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def stable_id(value: str) -> str:
    return digest(value.encode("utf-8"))


def text(node: ET.Element | None) -> str | None:
    if node is None:
        return None
    value = "".join(node.itertext()).strip()
    return value or None


def resource(node: ET.Element | None) -> str | None:
    if node is None:
        return None
    value = node.get(RDF + "resource") or node.get(RDF + "about")
    return urljoin("http://www.gutenberg.org/", value) if value else None


def parse_rdf(raw: bytes, expected_id: str) -> dict:
    if len(raw) > 8 * 1024 * 1024:
        raise ValueError("Gutenberg RDF record exceeds the size limit.")
    root = ET.fromstring(raw)
    ebook = root.find("pg:ebook", NS)
    if ebook is None:
        raise ValueError("Missing Gutenberg ebook record.")
    about = ebook.get(RDF + "about", "")
    match = re.search(r"(?:^|/)ebooks/(\d+)$", about)
    if not match or match.group(1) != expected_id:
        raise ValueError(f"Gutenberg ID does not match {expected_id}.")
    result = {"id": expected_id, "title": text(ebook.find("dc:title", NS)),
              "source_url": f"https://www.gutenberg.org/ebooks/{expected_id}",
              "agents": [], "subjects": [], "values": {}, "dates": []}
    roles = [("dc:creator", "author"), ("dc:contributor", "contributor"),
             ("dc:editor", "editor"), ("dc:translator", "translator")]
    relator_names = {"aut": "author", "trl": "translator", "edt": "editor", "ctb": "contributor",
                     "ill": "illustrator", "ann": "annotator", "adp": "adapter", "com": "compiler"}
    for entry in ebook:
        if entry.tag.startswith("{" + NS["marcrel"] + "}"):
            code = entry.tag.split("}", 1)[1]
            roles.append(("marcrel:" + code, relator_names.get(code, "relator:" + code)))
    for tag, role in dict(roles).items():
        for entry in ebook.findall(tag, NS):
            agent = entry.find("pg:agent", NS)
            name = text(agent.find("pg:name", NS)) if agent is not None else text(entry)
            uri = resource(agent) if agent is not None else resource(entry)
            aliases = [text(alias) for alias in agent.findall("pg:alias", NS)] if agent is not None else []
            if name or uri:
                result["agents"].append({"name": name, "uri": uri, "role": role,
                                         "aliases": [alias for alias in aliases if alias]})
    for entry in ebook.findall("dc:subject", NS):
        description = entry.find("rdf:Description", NS)
        if description is None:
            continue
        name = text(description.find("rdf:value", NS))
        scheme = resource(description.find("dcam:memberOf", NS)) or "unspecified"
        if name:
            result["subjects"].append({"name": name, "scheme": scheme})
    for tag, kind, value_tag in (("dc:language", "language", "rdf:value"),
                                 ("pg:bookshelf", "bookshelf", "rdf:value")):
        for entry in ebook.findall(tag, NS):
            value = text(entry.find(f"rdf:Description/{value_tag}", NS))
            if value:
                result["values"].setdefault(kind, []).append(value)
    for tag, kind in (("dc:alternative", "alternative_title"), ("dc:rights", "rights"),
                      ("dc:hasFormat", "format_url"), ("dc:license", "license_url")):
        for entry in ebook.findall(tag, NS):
            value = resource(entry) or text(entry)
            if not value and tag == "dc:hasFormat":
                child = next(iter(entry), None)
                value = resource(child)
            if value:
                result["values"].setdefault(kind, []).append(value)
    for tag, kind in (("issued", "digital_release"), ("date", "catalog_date")):
        for entry in ebook.findall(f"dc:{tag}", NS):
            value = text(entry)
            if value:
                precision = ("day" if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) else
                             "month" if re.fullmatch(r"\d{4}-\d{2}", value) else
                             "year" if re.fullmatch(r"\d{4}", value) else "unknown")
                result["dates"].append({"kind": kind, "value": value, "precision": precision})
    return result


def catalog_records(path: Path, wanted: set[str]) -> dict[str, tuple[dict, str]]:
    records = {}
    def add(name: str, raw: bytes):
        match = re.fullmatch(r"(?:pg)?(\d+)\.rdf", Path(name).name, re.IGNORECASE)
        if not match or match.group(1) not in wanted:
            return
        book_id = match.group(1)
        if book_id in records:
            raise ValueError(f"Duplicate Gutenberg RDF ID: {book_id}")
        records[book_id] = (parse_rdf(raw, book_id), digest(raw))

    if path.is_dir():
        for item in sorted(path.rglob("*.rdf")):
            if re.fullmatch(r"(?:pg)?\d+\.rdf", item.name, re.IGNORECASE):
                add(item.name, item.read_bytes())
    elif path.suffix.lower() == ".rdf":
        if not re.fullmatch(r"(?:pg)?\d+\.rdf", path.name, re.IGNORECASE):
            raise ValueError("A single RDF file must be named pg<ID>.rdf or <ID>.rdf.")
        add(path.name, path.read_bytes())
    else:
        with tarfile.open(path, "r|*") as archive:
            for member in archive:
                match = re.fullmatch(r"(?:pg)?(\d+)\.rdf", Path(member.name).name, re.IGNORECASE)
                if not member.isfile() or not match or match.group(1) not in wanted:
                    continue
                if member.size > 8 * 1024 * 1024:
                    raise ValueError("Gutenberg RDF record exceeds the size limit.")
                stream = archive.extractfile(member)
                if stream:
                    add(member.name, stream.read())
    return records


def catalog_hash(path: Path) -> str:
    if path.is_file():
        return file_hash(path)
    h = hashlib.sha256()
    for item in sorted(path.rglob("*.rdf")):
        h.update(item.relative_to(path).as_posix().encode())
        h.update(bytes.fromhex(file_hash(item)))
    return h.hexdigest()


def open_database(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=30)
    db.execute("PRAGMA foreign_keys=ON")
    try:
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version not in {0, SCHEMA_VERSION}:
            raise ValueError(f"Unsupported metadata schema version {version}.")
        if version == 0 and db.execute("SELECT 1 FROM sqlite_master WHERE type='table' LIMIT 1").fetchone():
            raise ValueError("Refusing to migrate an unrecognized database.")
        db.execute("PRAGMA journal_mode=WAL")
        if version == 0:
            schema = Path(__file__).with_name("metadata_schema.sql").read_text(encoding="utf-8")
            db.executescript(f"BEGIN IMMEDIATE;\n{schema}\nPRAGMA user_version={SCHEMA_VERSION};\nCOMMIT;")
        return db
    except BaseException:
        db.close()
        raise


def source_sections(source: str) -> list[tuple[str, str | None, int, int]]:
    headings = []
    position = 0
    for line in source.splitlines(keepends=True):
        candidate = line.strip()
        match = HEADING.fullmatch(candidate)
        if match:
            start = position + len(line) - len(line.lstrip())
            headings.append((match.group("kind").lower(), candidate, start))
        position += len(line)
    if not headings or headings[0][2] > 0:
        headings.insert(0, ("source", None, 0))
    return [(kind, heading, start, headings[i + 1][2] if i + 1 < len(headings) else len(source))
            for i, (kind, heading, start) in enumerate(headings)]


def source_paragraphs(source: str):
    start = 0
    for boundary in re.finditer(r"\r?\n[^\S\r\n]*\r?\n(?:[^\S\r\n]*\r?\n)*", source):
        block = source[start:boundary.start()]
        if block.strip():
            yield start + len(block) - len(block.lstrip()), start + len(block.rstrip())
        start = boundary.end()
    block = source[start:]
    if block.strip():
        yield start + len(block) - len(block.lstrip()), start + len(block.rstrip())


def store_structure(db: sqlite3.Connection, store: CitationStore, key: tuple[str, str], rows):
    split, book_id = key
    _, source = store.source_for(key)
    sections = source_sections(source)
    generation = store.generation
    db.executemany("INSERT OR IGNORE INTO chapters VALUES (?,?,?,?,?,?,?)",
                   ((generation, book_id, i, kind, heading, start, end)
                    for i, (kind, heading, start, end) in enumerate(sections)))
    chapter = 0
    def chapter_at(offset):
        nonlocal chapter
        while chapter + 1 < len(sections) and sections[chapter + 1][2] <= offset:
            chapter += 1
        return chapter
    paragraphs = list(source_paragraphs(source))
    for ordinal, (start, end) in enumerate(paragraphs):
        db.execute("INSERT OR IGNORE INTO paragraphs VALUES (?,?,?,?,?,?)",
                   (generation, book_id, ordinal, chapter_at(start), start, end))
    chapter = 0
    paragraph_ends = [end for _, end in paragraphs]
    for row in rows:
        store.verify_row(row)
        start, end = row["start"], row["end"]
        db.execute("INSERT OR IGNORE INTO passages VALUES (?,?,?,?,?,?,?)",
                   (generation, row["id"], book_id, chapter_at(start), start, end, source[start:end]))
        first = bisect.bisect_right(paragraph_ends, start)
        for ordinal in range(first, len(paragraphs)):
            if paragraphs[ordinal][0] >= end:
                break
            db.execute("INSERT OR IGNORE INTO passage_paragraphs VALUES (?,?,?,?)",
                       (generation, row["id"], book_id, ordinal))


def read_date_metadata(path: Path | None) -> dict[str, list[dict]]:
    if path is None:
        return {}
    records = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(records, dict):
        raise ValueError("Date metadata must be an object keyed by Gutenberg ID.")
    for book_id, dates in records.items():
        if not re.fullmatch(r"[0-9]+", book_id) or not isinstance(dates, list):
            raise ValueError("Invalid date metadata book ID or date list.")
        for item in dates:
            if not isinstance(item, dict) or item.get("kind") not in ("original_publication", "edition_publication"):
                raise ValueError("Date kind must be original_publication or edition_publication.")
            value, precision = item.get("value"), item.get("precision")
            if not isinstance(precision, str):
                raise ValueError("Date precision must be year, month or day.")
            pattern = {"year": r"\d{4}", "month": r"\d{4}-\d{2}", "day": r"\d{4}-\d{2}-\d{2}"}.get(precision)
            if not isinstance(value, str) or not pattern or not re.fullmatch(pattern, value):
                raise ValueError("Date value must match its year, month or day precision.")
            date.fromisoformat(value + {"year": "-01-01", "month": "-01", "day": ""}[precision])
            if not isinstance(item.get("provenance"), str) or not item["provenance"].strip():
                raise ValueError("Every curated date requires provenance.")
    return records


def enrich(root: Path, catalog: Path, database: Path, date_metadata: Path | None = None) -> str:
    store = CitationStore(root)
    db = None
    try:
        ids = {book_id for _, book_id in store.books}
        if len(ids) != len(store.books):
            raise ValueError("A Gutenberg book ID occurs in multiple corpus splits.")
        records = catalog_records(catalog, ids)
        catalog_sha = catalog_hash(catalog)
        dates = read_date_metadata(date_metadata)
        dates_sha = file_hash(date_metadata) if date_metadata else None
        snapshot = stable_id(f"{SCHEMA_VERSION}:{store.generation}:{catalog_sha}:{dates_sha or ''}")
        db = open_database(database)
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("SELECT status FROM ingestion_runs WHERE id=?", (snapshot,)).fetchone()
        if existing and existing[0] == "complete":
            db.commit()
            return snapshot
        started = now()
        db.execute("INSERT OR IGNORE INTO dataset_snapshots VALUES (?,?,?,?,?,?)",
                   (snapshot, store.generation, catalog_sha, SCHEMA_VERSION, started, dates_sha))
        db.execute("INSERT OR IGNORE INTO index_generations VALUES (?,?)", (store.generation, store.segmentation))
        rows = store.db.execute("SELECT id, book_id, split, text, start, end FROM passages "
                                "ORDER BY split, book_id, start")
        groups = iter(itertools.groupby(rows, key=lambda row: (row["split"], row["book_id"])))
        group = next(groups, None)
        for (split, book_id), book in sorted(store.books.items()):
            key = (split, book_id)
            if group and group[0] < key:
                raise ValueError(f"Passage book missing from corpus: {group[0]}")
            record_pair = records.get(book_id)
            record = record_pair[0] if record_pair else None
            db.execute("INSERT INTO books VALUES (?,?) ON CONFLICT(id) DO UPDATE SET pg19_title=excluded.pg19_title",
                       (book_id, book["title"]))
            db.execute("INSERT OR IGNORE INTO book_metadata VALUES (?,?,?,?,?,?)",
                       (snapshot, book_id, split, book["title"], record["title"] if record else None, int(record is not None)))
            year = book.get("publication_date")
            if year is not None:
                db.execute("INSERT OR IGNORE INTO book_dates VALUES (?,?,?,?,?,?)",
                           (snapshot, book_id, "pg19_publication", str(year), "year", "PG-19 metadata"))
            db.execute("INSERT OR IGNORE INTO book_dates VALUES (?,?,?,?,?,?)",
                       (snapshot, book_id, "ingestion", started, "datetime", "metadata importer UTC"))
            for item in dates.get(book_id, []):
                db.execute("INSERT OR IGNORE INTO book_dates VALUES (?,?,?,?,?,?)",
                           (snapshot, book_id, item["kind"], item["value"], item["precision"], item["provenance"]))
            if book_id in dates:
                date_json = json.dumps(dates[book_id], ensure_ascii=False, sort_keys=True)
                db.execute("INSERT OR IGNORE INTO source_records VALUES (?,?,?,?,?,?)",
                           (snapshot, book_id, "curated_dates", None, stable_id(date_json), date_json))
            source = store.sources[(split, book_id)]
            db.execute("INSERT OR IGNORE INTO source_records VALUES (?,?,?,?,?,?)",
                       (snapshot, book_id, "pg19", source.get("source_url"), source["sha256"],
                        json.dumps(source, ensure_ascii=False, sort_keys=True)))
            if record:
                db.execute("INSERT OR IGNORE INTO source_records VALUES (?,?,?,?,?,?)",
                           (snapshot, book_id, "gutenberg_rdf", record["source_url"], record_pair[1],
                            json.dumps(record, ensure_ascii=False, sort_keys=True)))
                for date in record["dates"]:
                    db.execute("INSERT OR IGNORE INTO book_dates VALUES (?,?,?,?,?,?)",
                               (snapshot, book_id, date["kind"], date["value"], date["precision"], "Gutenberg RDF"))
                for agent in record["agents"]:
                    agent_id = agent["uri"] or "name:" + stable_id(agent["name"])
                    db.execute("INSERT INTO authors VALUES (?,?,?) ON CONFLICT(id) DO UPDATE "
                               "SET name=COALESCE(excluded.name, authors.name)",
                               (agent_id, agent["uri"], agent["name"]))
                    db.execute("INSERT OR IGNORE INTO book_agents VALUES (?,?,?,?,?)",
                               (snapshot, book_id, agent_id, agent["role"], agent["name"]))
                    db.executemany("INSERT OR IGNORE INTO author_aliases VALUES (?,?)",
                                   ((agent_id, alias) for alias in agent["aliases"]))
                for subject in record["subjects"]:
                    subject_id = stable_id(subject["scheme"] + "\0" + subject["name"])
                    db.execute("INSERT OR IGNORE INTO subjects VALUES (?,?,?)",
                               (subject_id, subject["scheme"], subject["name"]))
                    db.execute("INSERT OR IGNORE INTO book_subjects VALUES (?,?,?)", (snapshot, book_id, subject_id))
                for kind, items in record["values"].items():
                    db.executemany("INSERT OR IGNORE INTO book_values VALUES (?,?,?,?)",
                                   ((snapshot, book_id, kind, value) for value in items))
            if group and group[0] == key:
                store_structure(db, store, key, group[1])
                group = next(groups, None)
            else:
                store_structure(db, store, key, ())
        if group:
            raise ValueError(f"Passage book missing from corpus: {group[0]}")
        db.execute("INSERT OR IGNORE INTO ingestion_runs VALUES (?,?,?,?,?,?)",
                   (snapshot, "complete", started, now(), len(store.books), len(ids - records.keys())))
        db.commit()
        return snapshot
    except BaseException:
        if db:
            db.rollback()
        raise
    finally:
        if db:
            db.close()
        store.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--catalog", type=Path, help="Official RDF tar archive, RDF file or directory")
    source.add_argument("--download-catalog", action="store_true", help="Download the official RDF archive")
    parser.add_argument("--database", type=Path,
                        default=Path(os.environ.get("FOLIO_METADATA_DATABASE", ROOT / "data/indexes/folio-metadata.sqlite")))
    parser.add_argument("--date-metadata", type=Path, help="Optional sourced original and edition dates in JSON")
    args = parser.parse_args()
    catalog = args.catalog
    try:
        if args.download_catalog:
            catalog = ROOT / "data/metadata/rdf-files.tar.bz2"
            catalog.parent.mkdir(parents=True, exist_ok=True)
            temporary = catalog.with_suffix(".download")
            try:
                urllib.request.urlretrieve(CATALOG_URL, temporary)
                temporary.replace(catalog)
            finally:
                temporary.unlink(missing_ok=True)
        print(f"Imported metadata snapshot {enrich(ROOT, catalog, args.database, args.date_metadata)}")
    except (OSError, ValueError, ET.ParseError, tarfile.TarError, sqlite3.Error, CitationError) as exc:
        raise SystemExit(f"Metadata import failed: {exc}") from exc


if __name__ == "__main__":
    main()
