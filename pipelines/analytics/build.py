#!/usr/bin/env python3
"""Build corpus coverage and quality artifacts from a local PG-19 import."""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import os
import shutil
import sys
import tempfile
import urllib.request
import uuid
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.citations import CitationError, CitationStore, normalize

CATALOG_URL = "https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv.gz"
PIPELINE = "folio-corpus-analytics"
LIMITATIONS = [
    "Catalog matches use Gutenberg text IDs. Catalog texts outside this corpus are expected and do not indicate an ingestion failure.",
    "Catalog release dates are not print publication dates. Periods use the PG-19 publication year when supplied.",
    "Confidence is a heuristic averaging start boundary, end boundary and 150–300 word length signals. It is not a calibrated probability.",
    "Duplicate passages use whitespace-normalized, case-folded text hashes. Duplicate sources use raw byte SHA-256. Neither measures near duplicates.",
    "Missing catalog fields remain unknown. Source text and metadata can have different provenance and licensing terms.",
]
SCHEMAS = {
    "books": {"book_id": "VARCHAR", "split": "VARCHAR", "title": "VARCHAR",
              "publication_year": "INTEGER", "characters": "BIGINT", "bytes": "BIGINT",
              "source_sha256": "VARCHAR", "catalog_match": "BOOLEAN"},
    "passages": {"id": "VARCHAR", "book_id": "VARCHAR", "split": "VARCHAR",
                 "start_char": "BIGINT", "end_char": "BIGINT", "words": "BIGINT",
                 "offset_valid": "BOOLEAN", "segmentation_confidence": "DOUBLE",
                 "text_sha256": "VARCHAR"},
    "book_authors": {"book_id": "VARCHAR", "value": "VARCHAR"},
    "book_subjects": {"book_id": "VARCHAR", "value": "VARCHAR"},
    "book_languages": {"book_id": "VARCHAR", "value": "VARCHAR"},
    "unmatched_catalog": {"book_id": "VARCHAR", "title": "VARCHAR", "language": "VARCHAR"},
}


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def read_catalog(path: Path) -> dict[str, dict]:
    opener = gzip.open if path.suffix == ".gz" else open
    records = {}
    with opener(path, "rt", encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        required = {"Text#", "Type", "Title", "Language", "Authors", "Subjects"}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError("Catalog must contain Text#, Type, Title, Language, Authors and Subjects columns.")
        for row in reader:
            if (row["Type"] or "").strip().casefold() != "text":
                continue
            key = (row["Text#"] or "").strip()
            if not key.isdecimal() or key in records:
                raise ValueError(f"Invalid or duplicate catalog ID: {key!r}")
            records[key] = row
    return records


def values(field: str | None) -> list[str]:
    return sorted({normalize(part) for part in (field or "").split(";") if normalize(part)})


def confidence(source: str, start: int, end: int, text: str) -> tuple[bool, float]:
    valid = (isinstance(start, int) and isinstance(end, int) and isinstance(text, str)
             and 0 <= start < end <= len(source) and normalize(source[start:end]) == normalize(text))
    if not valid:
        return False, 0.0
    words = len(text.split())
    signals = (start == 0 or source[start - 1].isspace(),
               end == len(source) or source[end].isspace(),
               150 <= words <= 300)
    return True, sum(signals) / len(signals)


def sql_string(value: object) -> str:
    return "'" + str(value).replace("'", "''") + "'"


def write_inputs(store: CitationStore, catalog: dict, directory: Path):
    directory.mkdir()
    streams = {}
    writers = {}
    try:
        for name, schema in SCHEMAS.items():
            streams[name] = (directory / f"{name}.csv").open("w", encoding="utf-8", newline="")
            writers[name] = csv.writer(streams[name])
            writers[name].writerow(schema)
        corpus_ids = set()
        for (split, book_id), book in sorted(store.books.items()):
            corpus_ids.add(book_id)
            source = store.sources.get((split, book_id))
            if not source:
                raise ValueError(f"Missing source manifest entry for {split}/{book_id}")
            record = catalog.get(book_id)
            writers["books"].writerow([book_id, split, book["title"], book.get("publication_date"),
                                      book.get("source_characters"), source.get("size_bytes"),
                                      source["sha256"], record is not None])
            for table, field in (("book_authors", "Authors"), ("book_subjects", "Subjects"),
                                 ("book_languages", "Language")):
                for value in values(record.get(field) if record else None):
                    writers[table].writerow([book_id, value])
        for book_id, record in sorted(catalog.items()):
            if book_id not in corpus_ids:
                writers["unmatched_catalog"].writerow([book_id, normalize(record["Title"] or ""),
                                                      normalize(record["Language"] or "")])
        rows = store.db.execute(
            "SELECT id, book_id, split, text, start, end FROM passages ORDER BY split, book_id, start")
        for row in rows:
            _, source = store.source_for((row["split"], row["book_id"]))
            valid, score = confidence(source, row["start"], row["end"], row["text"])
            text = row["text"] or ""
            text_hash = hashlib.sha256(normalize(text).casefold().encode()).hexdigest()
            writers["passages"].writerow([row["id"], row["book_id"], row["split"], row["start"], row["end"],
                                           len(text.split()), valid, score, text_hash])
    finally:
        for stream in streams.values():
            stream.close()


DISTRIBUTIONS = """
SELECT 'split' AS metric, split AS bucket, count(*) AS count FROM books GROUP BY split
UNION ALL SELECT 'publication_period', CASE WHEN publication_year IS NULL THEN 'Unknown'
  ELSE cast(floor(publication_year / 100.0) * 100 AS INTEGER)::VARCHAR || 's' END, count(*) FROM books GROUP BY 2
UNION ALL SELECT 'book_length_characters', CASE WHEN characters IS NULL THEN 'Unknown'
  WHEN characters < 100000 THEN '<100k' WHEN characters < 500000 THEN '100k–499k'
  WHEN characters < 1000000 THEN '500k–999k' ELSE '1m+' END, count(*) FROM books GROUP BY 2
UNION ALL SELECT 'passage_length_words', CASE WHEN words < 150 THEN '<150'
  WHEN words <= 300 THEN '150–300' ELSE '>300' END, count(*) FROM passages GROUP BY 2
UNION ALL SELECT 'segmentation_confidence', CASE WHEN segmentation_confidence = 0 THEN '0'
  WHEN segmentation_confidence < 1 THEN '0–1 exclusive' ELSE '1' END, count(*) FROM passages GROUP BY 2
UNION ALL SELECT 'author', value, count(DISTINCT book_id) FROM book_authors GROUP BY value
UNION ALL SELECT 'subject', value, count(DISTINCT book_id) FROM book_subjects GROUP BY value
UNION ALL SELECT 'language', value, count(DISTINCT book_id) FROM book_languages GROUP BY value
"""


def export_artifacts(inputs: Path, output: Path) -> dict:
    con = duckdb.connect()
    try:
        con.execute("SET threads=1")
        for name, schema in SCHEMAS.items():
            columns = "{" + ", ".join(f"{sql_string(k)}: {sql_string(v)}" for k, v in schema.items()) + "}"
            con.execute(f"CREATE VIEW {name} AS SELECT * FROM read_csv({sql_string(inputs / (name + '.csv'))}, "
                        f"header=true, auto_detect=false, columns={columns}, nullstr='')")
            con.execute(f"COPY (SELECT * FROM {name}) TO {sql_string(output / (name + '.parquet'))} "
                        "(FORMAT PARQUET, COMPRESSION ZSTD)")
        con.execute(f"COPY (SELECT * FROM ({DISTRIBUTIONS}) ORDER BY metric, bucket) TO {sql_string(output / 'distributions.parquet')} "
                    "(FORMAT PARQUET, COMPRESSION ZSTD)")
        def scalar(sql: str) -> int:
            return int(con.execute(sql).fetchone()[0])
        metrics = {
            "books": scalar("SELECT count(*) FROM books"),
            "passages": scalar("SELECT count(*) FROM passages"),
            "books_without_catalog_match": scalar("SELECT count(*) FROM books WHERE NOT catalog_match"),
            "catalog_texts_outside_corpus": scalar("SELECT count(*) FROM unmatched_catalog"),
            "books_missing_year": scalar("SELECT count(*) FROM books WHERE publication_year IS NULL"),
            "books_missing_title": scalar("SELECT count(*) FROM books WHERE title IS NULL OR trim(title) = ''"),
            "books_missing_characters": scalar("SELECT count(*) FROM books WHERE characters IS NULL"),
            "books_missing_bytes": scalar("SELECT count(*) FROM books WHERE bytes IS NULL"),
            **{f"books_missing_{field}": scalar(f"SELECT count(*) FROM books b WHERE NOT EXISTS "
                f"(SELECT 1 FROM book_{field} x WHERE x.book_id = b.book_id)")
               for field in ("authors", "subjects", "languages")},
            "invalid_passage_offsets": scalar("SELECT count(*) FROM passages WHERE NOT offset_valid"),
            "duplicate_source_groups": scalar("SELECT count(*) FROM (SELECT source_sha256 FROM books "
                "GROUP BY source_sha256 HAVING count(*) > 1)"),
            "duplicate_passage_groups": scalar("SELECT count(*) FROM (SELECT text_sha256 FROM passages "
                "GROUP BY text_sha256 HAVING count(*) > 1)"),
            "cross_book_duplicate_passage_groups": scalar("SELECT count(*) FROM (SELECT text_sha256 FROM passages "
                "GROUP BY text_sha256 HAVING count(DISTINCT book_id) > 1)"),
        }
        rows = con.execute(f"SELECT * FROM ({DISTRIBUTIONS}) ORDER BY metric, count DESC, bucket").fetchall()
        distributions = {}
        for metric, bucket, count in rows:
            distributions.setdefault(metric, []).append({"bucket": bucket, "count": count})
        return {"metrics": metrics, "distributions": distributions, "duckdb_version": duckdb.__version__}
    finally:
        con.close()


def report_markdown(report: dict) -> str:
    lines = ["# Corpus ingestion and quality report", "", f"Generation: {report['generation']}",
             f"Catalog SHA-256: {report['catalog_sha256']}", "", "## Coverage and quality", ""]
    for key, value in report["metrics"].items():
        lines.append(f"- {key.replace('_', ' ')}: {value:,}")
    lines.extend(["", "## Distributions", "", "Author and subject lists show the top 25 values. "
                  "The complete distributions are in distributions.parquet.", ""])
    for metric, buckets in report["distributions"].items():
        lines.extend([f"### {metric.replace('_', ' ').title()}", ""])
        for row in buckets[:25]:
            lines.append(f"- {row['bucket']}: {row['count']:,}")
        lines.append("")
    lines.extend(["## Limitations", "", *[f"- {item}" for item in LIMITATIONS], ""])
    return "\n".join(lines)


def build(root: Path, catalog_path: Path, output: Path | None, replace: bool = False) -> Path:
    store = CitationStore(root)
    stage = None
    try:
        catalog = read_catalog(catalog_path)
        target = (output or root / "data/analytics" / store.generation).resolve()
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            marker = target / "analytics-manifest.json"
            if not replace or not marker.is_file() or json.loads(marker.read_text()).get("pipeline") != PIPELINE:
                raise ValueError(f"Output already exists: {target}. Use --replace only for managed analytics output.")
        stage = Path(tempfile.mkdtemp(prefix=".analytics-", dir=target.parent))
        inputs = stage / ".inputs"
        write_inputs(store, catalog, inputs)
        report = export_artifacts(inputs, stage)
        shutil.rmtree(inputs)
        report.update({"generation": store.generation, "segmentation_version": store.segmentation,
                       "catalog_sha256": file_sha256(catalog_path), "limitations": LIMITATIONS})
        (stage / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        (stage / "report.md").write_text(report_markdown(report), encoding="utf-8")
        (stage / "limitations.md").write_text(
            f"# Corpus limitations\n\nGeneration: {store.generation}\n\n" +
            "\n".join(f"- {item}" for item in LIMITATIONS) + "\n", encoding="utf-8")
        shutil.copyfile(Path(__file__).with_name("queries.sql"), stage / "queries.sql")
        manifest = {"pipeline": PIPELINE, "generation": store.generation,
                    "segmentation_version": store.segmentation, "catalog_sha256": report["catalog_sha256"],
                    "duckdb_version": duckdb.__version__,
                    "files": {p.name: file_sha256(p) for p in sorted(stage.iterdir()) if p.is_file()}}
        (stage / "analytics-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        backup = None
        if target.exists():
            backup = target.with_name(f".analytics-backup-{uuid.uuid4().hex}")
            os.replace(target, backup)
        try:
            os.replace(stage, target)
            stage = None
        except OSError:
            if backup:
                os.replace(backup, target)
            raise
        if backup:
            shutil.rmtree(backup)
        return target
    finally:
        store.close()
        if stage and stage.exists():
            shutil.rmtree(stage)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--catalog", type=Path, help="Project Gutenberg CSV or CSV.GZ catalog")
    source.add_argument("--download-catalog", action="store_true", help="Download the current official catalog")
    parser.add_argument("--output", type=Path, help="Output directory, defaults to data/analytics/<generation>")
    parser.add_argument("--replace", action="store_true", help="Replace an existing managed analytics directory")
    args = parser.parse_args()
    catalog = args.catalog
    try:
        if args.download_catalog:
            catalog = ROOT / "data/metadata/pg-catalog.csv.gz"
            catalog.parent.mkdir(parents=True, exist_ok=True)
            temporary = catalog.with_suffix(".download")
            try:
                urllib.request.urlretrieve(CATALOG_URL, temporary)
                temporary.replace(catalog)
            finally:
                temporary.unlink(missing_ok=True)
        print(build(ROOT, catalog, args.output, args.replace))
    except (OSError, ValueError, CitationError, duckdb.Error) as exc:
        raise SystemExit(f"Analytics build failed: {exc}") from exc


if __name__ == "__main__":
    main()
