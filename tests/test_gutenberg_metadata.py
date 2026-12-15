import hashlib
import io
import json
import sqlite3
import tarfile
import tempfile
import unittest
from pathlib import Path

from scripts.citations import CitationError
from scripts.gutenberg_metadata import enrich, parse_rdf, read_date_metadata, source_paragraphs, source_sections
from scripts.query_metadata import query_book
from scripts.store_evaluation import store_evaluation


def rdf(book_id="42"):
    return f"""<?xml version="1.0" encoding="utf-8"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
 xmlns:pg="http://www.gutenberg.org/2009/pgterms/" xmlns:dc="http://purl.org/dc/terms/"
 xmlns:dcam="http://purl.org/dc/dcam/" xmlns:marcrel="http://id.loc.gov/vocabulary/relators/">
 <pg:ebook rdf:about="ebooks/{book_id}">
  <dc:title>Catalog title</dc:title><dc:alternative>Other title</dc:alternative>
  <dc:creator><pg:agent rdf:about="2009/agents/7"><pg:name>Doe, Jane</pg:name>
   <pg:alias>J. Doe</pg:alias></pg:agent></dc:creator>
  <marcrel:trl><pg:agent rdf:about="2009/agents/8"><pg:name>Roe, A.</pg:name></pg:agent></marcrel:trl>
  <dc:subject><rdf:Description><dcam:memberOf rdf:resource="http://example.org/subjects"/>
   <rdf:value>History</rdf:value></rdf:Description></dc:subject>
  <dc:language><rdf:Description><rdf:value>en</rdf:value></rdf:Description></dc:language>
  <pg:bookshelf><rdf:Description><rdf:value>History shelf</rdf:value></rdf:Description></pg:bookshelf>
  <dc:rights>Public domain in the USA.</dc:rights><dc:issued>2001-02-03</dc:issued>
  <dc:hasFormat><pg:file rdf:about="https://example.org/book.txt"/></dc:hasFormat>
 </pg:ebook></rdf:RDF>""".encode()


class MetadataTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        for directory in ("processed", "manifests", "indexes", "raw/pg19/train"):
            (self.root / "data" / directory).mkdir(parents=True)
        source = "CHAPTER I\n\nA café passage.\n"
        sha = hashlib.sha256(source.encode()).hexdigest()
        self.generation = hashlib.sha256(("test-v1\n" + sha + "\n" + sha).encode()).hexdigest()[:16]
        books, sources = [], []
        for book_id in ("42", "43"):
            (self.root / f"data/raw/pg19/train/{book_id}.txt").write_bytes(source.encode())
            books.append({"book_id": book_id, "split": "train", "title": "PG title",
                          "publication_date": 1890, "source_characters": len(source)})
            sources.append({"book_id": book_id, "split": "train", "sha256": sha,
                            "source_url": "https://example.org/source", "size_bytes": len(source.encode())})
        corpus = {"profile": "dev", "generation": self.generation, "segmentation_version": "test-v1",
                  "book_records": books}
        (self.root / "data/processed/corpus.json").write_text(json.dumps(corpus))
        (self.root / "data/manifests/pg19-dev.json").write_text(json.dumps(
            {"generation": self.generation, "selected": sources}))
        with sqlite3.connect(self.root / "data/indexes/pg19-search.sqlite") as db:
            db.execute("CREATE TABLE corpus_meta (key TEXT, value TEXT)")
            db.executemany("INSERT INTO corpus_meta VALUES (?,?)",
                           [("generation", self.generation), ("segmentation_version", "test-v1")])
            db.execute("CREATE TABLE passages (id TEXT, book_id TEXT, split TEXT, text TEXT, start INTEGER, end INTEGER)")
            for book_id in ("42", "43"):
                start = source.index("A café")
                db.execute("INSERT INTO passages VALUES (?,?,?,?,?,?)",
                           (f"train-{book_id}-00000", book_id, "train", "A café passage.", start, len(source) - 1))
        self.catalog = self.root / "catalog.tar.bz2"
        with tarfile.open(self.catalog, "w:bz2") as archive:
            raw = rdf()
            member = tarfile.TarInfo("cache/epub/42/pg42.rdf")
            member.size = len(raw)
            archive.addfile(member, io.BytesIO(raw))
        self.database = self.root / "metadata.sqlite"

    def test_import_query_and_idempotency(self):
        snapshot = enrich(self.root, self.catalog, self.database)
        self.assertEqual(snapshot, enrich(self.root, self.catalog, self.database))
        book = query_book(self.database, self.generation, "42")
        self.assertEqual(book["catalog_title"], "Catalog title")
        self.assertEqual({a["role"] for a in book["agents"]}, {"author", "translator"})
        self.assertEqual(book["subjects"][0]["name"], "History")
        self.assertEqual(book["values"]["alternative_title"], ["Other title"])
        self.assertEqual(book["values"]["format_url"], ["https://example.org/book.txt"])
        self.assertEqual({d["kind"] for d in book["dates"]}, {"digital_release", "pg19_publication", "ingestion"})
        self.assertFalse(query_book(self.database, self.generation, "43")["catalog_match"])
        with sqlite3.connect(self.database) as db:
            self.assertEqual(db.execute("PRAGMA journal_mode").fetchone()[0], "wal")
            self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(db.execute("SELECT count(*) FROM ingestion_runs").fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT count(*) FROM passages").fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT count(*) FROM author_aliases").fetchone()[0], 1)
            self.assertGreater(db.execute("SELECT count(*) FROM passage_paragraphs").fetchone()[0], 0)

    def test_curated_dates_and_snapshot_history(self):
        first = enrich(self.root, self.catalog, self.database)
        dates = self.root / "dates.json"
        dates.write_text(json.dumps({"42": [{"kind": "original_publication", "value": "1890",
                                             "precision": "year", "provenance": "Printed title page"}]}))
        second = enrich(self.root, self.catalog, self.database, dates)
        self.assertNotEqual(first, second)
        self.assertIn("original_publication", {d["kind"] for d in query_book(self.database, self.generation, "42", second)["dates"]})
        self.assertNotIn("original_publication", {d["kind"] for d in query_book(self.database, self.generation, "42", first)["dates"]})
        dates.write_text(json.dumps({"42": [{"kind": "original_publication", "value": "1890-99",
                                             "precision": "month", "provenance": "Source"}]}))
        with self.assertRaises(ValueError):
            read_date_metadata(dates)

    def test_failed_import_rolls_back(self):
        first = enrich(self.root, self.catalog, self.database)
        dates = self.root / "dates.json"
        dates.write_text("{}")
        (self.root / "data/raw/pg19/train/43.txt").write_text("Changed")
        with self.assertRaises(CitationError):
            enrich(self.root, self.catalog, self.database, dates)
        with sqlite3.connect(self.database) as db:
            self.assertEqual(db.execute("SELECT id FROM dataset_snapshots").fetchall(), [(first,)])
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_identifier_and_structure_validation(self):
        with self.assertRaises(ValueError):
            parse_rdf(rdf("43"), "42")
        self.assertEqual(source_sections("CHAPTER I\n\nText")[0][0], "chapter")
        self.assertEqual(len(list(source_paragraphs("One\r\n\r\nTwo"))), 2)
        with self.assertRaises(ValueError):
            query_book(self.database, self.generation, "../42")

    def test_evaluation_upserts_and_validation(self):
        enrich(self.root, self.catalog, self.database)
        queries, qrels, run = (self.root / name for name in ("queries.tsv", "qrels.tsv", "run.tsv"))
        queries.write_text("query_id\tquery_text\nq1\thistory\n")
        qrels.write_text("query_id\tdocument_id\trelevance\nq1\ttrain-42-00000\t3\n")
        run.write_text("query_id\tdocument_id\trank\tscore\nq1\ttrain-42-00000\t1\t2.5\n")
        args = (self.database, self.generation, queries, qrels, run, "queries-v1", "judgments-v1", "lexical", 10)
        self.assertEqual(store_evaluation(*args), store_evaluation(*args))
        with sqlite3.connect(self.database) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM evaluation_runs").fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT count(*) FROM evaluation_judgments").fetchone()[0], 1)
            self.assertGreater(db.execute("SELECT count(*) FROM evaluation_metrics").fetchone()[0], 0)
        run.write_text("query_id\tdocument_id\trank\tscore\nq1\tmissing\t1\t2.5\n")
        with self.assertRaises(ValueError):
            store_evaluation(*args)
        with sqlite3.connect(self.database) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM evaluation_runs").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
