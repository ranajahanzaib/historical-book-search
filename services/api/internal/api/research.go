package api

import (
	"context"
	"database/sql"
	"sort"
	"strings"
	"unicode/utf8"
)

type researchPeriod struct {
	Year    int `json:"year"`
	Books   int `json:"books"`
	Authors int `json:"authors"`
}

func (s *Store) ResearchAtlas(ctx context.Context) (any, error) {
	periods := map[int]*researchPeriod{}
	unknown, characters, checksums := 0, 0, 0
	lengths := map[string]int{"under 100k": 0, "100k–500k": 0, "500k–1m": 0, "over 1m": 0}
	hashes := map[string]int{}
	for _, b := range s.Corpus.Records {
		characters += b.Characters
		switch {
		case b.Characters < 100000:
			lengths["under 100k"]++
		case b.Characters < 500000:
			lengths["100k–500k"]++
		case b.Characters < 1000000:
			lengths["500k–1m"]++
		default:
			lengths["over 1m"]++
		}
		if b.SourceSHA != "" {
			checksums++
			hashes[b.SourceSHA]++
		}
		if b.Year == nil {
			unknown++
			continue
		}
		p := periods[*b.Year]
		if p == nil {
			p = &researchPeriod{Year: *b.Year}
			periods[*b.Year] = p
		}
		p.Books++
	}
	result := map[string]any{"generation": s.Corpus.Generation, "profile": s.Corpus.Profile, "source": s.Corpus.Source, "books": s.Corpus.Books, "passages": s.Corpus.Passages, "characters": characters, "checksum_records": checksums, "unknown_year": unknown}
	duplicates := 0
	for _, count := range hashes {
		if count > 1 {
			duplicates += count - 1
		}
	}
	result["book_lengths"] = lengths
	result["duplicate_checksums"] = duplicates
	if s.CitationDB != nil {
		rows, err := queryMaps(ctx, s.CitationDB, `SELECT
		  (SELECT COUNT(*) FROM passages) AS indexed_passages,
		  (SELECT COUNT(DISTINCT book_id) FROM passages) AS indexed_books,
		  (SELECT COUNT(*) FROM passages WHERE length(text)<1000) AS short_passages,
		  (SELECT COUNT(*) FROM passages WHERE length(text)>=1000 AND length(text)<2000) AS medium_passages,
		  (SELECT COUNT(*) FROM passages WHERE length(text)>=2000) AS long_passages`)
		if err == nil && len(rows) > 0 {
			result["index"] = rows[0]
		}
	}
	snap, err := s.snapshot(ctx, "")
	if err != nil {
		result["metadata_available"] = false
	} else {
		result["metadata_available"] = true
		result["snapshot_id"] = snap
		chapterRows, chapterErr := queryMaps(ctx, s.MetadataDB, `SELECT COUNT(*) AS detected FROM chapters WHERE generation=? AND kind='chapter'`, s.Corpus.Generation)
		if chapterErr == nil && len(chapterRows) > 0 {
			result["chapters"] = chapterRows[0]["detected"]
		}
		subjects, err := queryMaps(ctx, s.MetadataDB, `SELECT s.id,s.name,s.scheme,COUNT(*) AS books FROM book_subjects b JOIN subjects s ON s.id=b.subject_id WHERE b.snapshot_id=? GROUP BY s.id ORDER BY books DESC,s.name LIMIT 250`, snap)
		if err != nil {
			return nil, err
		}
		result["subjects"] = subjects
		coverage, err := queryMaps(ctx, s.MetadataDB, `SELECT
   (SELECT COUNT(DISTINCT book_id) FROM book_agents WHERE snapshot_id=? AND role='author') AS authors,
   (SELECT COUNT(DISTINCT book_id) FROM book_subjects WHERE snapshot_id=?) AS subjects,
   (SELECT COUNT(*) FROM book_metadata WHERE snapshot_id=? AND catalog_match=0) AS unmatched`, snap, snap, snap)
		if err != nil {
			return nil, err
		}
		result["coverage"] = coverage[0]
		languages, err := queryMaps(ctx, s.MetadataDB, `SELECT value AS name,COUNT(*) AS books FROM book_values WHERE snapshot_id=? AND kind='language' GROUP BY value ORDER BY books DESC,value`, snap)
		if err != nil {
			return nil, err
		}
		result["languages"] = languages
		rows, err := queryMaps(ctx, s.MetadataDB, `SELECT DISTINCT book_id,author_id FROM book_agents WHERE snapshot_id=? AND role='author'`, snap)
		if err != nil {
			return nil, err
		}
		authors := map[int]map[string]bool{}
		for _, row := range rows {
			id, _ := row["book_id"].(string)
			author, _ := row["author_id"].(string)
			b, ok := s.Books[id]
			if !ok || b.Year == nil {
				continue
			}
			if authors[*b.Year] == nil {
				authors[*b.Year] = map[string]bool{}
			}
			authors[*b.Year][author] = true
		}
		for year, ids := range authors {
			if p := periods[year]; p != nil {
				p.Authors = len(ids)
			}
		}
	}
	list := []*researchPeriod{}
	for _, p := range periods {
		list = append(list, p)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Year < list[j].Year })
	result["periods"] = list
	return result, nil
}

func (s *Store) ResearchExplore(ctx context.Context, kind, id string) (any, error) {
	if kind != "authors" && kind != "subjects" {
		return nil, fail(400, "Invalid directory.")
	}
	snap, err := s.snapshot(ctx, "")
	if err != nil {
		return nil, err
	}
	base, err := s.Directory(ctx, kind, id, 0, 100, "")
	if err != nil {
		return nil, err
	}
	data := base.(map[string]any)
	books := data["books"].([]map[string]any)
	enriched := []Book{}
	for _, row := range books {
		key, _ := row["book_id"].(string)
		if b, ok := s.Books[key]; ok {
			enriched = append(enriched, b)
		}
	}
	data["books"] = enriched
	var subjects, related []map[string]any
	if kind == "authors" {
		subjects, err = queryMaps(ctx, s.MetadataDB, `SELECT s.id,s.name,s.scheme,COUNT(DISTINCT b.book_id) AS books FROM book_agents a JOIN book_subjects b ON a.snapshot_id=b.snapshot_id AND a.book_id=b.book_id JOIN subjects s ON s.id=b.subject_id WHERE a.snapshot_id=? AND a.author_id=? GROUP BY s.id ORDER BY books DESC,s.name LIMIT 100`, snap, id)
		if err != nil {
			return nil, err
		}
		related, err = queryMaps(ctx, s.MetadataDB, `SELECT au.id,au.name,COUNT(DISTINCT s2.subject_id) AS shared FROM book_agents b JOIN book_subjects s1 ON b.snapshot_id=s1.snapshot_id AND b.book_id=s1.book_id JOIN book_subjects s2 ON s1.snapshot_id=s2.snapshot_id AND s1.subject_id=s2.subject_id JOIN book_agents a ON a.snapshot_id=s2.snapshot_id AND a.book_id=s2.book_id JOIN authors au ON au.id=a.author_id WHERE b.snapshot_id=? AND b.author_id=? AND a.author_id<>? AND a.role='author' GROUP BY au.id ORDER BY shared DESC,au.name LIMIT 30`, snap, id, id)
	} else {
		subjects, err = queryMaps(ctx, s.MetadataDB, `SELECT s.id,s.name,s.scheme,COUNT(*) AS books FROM book_subjects a JOIN book_subjects b ON a.snapshot_id=b.snapshot_id AND a.book_id=b.book_id JOIN subjects s ON s.id=b.subject_id WHERE a.snapshot_id=? AND a.subject_id=? AND b.subject_id<>? GROUP BY s.id ORDER BY books DESC,s.name LIMIT 30`, snap, id, id)
		related = subjects
	}
	if err != nil {
		return nil, err
	}
	data["subjects"] = subjects
	data["related"] = related
	if kind == "subjects" {
		edges, err := queryMaps(ctx, s.MetadataDB, `SELECT a.subject_id AS source,b.subject_id AS target,COUNT(*) AS books FROM book_subjects root JOIN book_subjects a ON root.snapshot_id=a.snapshot_id AND root.book_id=a.book_id JOIN book_subjects b ON a.snapshot_id=b.snapshot_id AND a.book_id=b.book_id WHERE root.snapshot_id=? AND root.subject_id=? AND a.subject_id<b.subject_id GROUP BY a.subject_id,b.subject_id ORDER BY books DESC LIMIT 200`, snap, id)
		if err != nil {
			return nil, err
		}
		data["edges"] = edges
	}
	return data, nil
}

type frequencyPeriod struct {
	Year         int `json:"year"`
	Words        int `json:"words"`
	Occurrences  int `json:"occurrences"`
	Books        int `json:"books"`
	IndexedBooks int `json:"indexed_books"`
}

// ResearchFrequency counts literal matches in indexed passage text. Overlapping
// passages contribute their words and matches independently.
func (s *Store) ResearchFrequency(ctx context.Context, query string) (any, error) {
	query = strings.ToLower(strings.TrimSpace(query))
	if query == "" || utf8.RuneCountInString(query) > 300 {
		return nil, fail(400, "A term between 1 and 300 characters is required.")
	}
	if s.CitationDB == nil {
		return nil, fail(503, "Passage index is unavailable.")
	}
	var generation string
	if err := s.CitationDB.QueryRowContext(ctx, "SELECT value FROM corpus_meta WHERE key='generation'").Scan(&generation); err != nil || generation != s.Corpus.Generation {
		return nil, fail(409, "Passage index does not match the active corpus.")
	}
	periods := map[int]*frequencyPeriod{}
	bookSets := map[int]map[string]bool{}
	for _, b := range s.Corpus.Records {
		if b.Year == nil {
			continue
		}
		p := periods[*b.Year]
		if p == nil {
			p = &frequencyPeriod{Year: *b.Year}
			periods[*b.Year] = p
		}
		p.IndexedBooks++
	}
	rows, err := s.CitationDB.QueryContext(ctx, "SELECT book_id,publication_date,text FROM passages")
	if err != nil {
		return nil, fail(503, "Passage index is unavailable.")
	}
	defer rows.Close()
	for rows.Next() {
		var id, text string
		var year sql.NullInt64
		if err := rows.Scan(&id, &year, &text); err != nil {
			return nil, fail(503, "Passage index is unavailable.")
		}
		if !year.Valid {
			continue
		}
		p := periods[int(year.Int64)]
		if p == nil {
			continue
		}
		p.Words += len(strings.Fields(text))
		count := strings.Count(strings.ToLower(text), query)
		p.Occurrences += count
		if count > 0 {
			if bookSets[p.Year] == nil {
				bookSets[p.Year] = map[string]bool{}
			}
			bookSets[p.Year][id] = true
		}
	}
	if rows.Err() != nil {
		return nil, fail(503, "Passage index is unavailable.")
	}
	out := []*frequencyPeriod{}
	for year, p := range periods {
		p.Books = len(bookSets[year])
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Year < out[j].Year })
	return map[string]any{"periods": out, "generation": generation, "counting": "literal matches in overlapping indexed passages"}, nil
}

func (s *Store) ResearchQuality(ctx context.Context, issue string, offset int) (any, error) {
	allowed := map[string]bool{"missing_dates": true, "missing_authors": true, "missing_subjects": true, "unmatched": true, "duplicate_sources": true, "missing_checksums": true}
	if !allowed[issue] {
		return nil, fail(400, "Unknown quality issue.")
	}
	known := map[string]bool{}
	if issue == "missing_authors" || issue == "missing_subjects" || issue == "unmatched" {
		snap, err := s.snapshot(ctx, "")
		if err != nil {
			return nil, err
		}
		query := `SELECT DISTINCT book_id FROM book_agents WHERE snapshot_id=? AND role='author'`
		if issue == "missing_subjects" {
			query = `SELECT DISTINCT book_id FROM book_subjects WHERE snapshot_id=?`
		}
		if issue == "unmatched" {
			query = `SELECT book_id FROM book_metadata WHERE snapshot_id=? AND catalog_match=0`
		}
		rows, err := queryMaps(ctx, s.MetadataDB, query, snap)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			id, _ := row["book_id"].(string)
			known[id] = true
		}
	}
	hashes := map[string]int{}
	if issue == "duplicate_sources" {
		for _, b := range s.Corpus.Records {
			if b.SourceSHA != "" {
				hashes[b.SourceSHA]++
			}
		}
	}
	books := []Book{}
	for _, b := range s.Corpus.Records {
		match := false
		switch issue {
		case "missing_dates":
			match = b.Year == nil
		case "missing_authors", "missing_subjects":
			match = !known[b.ID]
		case "unmatched":
			match = known[b.ID]
		case "duplicate_sources":
			match = b.SourceSHA != "" && hashes[b.SourceSHA] > 1
		case "missing_checksums":
			match = b.SourceSHA == ""
		}
		if match {
			books = append(books, b)
		}
	}
	total := len(books)
	offset = min(offset, total)
	return map[string]any{"results": books[offset:min(offset+100, total)], "total": total}, nil
}
