import csv
import hashlib
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

import duckdb

from pipelines.analytics.build import build, confidence, file_sha256, read_catalog, values
from scripts.citations import CitationError


class AnalyticsTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        for directory in ("processed", "manifests", "indexes", "raw/pg19/train"):
            (self.root / "data" / directory).mkdir(parents=True)
        source = "A café passage.\n"
        sha = hashlib.sha256(source.encode()).hexdigest()
        generation = hashlib.sha256(("test-v1\n" + sha + "\n" + sha).encode()).hexdigest()[:16]
        books = []
        sources = []
        for book_id in ("42", "43"):
            (self.root / f"data/raw/pg19/train/{book_id}.txt").write_bytes(source.encode())
            books.append({"book_id": book_id, "split": "train", "title": "A book",
                          "publication_date": 1890, "source_characters": len(source)})
            sources.append({"book_id": book_id, "split": "train", "sha256": sha,
                            "size_bytes": len(source.encode()), "source_url": "https://example.org/text"})
        corpus = {"profile": "dev", "generation": generation, "segmentation_version": "test-v1",
                  "book_records": books}
        manifest = {"generation": generation, "selected": sources}
        (self.root / "data/processed/corpus.json").write_text(json.dumps(corpus), encoding="utf-8")
        (self.root / "data/manifests/pg19-dev.json").write_text(json.dumps(manifest), encoding="utf-8")
        with sqlite3.connect(self.root / "data/indexes/pg19-search.sqlite") as db:
            db.execute("CREATE TABLE corpus_meta (key TEXT, value TEXT)")
            db.executemany("INSERT INTO corpus_meta VALUES (?, ?)",
                           [("generation", generation), ("segmentation_version", "test-v1")])
            db.execute("CREATE TABLE passages (id TEXT, book_id TEXT, split TEXT, text TEXT, start INTEGER, end INTEGER)")
            db.executemany("INSERT INTO passages VALUES (?, ?, ?, ?, ?, ?)", [
                ("train-42-00000", "42", "train", "A café passage.", 0, len(source) - 1),
                ("train-43-00000", "43", "train", "A café passage.", 0, len(source) - 1),
                ("train-43-00001", "43", "train", "Incorrect", 0, 4)])
        self.catalog = self.root / "catalog.csv"
        with self.catalog.open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["Text#", "Type", "Title", "Language", "Authors", "Subjects"])
            writer.writerow(["42", "Text", "A book", "en; fr", "Doe, Jane", "History; Travel"])
            writer.writerow(["44", "Text", "Other", "en", "", ""])
            writer.writerow(["45", "Sound", "Audio", "en", "", ""])
        self.output = self.root / "output"

    def test_build_reports_and_parquet(self):
        build(self.root, self.catalog, self.output)
        report = json.loads((self.output / "report.json").read_text())
        metrics = report["metrics"]
        self.assertEqual(metrics["books"], 2)
        self.assertEqual(metrics["books_without_catalog_match"], 1)
        self.assertEqual(metrics["catalog_texts_outside_corpus"], 1)
        self.assertEqual(metrics["invalid_passage_offsets"], 1)
        self.assertEqual(metrics["duplicate_source_groups"], 1)
        self.assertEqual(metrics["cross_book_duplicate_passage_groups"], 1)
        self.assertEqual(metrics["books_missing_languages"], 1)
        self.assertEqual(len(report["distributions"]["language"]), 2)
        self.assertTrue((self.output / "limitations.md").is_file())
        manifest = json.loads((self.output / "analytics-manifest.json").read_text())
        for name, checksum in manifest["files"].items():
            self.assertEqual(file_sha256(self.output / name), checksum)
        with duckdb.connect() as db:
            rows = db.execute("SELECT book_id FROM read_parquet(?)", [str(self.output / "unmatched_catalog.parquet")]).fetchall()
            self.assertEqual(rows, [("44",)])

    def test_replacement_is_explicit_and_managed(self):
        build(self.root, self.catalog, self.output)
        first_manifest = (self.output / "analytics-manifest.json").read_bytes()
        with self.assertRaises(ValueError):
            build(self.root, self.catalog, self.output)
        build(self.root, self.catalog, self.output, replace=True)
        self.assertEqual(first_manifest, (self.output / "analytics-manifest.json").read_bytes())
        (self.output / "analytics-manifest.json").unlink()
        with self.assertRaises(ValueError):
            build(self.root, self.catalog, self.output, replace=True)

    def test_failed_build_preserves_existing_output(self):
        build(self.root, self.catalog, self.output)
        original = (self.output / "report.json").read_bytes()
        (self.root / "data/raw/pg19/train/42.txt").write_text("Changed")
        with self.assertRaises(CitationError):
            build(self.root, self.catalog, self.output, replace=True)
        self.assertEqual(original, (self.output / "report.json").read_bytes())

    def test_quality_signals_and_catalog_validation(self):
        self.assertEqual(confidence("hello world", 0, 5, "hello"), (True, 2 / 3))
        self.assertEqual(confidence("hello", 0, 3, "wrong"), (False, 0.0))
        self.assertEqual(values("en; fr; en"), ["en", "fr"])
        self.catalog.write_text("Text#,Title\n42,Book\n")
        with self.assertRaises(ValueError):
            read_catalog(self.catalog)


if __name__ == "__main__":
    unittest.main()
