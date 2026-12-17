"use client";
import { useQueries } from "@tanstack/react-query";
import type { SearchResponse } from "@folio/contracts";
import Link from "next/link";
import { useMemo, useState } from "react";
import { getJSON } from "../../lib/api";
import { Bars } from "./Charts";

const configurations = [
  { name: "BM25", mode: "lexical", skip: false },
  { name: "Semantic", mode: "semantic", skip: false },
  { name: "Hybrid", mode: "hybrid", skip: true },
  { name: "Hybrid with reranking", mode: "hybrid", skip: false },
];
type Run = { response: SearchResponse; elapsed: number };
export function ComparePage() {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [depth, setDepth] = useState(20);
  const [left, setLeft] = useState(0);
  const [right, setRight] = useState(2);
  const runs = useQueries({
    queries: configurations.map((c) => ({
      queryKey: ["compare", query, depth, c.mode, c.skip],
      enabled: !!query,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const p = new URLSearchParams({
          q: query,
          mode: c.mode,
          limit: String(depth),
          explain: "true",
          skip_rerank: String(c.skip),
        });
        const start = performance.now();
        const response = await getJSON<SearchResponse>(
          "/api/search?" + p,
          signal,
        );
        return { response, elapsed: performance.now() - start } satisfies Run;
      },
    })),
  });
  const results = runs.map((r) => r.data?.response.results ?? []);
  const a = results[left],
    b = results[right];
  const shared = a.filter((h) => b.some((x) => x.id === h.id));
  const flow = shared.map((h) => ({
    id: h.id,
    title: h.title,
    a: a.findIndex((x) => x.id === h.id) + 1,
    b: b.findIndex((x) => x.id === h.id) + 1,
  }));
  const maxRank = Math.max(depth, 1);
  const matrix = results.map((x) =>
    results.map((y) => x.filter((h) => y.some((k) => k.id === h.id)).length),
  );
  const scoreItems = useMemo(
    () =>
      runs.map((run, i) => ({
        label: configurations[i].name,
        values: (run.data?.response.results ?? []).map((h) => h.score),
      })),
    [runs],
  );
  return (
    <main className="app archive-page research-page compare-page">
      <div className="section-kicker">RETRIEVAL LABORATORY</div>
      <h1>Compare retrieval runs</h1>
      <p className="research-deck">
        Run the same query across configured retrieval methods and inspect their
        rankings.
      </p>
      <form
        className="research-inline"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(input.trim());
        }}
      >
        <input
          required
          aria-label="Comparison query"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search query"
        />
        <label>
          Depth{" "}
          <select
            value={depth}
            onChange={(e) => setDepth(Number(e.target.value))}
          >
            {[10, 20, 50, 100].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <button className="search-button">Run comparison</button>
      </form>
      {query && (
        <>
          <div className="directory-grid">
            {runs.map((run, i) => (
              <section className="research-card" key={configurations[i].name}>
                <h2>{configurations[i].name}</h2>
                {run.isFetching && <p>Running…</p>}
                {run.error && <p role="alert">{run.error.message}</p>}
                {run.data && (
                  <>
                    <p>
                      {run.data.elapsed.toFixed(0)} ms · {results[i].length}{" "}
                      returned ·{" "}
                      {new Set(results[i].map((h) => h.book_id)).size} books
                    </p>
                    <p>
                      Candidate window{" "}
                      {run.data.response.candidate_limit ?? "provider total"} ·{" "}
                      {run.data.response.total} total
                    </p>
                    {run.data.response.warnings.map((w) => (
                      <p key={w}>{w}</p>
                    ))}
                    {i === 3 &&
                      !results[i].some(
                        (h) => h.reranker_score !== undefined,
                      ) && <p>Reranker scores unavailable.</p>}
                    <ol className="rank-list">
                      {results[i].map((h) => (
                        <li key={h.id}>
                          <Link href={"/passages/" + encodeURIComponent(h.id)}>
                            {h.title}
                          </Link>{" "}
                          <small>{h.id}</small>
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </section>
            ))}
          </div>
          <section className="research-card">
            <h2>Rank flow</h2>
            <div className="research-inline">
              {[
                [left, setLeft],
                [right, setRight],
              ].map(([value, setter], i) => (
                <label key={i}>
                  {i === 0 ? "Left run" : "Right run"}{" "}
                  <select
                    value={value as number}
                    onChange={(e) =>
                      (setter as (n: number) => void)(Number(e.target.value))
                    }
                  >
                    {configurations.map((c, j) => (
                      <option key={c.name} value={j}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <p>
              {shared.length} shared · {a.length - shared.length} left only ·{" "}
              {b.length - shared.length} right only
            </p>
            <svg
              className="research-chart"
              viewBox="0 0 900 330"
              aria-label="Shared passage rank flow"
            >
              <text x="80" y="16" fill="currentColor">
                Left rank
              </text>
              <text x="750" y="16" fill="currentColor">
                Right rank
              </text>
              {flow.map((f) => (
                <a key={f.id} href={"/passages/" + encodeURIComponent(f.id)}>
                  <path
                    d={
                      "M 120 " +
                      (25 + (290 * (f.a - 1)) / maxRank) +
                      " C 390 " +
                      (25 + (290 * (f.a - 1)) / maxRank) +
                      ", 510 " +
                      (25 + (290 * (f.b - 1)) / maxRank) +
                      ", 780 " +
                      (25 + (290 * (f.b - 1)) / maxRank)
                    }
                    stroke="var(--green)"
                    strokeWidth="2"
                    fill="none"
                    opacity=".7"
                  />
                  <title>{f.title + " · " + f.a + " → " + f.b}</title>
                </a>
              ))}
            </svg>
            <h3>Rank displacement</h3>
            <Bars
              label="Absolute rank displacement"
              items={flow.map((f) => ({
                label: f.title,
                value: Math.abs(f.a - f.b),
                href: "/passages/" + f.id,
              }))}
            />
          </section>
          <section className="research-card">
            <h2>Result overlap</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Shared passages</th>
                    {configurations.map((c) => (
                      <th key={c.name}>{c.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.map((row, i) => (
                    <tr key={i}>
                      <th>{configurations[i].name}</th>
                      {row.map((n, j) => (
                        <td
                          key={j}
                          style={{
                            backgroundColor:
                              "rgba(38,77,61," +
                              (n / Math.max(depth, 1)) * 0.22 +
                              ")",
                          }}
                        >
                          {n}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="research-card">
            <h2>Measured latency</h2>
            <Bars
              label="Client observed latency in milliseconds"
              items={runs.flatMap((r, i) =>
                r.data
                  ? [
                      {
                        label: configurations[i].name,
                        value: Math.round(r.data.elapsed),
                      },
                    ]
                  : [],
              )}
            />
          </section>
          <section className="research-card">
            <h2>Score distributions</h2>
            <p>
              Each run uses its own score scale. Compare ranks across methods.
            </p>
            {scoreItems.map((s) => (
              <div key={s.label}>
                <h3>{s.label}</h3>
                <div className="score-strip">
                  {s.values.map((v, i) => (
                    <span
                      key={i}
                      title={String(v)}
                      style={{
                        height:
                          Math.max(
                            3,
                            (Math.abs(v) /
                              (Math.max(...s.values.map(Math.abs)) || 1)) *
                              55,
                          ) + "px",
                      }}
                    />
                  ))}
                </div>
              </div>
            ))}
          </section>
          <section className="research-card">
            <h2>Candidate intersection</h2>
            <p>Shared and unique passages for the selected pair.</p>
            <div className="intersection">
              <span>{a.length - shared.length} left only</span>
              <strong>{shared.length} shared</strong>
              <span>{b.length - shared.length} right only</span>
            </div>
          </section>
        </>
      )}
    </main>
  );
}
