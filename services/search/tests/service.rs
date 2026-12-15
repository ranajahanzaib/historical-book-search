use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};
use tower::ServiceExt;

fn digest(data: &[u8]) -> String {
    use std::fmt::Write;
    let mut s = String::new();
    for byte in Sha256::digest(data) {
        write!(&mut s, "{byte:02x}").unwrap();
    }
    s
}

fn fixture(root: &Path) -> std::path::PathBuf {
    let raw = root.join("raw/train");
    fs::create_dir_all(&raw).unwrap();
    let text = format!(
        "CHAPTER I\n\nThe publick record of music and light. Café 🦉.\n\n{}\n\nThe final quotation crosses\n\nparagraph boundaries.",
        "history ".repeat(190)
    );
    fs::write(raw.join("42.txt"), &text).unwrap();
    let hash = digest(text.as_bytes());
    let generation = &digest(hash.as_bytes())[..16];
    let manifest = json!({"generation": generation, "selected":[{"book_id":"42","split":"train","sha256":hash,"size_bytes":text.len()}]});
    let corpus = json!({"generation": generation, "book_records":[{"book_id":"42","split":"train","title":"A History","publication_date":1812,"authors":["Jane Example"],"subjects":["Music"],"language":"en"}]});
    fs::write(root.join("manifest.json"), manifest.to_string()).unwrap();
    fs::write(root.join("corpus.json"), corpus.to_string()).unwrap();
    let index = root.join("index");
    folio_indexer::build(
        &root.join("manifest.json"),
        &root.join("corpus.json"),
        &root.join("raw"),
        &index,
    )
    .unwrap();
    index
}

async fn post(app: axum::Router, path: &str, body: Value) -> (StatusCode, Value) {
    let response = app
        .oneshot(
            Request::post(path)
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1_000_000).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn search_and_verify_sources() {
    let temp = tempfile::tempdir().unwrap();
    let index = fixture(temp.path());
    let app = folio_search::router(&index, &temp.path().join("raw")).unwrap();
    for q in [
        "public*",
        "publick~1",
        "\"record of music\"",
        "\"record music\"~1",
        "title:history AND year:[1800 TO 1850]",
        "authors:Jane AND NOT absent",
        "absent OR text:music",
    ] {
        let (status, result) = post(app.clone(), "/internal/search", json!({"query":q})).await;
        assert_eq!(status, StatusCode::OK, "{q}: {result}");
        assert!(result["total"].as_u64().unwrap() > 0, "{q}: {result}");
    }
    let (status, result) = post(
        app.clone(),
        "/internal/search",
        json!({"query":"publick record","exact":true,"splits":["test"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["total"], 0);
    let (status, result) = post(
        app.clone(),
        "/internal/search",
        json!({"query":"publick record","exact":true,"year_to":1850}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["total"], 1);
    let (status, _) = post(
        app.clone(),
        "/internal/search",
        json!({"query":"unknown:word"}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, result) = post(
        app.clone(),
        "/internal/quotations",
        json!({"book_id":"42","split":"train","quote":"crosses\n\nparagraph","mode":"exact"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["matches"][0]["text"], "crosses\n\nparagraph");
    let (status, result) = post(app.clone(), "/internal/quotations", json!({"book_id":"42","split":"train","quote":"PUBLIC record","mode":"approximate","max_distance":1})).await;
    assert_eq!(status, StatusCode::OK);
    assert!(!result["matches"].as_array().unwrap().is_empty());
    let (status, result) = post(
        app.clone(),
        "/internal/quotations",
        json!({"quote":"crosses\n\nparagraph","mode":"exact"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["matches"][0]["book_id"], "42");
    fs::write(temp.path().join("raw/train/42.txt"), "changed").unwrap();
    let (status, _) = post(
        app,
        "/internal/quotations",
        json!({"book_id":"42","split":"train","quote":"record","mode":"exact"}),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn spelling_expansion_and_ranking_details() {
    let temp = tempfile::tempdir().unwrap();
    let index = fixture(temp.path());
    let app = folio_search::router(&index, &temp.path().join("raw")).unwrap();
    let (status, plain) = post(app.clone(), "/internal/search", json!({"query":"public"})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(plain["total"], 0);
    let (status, expanded) = post(
        app.clone(),
        "/internal/search",
        json!({"query":"public","variants":{"public":["publick"]},"explain":true}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(expanded["total"].as_u64().unwrap() > 0);
    assert_eq!(expanded["results"][0]["matched_terms"], json!(["publick"]));
    assert!(expanded["results"][0]["bm25_score"].as_f64().unwrap() > 0.0);
    assert!(
        expanded["results"][0]["passage"]
            .as_str()
            .unwrap()
            .contains("publick")
    );
    let (status, phrase) = post(
        app.clone(),
        "/internal/search",
        json!({"query":"\"public\"","variants":{"public":["publick"]}}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(phrase["total"].as_u64().unwrap() > 0);
    let (status, separated) = post(
        app.clone(),
        "/internal/search",
        json!({"query":"\"public music\"","variants":{"public":["publick"]}}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(separated["total"], 0);
    let (status, fuzzy) = post(
        app.clone(),
        "/internal/search",
        json!({"query":"public~1","explain":true}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(fuzzy["results"][0]["matched_terms"], json!(["publick"]));
    let (status, _) = post(
        app,
        "/internal/search",
        json!({"query":"public","variants":{"public":["bad*"]}}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[test]
fn refuses_corrupt_or_existing_indexes() {
    let temp = tempfile::tempdir().unwrap();
    let index = fixture(temp.path());
    assert!(
        folio_indexer::build(
            &temp.path().join("manifest.json"),
            &temp.path().join("corpus.json"),
            &temp.path().join("raw"),
            &index
        )
        .is_err()
    );
    fs::write(temp.path().join("raw/train/42.txt"), "changed").unwrap();
    let new_index = temp.path().join("bad-index");
    assert!(
        folio_indexer::build(
            &temp.path().join("manifest.json"),
            &temp.path().join("corpus.json"),
            &temp.path().join("raw"),
            &new_index
        )
        .is_err()
    );
    assert!(!new_index.exists());
}
