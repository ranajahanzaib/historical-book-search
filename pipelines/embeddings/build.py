"""Build or resume a passage embedding store."""

import argparse
import sys
from pathlib import Path

from folio_embeddings.models import DEFAULT_ENCODER, ENCODER_REVISION, Encoder
from folio_embeddings.pipeline import build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source", type=Path, required=True, help="Passage catalog SQLite file"
    )
    parser.add_argument(
        "--output", type=Path, required=True, help="Vector store SQLite file"
    )
    parser.add_argument("--model", default=DEFAULT_ENCODER)
    parser.add_argument("--revision", help="Commit or model revision to resolve")
    parser.add_argument("--profile", choices=["e5", "plain"], default="e5")
    parser.add_argument(
        "--device", choices=["auto", "cpu", "cuda", "mps"], default="auto"
    )
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--max-length", type=int, default=512)
    parser.add_argument("--local-only", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.batch_size <= 512:
        parser.error("batch size must be between 1 and 512")
    revision = args.revision or (
        ENCODER_REVISION if args.model == DEFAULT_ENCODER else "main"
    )
    encoder = Encoder(
        args.model,
        revision,
        args.profile,
        args.device,
        args.max_length,
        args.local_only,
    )
    manifest = build(
        args.source,
        args.output,
        encoder,
        args.batch_size,
        lambda n, total: print(f"Encoded {n}/{total}", file=sys.stderr),
    )
    print(manifest)


if __name__ == "__main__":
    main()
