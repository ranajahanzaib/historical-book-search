package api

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

func bibEscape(s string) string {
	return strings.NewReplacer(
		"\\", "\\textbackslash{}", "{", "\\{", "}", "\\}", "&", "\\&",
		"%", "\\%", "$", "\\$", "#", "\\#", "_", "\\_",
		"^", "\\textasciicircum{}", "~", "\\textasciitilde{}",
	).Replace(normalizeSpace(s))
}
func formatCitations(b Book, id string, start, end, paragraph int, permalink, source string) map[string]string {
	title := normalizeSpace(b.Title)
	authors := []string{}
	for _, a := range b.Authors {
		if a = normalizeSpace(a); a != "" {
			authors = append(authors, a)
		}
	}
	author := strings.Join(authors, "; ")
	heading, date, year, yearSentence := "", "", "n.d.", "n.d. "
	if author != "" {
		heading = author + ". "
	}
	if b.Year != nil && *b.Year != 0 {
		year = fmt.Sprint(*b.Year)
		date = " (" + year + ")"
		yearSentence = year + ". "
	}
	location := fmt.Sprintf("PG-19 %s, paragraph %d, characters %d–%d", b.Split, paragraph, start, end)
	locator := fmt.Sprintf("para. %d", paragraph)
	text := fmt.Sprintf("%s%s%s. %s. %s", heading, title, date, location, permalink)
	markdownTitle := regexp.MustCompile(`([\\\[\]*_])`).ReplaceAllString(title, `\$1`)
	markdown := fmt.Sprintf("%s[%s](%s)%s. %s.", heading, markdownTitle, permalink, date, location)
	fields := [][2]string{{"title", title}}
	if len(authors) > 0 {
		fields = append(fields, [2]string{"author", strings.Join(authors, " and ")})
	}
	if b.Year != nil && *b.Year != 0 {
		fields = append(fields, [2]string{"year", year})
	}
	fields = append(fields, [2]string{"url", permalink}, [2]string{"note", location}, [2]string{"howpublished", source})
	lines := []string{}
	for _, f := range fields {
		lines = append(lines, fmt.Sprintf("  %s = {%s}", f[0], bibEscape(f[1])))
	}
	bibtex := "@misc{" + id + ",\n" + strings.Join(lines, ",\n") + "\n}"
	ris := []string{"TY  - BOOK", "ID  - " + id, "TI  - " + title}
	for _, a := range authors {
		ris = append(ris, "AU  - "+a)
	}
	if b.Year != nil && *b.Year != 0 {
		ris = append(ris, "PY  - "+year)
	}
	ris = append(ris, "N1  - "+location, "UR  - "+permalink, "L1  - "+source, "ER  - ")
	csl := map[string]any{"id": id, "type": "book", "title": title, "URL": permalink, "note": location}
	if len(authors) > 0 {
		list := []map[string]string{}
		for _, a := range authors {
			list = append(list, map[string]string{"literal": a})
		}
		csl["author"] = list
	}
	if b.Year != nil && *b.Year != 0 {
		csl["issued"] = map[string]any{"date-parts": [][]int{{*b.Year}}}
	}
	cslJSON, _ := json.MarshalIndent(csl, "", "  ")
	apa := fmt.Sprintf("%s. (%s). %s (%s)", title, year, permalink, locator)
	if author != "" {
		apa = fmt.Sprintf("%s (%s). %s. %s (%s)", author, year, title, permalink, locator)
	}
	return map[string]string{"text": text, "markdown": markdown, "bibtex": bibtex, "ris": strings.Join(ris, "\n") + "\n",
		"csl-json": string(cslJSON), "apa": apa, "mla": fmt.Sprintf("%s%s. %s%s. %s", heading, title, func() string {
			if b.Year != nil && *b.Year != 0 {
				return year + ". "
			}
			return ""
		}(), locator, permalink),
		"chicago": fmt.Sprintf("%s%s. %s%s. %s", heading, title, yearSentence, locator, permalink)}
}
