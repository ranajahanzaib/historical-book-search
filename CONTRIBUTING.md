# Contributing

Contributions to Folio Index are welcome. Bug reports, documentation updates, and focused improvements are useful.

## Development setup

Requirements and the local corpus setup are documented in the [README](README.md). Install dependencies with `make setup`. The development corpus is optional for frontend-only changes.

Before opening a pull request, run the checks relevant to the change:

```bash
make typecheck
make lint
make build
python3 -m py_compile scripts/*.py
```

For changes to ingestion or citation offsets, also run `make verify-citations` against an imported corpus. Include tests for new behavior when practical and describe any checks that could not be run.

## Pull requests

Use a focused branch and explain the change, its motivation, and how it was verified. Update user-facing documentation when behavior or setup changes. Do not include downloaded book texts, generated indexes, credentials, or unrelated changes.

The project source code uses the MIT License. Dataset files are downloaded from their source repositories and remain subject to those sources' terms; see [dataset provenance](docs/dataset.md).
