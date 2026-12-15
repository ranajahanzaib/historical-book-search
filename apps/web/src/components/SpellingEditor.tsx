"use client";

import { useState } from "react";

type Suggestion = { term: string; kind: "dictionary" | "heuristic"; source?: string; relation?: "inflection" };
type Group = { term: string; alternatives: Suggestion[] };
type Row = {
  original: string;
  term: string;
  suggested: string;
  kind: "dictionary" | "heuristic" | "edited";
  source?: string;
  relation?: "inflection";
  enabled: boolean;
};
export type Variants = Record<string, string[]>;

export function SpellingEditor({
  query, applied, onApply,
}: {
  query: string;
  applied: Variants;
  onApply: (variants: Variants) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [original, setOriginal] = useState("");
  const [replacement, setReplacement] = useState("");

  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/search/variants?q=" + encodeURIComponent(query));
      if (!response.ok) throw new Error("Could not load spelling suggestions.");
      const data = await response.json() as { groups: Group[] };
      const next: Row[] = data.groups.flatMap((group) => group.alternatives.map((a) => ({
        original: group.term, term: a.term, suggested: a.term, kind: a.kind,
        source: a.source, relation: a.relation, enabled: applied[group.term]?.includes(a.term) ?? false,
      })));
      for (const [word, terms] of Object.entries(applied)) {
        for (const term of terms) {
          if (!next.some((r) => r.original === word && r.term === term))
            next.push({ original: word, term, suggested: term, kind: "edited", enabled: true });
        }
      }
      setRows(next);
    } catch {
      setError("Could not load spelling suggestions.");
    } finally {
      setLoading(false);
    }
  }

  function apply() {
    const variants: Variants = {};
    for (const row of rows.filter((r) => r.enabled)) {
      if (!/^[\p{L}\p{M}\p{N}]{2,64}$/u.test(row.term)) {
        setError("Each spelling must be a single word of 2–64 characters.");
        return;
      }
      (variants[row.original] ??= []).push(row.term.toLowerCase());
      if (variants[row.original].length > 4 || Object.keys(variants).length > 12) {
        setError("Use up to four alternatives per word and twelve words per search.");
        return;
      }
    }
    setError("");
    onApply(variants);
    setOpen(false);
  }

  function add() {
    const word = original.trim().toLowerCase();
    const term = replacement.trim().toLowerCase();
    const valid = /^[\p{L}\p{M}\p{N}]{2,64}$/u;
    if (!valid.test(word) || !valid.test(term) || !query.toLowerCase().includes(word)) {
      setError("Enter a word from the query and a single replacement spelling.");
      return;
    }
    setRows((previous) => [...previous, { original: word, term, suggested: term, kind: "edited", enabled: true }]);
    setOriginal("");
    setReplacement("");
    setError("");
  }

  const count = Object.values(applied).reduce((n, terms) => n + terms.length, 0);
  function remove(word: string, term: string) {
    const next = { ...applied, [word]: applied[word].filter((value) => value !== term) };
    if (!next[word].length) delete next[word];
    onApply(next);
  }
  return (
    <div className="spelling-editor">
      <button type="button" className="advanced-link" disabled={!query.trim()} onClick={toggle} aria-expanded={open}>
        Historical spellings{count ? ` (${count} applied)` : ""}
      </button>
      {Object.entries(applied).flatMap(([word, terms]) => terms.map((term) => (
        <span className="applied-spelling" key={word + ":" + term}>
          {word} → {term}{" "}
          <button type="button" aria-label={`Remove ${term} from ${word}`} onClick={() => remove(word, term)}>×</button>
        </span>
      )))}
      {open && (
        <div className="spelling-panel">
          <p>Choose alternatives to search alongside the original words. Suggestions can be edited or removed.</p>
          {loading && <p>Loading suggestions…</p>}
          {!loading && rows.length === 0 && <p>No dictionary suggestions for this query. Add a spelling below.</p>}
          {rows.map((row, index) => (
            <div className="spelling-row" key={index}>
              <label>
                <input type="checkbox" checked={row.enabled}
                  onChange={(e) => setRows((old) => old.map((r, i) => i === index ? { ...r, enabled: e.target.checked } : r))} />
                {row.original} →
              </label>
              <input aria-label={`Alternative for ${row.original}`} value={row.term}
                onChange={(e) => setRows((old) => old.map((r, i) => i === index ? { ...r, term: e.target.value, enabled: true } : r))} />
              {row.term === row.suggested && row.kind === "dictionary" && row.source
                ? <a href={row.source} target="_blank" rel="noreferrer">{row.relation === "inflection" ? "Dictionary inflection" : "Dictionary source"}</a>
                : <span>{row.term === row.suggested && row.kind === "heuristic" ? "Heuristic suggestion" : "Edited suggestion"}</span>}
              <button type="button" onClick={() => setRows((old) => old.filter((_, i) => i !== index))}>Remove</button>
            </div>
          ))}
          <div className="spelling-row">
            <input aria-label="Original query word" placeholder="Query word" value={original} onChange={(e) => setOriginal(e.target.value)} />
            <input aria-label="New spelling" placeholder="Alternative" value={replacement} onChange={(e) => setReplacement(e.target.value)} />
            <button type="button" onClick={add}>Add</button>
          </div>
          {error && <p role="alert">{error}</p>}
          <button type="button" onClick={apply} disabled={loading}>Apply to search</button>
        </div>
      )}
    </div>
  );
}
