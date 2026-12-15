package api

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	_ "modernc.org/sqlite"
)

type Book struct {
	ID         string   `json:"book_id"`
	Split      string   `json:"split"`
	Title      string   `json:"title"`
	Year       *int     `json:"publication_date"`
	Authors    []string `json:"authors,omitempty"`
	SourceSHA  string   `json:"source_sha256,omitempty"`
	Characters int      `json:"source_characters"`
	Passages   int      `json:"passage_count,omitempty"`
}
type Source struct {
	ID         string `json:"book_id"`
	Split      string `json:"split"`
	SHA        string `json:"sha256"`
	Bytes      int64  `json:"size_bytes"`
	URL        string `json:"source_url"`
	Generation string `json:"generation"`
}
type Corpus struct {
	Profile      string `json:"profile"`
	Source       string `json:"source"`
	Generation   string `json:"generation"`
	Segmentation string `json:"segmentation_version"`
	Books        int    `json:"books"`
	Records      []Book `json:"book_records"`
	Passages     int    `json:"passages"`
}
type Store struct {
	Root       string
	Corpus     Corpus
	Sources    map[string]Source
	Books      map[string]Book
	CitationDB *sql.DB
	MetadataDB *sql.DB
}
type Problem struct {
	Status  int
	Message string
}

func (p *Problem) Error() string            { return p.Message }
func fail(status int, message string) error { return &Problem{status, message} }

var bookID = regexp.MustCompile(`^[0-9]{1,8}$`)
var hex16 = regexp.MustCompile(`^[0-9a-f]{16}$`)
var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)
var passageID = regexp.MustCompile(`^(train|validation|test)-[0-9]{1,8}-[0-9]{5,}$`)

func validSplit(s string) bool    { return s == "train" || s == "validation" || s == "test" }
func key(split, id string) string { return split + "/" + id }
func digest(data []byte) string   { sum := sha256.Sum256(data); return hex.EncodeToString(sum[:]) }
func readJSON(path string, target any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, target)
}
func openDB(path string) *sql.DB {
	u := url.URL{Scheme: "file", Path: path}
	db, err := sql.Open("sqlite", u.String()+"?mode=ro")
	if err != nil {
		return nil
	}
	db.SetMaxOpenConns(8)
	return db
}
func OpenStore(root, metadataPath string) (*Store, error) {
	root, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	s := &Store{Root: root, Sources: map[string]Source{}, Books: map[string]Book{}}
	if err := readJSON(filepath.Join(root, "data/processed/corpus.json"), &s.Corpus); err != nil {
		return nil, err
	}
	if !hex16.MatchString(s.Corpus.Generation) || !strings.Contains("|dev|research|full|", "|"+s.Corpus.Profile+"|") {
		return nil, errors.New("invalid corpus identity")
	}
	var manifest struct {
		Generation string   `json:"generation"`
		Selected   []Source `json:"selected"`
	}
	if err := readJSON(filepath.Join(root, "data/manifests/pg19-"+s.Corpus.Profile+".json"), &manifest); err != nil {
		return nil, err
	}
	parts := []string{}
	if s.Corpus.Segmentation != "" {
		parts = append(parts, s.Corpus.Segmentation)
	} else {
		s.Corpus.Segmentation = "line-groups-legacy-v1"
	}
	for _, src := range manifest.Selected {
		if !bookID.MatchString(src.ID) || !validSplit(src.Split) || !hex64.MatchString(src.SHA) {
			return nil, errors.New("invalid source identity")
		}
		k := key(src.Split, src.ID)
		if _, exists := s.Sources[k]; exists {
			return nil, errors.New("duplicate source")
		}
		s.Sources[k] = src
		parts = append(parts, src.SHA)
	}
	if digest([]byte(strings.Join(parts, "\n")))[:16] != s.Corpus.Generation || (manifest.Generation != "" && manifest.Generation != s.Corpus.Generation) {
		return nil, errors.New("corpus generation mismatch")
	}
	for _, b := range s.Corpus.Records {
		if _, ok := s.Sources[key(b.Split, b.ID)]; !ok {
			return nil, errors.New("book missing source")
		}
		if _, ok := s.Books[b.ID]; ok {
			return nil, errors.New("duplicate book ID")
		}
		s.Books[b.ID] = b
	}
	var status struct {
		Passages   int    `json:"passages"`
		Generation string `json:"generation"`
	}
	if err := readJSON(filepath.Join(root, "data/processed/corpus-status.json"), &status); err != nil || status.Generation != s.Corpus.Generation {
		return nil, errors.New("corpus status is unavailable or inconsistent")
	}
	s.Corpus.Passages = status.Passages
	s.CitationDB = openDB(filepath.Join(root, "data/indexes/pg19-search.sqlite"))
	if metadataPath == "" {
		metadataPath = filepath.Join(root, "data/indexes/folio-metadata.sqlite")
	}
	s.MetadataDB = openDB(metadataPath)
	return s, nil
}
func (s *Store) Close() {
	if s.CitationDB != nil {
		s.CitationDB.Close()
	}
	if s.MetadataDB != nil {
		s.MetadataDB.Close()
	}
}
func (s *Store) sourceText(b Book) (string, Source, error) {
	src, ok := s.Sources[key(b.Split, b.ID)]
	if !ok {
		return "", src, fail(409, "Source is missing.")
	}
	data, err := os.ReadFile(filepath.Join(s.Root, "data/raw/pg19", src.Split, src.ID+".txt"))
	if err != nil {
		return "", src, fail(503, "Source text is unavailable.")
	}
	if int64(len(data)) != src.Bytes || digest(data) != src.SHA || !utf8.Valid(data) {
		return "", src, fail(409, "Source integrity check failed.")
	}
	return string(data), src, nil
}
func (s *Store) BookReader(id string, offset, end int) (any, error) {
	if !bookID.MatchString(id) {
		return nil, fail(400, "Invalid book identifier.")
	}
	b, ok := s.Books[id]
	if !ok {
		return nil, fail(404, "Book is not in the active corpus.")
	}
	text, _, err := s.sourceText(b)
	if err != nil {
		return nil, err
	}
	runes := []rune(text)
	if offset < 0 || end < 0 {
		return nil, fail(400, "Offsets must be nonnegative.")
	}
	offset = min(offset, len(runes))
	end = min(max(end, offset), len(runes))
	start := offset
	if offset >= 1800 {
		start = offset - 1800
	}
	stop := min(len(runes), max(offset+1800, end+1800))
	return map[string]any{"book": b, "text": string(runes[start:stop]), "offset": offset, "start": start, "end": stop,
		"focus_start": offset - start, "focus_end": end - start, "source_length": len(runes)}, nil
}
func (s *Store) Citation(ctx context.Context, id string, version url.Values, origin string) (any, error) {
	if !passageID.MatchString(id) || len(id) > 80 {
		return nil, fail(400, "Invalid passage identifier.")
	}
	hasVersion := version.Has("generation") || version.Has("source") || version.Has("ref")
	if hasVersion {
		if !hex16.MatchString(version.Get("generation")) || !hex64.MatchString(version.Get("source")) || !hex64.MatchString(version.Get("ref")) {
			return nil, fail(400, "A complete generation, source checksum and passage reference are required.")
		}
		if version.Get("generation") != s.Corpus.Generation {
			return nil, fail(409, "This citation belongs to a different corpus generation.")
		}
	}
	if s.CitationDB == nil {
		return nil, fail(503, "Citation catalog is unavailable.")
	}
	var book, split, text string
	var start, end int
	var dbGeneration string
	err := s.CitationDB.QueryRowContext(ctx, "SELECT value FROM corpus_meta WHERE key='generation'").Scan(&dbGeneration)
	if err != nil || dbGeneration != s.Corpus.Generation {
		return nil, fail(503, "Citation catalog is unavailable or inconsistent.")
	}
	err = s.CitationDB.QueryRowContext(ctx, "SELECT book_id,split,text,start,end FROM passages WHERE id=?", id).Scan(&book, &split, &text, &start, &end)
	if errors.Is(err, sql.ErrNoRows) {
		if hasVersion {
			return nil, fail(409, "This passage is no longer available.")
		}
		return nil, fail(404, "Passage not found.")
	}
	if err != nil {
		return nil, fail(503, "Citation catalog is unavailable.")
	}
	b, ok := s.Books[book]
	if !ok || b.Split != split {
		return nil, fail(409, "Passage book is missing.")
	}
	source, record, err := s.sourceText(b)
	if err != nil {
		return nil, err
	}
	r := []rune(source)
	if start < 0 || end <= start || end > len(r) || normalizeSpace(string(r[start:end])) != normalizeSpace(text) {
		return nil, fail(409, "The indexed passage no longer matches its source offsets.")
	}
	if hasVersion && version.Get("source") != record.SHA {
		return nil, fail(409, "The source text has changed.")
	}
	ref := digest(jsonCompact([]any{s.Corpus.Segmentation, id, start, end, normalizeSpace(text)}))
	if hasVersion && version.Get("ref") != ref {
		return nil, fail(409, "The passage reference has changed.")
	}
	u, err := url.Parse(origin)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return nil, fail(400, "Invalid citation origin.")
	}
	permalink := strings.TrimRight(origin, "/") + "/citations/" + id + "?generation=" + s.Corpus.Generation + "&source=" + record.SHA + "&ref=" + ref
	sourceURL := record.URL
	if record.Generation != "" {
		parsed, err := url.Parse(sourceURL)
		if err != nil {
			return nil, fail(409, "Invalid source URL.")
		}
		v := parsed.Query()
		v.Set("generation", record.Generation)
		parsed.RawQuery = v.Encode()
		sourceURL = parsed.String()
	}
	paragraph := 1 + len(paragraphBreak.FindAllString(string(r[:start]), -1))
	passage := map[string]any{"id": id, "start": start, "end": end, "text": string(r[start:end]), "paragraph": paragraph, "reference": ref}
	return map[string]any{"book": b, "passage": passage, "generation": s.Corpus.Generation, "segmentation_version": s.Corpus.Segmentation,
		"source_checksum": record.SHA, "source_url": sourceURL, "permalink": permalink, "formats": formatCitations(b, id, start, end, paragraph, permalink, sourceURL)}, nil
}

var paragraphBreak = regexp.MustCompile(`\r?\n[^\S\r\n]*\r?\n(?:[^\S\r\n]*\r?\n)*`)

func normalizeSpace(s string) string { return strings.Join(strings.Fields(s), " ") }
func jsonCompact(v any) []byte {
	var b strings.Builder
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return []byte(strings.TrimSuffix(b.String(), "\n"))
}
func (s *Store) String() string { return fmt.Sprintf("corpus %s", s.Corpus.Generation) }
