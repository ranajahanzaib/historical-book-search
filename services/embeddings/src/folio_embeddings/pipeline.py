"""Resumable passage encoding into a versioned SQLite vector store."""

import re
import sqlite3
import struct
from collections.abc import Callable
from dataclasses import asdict
from hashlib import sha256
from pathlib import Path

from .models import EncoderSpec, canonical

PASSAGE_ID = re.compile(r"(train|validation|test)-[0-9]{1,8}-[0-9]{5,}")
SCHEMA = """
CREATE TABLE IF NOT EXISTS manifests (
 id TEXT PRIMARY KEY, generation TEXT NOT NULL, segmentation TEXT NOT NULL,
 encoder_json TEXT NOT NULL, source_count INTEGER NOT NULL, status TEXT NOT NULL,
 last_id TEXT NOT NULL DEFAULT '', encoded_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS vector_cache (
 encoder_key TEXT NOT NULL, text_sha256 TEXT NOT NULL, vector BLOB NOT NULL,
 PRIMARY KEY (encoder_key, text_sha256)
);
CREATE TABLE IF NOT EXISTS passages (
 manifest_id TEXT NOT NULL REFERENCES manifests(id), passage_id TEXT NOT NULL,
 text_sha256 TEXT NOT NULL, vector BLOB NOT NULL,
 PRIMARY KEY (manifest_id, passage_id)
);
"""


def digest(text: str) -> str:
    return sha256(text.encode("utf-8")).hexdigest()


def pack(vector: list[float], dimension: int) -> bytes:
    import math

    if len(vector) != dimension or not all(math.isfinite(v) for v in vector):
        raise ValueError("Invalid embedding dimension or value.")
    return struct.pack(f"<{dimension}f", *vector)


def build(
    source: Path,
    output: Path,
    encoder,
    batch_size: int = 32,
    progress: Callable[[int, int], None] | None = None,
) -> str:
    if not 1 <= batch_size <= 512 or encoder.spec.dimension < 1:
        raise ValueError("Invalid batch size or encoder dimension.")
    if source.resolve() == output.resolve():
        raise ValueError("The output must differ from the source catalog.")
    output.parent.mkdir(parents=True, exist_ok=True)
    src = sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)
    db = sqlite3.connect(output, timeout=30)
    try:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=FULL")
        db.executescript(SCHEMA)
        src.execute("BEGIN")
        meta = dict(src.execute("SELECT key,value FROM corpus_meta"))
        generation = meta.get("generation", "")
        if not re.fullmatch(r"[0-9a-f]{16}", generation):
            raise ValueError("The source catalog has no valid corpus generation.")
        segmentation = meta.get("segmentation_version", "line-groups-legacy-v1")
        total = src.execute("SELECT count(*) FROM passages").fetchone()[0]
        spec: EncoderSpec = encoder.spec
        manifest_data = {
            "generation": generation,
            "segmentation": segmentation,
            "encoder": asdict(spec),
            "format": "float32-le-v1",
        }
        manifest = digest(canonical(manifest_data))
        with db:
            db.execute(
                "INSERT OR IGNORE INTO manifests(id,generation,segmentation,encoder_json,source_count,status) "
                "VALUES(?,?,?,?,?,'building')",
                (manifest, generation, segmentation, canonical(asdict(spec)), total),
            )
        row = db.execute(
            "SELECT source_count,status,last_id,encoded_count FROM manifests WHERE id=?",
            (manifest,),
        ).fetchone()
        if row[0] != total:
            raise ValueError("The source catalog changed for this generation.")
        _, status, last, count = row
        stored = db.execute(
            "SELECT count(*) FROM passages WHERE manifest_id=?", (manifest,)
        ).fetchone()[0]
        if stored != count:
            raise ValueError("The checkpoint count is inconsistent.")
        if last:
            verified = 0
            prior = src.execute("SELECT id,text FROM passages WHERE id<=? ORDER BY id", (last,))
            for identifier, text in prior:
                recorded = db.execute(
                    "SELECT text_sha256 FROM passages WHERE manifest_id=? AND passage_id=?",
                    (manifest, identifier),
                ).fetchone()
                if not recorded or not isinstance(text, str) or digest(text) != recorded[0]:
                    raise ValueError("The source checkpoint changed.")
                verified += 1
            if verified != count:
                raise ValueError("The source checkpoint changed.")
        if status == "complete":
            if count != total:
                raise ValueError("The completed manifest count is inconsistent.")
            return manifest
        # A single ordered cursor avoids rescanning the full-text catalog for every batch.
        cursor = src.execute("SELECT id,text FROM passages WHERE id>? ORDER BY id", (last,))
        while batch := cursor.fetchmany(batch_size):
            if any(
                not isinstance(i, str)
                or not PASSAGE_ID.fullmatch(i)
                or not isinstance(t, str)
                or not t.strip()
                for i, t in batch
            ):
                raise ValueError("The source catalog contains an invalid passage.")
            hashes = [digest(text) for _, text in batch]
            vectors: dict[str, bytes] = {}
            missing: dict[str, str] = {}
            for (_, text), text_hash in zip(batch, hashes, strict=True):
                if text_hash in vectors or text_hash in missing:
                    continue
                cached = db.execute(
                    "SELECT vector FROM vector_cache WHERE encoder_key=? AND text_sha256=?",
                    (spec.key, text_hash),
                ).fetchone()
                if cached:
                    if len(cached[0]) != 4 * spec.dimension:
                        raise ValueError("The cached vector has an invalid dimension.")
                    vectors[text_hash] = cached[0]
                else:
                    missing[text_hash] = text
            if missing:
                encoded = encoder.encode(list(missing.values()), "passage", batch_size)
                if len(encoded) != len(missing):
                    raise ValueError("The encoder returned the wrong number of vectors.")
                vectors.update(
                    (key, pack(vector, spec.dimension))
                    for key, vector in zip(missing, encoded, strict=True)
                )
            with db:
                db.execute("BEGIN IMMEDIATE")
                current = db.execute(
                    "SELECT last_id,encoded_count,status FROM manifests WHERE id=?", (manifest,)
                ).fetchone()
                if current != (last, count, "building"):
                    raise ValueError("Another process advanced this checkpoint.")
                db.executemany(
                    "INSERT OR IGNORE INTO vector_cache VALUES(?,?,?)",
                    ((spec.key, key, vectors[key]) for key in missing),
                )
                db.executemany(
                    "INSERT INTO passages VALUES(?,?,?,?)",
                    (
                        (manifest, pid, text_hash, vectors[text_hash])
                        for (pid, _), text_hash in zip(batch, hashes, strict=True)
                    ),
                )
                last = batch[-1][0]
                count += len(batch)
                db.execute(
                    "UPDATE manifests SET last_id=?,encoded_count=? WHERE id=?",
                    (last, count, manifest),
                )
            if progress:
                progress(count, total)
        if count != total:
            raise ValueError("The source catalog count changed during encoding.")
        with db:
            changed = db.execute(
                "UPDATE manifests SET status='complete' WHERE id=? AND last_id=? "
                "AND encoded_count=? AND status='building'",
                (manifest, last, count),
            ).rowcount
            if changed != 1:
                raise ValueError("Another process changed the manifest.")
        return manifest
    finally:
        src.close()
        db.close()
