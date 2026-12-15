"""Model loading, device selection and reproducible encoding settings."""

import json
import math
import re
from dataclasses import asdict, dataclass
from hashlib import sha256
from threading import Lock

DEFAULT_ENCODER = "intfloat/e5-small-v2"
ENCODER_REVISION = "ffb93f3bd4047442299a41ebb6fa998a38507c52"
DEFAULT_RERANKER = "cross-encoder/ms-marco-MiniLM-L6-v2"
RERANKER_REVISION = "233902d25c440f23af6f7d6e94d2946bac0bee0a"
COMMIT = re.compile(r"[0-9a-f]{40}")


def canonical(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def resolve_model(model: str, revision: str, local_only: bool = False) -> tuple[str, str]:
    if local_only:
        if not COMMIT.fullmatch(revision):
            raise ValueError("Local-only mode requires a resolved commit revision.")
        return model, revision
    from huggingface_hub import HfApi

    info = HfApi().model_info(model, revision=revision)
    if not info.id or not info.sha or not COMMIT.fullmatch(info.sha):
        raise ValueError("The model revision could not be resolved to a commit.")
    return info.id, info.sha


def select_device(requested: str) -> str:
    import torch

    available = {
        "cpu": True,
        "cuda": torch.cuda.is_available(),
        "mps": bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available()),
    }
    if requested == "auto":
        return next(device for device in ("cuda", "mps", "cpu") if available[device])
    if requested not in available or not available[requested]:
        raise ValueError(f"Requested device is unavailable: {requested}")
    return requested


@dataclass(frozen=True)
class EncoderSpec:
    model: str
    revision: str
    profile: str
    max_length: int = 512
    dimension: int = 0
    normalized: bool = True

    @property
    def key(self) -> str:
        return sha256(canonical(asdict(self)).encode()).hexdigest()


class Encoder:
    def __init__(
        self,
        model: str,
        revision: str,
        profile: str,
        device: str,
        max_length: int = 512,
        local_only: bool = False,
    ):
        if profile not in {"e5", "plain"} or max_length < 1:
            raise ValueError("Invalid encoding profile or maximum length.")
        from sentence_transformers import SentenceTransformer

        model, revision = resolve_model(model, revision, local_only)
        self.device = select_device(device)
        self.model = SentenceTransformer(
            model,
            revision=revision,
            device=self.device,
            trust_remote_code=False,
            local_files_only=local_only,
        )
        if max_length > self.model.max_seq_length:
            raise ValueError("Maximum length exceeds the model's supported sequence length.")
        self.model.max_seq_length = max_length
        get_dimension = getattr(self.model, "get_embedding_dimension", None)
        dimension = (
            get_dimension() if get_dimension else self.model.get_sentence_embedding_dimension()
        )
        if not dimension:
            raise ValueError("The model did not report its embedding dimension.")
        self.spec = EncoderSpec(model, revision, profile, max_length, dimension)
        self.lock = Lock()

    def encode(self, texts: list[str], role: str, batch_size: int = 32) -> list[list[float]]:
        if role not in {"query", "passage"} or batch_size < 1:
            raise ValueError("Invalid encoding role or batch size.")
        prefix = f"{role}: " if self.spec.profile == "e5" else ""
        with self.lock:
            vectors = self.model.encode(
                [prefix + text for text in texts],
                batch_size=batch_size,
                prompt="",
                normalize_embeddings=True,
                convert_to_numpy=True,
                show_progress_bar=False,
            ).tolist()
        if len(vectors) != len(texts):
            raise ValueError("The model returned an incorrect number of vectors.")
        for vector in vectors:
            if len(vector) != self.spec.dimension or not all(math.isfinite(v) for v in vector):
                raise ValueError("The model returned an invalid vector.")
        return vectors


class Reranker:
    def __init__(self, model: str, revision: str, device: str, local_only: bool = False):
        import torch
        from sentence_transformers import CrossEncoder

        self.model_id, self.revision = resolve_model(model, revision, local_only)
        self.device = select_device(device)
        self.model = CrossEncoder(
            self.model_id,
            revision=self.revision,
            device=self.device,
            trust_remote_code=False,
            local_files_only=local_only,
            activation_fn=torch.nn.Identity(),
        )
        self.lock = Lock()

    def score(self, query: str, passages: list[str], batch_size: int) -> list[float]:
        with self.lock:
            scores = self.model.predict(
                [(query, passage) for passage in passages],
                batch_size=batch_size,
                show_progress_bar=False,
                convert_to_numpy=True,
            ).tolist()
        if len(scores) != len(passages) or not all(
            isinstance(score, (float, int)) and math.isfinite(score) for score in scores
        ):
            raise ValueError("The reranker must return one finite score per passage.")
        return [float(score) for score in scores]
