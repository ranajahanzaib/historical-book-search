package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"time"
)

func (s *Server) researchSystem(ctx context.Context, status map[string]any) {
	status["books"] = s.Store.Corpus.Books
	status["passages"] = s.Store.Corpus.Passages
	_, err := s.Store.snapshot(ctx, "")
	status["metadata_available"] = err == nil
	if stat, err := os.Stat(filepath.Join(s.Store.Root, "data/indexes/pg19-search.sqlite")); err == nil {
		status["passage_index_bytes"] = stat.Size()
	}
	endpoint := os.Getenv("FOLIO_EMBEDDING_URL")
	if endpoint == "" {
		endpoint = s.Search.RerankURL
	}
	if endpoint == "" {
		status["embedding_status"] = "not configured"
		return
	}
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Host == "" {
		status["embedding_status"] = "unavailable"
		return
	}
	parsed.Path = "/health"
	parsed.RawQuery = ""
	parsed.Fragment = ""
	probe, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(probe, "GET", parsed.String(), nil)
	if err != nil {
		status["embedding_status"] = "unavailable"
		return
	}
	resp, err := s.Search.Client.Do(req)
	if err != nil {
		status["embedding_status"] = "unavailable"
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		status["embedding_status"] = "unavailable"
		return
	}
	var health map[string]any
	if json.NewDecoder(resp.Body).Decode(&health) != nil {
		status["embedding_status"] = "unavailable"
		return
	}
	status["embedding_status"] = health["status"]
	status["embedding_encoder"] = health["encoder"]
	status["embedding_reranker"] = health["reranker"]
}
