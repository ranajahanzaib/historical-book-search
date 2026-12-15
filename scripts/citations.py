#!/usr/bin/env python3
"""Resolve, verify and format versioned PG-19 passage citations."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sqlite3
from pathlib import Path
from urllib.parse import urlencode, urlsplit

ROOT = Path(__file__).resolve().parents[1]
SEGMENTATION_VERSION = "line-groups-v1"
LEGACY_SEGMENTATION_VERSION = "line-groups-legacy-v1"
FORMATS = ("text", "markdown", "bibtex", "ris", "csl-json", "apa", "mla", "chicago")
ID_PATTERN = re.compile(r"(train|validation|test)-(\d{1,8})-(\d{5,})\Z")


class CitationError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def one_line(value: object) -> str:
    return normalize(str(value))


def bib_escape(value: object) -> str:
    replacements = {"\\": r"\textbackslash{}", "{": r"\{", "}": r"\}", "&": r"\&",
                    "%": r"\%", "$": r"\$", "#": r"\#", "_": r"\_",
                    "^": r"\textasciicircum{}", "~": r"\textasciitilde{}"}
    return "".join(replacements.get(char, char) for char in one_line(value))


def format_citations(book: dict, passage: dict, permalink: str, source_url: str) -> dict[str, str]:
    title = one_line(book["title"])
    year = book.get("publication_date")
    authors = [one_line(author) for author in book.get("authors", []) if isinstance(author, str) and author.strip()]
    author = "; ".join(authors)
    location = f"PG-19 {book['split']}, paragraph {passage['paragraph']}, characters {passage['start']}–{passage['end']}"
    heading = f"{author}. " if author else ""
    date = f" ({year})" if year else ""
    text = f"{heading}{title}{date}. {location}. {permalink}"
    markdown_title = re.sub(r"([\\\[\]*_])", r"\\\1", title)
    markdown = f"{heading}[{markdown_title}]({permalink}){date}. {location}."
    fields = [("title", title)]
    if authors:
        fields.append(("author", " and ".join(authors)))
    if year:
        fields.append(("year", year))
    fields.extend([("url", permalink), ("note", location), ("howpublished", source_url)])
    key = re.sub(r"[^A-Za-z0-9-]", "", passage["id"])
    bibtex = "@misc{" + key + ",\n" + ",\n".join(f"  {name} = {{{bib_escape(value)}}}" for name, value in fields) + "\n}"
    ris_lines = ["TY  - BOOK", f"ID  - {passage['id']}", f"TI  - {title}"]
    ris_lines.extend(f"AU  - {name}" for name in authors)
    if year:
        ris_lines.append(f"PY  - {year}")
    ris_lines.extend([f"N1  - {location}", f"UR  - {permalink}", f"L1  - {source_url}", "ER  - "])
    csl = {"id": passage["id"], "type": "book", "title": title, "URL": permalink,
           "note": location}
    if authors:
        # Literal names preserve the supplied form without guessing name parts.
        csl["author"] = [{"literal": name} for name in authors]
    if year:
        csl["issued"] = {"date-parts": [[year]]}
    locator = f"para. {passage['paragraph']}"
    apa = f"{author} ({year or 'n.d.'}). {title}. {permalink} ({locator})" if author else (
        f"{title}. ({year or 'n.d.'}). {permalink} ({locator})")
    mla = f"{heading}{title}. {str(year) + '. ' if year else ''}{locator}. {permalink}"
    chicago = f"{heading}{title}. {str(year) + '. ' if year else 'n.d. '}{locator}. {permalink}"
    return {"text": text, "markdown": markdown, "bibtex": bibtex, "ris": "\n".join(ris_lines) + "\n",
            "csl-json": json.dumps(csl, ensure_ascii=False, indent=2), "apa": apa, "mla": mla, "chicago": chicago}


class CitationStore:
    def __init__(self, root: Path = ROOT):
        self.root = root
        try:
            self.corpus = json.loads((root / "data/processed/corpus.json").read_text(encoding="utf-8"))
            self.generation = self.corpus["generation"]
            self.segmentation = self.corpus.get("segmentation_version", LEGACY_SEGMENTATION_VERSION)
            profile = self.corpus["profile"]
            if profile not in {"dev", "research", "full"}:
                raise ValueError("Invalid corpus profile")
            manifest = json.loads((root / f"data/manifests/pg19-{profile}.json").read_text(encoding="utf-8"))
            # Older manifests used only source hashes. New generations also
            # include the segmentation version.
            generation_parts = [b["sha256"] for b in manifest["selected"]]
            if "segmentation_version" in self.corpus:
                generation_parts.insert(0, self.segmentation)
            manifest_generation = digest("\n".join(generation_parts).encode())[:16]
            if manifest_generation != self.generation or manifest.get("generation", self.generation) != self.generation:
                raise ValueError("Corpus manifest generation differs")
            self.books = {(b["split"], b["book_id"]): b for b in self.corpus["book_records"]}
            self.sources = {(b["split"], b["book_id"]): b for b in manifest["selected"]}
            self.db = sqlite3.connect(f"file:{root / 'data/indexes/pg19-search.sqlite'}?mode=ro", uri=True)
            self.db.row_factory = sqlite3.Row
            index_generation = self.db.execute("SELECT value FROM corpus_meta WHERE key='generation'").fetchone()
            if not index_generation or index_generation[0] != self.generation:
                self.db.close()
                raise ValueError("Search index generation differs")
            if "segmentation_version" in self.corpus:
                index_segmentation = self.db.execute("SELECT value FROM corpus_meta WHERE key='segmentation_version'").fetchone()
                if not index_segmentation or index_segmentation[0] != self.segmentation:
                    self.db.close()
                    raise ValueError("Search index segmentation differs")
        except (OSError, ValueError, KeyError, sqlite3.Error) as exc:
            raise CitationError(503, "The local corpus, manifest or search index is unavailable or inconsistent.") from exc
        self.cached_key = None
        self.cached_source = ""

    def close(self):
        self.db.close()

    def source_for(self, key: tuple[str, str]) -> tuple[dict, str]:
        record = self.sources.get(key)
        if not record or not re.fullmatch(r"[0-9]{1,8}", key[1]) or key[0] not in {"train", "validation", "test"}:
            raise CitationError(409, "The source manifest does not contain this book.")
        if self.cached_key != key:
            try:
                raw = (self.root / "data/raw/pg19" / key[0] / f"{key[1]}.txt").read_bytes()
                if digest(raw) != record["sha256"]:
                    raise CitationError(409, "The source checksum differs from the recorded version.")
                self.cached_source = raw.decode("utf-8")
                self.cached_key = key
            except (OSError, UnicodeError, KeyError) as exc:
                raise CitationError(503, "The recorded source text is unavailable.") from exc
        return record, self.cached_source

    def verify_row(self, row: sqlite3.Row) -> tuple[dict, dict, str]:
        key = (row["split"], row["book_id"])
        book = self.books.get(key)
        if not book:
            raise CitationError(409, "The passage book is missing from the active corpus.")
        record, source = self.source_for(key)
        start, end = row["start"], row["end"]
        if not (isinstance(start, int) and isinstance(end, int) and 0 <= start < end <= len(source)) or normalize(source[start:end]) != normalize(row["text"]):
            raise CitationError(409, "The indexed passage no longer matches its source offsets.")
        return book, record, source

    def resolve(self, passage_id: str, version: dict[str, str] | None = None, origin: str = "") -> dict:
        if not ID_PATTERN.fullmatch(passage_id):
            raise CitationError(400, "Invalid passage identifier.")
        if version is not None and (set(version) != {"generation", "source", "ref"} or
                not re.fullmatch(r"[0-9a-f]{16}", version["generation"]) or
                not re.fullmatch(r"[0-9a-f]{64}", version["source"]) or
                not re.fullmatch(r"[0-9a-f]{64}", version["ref"])):
            raise CitationError(400, "A complete generation, source checksum and passage reference are required.")
        if version and version["generation"] != self.generation:
            raise CitationError(409, "This citation belongs to a different corpus generation. Its original version is unavailable.")
        row = self.db.execute("SELECT id, book_id, title, publication_date, split, text, start, end FROM passages WHERE id = ?", (passage_id,)).fetchone()
        if not row:
            if version:
                raise CitationError(409, "This passage is no longer available in the recorded segmentation.")
            raise CitationError(404, "This passage is not present in the active corpus.")
        book, record, source = self.verify_row(row)
        if version and version["source"] != record["sha256"]:
            raise CitationError(409, "The source text has changed since this citation was created.")
        start, end = row["start"], row["end"]
        ref = digest(json.dumps([self.segmentation, passage_id, start, end, normalize(row["text"])],
                                ensure_ascii=False, separators=(",", ":")).encode())
        if version and version["ref"] != ref:
            raise CitationError(409, "The passage segmentation or text has changed since this citation was created.")
        params = {"generation": self.generation, "source": record["sha256"], "ref": ref}
        if origin:
            parsed = urlsplit(origin)
            if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
                raise CitationError(400, "Invalid citation origin.")
        permalink = f"{origin.rstrip('/')}/citations/{passage_id}?{urlencode(params)}"
        paragraph = 1 + len(re.findall(r"\r?\n[^\S\r\n]*\r?\n(?:[^\S\r\n]*\r?\n)*", source[:start]))
        passage = {"id": passage_id, "start": start, "end": end, "text": source[start:end],
                   "paragraph": paragraph, "reference": ref}
        source_url = record["source_url"]
        if record.get("generation"):
            source_url += ("&" if "?" in source_url else "?") + urlencode({"generation": record["generation"]})
        return {"book": book, "passage": passage, "generation": self.generation,
                "segmentation_version": self.segmentation, "source_checksum": record["sha256"],
                "source_url": source_url, "permalink": permalink,
                "formats": format_citations(book, passage, permalink, source_url)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("id")
    parser.add_argument("--generation")
    parser.add_argument("--source")
    parser.add_argument("--ref")
    parser.add_argument("--origin", default="http://localhost:3006")
    args = parser.parse_args()
    version = {k: v for k, v in (("generation", args.generation), ("source", args.source), ("ref", args.ref)) if v is not None}
    store = None
    try:
        store = CitationStore()
        result = store.resolve(args.id, version if version else None, args.origin)
        print(json.dumps(result, ensure_ascii=False))
    except CitationError as exc:
        print(json.dumps({"error": str(exc), "status": exc.status}))
    finally:
        if store:
            store.close()


if __name__ == "__main__":
    main()
