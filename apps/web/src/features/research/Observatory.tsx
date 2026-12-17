"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { getJSON } from "../../lib/api";
import { Bars, TimelineChart } from "./Charts";
import type { Atlas } from "./types";

type CorpusAtlas = Atlas & {
  book_lengths: Record<string, number>;
  duplicate_checksums: number;
  chapters?: number;
  index?: {
    indexed_passages: number;
    indexed_books: number;
    short_passages: number;
    medium_passages: number;
    long_passages: number;
  };
};
const issues = [
  ["missing_dates", "Missing publication dates"],
  ["missing_authors", "Missing author records"],
  ["missing_subjects", "Missing subject records"],
  ["unmatched", "Unmatched catalog records"],
  ["duplicate_sources", "Duplicate source checksums"],
  ["missing_checksums", "Missing source checksums"],
];
export function CorpusPage() {
  const atlas = useQuery({
    queryKey: ["atlas"],
    queryFn: ({ signal }) =>
      getJSON<CorpusAtlas>("/api/research/atlas", signal),
  });
  const [issue, setIssue] = useState("");
  const [offset, setOffset] = useState(0);
  const [reportStatus, setReportStatus] = useState("");
  async function downloadReport(format: string) {
    try {
      const response = await fetch("/api/analytics/report?format=" + format);
      if (!response.ok)
        throw new Error(
          "Report unavailable. Generate the corpus report first.",
        );
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "corpus-report." + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setReportStatus("Report downloaded.");
    } catch (error) {
      setReportStatus(
        error instanceof Error ? error.message : "Report unavailable.",
      );
    }
  }
  const quality = useQuery({
    queryKey: ["quality", issue, offset],
    enabled: !!issue,
    queryFn: ({ signal }) =>
      getJSON<{
        results: Array<{ book_id: string; title: string }>;
        total: number;
      }>(
        "/api/research/quality?" +
          new URLSearchParams({ issue, offset: String(offset) }),
        signal,
      ),
  });
  const a = atlas.data;
  return (
    <main className="app archive-page research-page">
      <div className="section-kicker">DATA OBSERVATORY</div>
      <h1>Corpus coverage</h1>
      <p className="research-deck">
        Inspect the active corpus, catalog coverage and source quality.
      </p>
      {atlas.isPending && <p>Loading corpus statistics…</p>}
      {atlas.error && <p role="alert">{atlas.error.message}</p>}
      {a && (
        <>
          <div className="stat-grid">
            {[
              ["Books", a.books],
              ["Passages", a.passages],
              ["Unknown dates", a.unknown_year],
              ["Source checksums", a.checksum_records],
            ].map(([label, value]) => (
              <div className="research-card" key={label}>
                <small>{label}</small>
                <strong>{Number(value).toLocaleString()}</strong>
              </div>
            ))}
          </div>
          <section className="research-card">
            <h2>Publication coverage</h2>
            <TimelineChart periods={a.periods} />
            <p>
              Generation {a.generation} · {a.profile} profile
            </p>
          </section>
          <div className="research-columns">
            <section className="research-card">
              <h2>Book length</h2>
              <p>Source character counts by range.</p>
              <Bars
                label="Book lengths"
                items={Object.entries(a.book_lengths).map(([label, value]) => ({
                  label,
                  value,
                }))}
              />
            </section>
            <section className="research-card">
              <h2>Passage length</h2>
              {a.index ? (
                <Bars
                  label="Passage character lengths"
                  items={[
                    { label: "Under 1,000", value: a.index.short_passages },
                    { label: "1,000–1,999", value: a.index.medium_passages },
                    { label: "2,000 and over", value: a.index.long_passages },
                  ]}
                />
              ) : (
                <p>Passage index statistics unavailable.</p>
              )}
            </section>
          </div>
          <section className="research-card">
            <h2>Catalog coverage</h2>
            {a.metadata_available && a.coverage ? (
              <>
                <div className="stat-grid">
                  <div>
                    <small>Books with authors</small>
                    <strong>{a.coverage.authors}</strong>
                  </div>
                  <div>
                    <small>Books with subjects</small>
                    <strong>{a.coverage.subjects}</strong>
                  </div>
                  <div>
                    <small>Unmatched records</small>
                    <strong>{a.coverage.unmatched}</strong>
                  </div>
                  <div>
                    <small>Detected chapters</small>
                    <strong>{a.chapters ?? "Unknown"}</strong>
                  </div>
                </div>
                <h3>Languages</h3>
                <Bars
                  label="Catalog languages"
                  items={(a.languages ?? []).map((l) => ({
                    label: l.name,
                    value: l.books ?? 0,
                  }))}
                />
              </>
            ) : (
              <p>Catalog metadata is unavailable for this generation.</p>
            )}
          </section>
          <section className="research-card">
            <h2>Index and source quality</h2>
            <p>
              Indexed books {a.index?.indexed_books ?? "Unknown"} · indexed
              passages {a.index?.indexed_passages ?? "Unknown"} · duplicate
              checksum records {a.duplicate_checksums}
            </p>
            <p>
              Checksums identify recorded source hashes. Source verification and
              embedding coverage require separate pipeline checks.
            </p>
            <label className="research-field">
              Inspect an issue
              <select
                value={issue}
                onChange={(e) => {
                  setIssue(e.target.value);
                  setOffset(0);
                }}
              >
                <option value="">Choose an issue</option>
                {issues.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {quality.error && <p role="alert">{quality.error.message}</p>}
            {issue && quality.data && (
              <>
                <p>{quality.data.total} matching books</p>
                <ul>
                  {quality.data.results.map((b) => (
                    <li key={b.book_id}>
                      <Link href={"/books/" + b.book_id}>{b.title}</Link>
                    </li>
                  ))}
                </ul>
                <button
                  className="quiet-button"
                  disabled={!offset}
                  onClick={() => setOffset(Math.max(0, offset - 100))}
                >
                  Previous
                </button>{" "}
                <button
                  className="quiet-button"
                  disabled={offset + 100 >= quality.data.total}
                  onClick={() => setOffset(offset + 100)}
                >
                  Next
                </button>
              </>
            )}
          </section>
        </>
      )}
      <section className="research-card">
        <h2>Reports and limitations</h2>
        <p>
          Download the generated report when available. Historical survival,
          language selection and transcription affect coverage. Publication
          dates and chapter headings can be incomplete. Historical language may
          contain prejudice and outdated terminology.
        </p>
        <button
          className="quiet-button"
          onClick={() => void downloadReport("md")}
        >
          Download report
        </button>{" "}
        <button
          className="quiet-button"
          onClick={() => void downloadReport("json")}
        >
          Download JSON
        </button>{" "}
        <Link href="/methodology">Methodology</Link>
        <p role="status">{reportStatus}</p>
      </section>
    </main>
  );
}

type System = {
  runtime: string;
  generation: string;
  lexical_status: number | string;
  semantic_configured: boolean;
  reranker_configured: boolean;
  embedding_status: string;
  embedding_encoder?: { model?: string; revision?: string; dimension?: number };
  embedding_reranker?: { model?: string } | null;
  metadata_available: boolean;
  books: number;
  passages: number;
  passage_index_bytes?: number;
};
export function SystemPage() {
  const status = useQuery({
    queryKey: ["system"],
    queryFn: async ({ signal }) => {
      const start = performance.now();
      const data = await getJSON<System>("/api/system", signal);
      return { data, ms: performance.now() - start };
    },
    refetchInterval: 30000,
  });
  const health = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => getJSON<{ status: string }>("/api/health", signal),
  });
  const s = status.data?.data;
  return (
    <main className="app archive-page research-page">
      <div className="section-kicker">OPERATIONS</div>
      <h1>System status</h1>
      <p className="research-deck">
        Read-only status from the active services. Refreshes every 30 seconds.
      </p>
      <button className="quiet-button" onClick={() => void status.refetch()}>
        Refresh status
      </button>
      {status.error && <p role="alert">{status.error.message}</p>}
      {health.error && <p role="alert">Public API unavailable.</p>}
      <div className="stat-grid">
        {[
          ["Public API", health.data?.status ?? "Unknown"],
          [
            "Rust retrieval",
            s?.lexical_status === 200
              ? "Healthy"
              : String(s?.lexical_status ?? "Unknown"),
          ],
          ["Embedding service", s?.embedding_status ?? "Unknown"],
          [
            "Metadata",
            s
              ? s.metadata_available
                ? "Available"
                : "Unavailable"
              : "Unknown",
          ],
        ].map(([label, value]) => (
          <div className="research-card" key={label}>
            <small>{label}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {s && (
        <section className="research-card">
          <h2>Active index</h2>
          <dl className="system-facts">
            <dt>Generation</dt>
            <dd>{s.generation}</dd>
            <dt>Runtime</dt>
            <dd>{s.runtime}</dd>
            <dt>Books</dt>
            <dd>{s.books.toLocaleString()}</dd>
            <dt>Passages</dt>
            <dd>{s.passages.toLocaleString()}</dd>
            <dt>Passage index size</dt>
            <dd>
              {s.passage_index_bytes === undefined
                ? "Unknown"
                : s.passage_index_bytes.toLocaleString() + " bytes"}
            </dd>
            <dt>Semantic provider</dt>
            <dd>{s.semantic_configured ? "Configured" : "Not configured"}</dd>
            <dt>Reranker</dt>
            <dd>{s.reranker_configured ? "Configured" : "Not configured"}</dd>
            <dt>Encoder</dt>
            <dd>{s.embedding_encoder?.model ?? "Unknown"}</dd>
            <dt>Observed request time</dt>
            <dd>{status.data?.ms.toFixed(0)} ms</dd>
          </dl>
        </section>
      )}
      <p>
        Vector counts, build progress and recent service failures are
        unavailable through this status endpoint.
      </p>
    </main>
  );
}

export function InformationPage({ about = false }: { about?: boolean }) {
  return (
    <main className="app archive-page research-page">
      <div className="section-kicker">FOLIO INDEX</div>
      <h1>{about ? "About the archive" : "Research methodology"}</h1>
      {about ? (
        <>
          <p className="research-deck">
            Folio Index provides a research workspace for exploring historical
            books in the PG-19 collection.
          </p>
          <section className="research-card">
            <h2>Sources</h2>
            <p>
              Source texts come from Project Gutenberg books included in PG-19.
              Catalog enrichment uses the official Gutenberg catalog when
              imported.
            </p>
            <ul>
              <li>
                <a href="https://arxiv.org/abs/1911.05507">
                  PG-19 dataset
                </a>
              </li>
              <li>
                <a href="https://www.gutenberg.org/ebooks/offline_catalogs.html">
                  Gutenberg catalog documentation
                </a>
              </li>
              <li>
                <a href="https://www.gutenberg.org/policy/license">
                  Gutenberg license
                </a>
              </li>
            </ul>
          </section>
        </>
      ) : (
        <>
          <p className="research-deck">
            Understand how passages are indexed, retrieved and cited.
          </p>
          <section className="research-card">
            <h2>Retrieval</h2>
            <p>
              Lexical search uses BM25 over indexed passages. Semantic retrieval
              requires a configured provider. Hybrid search combines rankings
              through reciprocal rank fusion and can apply a configured
              reranker.
            </p>
            <h2>Evidence and citations</h2>
            <p>
              Passage references use Unicode character offsets and source
              checksums. Printed page numbers are unavailable. Versioned
              citations identify the corpus generation and source.
            </p>
            <h2>Interpreting visualizations</h2>
            <p>
              Publication dates come from available PG-19 metadata. Subject
              co-occurrence means labels appear on the same indexed books.
              Shared vocabulary and similarity scores do not establish
              historical influence.
            </p>
            <h2>Coverage limitations</h2>
            <p>
              The collection reflects digitized surviving texts, language
              selection and transcription practices. It represents a limited
              part of historical publishing. Historical texts can contain
              prejudice and outdated terminology.
            </p>
          </section>
        </>
      )}
      <Link href={about ? "/methodology" : "/corpus"}>
        {about ? "Read the methodology" : "Inspect corpus coverage"} →
      </Link>
    </main>
  );
}
