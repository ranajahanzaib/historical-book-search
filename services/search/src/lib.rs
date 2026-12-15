//! Internal HTTP service for lexical search and source quotation verification.
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use folio_citations::{MatchMode, find_quotes, read_verified};
use folio_indexer::Catalog;
use folio_retrieval::{SearchRequest, Searcher};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

pub struct AppState {
    searcher: Searcher,
    catalog: Catalog,
    raw_root: PathBuf,
}

pub fn router(index_path: &Path, raw_root: &Path) -> folio_indexer::Result<Router> {
    let (index, catalog) = folio_indexer::open(index_path)?;
    if catalog
        .sources
        .iter()
        .any(|s| !folio_indexer::valid_source(s))
    {
        return Err("Invalid source in index catalog.".into());
    }
    let state = Arc::new(AppState {
        searcher: Searcher::new(index)?,
        catalog,
        raw_root: raw_root.into(),
    });
    Ok(Router::new()
        .route("/health", get(health))
        .route("/internal/search", post(search))
        .route("/internal/quotations", post(quotations))
        .with_state(state))
}

type ApiError = (StatusCode, Json<Value>);
fn error(status: StatusCode, message: impl ToString) -> ApiError {
    (status, Json(json!({ "error": message.to_string() })))
}

async fn health(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(
        json!({ "status": "ok", "generation": state.catalog.generation, "index_version": state.catalog.version, "metadata_snapshot": state.catalog.metadata_snapshot }),
    )
}

async fn search(
    State(state): State<Arc<AppState>>,
    Json(request): Json<SearchRequest>,
) -> Result<Json<Value>, ApiError> {
    let generation = state.catalog.generation.clone();
    let result = tokio::task::spawn_blocking(move || {
        state.searcher.search(&request).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| error(StatusCode::INTERNAL_SERVER_ERROR, "Search worker failed."))?
    .map_err(|e| error(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(
        json!({ "results": result.results, "total": result.total, "generation": generation }),
    ))
}

#[derive(Deserialize)]
struct QuoteRequest {
    book_id: Option<String>,
    split: Option<String>,
    quote: String,
    mode: MatchMode,
    #[serde(default)]
    max_distance: usize,
    #[serde(default = "quote_limit")]
    limit: usize,
}
#[derive(Serialize)]
struct BookQuote {
    book_id: String,
    split: String,
    source_sha256: String,
    #[serde(flatten)]
    quotation: folio_citations::QuoteMatch,
}
fn quote_limit() -> usize {
    10
}

async fn quotations(
    State(state): State<Arc<AppState>>,
    Json(request): Json<QuoteRequest>,
) -> Result<Json<Value>, ApiError> {
    if !(1..=100).contains(&request.limit)
        || request.max_distance > 3
        || request.quote.trim().is_empty()
        || request.quote.chars().count() > 256
    {
        return Err(error(StatusCode::BAD_REQUEST, "Invalid quotation options."));
    }
    let sources: Vec<_> = state
        .catalog
        .sources
        .iter()
        .filter(|s| {
            request.book_id.as_ref().is_none_or(|id| id == &s.book_id)
                && request.split.as_ref().is_none_or(|split| split == &s.split)
        })
        .cloned()
        .collect();
    if sources.is_empty() {
        return Err(error(
            StatusCode::NOT_FOUND,
            "No matching books in this index.",
        ));
    }
    let root = state.raw_root.clone();
    let result = tokio::task::spawn_blocking(move || {
        let mut matches = Vec::new();
        for source in sources {
            let path = root
                .join(&source.split)
                .join(format!("{}.txt", source.book_id));
            let text = read_verified(&path, &source.sha256, source.size_bytes)
                .map_err(|e| (false, e.to_string()))?;
            let found = find_quotes(
                &text,
                &request.quote,
                request.mode,
                request.max_distance,
                request.limit,
            )
            .map_err(|e| (true, e.to_string()))?;
            for quotation in found {
                matches.push(BookQuote {
                    book_id: source.book_id.clone(),
                    split: source.split.clone(),
                    source_sha256: source.sha256.clone(),
                    quotation,
                });
            }
            matches.sort_by(|a, b| {
                (
                    a.quotation.distance,
                    &a.split,
                    &a.book_id,
                    a.quotation.span.start.byte,
                )
                    .cmp(&(
                        b.quotation.distance,
                        &b.split,
                        &b.book_id,
                        b.quotation.span.start.byte,
                    ))
            });
            matches.truncate(request.limit);
            if matches!(request.mode, MatchMode::Exact) && matches.len() == request.limit {
                break;
            }
        }
        Ok::<_, (bool, String)>(matches)
    })
    .await
    .map_err(|_| {
        error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Quotation worker failed.",
        )
    })?
    .map_err(|(invalid, e)| {
        error(
            if invalid {
                StatusCode::BAD_REQUEST
            } else {
                StatusCode::CONFLICT
            },
            e,
        )
    })?;
    Ok(Json(json!({ "matches": result })))
}
