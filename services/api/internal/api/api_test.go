package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func writeFile(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0644); err != nil {
		t.Fatal(err)
	}
}
func writeValue(t *testing.T, path string, v any) {
	t.Helper()
	b, e := json.Marshal(v)
	if e != nil {
		t.Fatal(e)
	}
	writeFile(t, path, b)
}
func fixtureStore(t *testing.T) *Store {
	t.Helper()
	root := t.TempDir()
	source := "🦉 Publick record.\n\nSecond passage."
	sha := digest([]byte(source))
	generation := digest([]byte(sha))[:16]
	writeFile(t, filepath.Join(root, "data/raw/pg19/train/42.txt"), []byte(source))
	writeValue(t, filepath.Join(root, "data/processed/corpus.json"), map[string]any{
		"profile": "dev", "source": "PG-19", "generation": generation, "books": 1,
		"book_records": []any{map[string]any{"book_id": "42", "split": "train", "title": "A History", "publication_date": 1812}},
	})
	writeValue(t, filepath.Join(root, "data/processed/corpus-status.json"), map[string]any{"generation": generation, "passages": 1})
	writeValue(t, filepath.Join(root, "data/manifests/pg19-dev.json"), map[string]any{"generation": generation, "selected": []any{
		map[string]any{"book_id": "42", "split": "train", "sha256": sha, "size_bytes": len(source), "source_url": "https://example.org/42", "generation": "123"},
	}})
	if err := os.MkdirAll(filepath.Join(root, "data/indexes"), 0755); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(root, "data/indexes/pg19-search.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`CREATE VIRTUAL TABLE passages USING fts5(id,book_id,title,publication_date,split,text,start,end);
	CREATE TABLE corpus_meta(key TEXT PRIMARY KEY,value TEXT); INSERT INTO corpus_meta VALUES('generation',?);`, generation); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO passages VALUES(?,?,?,?,?,?,?,?)", "train-42-00000", "42", "A History", 1812, "train", normalizeSpace(source), 0, utf8.RuneCountInString(source)); err != nil {
		t.Fatal(err)
	}
	db.Close()
	s, err := OpenStore(root, "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	return s
}
func request(t *testing.T, h http.Handler, path string) (int, map[string]any) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("%s: %v", rec.Body.String(), err)
	}
	return rec.Code, body
}
func testServer(s *Store, search *SearchService, rate int) http.Handler {
	return New(Config{Store: s, Search: search, Rate: rate, Origins: []string{"https://example.org"},
		PublicOrigin: "https://example.org", Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}).Handler()
}
func TestReaderAndVersionedCitation(t *testing.T) {
	s := fixtureStore(t)
	h := testServer(s, NewSearchService("", "", ""), 100)
	status, body := request(t, h, "/api/v1/books/42?offset=2&end=9")
	if status != 200 || body["focus_start"] != float64(0) {
		t.Fatalf("%d %#v", status, body)
	}
	status, c := request(t, h, "/api/v1/citations/train-42-00000")
	if status != 200 {
		t.Fatalf("%d %#v", status, c)
	}
	if !strings.Contains(c["formats"].(map[string]any)["text"].(string), "A History") {
		t.Fatal(c)
	}
	p := c["passage"].(map[string]any)
	version := "?generation=" + s.Corpus.Generation + "&source=" + c["source_checksum"].(string) + "&ref=" + p["reference"].(string)
	status, _ = request(t, h, "/api/v1/passages/train-42-00000/citation"+version)
	if status != 200 {
		t.Fatal(status)
	}
	status, _ = request(t, h, "/api/v1/citations/train-42-00000?generation=bad")
	if status != 400 {
		t.Fatal(status)
	}
	writeFile(t, filepath.Join(s.Root, "data/raw/pg19/train/42.txt"), []byte("changed"))
	status, _ = request(t, h, "/api/v1/citations/train-42-00000")
	if status != 409 {
		t.Fatal(status)
	}
}
func provider(t *testing.T, generation string, hits []Hit, check func(SearchInput)) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input SearchInput
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
			t.Error(err)
			w.WriteHeader(400)
			return
		}
		if check != nil {
			check(input)
		}
		start := min(input.Offset, len(hits))
		end := min(start+input.Limit, len(hits))
		_ = json.NewEncoder(w).Encode(ProviderResult{Results: hits[start:end], Total: len(hits), Generation: generation})
	}))
}
func TestHybridFiltersPaginationAndDegradation(t *testing.T) {
	s := fixtureStore(t)
	year := 1812
	h1 := Hit{ID: "train-42-00000", BookID: "42", Split: "train", Year: &year, End: 1, Score: 2}
	h2 := Hit{ID: "train-42-00001", BookID: "42", Split: "train", Year: &year, End: 1, Score: 1}
	bad := Hit{ID: "test-42-00002", BookID: "42", Split: "test", Year: &year}
	check := func(q SearchInput) {
		if len(q.Splits) != 1 || q.Splits[0] != "train" || q.YearTo == nil || *q.YearTo != 1850 {
			t.Errorf("filters lost: %#v", q)
		}
	}
	lex := provider(t, s.Corpus.Generation, []Hit{h1, h2, bad}, check)
	defer lex.Close()
	sem := provider(t, s.Corpus.Generation, []Hit{h2, h1}, check)
	defer sem.Close()
	h := testServer(s, NewSearchService(lex.URL, sem.URL, ""), 100)
	path := "/api/v1/search?q=record&mode=hybrid&split=train&year_to=1850&limit=1"
	status, result := request(t, h, path)
	if status != 200 {
		t.Fatalf("%d %#v", status, result)
	}
	if result["total"] != float64(2) || result["next_cursor"] == nil {
		t.Fatal(result)
	}
	status, second := request(t, h, path+"&cursor="+result["next_cursor"].(string))
	if status != 200 {
		t.Fatal(status, second)
	}
	status, _ = request(t, h, "/api/v1/search?q=other&mode=hybrid&split=train&year_to=1850&limit=1&cursor="+result["next_cursor"].(string))
	if status != 400 {
		t.Fatal(status)
	}
	degraded := testServer(s, NewSearchService(lex.URL, "", ""), 100)
	status, result = request(t, degraded, path)
	if status != 200 || len(result["warnings"].([]any)) == 0 {
		t.Fatalf("%d %#v", status, result)
	}
	status, _ = request(t, degraded, "/api/v1/search?q=record&mode=semantic")
	if status != 503 {
		t.Fatal(status)
	}
	status, result = request(t, h, "/api/v1/search?q=record&mode=semantic&split=train&year_to=1850&limit=1&offset=1")
	if status != 200 || result["results"].([]any)[0].(map[string]any)["semantic_rank"] != float64(2) {
		t.Fatal(status, result)
	}
	status, _ = request(t, h, path+"&offset=1&cursor=invalid")
	if status != 400 {
		t.Fatal(status)
	}
}

func TestInvalidProviderQuery(t *testing.T) {
	s := fixtureStore(t)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
	}))
	defer up.Close()
	h := testServer(s, NewSearchService(up.URL, "", ""), 100)
	status, _ := request(t, h, "/api/v1/search?q=broken")
	if status != 400 {
		t.Fatal(status)
	}
}

func TestSpellingSuggestionsAndInspection(t *testing.T) {
	s := fixtureStore(t)
	year := 1812
	hit := Hit{ID: "train-42-00000", BookID: "42", Split: "train", Year: &year, End: 1, Score: 2}
	up := provider(t, s.Corpus.Generation, []Hit{hit}, func(input SearchInput) {
		if !input.Explain || len(input.Variants["public"]) != 1 || input.Variants["public"][0] != "publick" {
			t.Errorf("missing inspection options: %#v", input)
		}
	})
	defer up.Close()
	h := testServer(s, NewSearchService(up.URL, "", ""), 100)
	status, body := request(t, h, "/api/v1/search/variants?q=publick+magick")
	if status != 200 {
		t.Fatal(status, body)
	}
	groups := body["groups"].([]any)
	if len(groups) != 2 || groups[0].(map[string]any)["alternatives"].([]any)[0].(map[string]any)["kind"] != "dictionary" ||
		groups[1].(map[string]any)["alternatives"].([]any)[0].(map[string]any)["kind"] != "heuristic" {
		t.Fatal(body)
	}
	status, body = request(t, h, "/api/v1/search?q=public&explain=true&variants=%7B%22public%22%3A%5B%22publick%22%5D%7D")
	if status != 200 || body["applied_filters"] == nil {
		t.Fatal(status, body)
	}
	for _, path := range []string{
		"/api/v1/search?q=public&variants=bad",
		"/api/v1/search?q=public&exact=true&variants=%7B%22public%22%3A%5B%22publick%22%5D%7D",
		"/api/v1/search?q=public&explain=maybe",
		"/api/v1/search/variants?q=",
	} {
		status, _ := request(t, h, path)
		if status != 400 {
			t.Errorf("%s: %d", path, status)
		}
	}
}
func TestMiddlewareAndValidation(t *testing.T) {
	s := fixtureStore(t)
	h := testServer(s, NewSearchService("", "", ""), 2)
	r := httptest.NewRequest("GET", "/api/v1/health", nil)
	r.Header.Set("Origin", "https://bad.example")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal(w.Code)
	}
	r = httptest.NewRequest("GET", "/api/v1/health", nil)
	r.Header.Set("Origin", "https://example.org")
	r.Header.Set("Accept-Encoding", "gzip")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 200 || w.Header().Get("Content-Encoding") != "gzip" || w.Header().Get("Access-Control-Allow-Origin") != "https://example.org" {
		t.Fatal(w.Code, w.Header())
	}
	z, err := gzip.NewReader(bytes.NewReader(w.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	if _, err = io.ReadAll(z); err != nil {
		t.Fatal(err)
	}
	status, _ := request(t, h, "/api/v1/search?q=x&mode=bad")
	if status != 400 {
		t.Fatal(status)
	}
	status, _ = request(t, h, "/api/v1/health")
	if status != 429 {
		t.Fatal(status)
	}
}
func TestCancellation(t *testing.T) {
	s := fixtureStore(t)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(200 * time.Millisecond):
		}
	}))
	defer up.Close()
	search := NewSearchService(up.URL, "", "")
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	_, err := search.Search(ctx, SearchOptions{SearchInput: SearchInput{Query: "x", Limit: 1}, Mode: "lexical"}, s.Corpus.Generation)
	if err == nil {
		t.Fatal("expected cancellation")
	}
}
