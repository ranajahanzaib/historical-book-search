"use client";
import { useQuery } from "@tanstack/react-query";
import type { SearchResponse } from "@folio/contracts";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { getJSON } from "../../lib/api";
import type { Citation } from "./types";
import { SaveToCollection } from "./collectionStore";

const words = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
const stop = new Set([
  "that",
  "this",
  "with",
  "from",
  "they",
  "their",
  "have",
  "were",
  "which",
  "there",
  "them",
  "then",
  "would",
  "could",
  "into",
  "upon",
  "also",
  "than",
  "been",
  "some",
]);
function keywords(text: string) {
  return [...new Set(words(text).filter((w) => !stop.has(w)))].slice(0, 8);
}
function Highlight({ text, shared }: { text: string; shared: Set<string> }) {
  return (
    <>
      {text
        .split(/([\p{L}\p{N}]+)/gu)
        .map((part, i) =>
          shared.has(part.toLowerCase()) ? <mark key={i}>{part}</mark> : part,
        )}
    </>
  );
}
export function SimilarPage() {
  const params = useSearchParams();
  const [source, setSource] = useState(params.get("id") ?? "");
  const [sourceInput, setSourceInput] = useState(source);
  const [other, setOther] = useState(params.get("other") ?? "");
  const [mode, setMode] = useState("lexical");
  const [sameBook, setSameBook] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const a = useQuery({
    queryKey: ["citation", source],
    enabled: !!source,
    queryFn: ({ signal }) =>
      getJSON<Citation>("/api/citations/" + encodeURIComponent(source), signal),
  });
  const b = useQuery({
    queryKey: ["citation", other],
    enabled: !!other,
    queryFn: ({ signal }) =>
      getJSON<Citation>("/api/citations/" + encodeURIComponent(other), signal),
  });
  const query = useMemo(
    () => (a.data ? keywords(a.data.passage.text).join(" OR ") : ""),
    [a.data],
  );
  const search = useQuery({
    queryKey: ["similar", source, mode, from, to, query],
    enabled: !!query,
    queryFn: ({ signal }) => {
      const p = new URLSearchParams({
        q: mode === "semantic" ? a.data!.passage.text.slice(0, 280) : query,
        mode,
        limit: "100",
      });
      if (from) p.set("year_from", from);
      if (to) p.set("year_to", to);
      return getJSON<SearchResponse>("/api/search?" + p, signal);
    },
  });
  const hits = (search.data?.results ?? []).filter(
    (h) => h.id !== source && (sameBook || h.book_id !== a.data?.book.book_id),
  );
  const shared = new Set(
    a.data && b.data
      ? keywords(a.data.passage.text)
          .concat(words(a.data.passage.text))
          .filter((w) => new Set(words(b.data!.passage.text)).has(w))
      : [],
  );
  return (
    <main className="app archive-page research-page">
      <div className="section-kicker">PASSAGE DISCOVERY</div>
      <h1>Compare passages</h1>
      <p className="research-deck">
        Inspect source passages side by side and highlight their shared
        vocabulary.
      </p>
      <form
        className="research-inline"
        onSubmit={(e) => {
          e.preventDefault();
          setSource(sourceInput.trim());
          setOther("");
        }}
      >
        <input
          required
          aria-label="Source passage ID"
          placeholder="Passage ID, e.g. train-42-00000"
          value={sourceInput}
          onChange={(e) => setSourceInput(e.target.value)}
        />
        <button className="search-button">Open passage</button>
      </form>
      {(a.error || b.error) && (
        <p role="alert">{(a.error ?? b.error)?.message}</p>
      )}
      <div className="research-columns passage-comparison">
        {[
          [a.data, "Source"],
          [b.data, "Comparison"],
        ].map(([value, label]) => {
          const c = value as Citation | undefined;
          return (
            <section className="research-card" key={String(label)}>
              <h2>{String(label)}</h2>
              {c ? (
                <>
                  <h3>{c.book.title}</h3>
                  <p>
                    <Highlight text={c.passage.text} shared={shared} />
                  </p>
                  <Link href={"/passages/" + encodeURIComponent(c.passage.id)}>
                    Source details →
                  </Link>
                  <SaveToCollection kind="passage" id={c.passage.id} />
                </>
              ) : (
                <p>Select a passage to view its text.</p>
              )}
            </section>
          );
        })}
      </div>
      {a.data && (
        <section className="research-card">
          <h2>Discover related passages</h2>
          <div className="research-inline">
            <label>
              Retrieval{" "}
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="lexical">Shared vocabulary</option>
                <option value="semantic">Semantic</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={sameBook}
                onChange={(e) => setSameBook(e.target.checked)}
              />{" "}
              Include source book
            </label>
            <label>
              From{" "}
              <input
                type="number"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              To{" "}
              <input
                type="number"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </div>
          <p>
            Shared vocabulary is highlighted independently of retrieval scores.
            Similarity does not establish historical influence.
          </p>
          {search.isFetching && <p>Retrieving passages…</p>}
          {search.error && <p role="alert">{search.error.message}</p>}
          {search.data?.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <div className="directory-grid">
            {hits.map((h) => (
              <article className="directory-item" key={h.id}>
                <strong>{h.title}</strong>
                <p>{h.passage.slice(0, 220)}…</p>
                <small>
                  {h.publication_date ?? "Date unknown"} · {h.score.toFixed(3)}
                </small>
                <button className="quiet-button" onClick={() => setOther(h.id)}>
                  Compare
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
