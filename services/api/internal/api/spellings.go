package api

import (
	_ "embed"
	"encoding/json"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

//go:embed spellings.json
var spellingDictionary []byte

type spellingEntry struct {
	Terms    []string `json:"terms"`
	Source   string   `json:"source"`
	Relation string   `json:"relation,omitempty"`
}
type spellingSuggestion struct {
	Term     string `json:"term"`
	Kind     string `json:"kind"`
	Source   string `json:"source,omitempty"`
	Relation string `json:"relation,omitempty"`
}
type spellingGroup struct {
	Term         string               `json:"term"`
	Alternatives []spellingSuggestion `json:"alternatives"`
}

var wordPattern = regexp.MustCompile(`[\pL\pM\pN]+`)

func validVariant(s string) bool {
	return utf8.RuneCountInString(s) >= 2 && utf8.RuneCountInString(s) <= 64 &&
		wordPattern.FindString(s) == s
}

func spellingSuggestions(query string) []spellingGroup {
	var entries []spellingEntry
	_ = json.Unmarshal(spellingDictionary, &entries)
	groups := []spellingGroup{}
	seen := map[string]bool{}
	for _, loc := range wordPattern.FindAllStringIndex(query, -1) {
		raw := query[loc[0]:loc[1]]
		// Field names and Boolean operators are part of the query syntax.
		if (loc[1] < len(query) && query[loc[1]] == ':') || raw == "AND" || raw == "OR" || raw == "NOT" {
			continue
		}
		term := strings.ToLower(raw)
		if seen[term] || !validVariant(term) {
			continue
		}
		seen[term] = true
		alts := []spellingSuggestion{}
		add := func(word, kind, source, relation string) {
			if word == term || !validVariant(word) {
				return
			}
			for _, a := range alts {
				if a.Term == word {
					return
				}
			}
			alts = append(alts, spellingSuggestion{word, kind, source, relation})
		}
		for _, entry := range entries {
			for _, v := range entry.Terms {
				if v == term {
					for _, other := range entry.Terms {
						add(other, "dictionary", entry.Source, entry.Relation)
					}
				}
			}
		}
		if strings.HasSuffix(term, "ick") {
			add(strings.TrimSuffix(term, "k"), "heuristic", "", "")
		}
		if strings.Contains(term, "æ") {
			add(strings.ReplaceAll(term, "æ", "ae"), "heuristic", "", "")
		}
		if len(alts) > 0 && len(groups) < 12 {
			groups = append(groups, spellingGroup{term, alts})
		}
	}
	return groups
}

func parseVariants(raw string) (map[string][]string, error) {
	if raw == "" {
		return nil, nil
	}
	var variants map[string][]string
	if len(raw) > 4096 || json.Unmarshal([]byte(raw), &variants) != nil || len(variants) > 12 {
		return nil, fail(400, "Invalid spelling variants.")
	}
	out := map[string][]string{}
	for key, values := range variants {
		key = strings.ToLower(key)
		if !validVariant(key) || len(values) > 4 {
			return nil, fail(400, "Invalid spelling variants.")
		}
		for _, value := range values {
			value = strings.ToLower(value)
			if !validVariant(value) || strings.IndexFunc(value, unicode.IsSpace) >= 0 {
				return nil, fail(400, "Invalid spelling variants.")
			}
			if value != key {
				out[key] = append(out[key], value)
			}
		}
	}
	return out, nil
}
