"""Validate Rust source offsets using Python Unicode and UTF-8 indexing."""
import json
import sys
from pathlib import Path

source = Path(sys.argv[1]).read_bytes().decode("utf-8")
doc = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
tokens = doc["tokens"]


def position(p):
    prefix = source[:p["character"]]
    assert len(prefix.encode("utf-8")) == p["byte"]
    assert len(prefix.encode("utf-16-le")) // 2 == p["utf16"]


def span(s):
    position(s["start"])
    position(s["end"])
    start, end = s["start"]["character"], s["end"]["character"]
    assert start <= end
    first = sum(t["end"]["character"] <= start for t in tokens)
    last = first if start == end else sum(t["start"]["character"] < end for t in tokens)
    assert s["tokens"] == {"start": first, "end": last}
    return source[start:end]


for token in tokens:
    position(token["start"])
    position(token["end"])
for group in ("sections", "paragraphs", "sentences"):
    for item in doc["structure"][group]:
        span(item["span"])
for passage in doc["passages"]:
    assert span(passage["span"]) == passage["text"]
ranges = doc["normalized_source_ranges"]
assert len(ranges) == len(doc["normalized_text"])
assert all(0 <= r["start"] < r["end"] <= len(source) for r in ranges)
print("Python offsets verified")
