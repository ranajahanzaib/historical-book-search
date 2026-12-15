import sqlite3
import struct
from dataclasses import replace
from pathlib import Path

import pytest
from folio_embeddings.models import EncoderSpec
from folio_embeddings.pipeline import build


class TestEncoder:
    __test__ = False

    def __init__(self):
        self.spec = EncoderSpec("test/encoder", "a" * 40, "plain", dimension=2)
        self.calls = []

    def encode(self, texts, role, batch_size):
        self.calls.append((list(texts), role, batch_size))
        return [[float(len(text)), 1.0] for text in texts]


def catalog(path: Path, rows, generation="a" * 16):
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE corpus_meta(key TEXT PRIMARY KEY,value TEXT)")
        db.execute("INSERT INTO corpus_meta VALUES('generation',?)", (generation,))
        db.execute("CREATE TABLE passages(id TEXT PRIMARY KEY,text TEXT)")
        db.executemany("INSERT INTO passages VALUES(?,?)", rows)


def test_resume_cache_and_manifest(tmp_path):
    source, output = tmp_path / "source.sqlite", tmp_path / "vectors.sqlite"
    catalog(
        source,
        [
            (f"train-42-{i:05}", text)
            for i, text in enumerate(["first", "second", "first", "fourth"])
        ],
    )
    encoder = TestEncoder()

    def interrupt(count, total):
        assert total == 4
        if count == 2:
            raise RuntimeError("interrupted")

    with pytest.raises(RuntimeError, match="interrupted"):
        build(source, output, encoder, 2, interrupt)
    with sqlite3.connect(output) as db:
        assert db.execute("SELECT status,encoded_count FROM manifests").fetchone() == (
            "building",
            2,
        )
    manifest = build(source, output, encoder, 2)
    assert encoder.calls == [
        (["first", "second"], "passage", 2),
        (["fourth"], "passage", 2),
    ]
    with sqlite3.connect(output) as db:
        assert db.execute("SELECT status,encoded_count FROM manifests").fetchone() == (
            "complete",
            4,
        )
        assert db.execute("SELECT count(*) FROM vector_cache").fetchone()[0] == 3
        blob = db.execute(
            "SELECT vector FROM passages WHERE passage_id='train-42-00000'"
        ).fetchone()[0]
        assert struct.unpack("<2f", blob) == (5.0, 1.0)
    assert build(source, output, encoder, 1) == manifest
    assert len(encoder.calls) == 2

    encoder.spec = replace(encoder.spec, revision="b" * 40)
    assert build(source, output, encoder, 2) != manifest
    assert len(encoder.calls) == 4


def test_cache_reused_across_generations(tmp_path):
    first, second, output = (
        tmp_path / n for n in ("a.sqlite", "b.sqlite", "out.sqlite")
    )
    rows = [("train-42-00000", "same")]
    catalog(first, rows)
    catalog(second, rows, "b" * 16)
    encoder = TestEncoder()
    assert build(first, output, encoder) != build(second, output, encoder)
    assert len(encoder.calls) == 1


def test_rejects_changed_checkpoint_and_invalid_vectors(tmp_path):
    source, output = tmp_path / "source.sqlite", tmp_path / "out.sqlite"
    catalog(source, [("train-42-00000", "first"), ("train-42-00001", "second")])
    encoder = TestEncoder()

    def stop(count, total):
        raise RuntimeError("stop")

    with pytest.raises(RuntimeError):
        build(source, output, encoder, 1, stop)
    with sqlite3.connect(source) as db:
        db.execute("UPDATE passages SET text='changed' WHERE id='train-42-00000'")
    with pytest.raises(ValueError, match="checkpoint changed"):
        build(source, output, encoder, 1)

    class Invalid(TestEncoder):
        def encode(self, texts, role, batch_size):
            return [[float("nan"), 1.0] for _ in texts]

    other = tmp_path / "invalid.sqlite"
    with pytest.raises(ValueError, match="Invalid embedding"):
        build(source, other, Invalid(), 2)
    with sqlite3.connect(other) as db:
        assert db.execute("SELECT count(*) FROM passages").fetchone()[0] == 0
        assert db.execute("SELECT encoded_count FROM manifests").fetchone()[0] == 0


def test_source_validation(tmp_path):
    source, output = tmp_path / "source.sqlite", tmp_path / "out.sqlite"
    catalog(source, [("../bad", "text")])
    with pytest.raises(ValueError, match="invalid passage"):
        build(source, output, TestEncoder())
    with pytest.raises(ValueError, match="batch size"):
        build(source, output, TestEncoder(), 0)


def test_completed_manifest_detects_earlier_source_changes(tmp_path):
    source, output = tmp_path / "source.sqlite", tmp_path / "out.sqlite"
    catalog(source, [("train-42-00000", "first"), ("train-42-00001", "second")])
    encoder = TestEncoder()
    build(source, output, encoder)
    with sqlite3.connect(source) as db:
        db.execute("UPDATE passages SET text='changed' WHERE id='train-42-00000'")
    with pytest.raises(ValueError, match="checkpoint changed"):
        build(source, output, encoder)
