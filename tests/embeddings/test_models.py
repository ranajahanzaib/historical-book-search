import os
from dataclasses import asdict
from threading import Lock
from types import SimpleNamespace

import pytest
from folio_embeddings.models import (
    DEFAULT_ENCODER,
    DEFAULT_RERANKER,
    ENCODER_REVISION,
    RERANKER_REVISION,
    Encoder,
    EncoderSpec,
    Reranker,
    resolve_model,
    select_device,
)


class Array:
    def __init__(self, values):
        self.values = values

    def tolist(self):
        return self.values


def test_encoding_profiles_and_validation():
    class Model:
        def encode(self, values, **options):
            self.values = values
            assert options["normalize_embeddings"] is True
            assert options["prompt"] == ""
            return Array([[1.0, 0.0] for _ in values])

    encoder = Encoder.__new__(Encoder)
    encoder.spec = EncoderSpec("test/model", "a" * 40, "e5", dimension=2)
    encoder.model = Model()
    encoder.lock = Lock()
    assert encoder.encode(["hello"], "query") == [[1.0, 0.0]]
    assert encoder.model.values == ["query: hello"]
    encoder.encode(["hello"], "passage")
    assert encoder.model.values == ["passage: hello"]
    with pytest.raises(ValueError):
        encoder.encode(["hello"], "unknown")


def test_device_selection(monkeypatch):
    import sys

    torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: True),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: True)),
    )
    monkeypatch.setitem(sys.modules, "torch", torch)
    assert select_device("auto") == "cuda"
    assert select_device("mps") == "mps"
    torch.cuda.is_available = lambda: False
    assert select_device("auto") == "mps"
    with pytest.raises(ValueError, match="unavailable"):
        select_device("cuda")
    torch.backends.mps.is_available = lambda: False
    assert select_device("auto") == "cpu"


def test_resolved_model_identity(monkeypatch):
    import sys

    class Hub:
        def model_info(self, model, revision):
            assert (model, revision) == ("old/name", "main")
            return SimpleNamespace(id="new/name", sha="a" * 40)

    monkeypatch.setitem(sys.modules, "huggingface_hub", SimpleNamespace(HfApi=Hub))
    assert resolve_model("old/name", "main") == ("new/name", "a" * 40)
    assert resolve_model("new/name", "a" * 40, local_only=True) == (
        "new/name",
        "a" * 40,
    )
    with pytest.raises(ValueError, match="resolved commit"):
        resolve_model("new/name", "main", local_only=True)


@pytest.mark.skipif(
    os.environ.get("FOLIO_TEST_MODELS") != "1", reason="Requires downloaded models"
)
def test_real_models():
    encoder = Encoder(DEFAULT_ENCODER, ENCODER_REVISION, "e5", "cpu")
    query = encoder.encode(["What is music?"], "query")
    passages = encoder.encode(
        ["Music is an art.", "The ship crossed the sea."], "passage"
    )
    assert len(query[0]) == len(passages[0]) == asdict(encoder.spec)["dimension"]
    reranker = Reranker(DEFAULT_RERANKER, RERANKER_REVISION, "cpu")
    scores = reranker.score(
        "What is music?", ["Music is an art.", "The ship crossed the sea."], 2
    )
    assert len(scores) == 2
