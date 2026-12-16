"use client";

import type {
  SearchResponse,
  SearchMode,
  ReaderResponse,
} from "@folio/contracts";
import { useQuery } from "@tanstack/react-query";
import * as Tabs from "@radix-ui/react-tabs";
import { gsap } from "gsap";
import { ArrowRight, BookOpen, Search as SearchIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { getJSON } from "../../lib/api";

export function SearchWorkspace() {
  const params = useSearchParams();
  const router = useRouter();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [split, setSplit] = useState(params.get("split") ?? "");
  const [mode, setMode] = useState<SearchMode>(
    (params.get("mode") as SearchMode) || "lexical",
  );
  const [yearFrom, setYearFrom] = useState(params.get("year_from") ?? "");
  const [yearTo, setYearTo] = useState(params.get("year_to") ?? "");
  const [selected, setSelected] = useState("");
  const [preview, setPreview] = useState<ReaderResponse | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const queryString = params.toString();
  useEffect(() => {
    const current = new URLSearchParams(queryString);
    setQuery(current.get("q") ?? "");
    setSplit(current.get("split") ?? "");
    setMode((current.get("mode") as SearchMode) || "lexical");
    setYearFrom(current.get("year_from") ?? "");
    setYearTo(current.get("year_to") ?? "");
    setSelected("");
    setPreview(null);
  }, [queryString]);
  const request = new URLSearchParams(params.toString());
  const search = useQuery({
    queryKey: ["search-workspace", request.toString()],
    queryFn: ({ signal }) =>
      getJSON<SearchResponse>(`/api/search?${request}`, signal),
    enabled: !!params.get("q"),
  });
  useEffect(() => {
    if (
      row.current &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      const animation = gsap.fromTo(
        row.current.children,
        { opacity: 0, y: 8 },
        { opacity: 1, y: 0, duration: 0.25, stagger: 0.035 },
      );
      return () => {
        animation.kill();
      };
    }
  }, [search.data]);
  useEffect(() => {
    if (!selected) return;
    const c = new AbortController();
    getJSON<ReaderResponse>(
      `/api/books/${encodeURIComponent(search.data?.results.find((x) => x.id === selected)?.book_id ?? "")}?offset=${search.data?.results.find((x) => x.id === selected)?.start ?? 0}&end=${search.data?.results.find((x) => x.id === selected)?.end ?? 0}`,
      c.signal,
    )
      .then(setPreview)
      .catch(() => setPreview(null));
    return () => c.abort();
  }, [selected, search.data]);
  function apply(event: React.FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams();
    next.set("q", query.trim());
    if (split) next.set("split", split);
    if (mode !== "lexical") next.set("mode", mode);
    if (yearFrom) next.set("year_from", yearFrom);
    if (yearTo) next.set("year_to", yearTo);
    setSelected("");
    setPreview(null);
    router.push(`/search?${next}`);
  }
  function applyFilters() {
    apply({ preventDefault() {} } as React.FormEvent);
  }
  const hits = search.data?.results ?? [];
  const years = hits.flatMap((hit) =>
    hit.publication_date === null ? [] : [hit.publication_date],
  );
  const firstYear = years.length ? Math.floor(Math.min(...years) / 20) * 20 : 0;
  const lastYear = years.length ? Math.floor(Math.max(...years) / 20) * 20 : 0;
  const bins = years.length
    ? Array.from(
        { length: Math.min(40, (lastYear - firstYear) / 20 + 1) },
        (_, i) => ({
          year: firstYear + i * 20,
          count: years.filter(
            (year) =>
              year >= firstYear + i * 20 && year < firstYear + (i + 1) * 20,
          ).length,
        }),
      )
    : [];
  const maxBin = Math.max(1, ...bins.map((bin) => bin.count));
  return (
    <main className="app archive-page">
      <form className="search-form archive-search" onSubmit={apply}>
        <SearchIcon size={18} />
        <input
          aria-label="Search archive"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search historical books and passages"
        />
        <button className="search-button">
          Search <ArrowRight size={15} />
        </button>
      </form>
      <div className="three-panel">
        <aside className="archive-panel">
          <h2>Refine</h2>
          <label>
            Collection
            <select value={split} onChange={(e) => setSplit(e.target.value)}>
              <option value="">All collections</option>
              <option value="train">Training</option>
              <option value="validation">Validation</option>
              <option value="test">Test</option>
            </select>
          </label>
          <label>
            From year
            <input
              type="number"
              value={yearFrom}
              onChange={(e) => setYearFrom(e.target.value)}
              placeholder="1600"
            />
          </label>
          <label>
            To year
            <input
              type="number"
              value={yearTo}
              onChange={(e) => setYearTo(e.target.value)}
              placeholder="1918"
            />
          </label>
          <label>
            Retrieval mode
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as SearchMode)}
            >
              <option value="lexical">Lexical</option>
              <option value="hybrid">Hybrid</option>
              <option value="semantic">Semantic</option>
            </select>
          </label>
          <button className="quiet-button" onClick={applyFilters}>
            Apply filters
          </button>
          <h3>Publication years</h3>
          <div className="histogram" aria-label="Publication year histogram">
            {bins.map((bin) => (
              <span
                key={bin.year}
                style={{ height: `${(100 * bin.count) / maxBin}%` }}
                title={`${bin.year}–${bin.year + 19}: ${bin.count} results`}
              />
            ))}
          </div>
          <small>Distribution of displayed passages by 20-year period</small>
        </aside>
        <section className="archive-panel result-panel">
          <div className="workspace-head">
            <div>
              <div className="section-kicker">ARCHIVE SEARCH</div>
              <h2>
                {params.get("q")
                  ? `“${params.get("q")}”`
                  : "Search the collection"}
              </h2>
            </div>
            <span>
              {search.data
                ? `${search.data.total.toLocaleString()} passages`
                : ""}
            </span>
          </div>
          {search.isPending && params.get("q") && (
            <p>Searching the indexed books…</p>
          )}
          {search.error && <p role="alert">{search.error.message}</p>}
          <Tabs.Root defaultValue="passages">
            <Tabs.List className="archive-tabs">
              <Tabs.Trigger value="passages">Passages</Tabs.Trigger>
              <Tabs.Trigger value="books">Books</Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content value="passages">
              <div ref={row}>
                {hits.map((hit) => (
                  <button
                    className={`archive-hit ${selected === hit.id ? "is-selected" : ""}`}
                    key={hit.id}
                    onClick={() => setSelected(hit.id)}
                  >
                    <span className="section-kicker">
                      {hit.publication_date ?? "DATE UNKNOWN"} · {hit.split}
                    </span>
                    <strong>{hit.title}</strong>
                    <span>
                      {hit.passage.slice(0, 380)}
                      {hit.passage.length > 380 ? "…" : ""}
                    </span>
                    <small>
                      Book {hit.book_id} · score {hit.score.toFixed(3)}
                    </small>
                  </button>
                ))}
              </div>
            </Tabs.Content>
            <Tabs.Content value="books">
              {[...new Map(hits.map((hit) => [hit.book_id, hit])).values()].map(
                (hit) => (
                  <Link
                    className="archive-hit"
                    key={hit.book_id}
                    href={`/books/${hit.book_id}`}
                  >
                    <strong>{hit.title}</strong>
                    <span>
                      {hit.publication_date ?? "Date unknown"} · {hit.book_id}
                    </span>
                  </Link>
                ),
              )}
            </Tabs.Content>
          </Tabs.Root>
          {search.data?.next_cursor && (
            <button
              className="quiet-button"
              onClick={() => {
                const next = new URLSearchParams(params.toString());
                next.set("cursor", search.data!.next_cursor!);
                router.push(`/search?${next}`);
              }}
            >
              Next results →
            </button>
          )}
        </section>
        <aside className="archive-panel preview-panel">
          <div className="section-kicker">SOURCE PREVIEW</div>
          {preview ? (
            <>
              <h2>{preview.book.title}</h2>
              <p className="preview-meta">
                {preview.book.publication_date ?? "Date unknown"} · book{" "}
                {preview.book.book_id}
              </p>
              <pre>{preview.text}</pre>
              <Link
                className="advanced-link"
                href={`/reader/${preview.book.book_id}?offset=${preview.offset}`}
              >
                Open reader <ArrowRight size={14} />
              </Link>
              {selected && (
                <Link
                  className="advanced-link"
                  href={`/passages/${encodeURIComponent(selected)}`}
                >
                  Passage details →
                </Link>
              )}
            </>
          ) : (
            <div className="preview-empty">
              <BookOpen size={24} />
              <p>Select a passage to inspect its source text.</p>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}
