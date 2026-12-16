package api

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

var sourceHeading = regexp.MustCompile(`(?i)^(chapter|book|part|volume|section)\s+([0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)\b`)

func (s *Store) readerSource(id string) (string, error) {
	if !bookID.MatchString(id) {
		return "", fail(400, "Invalid book identifier.")
	}
	book, ok := s.Books[id]
	if !ok {
		return "", fail(404, "Book is not in the active corpus.")
	}
	text, _, err := s.sourceText(book)
	return text, err
}

// BookContents returns headings detected in the source with Unicode offsets.
func (s *Store) BookContents(id string) (any, error) {
	text, err := s.readerSource(id)
	if err != nil {
		return nil, err
	}
	type heading struct {
		Label    string `json:"label"`
		Position int    `json:"position"`
	}
	headings := []heading{}
	position := 0
	for _, line := range strings.Split(text, "\n") {
		label := strings.TrimSpace(line)
		if len(headings) < 500 && utf8.RuneCountInString(label) <= 120 && sourceHeading.MatchString(label) {
			prefix := strings.Index(line, label)
			headings = append(headings, heading{label, position + utf8.RuneCountInString(line[:prefix])})
		}
		position += utf8.RuneCountInString(line) + 1
	}
	return map[string]any{"headings": headings}, nil
}

// BookFind searches the complete source and reports Unicode character offsets.
func (s *Store) BookFind(id, query string) (any, error) {
	query = strings.TrimSpace(query)
	if query == "" || !utf8.ValidString(query) || utf8.RuneCountInString(query) > 300 {
		return nil, fail(400, "A query between 1 and 300 characters is required.")
	}
	text, err := s.readerSource(id)
	if err != nil {
		return nil, err
	}
	pattern := regexp.MustCompile("(?i)" + regexp.QuoteMeta(query))
	indices := pattern.FindAllStringIndex(text, 101)
	type match struct {
		Start   int    `json:"start"`
		End     int    `json:"end"`
		Excerpt string `json:"excerpt"`
	}
	matches := []match{}
	lastByte, position := 0, 0
	for i, index := range indices {
		if i == 100 {
			break
		}
		position += utf8.RuneCountInString(text[lastByte:index[0]])
		end := position + utf8.RuneCountInString(text[index[0]:index[1]])
		left, right := index[0], index[1]
		for n := 0; n < 60 && left > 0; n++ {
			_, size := utf8.DecodeLastRuneInString(text[:left])
			left -= size
		}
		for n := 0; n < 100 && right < len(text); n++ {
			_, size := utf8.DecodeRuneInString(text[right:])
			right += size
		}
		matches = append(matches, match{position, end, text[left:right]})
		position, lastByte = end, index[1]
	}
	return map[string]any{"matches": matches, "truncated": len(indices) > 100}, nil
}
