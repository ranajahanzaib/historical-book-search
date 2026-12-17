package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
)

type Hit struct {
	ID            string   `json:"id"`
	BookID        string   `json:"book_id"`
	Title         string   `json:"title"`
	Year          *int     `json:"publication_date"`
	Split         string   `json:"split"`
	Passage       string   `json:"passage"`
	Start         int      `json:"start"`
	End           int      `json:"end"`
	Score         float64  `json:"score"`
	BM25Score     *float64 `json:"bm25_score,omitempty"`
	MatchedTerms  []string `json:"matched_terms,omitempty"`
	Similarity    *float64 `json:"similarity,omitempty"`
	LexicalRank   *int     `json:"lexical_rank,omitempty"`
	SemanticRank  *int     `json:"semantic_rank,omitempty"`
	FusionScore   *float64 `json:"fusion_score,omitempty"`
	RerankerScore *float64 `json:"reranker_score,omitempty"`
}
type SearchInput struct {
	Query    string              `json:"query"`
	Exact    bool                `json:"exact"`
	Splits   []string            `json:"splits"`
	YearFrom *int                `json:"year_from"`
	YearTo   *int                `json:"year_to"`
	Language string              `json:"language,omitempty"`
	Limit    int                 `json:"limit"`
	Offset   int                 `json:"offset"`
	Variants map[string][]string `json:"variants,omitempty"`
	Explain  bool                `json:"explain,omitempty"`
}
type ProviderResult struct {
	Results    []Hit  `json:"results"`
	Total      int    `json:"total"`
	Generation string `json:"generation"`
}
type SearchService struct {
	LexicalURL  string
	SemanticURL string
	RerankURL   string
	Client      *http.Client
}

type upstreamError int

func (e upstreamError) Error() string { return fmt.Sprintf("upstream status %d", e) }

func (s *SearchService) call(ctx context.Context, endpoint string, body any, out any) error {
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.Client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return upstreamError(resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(out)
}

var periods = map[string][2]*int{
	"Before 1700": {nil, intPtr(1699)}, "1700–1799": {intPtr(1700), intPtr(1799)},
	"1800–1850": {intPtr(1800), intPtr(1850)}, "1851–1918": {intPtr(1851), intPtr(1918)},
}

func intPtr(n int) *int { return &n }

type SearchOptions struct {
	SearchInput
	Mode       string
	Diversity  int
	Cursor     string
	SkipRerank bool
}

func parseSearch(q url.Values) (SearchOptions, error) {
	o := SearchOptions{Mode: q.Get("mode"), Cursor: q.Get("cursor")}
	if v := q.Get("skip_rerank"); v != "" && v != "true" && v != "false" {
		return o, fail(400, "Invalid reranking flag.")
	}
	o.SkipRerank = q.Get("skip_rerank") == "true"
	if v := q.Get("exact"); v != "" && v != "true" && v != "false" {
		return o, fail(400, "Invalid exact flag.")
	}
	if v := q.Get("period"); v != "" && v != "Any period" {
		if _, ok := periods[v]; !ok {
			return o, fail(400, "Invalid period.")
		}
	}
	o.Query = strings.TrimSpace(q.Get("q"))
	o.Exact = q.Get("exact") == "true"
	if v := q.Get("explain"); v != "" && v != "true" && v != "false" {
		return o, fail(400, "Invalid explain flag.")
	}
	o.Explain = q.Get("explain") == "true"
	var err error
	o.Variants, err = parseVariants(q.Get("variants"))
	if err != nil {
		return o, err
	}
	if o.Exact && len(o.Variants) > 0 {
		return o, fail(400, "Spelling variants cannot be used with exact matching.")
	}
	o.Language = q.Get("language")
	if o.Mode == "" {
		o.Mode = "lexical"
	}
	if o.Query == "" || len([]rune(o.Query)) > 300 || strings.IndexFunc(o.Query, unicode.IsControl) >= 0 {
		return o, fail(400, "A query between 1 and 300 characters is required.")
	}
	if o.Mode != "lexical" && o.Mode != "semantic" && o.Mode != "hybrid" {
		return o, fail(400, "Invalid search mode.")
	}
	splits := q.Get("split")
	if splits == "" {
		splits = "train,validation,test"
	}
	seen := map[string]bool{}
	for _, v := range strings.Split(splits, ",") {
		if !validSplit(v) {
			return o, fail(400, "Invalid split.")
		}
		if !seen[v] {
			o.Splits = append(o.Splits, v)
			seen[v] = true
		}
	}
	if p, ok := periods[q.Get("period")]; ok {
		o.YearFrom, o.YearTo = p[0], p[1]
	}
	for name, slot := range map[string]**int{"year_from": &o.YearFrom, "year_to": &o.YearTo} {
		if v := q.Get(name); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < -10000 || n > 10000 {
				return o, fail(400, "Invalid year.")
			}
			*slot = &n
		}
	}
	if o.YearFrom != nil && o.YearTo != nil && *o.YearFrom > *o.YearTo {
		return o, fail(400, "Invalid year range.")
	}
	o.Limit = 60
	for name, slot := range map[string]*int{"limit": &o.Limit, "diversity": &o.Diversity} {
		if v := q.Get(name); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil {
				return o, fail(400, "Invalid pagination or diversity.")
			}
			*slot = n
		}
	}
	if o.Limit < 1 || o.Limit > 100 || o.Diversity < 0 || o.Diversity > 100 {
		return o, fail(400, "Invalid pagination or diversity.")
	}
	if raw := q.Get("offset"); raw != "" {
		if o.Cursor != "" {
			return o, fail(400, "Choose cursor or offset.")
		}
		offset, err := number(raw, 0, 0, 10000)
		if err != nil {
			return o, err
		}
		o.Offset = offset
	}
	return o, nil
}

type cursorData struct {
	Offset      int    `json:"offset"`
	Fingerprint string `json:"fingerprint"`
}

func fingerprint(o SearchOptions, generation string) string {
	o.Cursor = ""
	o.Offset = 0
	b, _ := json.Marshal([]any{o, generation})
	return digest(b)
}
func decodeCursor(cursor, fp string) (int, error) {
	if cursor == "" {
		return 0, nil
	}
	b, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return 0, fail(400, "Invalid cursor.")
	}
	var c cursorData
	if json.Unmarshal(b, &c) != nil || c.Fingerprint != fp || c.Offset < 0 || c.Offset > 10000 {
		return 0, fail(400, "Cursor does not match this search.")
	}
	return c.Offset, nil
}
func nextCursor(offset int, fp string) string {
	b, _ := json.Marshal(cursorData{offset, fp})
	return base64.RawURLEncoding.EncodeToString(b)
}
func eligible(h Hit, o SearchOptions) bool {
	ok := false
	for _, s := range o.Splits {
		if h.Split == s {
			ok = true
			break
		}
	}
	if !ok {
		return false
	}
	if o.YearFrom != nil && (h.Year == nil || *h.Year < *o.YearFrom) {
		return false
	}
	if o.YearTo != nil && (h.Year == nil || *h.Year > *o.YearTo) {
		return false
	}
	return bookID.MatchString(h.BookID) && passageID.MatchString(h.ID) && strings.HasPrefix(h.ID, h.Split+"-"+h.BookID+"-") && h.Start >= 0 && h.End > h.Start
}
func fuse(lex, sem []Hit) []Hit {
	byID := map[string]*Hit{}
	for i, h := range lex {
		rank := i + 1
		h.LexicalRank = &rank
		score := 1.0 / float64(60+rank)
		h.FusionScore = &score
		h.Score = score
		copy := h
		byID[h.ID] = &copy
	}
	for i, h := range sem {
		if h.Similarity == nil {
			v := h.Score
			h.Similarity = &v
		}
		rank := i + 1
		score := 1.0 / float64(60+rank)
		if existing, ok := byID[h.ID]; ok {
			existing.SemanticRank = &rank
			existing.Similarity = h.Similarity
			score += *existing.FusionScore
			existing.FusionScore = &score
			existing.Score = score
		} else {
			h.SemanticRank = &rank
			h.FusionScore = &score
			h.Score = score
			copy := h
			byID[h.ID] = &copy
		}
	}
	out := make([]Hit, 0, len(byID))
	for _, h := range byID {
		out = append(out, *h)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Score == out[j].Score {
			return out[i].ID < out[j].ID
		}
		return out[i].Score > out[j].Score
	})
	return out
}
func (s *SearchService) Search(ctx context.Context, o SearchOptions, generation string) (map[string]any, error) {
	fp := fingerprint(o, generation)
	offset, err := decodeCursor(o.Cursor, fp)
	if err != nil {
		return nil, err
	}
	if o.Cursor == "" {
		offset = o.Offset
	}
	warnings := []string{}
	windowed := o.Mode != "lexical" || o.Diversity > 0
	input := o.SearchInput
	if windowed {
		input.Limit = 100
		input.Offset = 0
	} else {
		input.Offset = offset
	}
	// Providers accept at most 100 results per request.
	fetch := func(endpoint string, all bool) ([]Hit, int, error) {
		results := []Hit{}
		total := 0
		for {
			var response ProviderResult
			if err := s.call(ctx, endpoint, input, &response); err != nil {
				return nil, 0, err
			}
			if response.Generation != generation {
				return nil, 0, fmt.Errorf("generation mismatch")
			}
			total = response.Total
			for _, h := range response.Results {
				if eligible(h, o) {
					results = append(results, h)
				}
			}
			if !all || len(response.Results) < 100 || input.Offset+100 >= min(total, 500) {
				break
			}
			input.Offset += 100
		}
		return results, total, nil
	}
	var hits []Hit
	total := 0
	if o.Mode == "semantic" {
		if s.SemanticURL == "" {
			return nil, fail(503, "Semantic search is unavailable.")
		}
		hits, total, err = fetch(s.SemanticURL, windowed)
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			return nil, fail(503, "Semantic search is unavailable.")
		}
		for i := range hits {
			rank := i + 1
			hits[i].SemanticRank = &rank
			if hits[i].Similarity == nil {
				score := hits[i].Score
				hits[i].Similarity = &score
			}
		}
	} else {
		hits, total, err = fetch(s.LexicalURL, windowed)
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			if err == upstreamError(http.StatusBadRequest) {
				return nil, fail(400, "Invalid search syntax.")
			}
			return nil, fail(503, "Lexical search is unavailable.")
		}
		for i := range hits {
			rank := i + 1
			if !windowed {
				rank += offset
			}
			hits[i].LexicalRank = &rank
		}
	}
	if o.Mode == "hybrid" {
		if s.SemanticURL == "" {
			warnings = append(warnings, "Semantic search is unavailable; using lexical results.")
		} else {
			input.Offset = 0
			sem, _, e := fetch(s.SemanticURL, true)
			if e != nil {
				warnings = append(warnings, "Semantic search is unavailable; using lexical results.")
			} else {
				hits = fuse(hits, sem)
				total = len(hits)
			}
		}
	}
	if o.Mode == "hybrid" && !o.SkipRerank && s.RerankURL != "" && len(hits) > 0 {
		var ranked struct {
			Scores []struct {
				ID    string  `json:"id"`
				Score float64 `json:"score"`
			} `json:"scores"`
		}
		if e := s.call(ctx, s.RerankURL, map[string]any{"query": o.Query, "results": hits}, &ranked); e != nil {
			warnings = append(warnings, "Reranking is unavailable.")
		} else {
			scores := map[string]float64{}
			for _, v := range ranked.Scores {
				if !math.IsNaN(v.Score) && !math.IsInf(v.Score, 0) {
					scores[v.ID] = v.Score
				}
			}
			for i := range hits {
				if v, ok := scores[hits[i].ID]; ok {
					score := v
					hits[i].RerankerScore = &score
				}
			}
			sort.SliceStable(hits, func(i, j int) bool {
				a, b := hits[i].RerankerScore, hits[j].RerankerScore
				if a == nil {
					return false
				}
				if b == nil {
					return true
				}
				return *a > *b
			})
		}
	}
	if windowed {
		if o.Diversity > 0 {
			counts := map[string]int{}
			filtered := []Hit{}
			for _, h := range hits {
				if counts[h.BookID] < o.Diversity {
					counts[h.BookID]++
					filtered = append(filtered, h)
				}
			}
			hits = filtered
		}
		total = len(hits)
		if offset > total {
			return nil, fail(400, "Cursor is outside the result window.")
		}
		hits = hits[offset:min(offset+o.Limit, total)]
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if hits == nil {
		hits = []Hit{}
	}
	result := map[string]any{"results": hits, "total": total, "warnings": warnings, "generation": generation}
	if o.Explain {
		result["applied_filters"] = map[string]any{
			"splits": o.Splits, "year_from": o.YearFrom, "year_to": o.YearTo,
			"language": o.Language, "exact": o.Exact, "mode": o.Mode, "variants": o.Variants,
		}
	}
	if offset+len(hits) < total && offset+len(hits) <= 10000 {
		result["next_cursor"] = nextCursor(offset+len(hits), fp)
	}
	if windowed {
		result["candidate_limit"] = 500
	}
	return result, nil
}
func NewSearchService(lexical, semantic, rerank string) *SearchService {
	return &SearchService{LexicalURL: lexical, SemanticURL: semantic, RerankURL: rerank, Client: &http.Client{Timeout: 8 * time.Second}}
}
