"use client";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { getJSON } from "../../lib/api";
import { Bars, TimelineChart } from "./Charts";
import type { Atlas, Explore, Period } from "./types";

type Frequency = {
  periods: Array<{
    year: number;
    words: number;
    occurrences: number;
    books: number;
    indexed_books: number;
  }>;
};
type SearchDistribution = {
  results: Array<{ publication_date: number | null; book_id: string }>;
  total: number;
};
export function TimelinePage() {
  const atlas = useQuery({
    queryKey: ["atlas"],
    queryFn: ({ signal }) => getJSON<Atlas>("/api/research/atlas", signal),
  });
  const [range, setRange] = useState<[number, number] | undefined>();
  const [metric, setMetric] = useState<"books" | "authors">("books");
  const [decades, setDecades] = useState(false);
  const [subject, setSubject] = useState("");
  const overlay = useQuery({
    queryKey: ["explore", "subjects", subject],
    enabled: !!subject,
    queryFn: ({ signal }) =>
      getJSON<Explore>(
        "/api/research/subjects/" + encodeURIComponent(subject),
        signal,
      ),
  });
  const [term, setTerm] = useState("");
  const [mode, setMode] = useState("literal");
  const [submitted, setSubmitted] = useState<{
    term: string;
    mode: string;
  } | null>(null);
  const frequency = useQuery({
    queryKey: ["frequency", submitted?.term],
    enabled: submitted?.mode === "literal",
    queryFn: ({ signal }) =>
      getJSON<Frequency>(
        "/api/research/frequency?q=" + encodeURIComponent(submitted!.term),
        signal,
      ),
  });
  const semantic = useQuery({
    queryKey: ["time-semantic", submitted?.term],
    enabled: submitted?.mode === "semantic",
    queryFn: ({ signal }) =>
      getJSON<SearchDistribution>(
        "/api/search?mode=semantic&limit=100&q=" +
          encodeURIComponent(submitted!.term),
        signal,
      ),
  });
  const periods = useMemo(() => {
    const source = atlas.data?.periods ?? [];
    let list = [...source];
    if (decades) {
      const groups = new Map<number, Period>();
      for (const p of list) {
        const year = Math.floor(p.year / 10) * 10;
        const g = groups.get(year) ?? { year, books: 0, authors: 0 };
        g.books += p.books;
        g.authors += p.authors;
        groups.set(year, g);
      }
      list = [...groups.values()].sort((a, b) => a.year - b.year);
    }
    return list;
  }, [atlas.data, decades]);
  const overlayPeriods = useMemo(() => {
    const groups = new Map<number, Period>();
    for (const book of overlay.data?.books ?? []) {
      if (book.publication_date === null) continue;
      const year = decades ? Math.floor(book.publication_date / 10) * 10 : book.publication_date;
      const period = groups.get(year) ?? { year, books: 0, authors: 0 };
      period.books++;
      groups.set(year, period);
    }
    return [...groups.values()].sort((a,b)=>a.year-b.year);
  }, [overlay.data, decades]);
  const subjectPeriods = useMemo(() => {
    const counts = new Map<number, number>();
    for (const b of overlay.data?.books ?? [])
      if (b.publication_date !== null) {
        const year = decades
          ? Math.floor(b.publication_date / 10) * 10
          : b.publication_date;
        if (
          !range ||
          (b.publication_date >= range[0] && b.publication_date <= range[1])
        )
          counts.set(year, (counts.get(year) ?? 0) + 1);
      }
    return [...counts]
      .sort((a, b) => a[0] - b[0])
      .map(([year, value]) => ({ label: String(year), value }));
  }, [overlay.data, decades, range]);
  const freq = (frequency.data?.periods ?? []).filter(
    (p) => !range || (p.year >= range[0] && p.year <= range[1]),
  );
  const frequencyPeriods = useMemo(
    () => (frequency.data?.periods ?? []).filter(p=>p.occurrences>0)
      .map(p=>({year:p.year,books:p.occurrences,authors:0})),
    [frequency.data],
  );
  const semanticBars = useMemo(() => {
    const counts = new Map<number, number>();
    for (const h of semantic.data?.results ?? [])
      if (
        h.publication_date !== null &&
        (!range ||
          (h.publication_date >= range[0] && h.publication_date <= range[1]))
      )
        counts.set(
          h.publication_date,
          (counts.get(h.publication_date) ?? 0) + 1,
        );
    return [...counts]
      .sort((a, b) => a[0] - b[0])
      .map(([year, value]) => ({ label: String(year), value }));
  }, [semantic.data, range]);
  const semanticPeriods = useMemo(
    () => semanticBars.map(p=>({year:Number(p.label),books:p.value,authors:0})),
    [semanticBars],
  );
  return (
    <main className="app archive-page research-page">
      <div className="section-kicker">HISTORICAL CORPUS</div>
      <h1>Publication timeline</h1>
      <p className="research-deck">
        Explore publication coverage in the indexed PG-19 collection. Dates
        reflect available catalog records.
      </p>
      {atlas.error && <p role="alert">{atlas.error.message}</p>}
      <section className="research-card">
        <h2>Collection coverage</h2>
        <div className="research-inline">
          <label>
            Measure{" "}
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value as typeof metric)}
            >
              <option value="books">Books</option>
              <option value="authors">Known authors</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={decades}
              onChange={(e) => setDecades(e.target.checked)}
            />{" "}
            Group by decade
          </label>
          <button className="quiet-button" onClick={() => setRange(undefined)}>
            Clear range
          </button>
        </div>
        {atlas.isPending ? (
          <p>Loading coverage…</p>
        ) : (
          <TimelineChart
            periods={periods}
            metric={metric}
            selected={range}
            overlay={metric === "books" ? overlayPeriods : undefined}
            onRange={setRange}
            onYear={(year) => setRange([year, decades ? year + 9 : year])}
          />
        )}
        <p>
          Scroll to zoom, drag the lower brush to select a range, or select a
          point to explore it.{" "}
          {range && "Selected " + range[0] + "–" + range[1] + ". "}Unknown
          publication dates · {atlas.data?.unknown_year ?? "—"}
        </p>
        {metric === "authors" && decades && (
          <p>
            Decade values sum yearly author counts and can include an author
            more than once.
          </p>
        )}
        <label className="research-field">
          Subject overlay
          <select value={subject} onChange={(e) => {setSubject(e.target.value); if(e.target.value) setMetric("books");}}>
            <option value="">Select a catalog subject</option>
            {atlas.data?.subjects?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {subject && (
          <>
          <h3>Subject publication distribution</h3>
          <p>The amber line shows books with the selected catalog label.</p>
            {overlay.error && <p role="alert">{overlay.error.message}</p>}
            <Bars label="Subject books by year" items={subjectPeriods} />
          </>
        )}
      </section>
      <section className="research-card">
        <h2>Search Across Time</h2>
        <form
          className="research-inline"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted({ term: term.trim(), mode });
          }}
        >
          <input
            required
            maxLength={300}
            aria-label="Term or concept"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Enter a term or concept"
          />
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="literal">Literal frequency</option>
            <option value="semantic">Semantic retrieval</option>
          </select>
          <button className="search-button">Explore</button>
        </form>
        {submitted?.mode === "literal" && (
          <>
            <p>
              Literal occurrences are counted in indexed passage text.
              Overlapping passages can count the same source words more than
              once. Words are whitespace delimited.
            </p>
            {frequency.isFetching && <p>Counting indexed passages…</p>}
            {frequency.error && <p role="alert">{frequency.error.message}</p>}
            {frequency.data && (
              <TimelineChart periods={frequencyPeriods} label="Literal occurrences" onYear={year=>setRange([year,year])}/>
            )}
            {frequency.data && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Year</th>
                      <th>Occurrences</th>
                      <th>Per million words</th>
                      <th>Books</th>
                      <th>Share of books</th>
                    </tr>
                  </thead>
                  <tbody>
                    {freq
                      .filter((p) => p.occurrences > 0)
                      .map((p) => (
                        <tr key={p.year}>
                          <td>{p.year}</td>
                          <td>{p.occurrences}</td>
                          <td>
                            {p.words
                              ? ((p.occurrences * 1e6) / p.words).toFixed(2)
                              : "—"}
                          </td>
                          <td>{p.books}</td>
                          <td>
                            {p.indexed_books
                              ? ((100 * p.books) / p.indexed_books).toFixed(2)
                              : "—"}
                            %
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        {submitted?.mode === "semantic" && (
          <>
            <p>
              Distribution of the top 100 retrieved passages. This does not
              measure historical word frequency.
            </p>
            {semantic.error && <p role="alert">{semantic.error.message}</p>}
            <TimelineChart periods={semanticPeriods} label="Retrieved passages" onYear={year=>setRange([year,year])}/>
            <Bars label="Retrieved passages by year" items={semanticBars} />
          </>
        )}
      </section>
    </main>
  );
}
