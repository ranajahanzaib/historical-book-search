package api

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

type Config struct {
	Store        *Store
	Search       *SearchService
	Origins      []string
	PublicOrigin string
	Logger       *slog.Logger
	Deadline     time.Duration
	Rate         int
}
type Server struct {
	Config
	limiter *limiter
}

func New(c Config) *Server {
	if c.Logger == nil {
		c.Logger = slog.Default()
	}
	if c.Deadline <= 0 {
		c.Deadline = 10 * time.Second
	}
	if c.Rate <= 0 {
		c.Rate = 120
	}
	if c.PublicOrigin == "" {
		c.PublicOrigin = "http://localhost:3006"
	}
	return &Server{Config: c, limiter: &limiter{rate: c.Rate, clients: map[string]bucket{}}}
}

type endpoint func(http.ResponseWriter, *http.Request) (any, error)

func (s *Server) route(fn endpoint) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		value, err := fn(w, r)
		if err != nil {
			writeError(w, err)
			return
		}
		if value != nil {
			writeJSON(w, http.StatusOK, value)
		}
	}
}
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func writeError(w http.ResponseWriter, err error) {
	var p *Problem
	if errors.As(err, &p) {
		writeJSON(w, p.Status, map[string]string{"error": p.Message})
		return
	}
	if errors.Is(err, context.DeadlineExceeded) {
		writeJSON(w, 504, map[string]string{"error": "Request deadline exceeded."})
		return
	}
	writeJSON(w, 500, map[string]string{"error": "Request failed."})
}
func number(q string, fallback, minValue, maxValue int) (int, error) {
	if q == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(q)
	if err != nil || n < minValue || n > maxValue {
		return 0, fail(400, "Invalid numeric parameter.")
	}
	return n, nil
}
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/health", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return map[string]any{"status": "ok", "app": "Folio Index", "corpus": map[string]any{"profile": s.Store.Corpus.Profile, "source": s.Store.Corpus.Source, "books": s.Store.Corpus.Books, "passages": s.Store.Corpus.Passages, "generation": s.Store.Corpus.Generation}}, nil
	}))
	mux.HandleFunc("GET /api/v1/corpus", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) { return s.Store.Corpus, nil }))
	mux.HandleFunc("GET /api/v1/research/atlas", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return s.Store.ResearchAtlas(r.Context())
	}))
	mux.HandleFunc("GET /api/v1/research/frequency", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return s.Store.ResearchFrequency(r.Context(), r.URL.Query().Get("q"))
	}))
	mux.HandleFunc("GET /api/v1/research/quality", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		offset, err := number(r.URL.Query().Get("offset"), 0, 0, 1000000)
		if err != nil {
			return nil, err
		}
		return s.Store.ResearchQuality(r.Context(), r.URL.Query().Get("issue"), offset)
	}))
	mux.HandleFunc("GET /api/v1/research/{kind}/{id}", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return s.Store.ResearchExplore(r.Context(), r.PathValue("kind"), r.PathValue("id"))
	}))
	mux.HandleFunc("GET /api/v1/search", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		start := time.Now()
		opts, err := parseSearch(r.URL.Query())
		if err != nil {
			return nil, err
		}
		out, err := s.Search.Search(r.Context(), opts, s.Store.Corpus.Generation)
		if err != nil {
			return nil, err
		}
		out["corpus"] = map[string]any{"profile": s.Store.Corpus.Profile, "source": s.Store.Corpus.Source, "books": s.Store.Corpus.Books, "passages": s.Store.Corpus.Passages, "generation": s.Store.Corpus.Generation}
		out["elapsed_ms"] = time.Since(start).Milliseconds()
		return out, nil
	}))
	mux.HandleFunc("GET /api/v1/search/variants", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		q := strings.TrimSpace(r.URL.Query().Get("q"))
		if q == "" || utf8.RuneCountInString(q) > 300 || strings.IndexFunc(q, unicode.IsControl) >= 0 {
			return nil, fail(400, "A query between 1 and 300 characters is required.")
		}
		return map[string]any{"groups": spellingSuggestions(q)}, nil
	}))
	mux.HandleFunc("GET /api/v1/books", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		offset, limit, fp, err := s.listPage(r, "books")
		if err != nil {
			return nil, err
		}
		split := r.URL.Query().Get("split")
		if split != "" && !validSplit(split) {
			return nil, fail(400, "Invalid split.")
		}
		books := []Book{}
		query := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
		order := r.URL.Query().Get("sort")
		if order != "" && order != "chronological" && order != "grouped" {
			return nil, fail(400, "Invalid book order.")
		}
		for _, b := range s.Store.Corpus.Records {
			if split != "" && b.Split != split {
				continue
			}
			matches := query == "" || strings.Contains(strings.ToLower(b.Title), query)
			for _, author := range b.Authors {
				matches = matches || strings.Contains(strings.ToLower(author), query)
			}
			if matches {
				books = append(books, b)
			}
		}
		if order != "" {
			sort.SliceStable(books, func(i, j int) bool {
				a, b := books[i], books[j]
				if order == "grouped" && a.Split != b.Split {
					return a.Split < b.Split
				}
				if a.Year == nil || b.Year == nil {
					return a.Year != nil && b.Year == nil
				}
				return *a.Year < *b.Year
			})
		}
		total := len(books)
		offset = min(offset, total)
		out := map[string]any{"results": books[offset:min(offset+limit, total)], "total": total}
		addNext(out, offset, limit, total, fp)
		return out, nil
	}))
	mux.HandleFunc("GET /api/v1/books/{id}", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		offset, err := number(r.URL.Query().Get("offset"), 0, 0, 1000000000)
		if err != nil {
			return nil, err
		}
		end, err := number(r.URL.Query().Get("end"), offset, 0, 1000000000)
		if err != nil {
			return nil, err
		}
		return s.Store.BookReader(r.PathValue("id"), offset, end)
	}))
	mux.HandleFunc("GET /api/v1/books/{id}/contents", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return s.Store.BookContents(r.PathValue("id"))
	}))
	mux.HandleFunc("GET /api/v1/books/{id}/find", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return s.Store.BookFind(r.PathValue("id"), r.URL.Query().Get("q"))
	}))
	citation := s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return s.Store.Citation(r.Context(), r.PathValue("id"), r.URL.Query(), s.PublicOrigin)
	})
	mux.HandleFunc("GET /api/v1/citations/{id}", citation)
	mux.HandleFunc("GET /api/v1/passages/{id}", citation)
	mux.HandleFunc("GET /api/v1/passages/{id}/citation", citation)
	mux.HandleFunc("GET /api/v1/metadata/{id}", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return s.Store.Metadata(r.Context(), r.PathValue("id"), r.URL.Query().Get("snapshot"))
	}))
	for _, kind := range []string{"authors", "subjects"} {
		kind := kind
		list := s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
			offset, limit, fp, err := s.listPage(r, kind)
			if err != nil {
				return nil, err
			}
			result, err := s.Store.Directory(r.Context(), kind, r.PathValue("id"), offset, limit, strings.TrimSpace(r.URL.Query().Get("q")))
			if err != nil {
				return nil, err
			}
			if out, ok := result.(map[string]any); ok {
				if total, ok := out["total"].(int); ok {
					addNext(out, offset, limit, total, fp)
				}
			}
			return result, nil
		})
		mux.HandleFunc("GET /api/v1/"+kind, list)
		mux.HandleFunc("GET /api/v1/"+kind+"/{id}", list)
	}
	mux.HandleFunc("GET /api/v1/evaluation", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		offset, limit, fp, err := s.listPage(r, "evaluation")
		if err != nil {
			return nil, err
		}
		result, err := s.Store.Evaluation(r.Context(), "")
		if err != nil {
			return nil, err
		}
		out := result.(map[string]any)
		rows := out["results"].([]map[string]any)
		total := len(rows)
		offset = min(offset, total)
		out["results"] = rows[offset:min(offset+limit, total)]
		addNext(out, offset, limit, total, fp)
		return out, nil
	}))
	mux.HandleFunc("GET /api/v1/evaluation/{id}", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return s.Store.Evaluation(r.Context(), r.PathValue("id"))
	}))
	mux.HandleFunc("GET /api/v1/system", s.route(func(_ http.ResponseWriter, r *http.Request) (any, error) {
		status := map[string]any{"runtime": runtime.Version(), "generation": s.Store.Corpus.Generation, "semantic_configured": s.Search.SemanticURL != "", "reranker_configured": s.Search.RerankURL != ""}
		req, err := http.NewRequestWithContext(r.Context(), "GET", strings.TrimSuffix(s.Search.LexicalURL, "/internal/search")+"/health", nil)
		if err == nil {
			resp, e := s.Search.Client.Do(req)
			if e == nil {
				status["lexical_status"] = resp.StatusCode
				resp.Body.Close()
			} else {
				status["lexical_status"] = "unavailable"
			}
		}
		s.researchSystem(r.Context(), status)
		return status, nil
	}))
	mux.HandleFunc("GET /api/v1/analytics/report", s.route(s.report))
	mux.HandleFunc("GET /api/v1/openapi.json", s.route(func(w http.ResponseWriter, r *http.Request) (any, error) {
		data, err := os.ReadFile(filepath.Join(s.Store.Root, "packages/contracts/openapi.json"))
		if err != nil {
			return nil, fail(503, "OpenAPI document unavailable.")
		}
		w.Header().Set("Content-Type", "application/json")
		_, err = w.Write(data)
		return nil, err
	}))
	return s.middleware(mux)
}
func (s *Server) listPage(r *http.Request, kind string) (int, int, string, error) {
	limit, err := number(r.URL.Query().Get("limit"), 50, 1, 100)
	if err != nil {
		return 0, 0, "", err
	}
	fp := digest([]byte(s.Store.Corpus.Generation + "|" + kind + "|" + r.URL.Query().Get("split") + "|" + r.URL.Query().Get("q") + "|" + r.URL.Query().Get("sort") + "|" + strconv.Itoa(limit)))
	cursor := r.URL.Query().Get("cursor")
	rawOffset := r.URL.Query().Get("offset")
	if cursor != "" && rawOffset != "" {
		return 0, 0, "", fail(400, "Choose cursor or offset.")
	}
	offset, err := decodeCursor(cursor, fp)
	if err != nil {
		return 0, 0, "", err
	}
	if rawOffset != "" {
		offset, err = number(rawOffset, 0, 0, 10000)
	}
	return offset, limit, fp, err
}
func addNext(out map[string]any, offset, limit, total int, fp string) {
	if offset+limit < total && offset+limit <= 10000 {
		out["next_cursor"] = nextCursor(offset+limit, fp)
	}
}
func (s *Server) report(w http.ResponseWriter, r *http.Request) (any, error) {
	format, doc := r.URL.Query().Get("format"), r.URL.Query().Get("document")
	if format == "" {
		format = "md"
	}
	if doc == "" {
		doc = "report"
	}
	if (format != "md" && format != "json") || (doc != "report" && doc != "limitations") || (doc == "limitations" && format != "md") {
		return nil, fail(400, "Invalid report format or document.")
	}
	data, err := os.ReadFile(filepath.Join(s.Store.Root, "data/analytics", s.Store.Corpus.Generation, doc+"."+format))
	if errors.Is(err, os.ErrNotExist) {
		return nil, fail(404, "Generate the analytics report for this corpus first.")
	}
	if err != nil {
		return nil, fail(503, "Report unavailable.")
	}
	content := "text/markdown; charset=utf-8"
	if format == "json" {
		content = "application/json; charset=utf-8"
	}
	w.Header().Set("Content-Type", content)
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpus-%s-%s.%s\"", doc, s.Store.Corpus.Generation, format))
	w.Header().Set("Cache-Control", "no-store")
	_, err = w.Write(data)
	return nil, err
}

type bucket struct {
	start time.Time
	count int
}
type limiter struct {
	mu      sync.Mutex
	rate    int
	clients map[string]bucket
}

func (l *limiter) allow(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if len(l.clients) >= 10000 {
		for key, b := range l.clients {
			if now.Sub(b.start) >= time.Minute {
				delete(l.clients, key)
			}
		}
	}
	b, ok := l.clients[ip]
	if !ok && len(l.clients) >= 10000 {
		return false
	}
	if !ok || now.Sub(b.start) >= time.Minute {
		b = bucket{start: now}
	}
	if b.count >= l.rate {
		return false
	}
	b.count++
	l.clients[ip] = b
	return true
}

type responseWriter struct {
	http.ResponseWriter
	status int
	zipped *gzip.Writer
}

func (w *responseWriter) WriteHeader(status int) {
	if w.status != 0 {
		return
	}
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}
func (w *responseWriter) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(200)
	}
	if w.zipped != nil {
		return w.zipped.Write(p)
	}
	return w.ResponseWriter.Write(p)
}
func acceptsGzip(header string) bool {
	wildcard := false
	for _, part := range strings.Split(header, ",") {
		parts := strings.Split(part, ";")
		name := strings.TrimSpace(parts[0])
		quality := 1.0
		for _, p := range parts[1:] {
			k, v, ok := strings.Cut(strings.TrimSpace(p), "=")
			if ok && k == "q" {
				n, err := strconv.ParseFloat(v, 64)
				if err != nil || n < 0 || n > 1 {
					return false
				}
				quality = n
			}
		}
		if strings.EqualFold(name, "gzip") {
			return quality > 0
		}
		if name == "*" {
			wildcard = quality > 0
		}
	}
	return wildcard
}
func (s *Server) middleware(next http.Handler) http.Handler {
	allowed := map[string]bool{}
	for _, v := range s.Origins {
		allowed[v] = true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		origin := r.Header.Get("Origin")
		w.Header().Add("Vary", "Origin")
		if origin != "" {
			if !allowed[origin] {
				writeError(w, fail(403, "Origin is not allowed."))
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		}
		if r.Method == "OPTIONS" {
			w.WriteHeader(204)
			return
		}
		ip, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			ip = r.RemoteAddr
		}
		if !s.limiter.allow(ip) {
			w.Header().Set("Retry-After", "60")
			writeError(w, fail(429, "Rate limit exceeded."))
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), s.Deadline)
		defer cancel()
		rw := &responseWriter{ResponseWriter: w}
		w.Header().Add("Vary", "Accept-Encoding")
		if acceptsGzip(r.Header.Get("Accept-Encoding")) {
			w.Header().Set("Content-Encoding", "gzip")
			rw.zipped = gzip.NewWriter(w)
			defer rw.zipped.Close()
		}
		next.ServeHTTP(rw, r.WithContext(ctx))
		s.Logger.Info("request", "method", r.Method, "path", r.URL.Path, "status", rw.status, "duration_ms", time.Since(start).Milliseconds())
	})
}
