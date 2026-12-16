# Deployment and operations

The repository provides a reproducible local development stack and commands to build the web app and Rust search service. It does not include a container image, infrastructure-as-code, managed hosting configuration, or a one-command production release. The instructions below describe the components and a single-host arrangement; production capacity and full-corpus resource requirements have not been measured.

## Build the corpus and index

Acquire the desired corpus and construct its manifest, SQLite catalog, and Tantivy index:

```bash
make download PROFILE=dev COUNT=100
make search-index
```

For a complete import, use `make download PROFILE=full`; allow for the full source corpus and derived databases/indexes on persistent storage. Do not assume the development profile's resource use scales linearly. Keep `data/raw/`, `data/manifests/`, `data/processed/`, and `data/indexes/` together and back them up as a generation-consistent set.

## Development stack

```bash
make setup
make download PROFILE=dev COUNT=100
make dev
```

The script starts the Rust search service at `127.0.0.1:3010`, the Go API at `127.0.0.1:3020`, and Next.js at port `3006` by default. It shuts down the services it started when Next.js exits. Configure `PORT`, `FOLIO_SEARCH_ADDR`, and `FOLIO_API_ADDR` to change local listeners. See [API configuration](api.md#run-locally).

## Manual built deployment

On a host with the required runtimes and corpus files, build the web app and services:

```bash
pnpm install --frozen-lockfile
pnpm build
cargo build --release --locked -p folio-search
cd services/api && go build -o ../../target/folio-api ./cmd/server
```

Start the Rust search binary with the active Tantivy index directory and `data/raw/pg19`. Start the Go API with `-root` set to the repository data root and `FOLIO_SEARCH_URL` pointing to the search listener. Start the Next server with `FOLIO_API_URL` pointing to the Go API. `pnpm --dir apps/web start` serves the built web app on port 3006 by default.

Bind the Rust and Go listeners to loopback or a private network. Put TLS and public request filtering in a trusted reverse proxy in front of the web app. Do not expose the internal search service or local embedding service directly to the public internet. Set `FOLIO_PUBLIC_ORIGIN` to the public HTTPS origin so generated citation permalinks use the externally reachable host. Configure `FOLIO_CORS_ORIGINS` only for the browser origins that need API access.

## Data and health

Persist raw books, manifests, corpus metadata, passage SQLite, optional Gutenberg metadata SQLite, and the generation-specific Tantivy index. Rebuild the index into a new directory and switch services together; never replace an index while it is open. The API validates active corpus metadata and source checksums when serving source text and citations.

Check `/api/health` through the web app and `/api/v1/system` on the Go API. The Rust search service exposes `/health`. Use `make status` for the default local web endpoint. Set rate limits and enforce client limits at a trusted proxy; the Go service deliberately does not trust forwarded client-address headers.
