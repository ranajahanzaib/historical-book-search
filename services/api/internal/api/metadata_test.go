package api

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMetadataDirectoriesAndEvaluation(t *testing.T) {
	s := fixtureStore(t)
	db, err := sql.Open("sqlite", filepath.Join(s.Root, "data/indexes/folio-metadata.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`CREATE TABLE dataset_snapshots(id TEXT,corpus_generation TEXT,ingested_at TEXT);
	CREATE TABLE ingestion_runs(id TEXT,status TEXT);
	CREATE TABLE book_metadata(snapshot_id TEXT,book_id TEXT,split TEXT,pg19_title TEXT);
	CREATE TABLE authors(id TEXT,name TEXT,source_uri TEXT);
	CREATE TABLE book_agents(snapshot_id TEXT,book_id TEXT,author_id TEXT,role TEXT,name_as_recorded TEXT);
	CREATE TABLE subjects(id TEXT,name TEXT,scheme TEXT);
	CREATE TABLE book_subjects(snapshot_id TEXT,book_id TEXT,subject_id TEXT);
	CREATE TABLE book_dates(snapshot_id TEXT,book_id TEXT,kind TEXT,value TEXT,precision TEXT,provenance TEXT);
	CREATE TABLE source_records(snapshot_id TEXT,book_id TEXT,kind TEXT,url TEXT,sha256 TEXT);
	CREATE TABLE book_values(snapshot_id TEXT,book_id TEXT,kind TEXT,value TEXT);
	CREATE TABLE evaluation_runs(id TEXT,generation TEXT,query_set_version TEXT,judgment_version TEXT,configuration_json TEXT);
	CREATE TABLE evaluation_metrics(run_id TEXT,query_id TEXT,metric TEXT,value REAL);`)
	if err != nil {
		t.Fatal(err)
	}
	snap := strings.Repeat("a", 64)
	run := strings.Repeat("b", 64)
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{"INSERT INTO dataset_snapshots VALUES(?,?,?)", []any{snap, s.Corpus.Generation, "2026-01-01"}},
		{"INSERT INTO ingestion_runs VALUES(?,?)", []any{snap, "complete"}},
		{"INSERT INTO book_metadata VALUES(?,?,?,?)", []any{snap, "42", "train", "A History"}},
		{"INSERT INTO authors VALUES(?,?,?)", []any{"author-1", "Jane", "https://example.org/jane"}},
		{"INSERT INTO book_agents VALUES(?,?,?,?,?)", []any{snap, "42", "author-1", "author", "Jane"}},
		{"INSERT INTO subjects VALUES(?,?,?)", []any{"subject-1", "History", "LCSH"}},
		{"INSERT INTO book_subjects VALUES(?,?,?)", []any{snap, "42", "subject-1"}},
		{"INSERT INTO book_values VALUES(?,?,?,?)", []any{snap, "42", "language", "en"}},
		{"INSERT INTO evaluation_runs VALUES(?,?,?,?,?)", []any{run, s.Corpus.Generation, "q1", "j1", "{}"}},
		{"INSERT INTO evaluation_runs VALUES(?,?,?,?,?)", []any{strings.Repeat("c", 64), s.Corpus.Generation, "q2", "j1", "{}"}},
		{"INSERT INTO evaluation_metrics VALUES(?,?,?,?)", []any{run, "q1", "precision", 0.5}},
	} {
		if _, err = db.Exec(q.sql, q.args...); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	h := testServer(s, NewSearchService("", "", ""), 100)
	for _, path := range []string{"/api/v1/metadata/42", "/api/v1/authors", "/api/v1/authors/author-1",
		"/api/v1/subjects", "/api/v1/subjects/subject-1", "/api/v1/evaluation", "/api/v1/evaluation/" + run} {
		status, body := request(t, h, path)
		if status != 200 {
			t.Fatalf("%s: %d %#v", path, status, body)
		}
	}
	status, body := request(t, h, "/api/v1/metadata/42?snapshot="+snap)
	if status != 200 || len(body["agents"].([]any)) != 1 {
		t.Fatal(status, body)
	}
	status, _ = request(t, h, "/api/v1/metadata/42?snapshot=invalid")
	if status != 400 {
		t.Fatal(status)
	}
	status, body = request(t, h, "/api/v1/evaluation?limit=1")
	if status != 200 || body["next_cursor"] == nil || len(body["results"].([]any)) != 1 {
		t.Fatal(status, body)
	}
	status, body = request(t, h, "/api/v1/evaluation?limit=1&cursor="+body["next_cursor"].(string))
	if status != 200 || len(body["results"].([]any)) != 1 || body["next_cursor"] != nil {
		t.Fatal(status, body)
	}
}

func TestOpenAPIContract(t *testing.T) {
	data, err := os.ReadFile("../../../../packages/contracts/openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	var spec struct {
		OpenAPI    string                     `json:"openapi"`
		Paths      map[string]json.RawMessage `json:"paths"`
		Components struct {
			Schemas map[string]json.RawMessage `json:"schemas"`
		} `json:"components"`
	}
	if err = json.Unmarshal(data, &spec); err != nil {
		t.Fatal(err)
	}
	if spec.OpenAPI != "3.1.0" {
		t.Fatal(spec.OpenAPI)
	}
	for _, path := range []string{"/health", "/corpus", "/search", "/books", "/books/{id}", "/passages/{id}",
		"/citations/{id}", "/authors", "/subjects", "/evaluation", "/system", "/metadata/{id}", "/analytics/report"} {
		if _, ok := spec.Paths[path]; !ok {
			t.Errorf("missing path %s", path)
		}
	}
	for _, schema := range []string{"SearchResponse", "SearchHit", "ReaderResponse", "Citation", "CorpusStatus"} {
		if _, ok := spec.Components.Schemas[schema]; !ok {
			t.Errorf("missing schema %s", schema)
		}
	}
}
func TestGzipNegotiation(t *testing.T) {
	for header, want := range map[string]bool{"gzip": true, "gzip;q=0": false, "br, gzip;q=0.5": true, "*;q=1, gzip;q=0": false, "br": false} {
		if got := acceptsGzip(header); got != want {
			t.Errorf("%q: %v", header, got)
		}
	}
}
