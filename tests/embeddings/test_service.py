import json
from dataclasses import asdict
from http.server import ThreadingHTTPServer
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest
from folio_embeddings.models import EncoderSpec
from folio_embeddings.server import (
    QueryCache,
    RerankingUnavailable,
    Service,
    handler_for,
)


class Encoder:
    spec = EncoderSpec("test/encoder", "a" * 40, "plain", dimension=2)

    def __init__(self):
        self.calls = []

    def encode(self, values, role, batch_size):
        self.calls.append((values, role, batch_size))
        return [[float(len(v)), 1.0] for v in values]


class Reranker:
    model_id = "test/reranker"
    revision = "b" * 40

    def score(self, query, passages, batch_size):
        return [float(len(query) + len(p)) for p in passages]


def test_query_cache_batches_and_evicts():
    encoder = Encoder()
    cache = QueryCache(encoder, capacity=2)
    assert cache.encode(["one", "one", "two"], 2) == [[3.0, 1.0]] * 3
    assert encoder.calls == [(["one", "two"], "query", 2)]
    cache.encode(["three"], 2)
    cache.encode(["one"], 2)
    assert len(encoder.calls) == 3


def test_endpoints_and_validation():
    encoder = Encoder()
    service = Service(encoder, Reranker(), batch_size=4)
    assert service.health()["encoder"] == asdict(encoder.spec)
    assert service.handle("/encode/query", {"queries": ["question"]})["vectors"] == [
        [8.0, 1.0]
    ]
    service.handle("/encode/query", {"queries": ["question"]})
    assert len(encoder.calls) == 1
    service.handle("/encode/passages", {"passages": ["question"]})
    assert encoder.calls[-1][1] == "passage"
    assert service.handle(
        "/rerank",
        {
            "query": "q",
            "results": [
                {"id": "p1", "passage": "abc"},
                {"id": "p2", "passage": "x"},
            ],
        },
    ) == {"scores": [{"id": "p1", "score": 4.0}, {"id": "p2", "score": 2.0}]}
    with pytest.raises(ValueError):
        service.handle("/encode/query", {"queries": [" "]})
    with pytest.raises(ValueError):
        service.handle(
            "/rerank",
            {
                "query": "q",
                "results": [
                    {"id": "p", "passage": "a"},
                    {"id": "p", "passage": "b"},
                ],
            },
        )
    with pytest.raises(RerankingUnavailable):
        Service(encoder).handle("/rerank", {})


def test_http_contract():
    server = ThreadingHTTPServer(
        ("127.0.0.1", 0), handler_for(Service(Encoder(), Reranker()))
    )
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        with urlopen(base + "/health") as response:
            assert json.load(response)["status"] == "ok"
        request = Request(
            base + "/encode/query",
            data=b'{"queries":["hello"]}',
            headers={"Content-Type": "application/json"},
        )
        with urlopen(request) as response:
            assert json.load(response)["vectors"] == [[5.0, 1.0]]
        with pytest.raises(HTTPError) as error:
            urlopen(Request(base + "/encode/query", data=b"not-json"))
        assert error.value.code == 400
        with pytest.raises(HTTPError) as error:
            urlopen(base + "/missing")
        assert error.value.code == 404
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_inference_errors_are_unavailable():
    class FailingEncoder(Encoder):
        def encode(self, values, role, batch_size):
            raise ValueError("private model error")

    server = ThreadingHTTPServer(
        ("127.0.0.1", 0), handler_for(Service(FailingEncoder()))
    )
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        request = Request(
            f"http://127.0.0.1:{server.server_port}/encode/query",
            data=b'{"queries":["hello"]}',
        )
        with pytest.raises(HTTPError) as error:
            urlopen(request)
        assert error.value.code == 503
        assert b"private model error" not in error.value.read()
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
