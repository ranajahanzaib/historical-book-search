import hashlib
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from scripts.citations import CitationError, CitationStore, FORMATS, format_citations


class CitationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)
        for directory in ("processed", "manifests", "indexes", "raw/pg19/train"):
            (self.root / "data" / directory).mkdir(parents=True)
        self.source = "Préface 🦉\r\n\r\nA café\r\nopens here.\r\n"
        self.raw_path = self.root / "data/raw/pg19/train/42.txt"
        self.raw_path.write_bytes(self.source.encode())
        self.sha = hashlib.sha256(self.source.encode()).hexdigest()
        self.generation = hashlib.sha256(("test-v1\n" + self.sha).encode()).hexdigest()[:16]
        self.book = {"book_id": "42", "split": "train", "title": "A & B", "publication_date": None}
        corpus = {"profile": "dev", "generation": self.generation, "segmentation_version": "test-v1",
                  "book_records": [self.book]}
        manifest = {"generation": self.generation, "selected": [
            {"book_id": "42", "split": "train", "sha256": self.sha,
             "source_url": "https://example.org/train/42.txt", "generation": "123"}]}
        (self.root / "data/processed/corpus.json").write_text(json.dumps(corpus), encoding="utf-8")
        (self.root / "data/manifests/pg19-dev.json").write_text(json.dumps(manifest), encoding="utf-8")
        self.db_path = self.root / "data/indexes/pg19-search.sqlite"
        with sqlite3.connect(self.db_path) as db:
            db.execute("CREATE TABLE corpus_meta (key TEXT, value TEXT)")
            db.execute("INSERT INTO corpus_meta VALUES ('generation', ?)", (self.generation,))
            db.execute("INSERT INTO corpus_meta VALUES ('segmentation_version', 'test-v1')")
            db.execute("CREATE TABLE passages (id TEXT, book_id TEXT, title TEXT, publication_date INTEGER, split TEXT, text TEXT, start INTEGER, end INTEGER)")
            start = self.source.index("A café")
            end = self.source.index(".") + 1
            db.execute("INSERT INTO passages VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                       ("train-42-00000", "42", "A & B", None, "train", "A café\n\nopens here.", start, end))

    def store(self):
        store = CitationStore(self.root)
        self.addCleanup(store.close)
        return store

    def test_round_trip_and_formats(self):
        store = self.store()
        citation = store.resolve("train-42-00000", origin="https://folio.example")
        version = {k: v[0] for k, v in parse_qs(urlsplit(citation["permalink"]).query).items()}
        self.assertEqual(store.resolve("train-42-00000", version, "https://folio.example"), citation)
        self.assertEqual(citation["passage"]["paragraph"], 2)
        self.assertEqual(citation["passage"]["text"], "A café\r\nopens here.")
        self.assertEqual(set(citation["formats"]), set(FORMATS))
        self.assertEqual(json.loads(citation["formats"]["csl-json"])["title"], "A & B")
        self.assertNotIn("author", json.loads(citation["formats"]["csl-json"]))
        self.assertIn(r"A \& B", citation["formats"]["bibtex"])
        self.assertIn("generation=123", citation["source_url"])

    def test_versions_fail_closed(self):
        store = self.store()
        citation = store.resolve("train-42-00000")
        version = {k: v[0] for k, v in parse_qs(urlsplit(citation["permalink"]).query).items()}
        for key in version:
            changed = {**version, key: "0" * len(version[key])}
            with self.assertRaises(CitationError) as error:
                store.resolve("train-42-00000", changed)
            self.assertEqual(error.exception.status, 409)
        with self.assertRaises(CitationError) as error:
            store.resolve("train-42-00000", {"generation": self.generation})
        self.assertEqual(error.exception.status, 400)

    def test_modified_source_and_offsets_are_rejected(self):
        self.raw_path.write_text("Changed source", encoding="utf-8")
        with self.assertRaises(CitationError) as error:
            self.store().resolve("train-42-00000")
        self.assertEqual(error.exception.status, 409)
        self.raw_path.write_bytes(self.source.encode())
        with sqlite3.connect(self.db_path) as db:
            db.execute("UPDATE passages SET end = end - 2")
        with self.assertRaises(CitationError) as error:
            self.store().resolve("train-42-00000")
        self.assertEqual(error.exception.status, 409)

    def test_unknown_and_invalid_ids(self):
        store = self.store()
        for passage_id, status in (("../42", 400), ("train-42-99999", 404)):
            with self.assertRaises(CitationError) as error:
                store.resolve(passage_id)
            self.assertEqual(error.exception.status, status)

    def test_supplied_authors_and_date(self):
        formats = format_citations({**self.book, "authors": ["Jane Doe"], "publication_date": 1890},
                                   {"id": "train-42-00000", "start": 1, "end": 5, "paragraph": 1},
                                   "https://folio.example/citations/x", "https://example.org/book")
        csl = json.loads(formats["csl-json"])
        self.assertEqual(csl["author"], [{"literal": "Jane Doe"}])
        self.assertEqual(csl["issued"]["date-parts"], [[1890]])
        self.assertIn("AU  - Jane Doe", formats["ris"])


if __name__ == "__main__":
    unittest.main()
