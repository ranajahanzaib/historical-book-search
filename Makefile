PROFILE ?= dev
COUNT ?= 100
PORT ?= 3006
K ?= 10

.PHONY: search-index setup download import dev build lint typecheck verify-citations evaluate status down
setup:
	pnpm install --frozen-lockfile

download import:
	python3 scripts/prepare_corpus.py --profile $(PROFILE) --count $(COUNT)

dev:
	PORT=$(PORT) sh scripts/dev.sh

search-index:
	sh scripts/prepare_search.sh

build:
	pnpm build

lint:
	pnpm lint

typecheck:
	pnpm typecheck

verify-citations:
	python3 scripts/verify_citations.py

evaluate:
	@test -n "$(QRELS)" -a -n "$(RUN)" -a -n "$(CORPUS_GENERATION)" -a -n "$(QUERY_SET_VERSION)" -a -n "$(JUDGMENT_VERSION)" -a -n "$(RETRIEVAL_CONFIG)" || (echo "Set QRELS, RUN, CORPUS_GENERATION, QUERY_SET_VERSION, JUDGMENT_VERSION, and RETRIEVAL_CONFIG"; exit 2)
	python3 scripts/evaluate.py --qrels "$(QRELS)" --run "$(RUN)" --k "$(K)" --corpus-generation "$(CORPUS_GENERATION)" --query-set-version "$(QUERY_SET_VERSION)" --judgment-version "$(JUDGMENT_VERSION)" --retrieval-config "$(RETRIEVAL_CONFIG)" $(if $(OUTPUT),--output "$(OUTPUT)",)

status:
	curl -fsS http://localhost:$(PORT)/api/health

down:
	pkill -f 'next dev' || true
