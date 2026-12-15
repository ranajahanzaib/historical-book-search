package main

import (
	"encoding/json"
	"fmt"
	"os"
	"unicode/utf16"
	"unicode/utf8"
)

type position struct {
	Byte      int `json:"byte"`
	Character int `json:"character"`
	UTF16     int `json:"utf16"`
}
type token struct {
	Start position `json:"start"`
	End   position `json:"end"`
}
type tokenRange struct {
	Start int `json:"start"`
	End   int `json:"end"`
}
type span struct {
	Start  position   `json:"start"`
	End    position   `json:"end"`
	Tokens tokenRange `json:"tokens"`
}
type item struct {
	Span span
	Text string
}
type document struct {
	Tokens                 []token
	Structure              struct{ Sections, Paragraphs, Sentences []item }
	Passages               []item
	NormalizedText         string       `json:"normalized_text"`
	NormalizedSourceRanges []tokenRange `json:"normalized_source_ranges"`
}

func check(ok bool, message string) {
	if !ok {
		panic(message)
	}
}
func main() {
	raw, err := os.ReadFile(os.Args[1])
	if err != nil {
		panic(err)
	}
	source := string(raw)
	check(utf8.ValidString(source), "invalid UTF-8")
	runes := []rune(source)
	data, err := os.ReadFile(os.Args[2])
	if err != nil {
		panic(err)
	}
	var doc document
	if err := json.Unmarshal(data, &doc); err != nil {
		panic(err)
	}
	positionAt := func(p position) {
		check(p.Character >= 0 && p.Character <= len(runes), "character bounds")
		prefix := string(runes[:p.Character])
		check(len(prefix) == p.Byte, "byte offset")
		check(len(utf16.Encode(runes[:p.Character])) == p.UTF16, "UTF-16 offset")
	}
	checkSpan := func(s span) string {
		positionAt(s.Start)
		positionAt(s.End)
		start, end := s.Start.Character, s.End.Character
		check(start <= end, "span order")
		first, last := 0, 0
		for _, t := range doc.Tokens {
			if t.End.Character <= start {
				first++
			}
			if t.Start.Character < end {
				last++
			}
		}
		if start == end {
			last = first
		}
		check(s.Tokens.Start == first && s.Tokens.End == last, "token range")
		return string(runes[start:end])
	}
	for _, t := range doc.Tokens {
		positionAt(t.Start)
		positionAt(t.End)
	}
	for _, group := range [][]item{doc.Structure.Sections, doc.Structure.Paragraphs, doc.Structure.Sentences} {
		for _, it := range group {
			checkSpan(it.Span)
		}
	}
	for _, p := range doc.Passages {
		check(checkSpan(p.Span) == p.Text, "passage text")
	}
	check(len(doc.NormalizedSourceRanges) == utf8.RuneCountInString(doc.NormalizedText), "normalization length")
	for _, r := range doc.NormalizedSourceRanges {
		check(0 <= r.Start && r.Start < r.End && r.End <= len(runes), "normalization bounds")
	}
	fmt.Println("Go offsets verified")
}
