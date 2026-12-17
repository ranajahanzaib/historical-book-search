"use client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useDeferredValue, useMemo, useState } from "react";
import type { SearchResponse } from "@folio/contracts";
import { getJSON } from "../../lib/api";
import { Bars, SubjectNetwork, SubjectTreemap, TimelineChart } from "./Charts";
import type {
  Atlas,
  Directory as DirectoryData,
  Explore,
  Period,
} from "./types";

export function DirectoryPage({ kind }: { kind: "authors" | "subjects" }) {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const directory = useInfiniteQuery({
    queryKey: ["directory", kind, deferred],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) => {
      const p = new URLSearchParams({ limit: "100", q: deferred });
      if (pageParam) p.set("cursor", pageParam);
      return getJSON<DirectoryData>("/api/" + kind + "?" + p, signal);
    },
    getNextPageParam: (last) => last.next_cursor,
  });
  const atlas = useQuery({
    queryKey: ["atlas"],
    queryFn: ({ signal }) => getJSON<Atlas>("/api/research/atlas", signal),
    enabled: kind === "subjects",
  });
  const records = directory.data?.pages.flatMap((p) => p.results) ?? [];
  const subjects = (deferred.trim() ? records : atlas.data?.subjects ?? []).slice(0, 35);
  return (
    <main className="app archive-page research-page">
      <div className="section-kicker">CATALOG EXPLORER</div>
      <h1>{kind === "authors" ? "Author directory" : "Subject atlas"}</h1>
      <p className="research-deck">
        {kind === "authors"
          ? "Explore recorded authors and their indexed works."
          : "Explore Gutenberg catalog subject labels and the books they describe."}
      </p>
      <label className="research-field">
        Search {kind}
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={"Find " + kind}
        />
      </label>
      {kind === "subjects" && subjects.length > 0 && (
        <section className="research-card">
          <h2>Subject frequency</h2>
          <p>
            Area represents the number of indexed books with each catalog label.
            The largest 35 matching labels are shown.
          </p>
          <SubjectTreemap subjects={subjects} />
        </section>
      )}
      {directory.isPending && <p>Loading directory…</p>}
      {directory.error && <p role="alert">{directory.error.message}</p>}
      <div className="directory-grid">
        {records.map((record) => (
          <Link
            className="research-card directory-item"
            key={record.id}
            href={"/" + kind + "/" + encodeURIComponent(record.id)}
          >
            <strong>{record.name || "Name unavailable"}</strong>
            <small>{record.scheme || "Catalog record"}</small>
          </Link>
        ))}
      </div>
      {directory.data && (
        <p>
          {records.length} of {directory.data.pages[0].total} records
        </p>
      )}
      {directory.hasNextPage && (
        <button
          className="quiet-button"
          disabled={directory.isFetchingNextPage}
          onClick={() => void directory.fetchNextPage()}
        >
          Load more
        </button>
      )}
    </main>
  );
}

export function ExplorePage({ kind }: { kind: "authors" | "subjects" }) {
  const { id } = useParams<{ id: string }>();
  const result = useQuery({
    queryKey: ["explore", kind, id],
    queryFn: ({ signal }) =>
      getJSON<Explore>(
        "/api/research/" + kind + "/" + encodeURIComponent(id),
        signal,
      ),
  });
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const data = result.data;
  const periods = useMemo(() => {
    const map = new Map<number, Period>();
    for (const b of data?.books ?? [])
      if (b.publication_date !== null) {
        const p = map.get(b.publication_date) ?? {
          year: b.publication_date,
          books: 0,
          authors: 0,
        };
        p.books++;
        map.set(p.year, p);
      }
    return [...map.values()].sort((a, b) => a.year - b.year);
  }, [data]);
  const search = useQuery({
    queryKey: ["directory-search", id, submitted],
    enabled: !!submitted && !!data,
    queryFn: async ({ signal }) => {
      const books = data!.books;
      const hits: SearchResponse["results"] = [];
      for (let i = 0; i < books.length; i += 25) {
        const ids = books
          .slice(i, i + 25)
          .map((b) => "book_id:" + b.book_id)
          .join(" OR ");
        const p = new URLSearchParams({
          q: "(" + ids + ") AND (" + submitted + ")",
          limit: "100",
        });
        const response = await getJSON<SearchResponse>(
          "/api/search?" + p,
          signal,
        );
        hits.push(...response.results);
      }
      return hits;
    },
  });
  if (result.isPending)
    return <main className="app research-page">Loading record…</main>;
  if (result.error || !data)
    return (
      <main className="app research-page">
        <p role="alert">{result.error?.message ?? "Record unavailable."}</p>
        <Link href={"/" + kind}>Back to directory</Link>
      </main>
    );
  return (
    <main className="app archive-page research-page">
      <Link href={"/" + kind}>
        ← {kind === "authors" ? "Authors" : "Subjects"}
      </Link>
      <div className="section-kicker">
        {kind === "authors" ? "AUTHOR RECORD" : "CATALOG SUBJECT"}
      </div>
      <h1>{data.record.name}</h1>
      <p className="research-deck">
        {data.record.scheme || "Gutenberg catalog record"} · {data.books.length}{" "}
        indexed works
      </p>
      {kind === "authors" && (
        <p>
          Author dates are not supplied as structured fields in this catalog.{" "}
          {data.record.source_uri && (
            <a href={data.record.source_uri}>Catalog authority record ↗</a>
          )}
        </p>
      )}
      <section className="research-card">
        <h2>Publication timeline</h2>
        <TimelineChart
          periods={periods}
          onYear={(year) =>
            document
              .getElementById("year-" + year)
              ?.scrollIntoView({ behavior: "smooth" })
          }
        />
      </section>
      <div className="research-columns">
        <section className="research-card">
          <h2>
            {kind === "authors"
              ? "Subject distribution"
              : "Co-occurring subjects"}
          </h2>
          <Bars
            label="Subject counts"
            items={data.subjects.map((s) => ({
              label: s.name,
              value: s.books ?? 0,
              href: "/subjects/" + encodeURIComponent(s.id),
            }))}
          />
          {kind === "subjects" && (
            <>
              <h3>Co-occurrence network</h3>
              <p>
                Links indicate catalog labels assigned to the same indexed
                books.
              </p>
              <SubjectNetwork
                root={data.record}
                related={data.related}
                edges={data.edges ?? []}
              />
            </>
          )}
        </section>
        <section className="research-card">
          <h2>{kind === "authors" ? "Related authors" : "Related subjects"}</h2>
          <p>Based on shared indexed subject labels.</p>
          <ul>
            {data.related.map((r) => (
              <li key={r.id}>
                <Link href={"/" + kind + "/" + encodeURIComponent(r.id)}>
                  {r.name}
                </Link>{" "}
                · {r.shared ?? r.books ?? 0}
              </li>
            ))}
          </ul>
        </section>
      </div>
      {kind === "authors" && (
        <section className="research-card">
          <h2>Search within these works</h2>
          <form
            className="research-inline"
            onSubmit={(e) => {
              e.preventDefault();
              setSubmitted(query.trim());
            }}
          >
            <input
              aria-label="Search author works"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className="search-button">Search</button>
          </form>
          {search.isFetching && <p>Searching…</p>}
          {search.error && <p role="alert">{search.error.message}</p>}
          {search.data?.map((hit) => (
            <p key={hit.id}>
              <Link href={"/passages/" + hit.id}>{hit.title}</Link> ·{" "}
              {hit.passage.slice(0, 140)}…
            </p>
          ))}
        </section>
      )}
      <section className="research-card">
        <h2>Indexed works</h2>
        <div className="directory-grid">
          {data.books.map((b) => (
            <article
              key={b.book_id}
              className="directory-item"
              id={"year-" + b.publication_date}
            >
              <Link href={"/books/" + b.book_id}>{b.title}</Link>
              <small>{b.publication_date ?? "Date unknown"}</small>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
