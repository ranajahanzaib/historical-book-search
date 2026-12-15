"""Local encoding and reranking HTTP service."""

import argparse
import json
import sys
from collections import OrderedDict
from dataclasses import asdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import BoundedSemaphore, Lock
from urllib.parse import urlsplit

from .models import (
    DEFAULT_ENCODER,
    DEFAULT_RERANKER,
    ENCODER_REVISION,
    RERANKER_REVISION,
    Encoder,
    Reranker,
)

MAX_BODY = 16 * 1024 * 1024


class RequestError(ValueError):
    pass


class RerankingUnavailable(Exception):
    pass


class QueryCache:
    def __init__(self, encoder, capacity: int = 512):
        self.encoder = encoder
        self.capacity = capacity
        self.values: OrderedDict[str, list[float]] = OrderedDict()
        self.lock = Lock()

    def encode(self, queries: list[str], batch_size: int) -> list[list[float]]:
        with self.lock:
            missing = list(dict.fromkeys(q for q in queries if q not in self.values))
            if missing:
                vectors = self.encoder.encode(missing, "query", batch_size)
                if len(vectors) != len(missing):
                    raise ValueError("The encoder returned an incorrect number of vectors.")
                # Keep this request's vectors even when it exceeds the cache capacity.
                fresh = dict(zip(missing, vectors, strict=True))
            else:
                fresh = {}
            result = []
            for query in queries:
                vector = fresh[query] if query in fresh else self.values[query]
                result.append(vector)
                self.values[query] = vector
                self.values.move_to_end(query)
            while len(self.values) > self.capacity:
                self.values.popitem(last=False)
            return result


def texts(value, maximum: int, length: int) -> list[str]:
    if (
        not isinstance(value, list)
        or not 1 <= len(value) <= maximum
        or any(not isinstance(t, str) or not t.strip() or len(t) > length for t in value)
    ):
        raise RequestError("Invalid text list.")
    return value


class Service:
    def __init__(self, encoder, reranker=None, batch_size: int = 32):
        if not 1 <= batch_size <= 512:
            raise ValueError("Invalid batch size.")
        self.encoder = encoder
        self.reranker = reranker
        self.batch_size = batch_size
        self.cache = QueryCache(encoder)
        self.slots = BoundedSemaphore(4)

    def handle(self, path: str, body: dict) -> dict:
        if not isinstance(body, dict):
            raise RequestError("Expected a JSON object.")
        if path == "/encode/query":
            queries = texts(body.get("queries"), 512, 300)
            vectors = self.cache.encode(queries, self.batch_size)
            return {"vectors": vectors, "encoder": asdict(self.encoder.spec)}
        if path == "/encode/passages":
            passages = texts(body.get("passages"), 512, 32768)
            vectors = self.encoder.encode(passages, "passage", self.batch_size)
            return {"vectors": vectors, "encoder": asdict(self.encoder.spec)}
        if path == "/rerank":
            if self.reranker is None:
                raise RerankingUnavailable("Reranking is disabled.")
            query = texts([body.get("query")], 1, 300)[0]
            results = body.get("results")
            if not isinstance(results, list) or not 1 <= len(results) <= 1000:
                raise RequestError("Invalid results.")
            ids = []
            passages = []
            for result in results:
                if not isinstance(result, dict):
                    raise RequestError("Invalid result.")
                identifier = result.get("id")
                if not isinstance(identifier, str) or not identifier or len(identifier) > 80:
                    raise RequestError("Invalid result identifier.")
                ids.append(identifier)
                passages.append(texts([result.get("passage")], 1, 32768)[0])
            if len(set(ids)) != len(ids):
                raise RequestError("Duplicate result identifiers.")
            scores = self.reranker.score(query, passages, self.batch_size)
            return {"scores": [{"id": i, "score": s} for i, s in zip(ids, scores, strict=True)]}
        raise KeyError(path)

    def health(self) -> dict:
        reranker = (
            None
            if self.reranker is None
            else {
                "model": self.reranker.model_id,
                "revision": self.reranker.revision,
            }
        )
        return {"status": "ok", "encoder": asdict(self.encoder.spec), "reranker": reranker}


def handler_for(service: Service):
    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(15)

        def log_message(self, format, *args):
            pass

        def respond(self, status: int, body: dict):
            data = json.dumps(body, allow_nan=False, separators=(",", ":")).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if urlsplit(self.path).path == "/health":
                self.respond(200, service.health())
            else:
                self.respond(404, {"error": "Unknown endpoint."})

        def do_POST(self):
            path = urlsplit(self.path).path
            if path not in {"/encode/query", "/encode/passages", "/rerank"}:
                self.respond(404, {"error": "Unknown endpoint."})
                return
            try:
                length = int(self.headers.get("Content-Length", ""))
                if not 0 < length <= MAX_BODY or self.headers.get("Transfer-Encoding"):
                    raise ValueError("Invalid request size.")
                body = json.loads(self.rfile.read(length))
            except (ValueError, UnicodeError):
                self.respond(400, {"error": "Invalid JSON request or size."})
                return
            if not service.slots.acquire(blocking=False):
                self.respond(503, {"error": "The service is busy."})
                return
            try:
                result = service.handle(path, body)
            except RequestError as exc:
                self.respond(400, {"error": str(exc)})
            except RerankingUnavailable:
                self.respond(503, {"error": "Reranking is disabled."})
            except Exception:  # noqa: BLE001
                self.respond(503, {"error": "Model inference failed."})
            else:
                self.respond(200, result)
            finally:
                service.slots.release()

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=3040)
    parser.add_argument("--model", default=DEFAULT_ENCODER)
    parser.add_argument("--revision")
    parser.add_argument("--profile", choices=["e5", "plain"], default="e5")
    parser.add_argument("--max-length", type=int, default=512)
    parser.add_argument("--reranker", default=DEFAULT_RERANKER)
    parser.add_argument("--reranker-revision")
    parser.add_argument("--without-reranker", action="store_true")
    parser.add_argument("--device", choices=["auto", "cpu", "cuda", "mps"], default="auto")
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--local-only", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.batch_size <= 512:
        parser.error("batch size must be between 1 and 512")
    revision = args.revision or (ENCODER_REVISION if args.model == DEFAULT_ENCODER else "main")
    encoder = Encoder(
        args.model, revision, args.profile, args.device, args.max_length, args.local_only
    )
    reranker = None
    if not args.without_reranker:
        revision = args.reranker_revision or (
            RERANKER_REVISION if args.reranker == DEFAULT_RERANKER else "main"
        )
        reranker = Reranker(args.reranker, revision, args.device, args.local_only)
    with ThreadingHTTPServer(
        (args.host, args.port), handler_for(Service(encoder, reranker, args.batch_size))
    ) as server:
        print(f"Embedding service listening on {args.host}:{args.port}", file=sys.stderr)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
