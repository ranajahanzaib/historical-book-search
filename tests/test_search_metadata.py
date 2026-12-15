import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from scripts.export_search_metadata import export


class SearchMetadataTests(unittest.TestCase):
    def test_exports_only_matching_completed_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            corpus = root / "corpus.json"
            database = root / "metadata.sqlite"
            output = root / "export.json"
            corpus.write_text(json.dumps({
                "generation": "abc", "book_records": [{"book_id": "42"}, {"book_id": "43"}],
            }))
            with sqlite3.connect(database) as db:
                db.executescript("""
                    CREATE TABLE dataset_snapshots (id TEXT, corpus_generation TEXT, ingested_at TEXT);
                    CREATE TABLE ingestion_runs (id TEXT, status TEXT);
                    CREATE TABLE book_agents (snapshot_id TEXT, book_id TEXT, role TEXT, name_as_recorded TEXT);
                    CREATE TABLE subjects (id TEXT, name TEXT);
                    CREATE TABLE book_subjects (snapshot_id TEXT, book_id TEXT, subject_id TEXT);
                    CREATE TABLE book_values (snapshot_id TEXT, book_id TEXT, kind TEXT, value TEXT);
                    INSERT INTO dataset_snapshots VALUES ('snap', 'abc', '2026-01-01');
                    INSERT INTO ingestion_runs VALUES ('snap', 'complete');
                    INSERT INTO book_agents VALUES ('snap', '42', 'author', 'Jane');
                    INSERT INTO book_agents VALUES ('snap', '42', 'translator', 'Other');
                    INSERT INTO subjects VALUES ('s', 'History');
                    INSERT INTO book_subjects VALUES ('snap', '42', 's');
                    INSERT INTO book_values VALUES ('snap', '42', 'language', 'en');
                """)
            self.assertEqual(export(corpus, database, output), "snap")
            result = json.loads(output.read_text())
            self.assertEqual(result["metadata_snapshot"], "snap")
            self.assertEqual(result["book_records"][0]["authors"], ["Jane"])
            self.assertEqual(result["book_records"][0]["subjects"], ["History"])
            self.assertEqual(result["book_records"][0]["languages"], ["en"])
            self.assertEqual(result["book_records"][1]["authors"], [])
            corpus.write_text(json.dumps({"generation": "other", "book_records": []}))
            with self.assertRaises(ValueError):
                export(corpus, database, output)

    def test_missing_catalog_keeps_base_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            corpus = root / "corpus.json"
            corpus.write_text('{"generation":"abc","book_records":[]}')
            self.assertEqual(export(corpus, root / "missing.sqlite", root / "out.json"), "base")
            self.assertEqual(json.loads((root / "out.json").read_text())["generation"], "abc")


if __name__ == "__main__":
    unittest.main()
