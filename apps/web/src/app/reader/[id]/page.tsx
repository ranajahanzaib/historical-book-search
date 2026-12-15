"use client";

import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Copy,
  Minus,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

type ReaderData = {
  book: {
    book_id: string;
    title: string;
    publication_date: number | null;
    split: string;
  };
  text: string;
  offset: number;
  start: number;
  end: number;
  focus_start: number;
  focus_end: number;
  source_length: number;
};
type CatalogMetadata = {
  book_id: string;
  catalog_match: number;
  catalog_title: string | null;
  agents: Array<{ role: string; name: string | null }>;
};

export default function ReaderPage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const [data, setData] = useState<ReaderData | null>(null);
  const [error, setError] = useState("");
  const [size, setSize] = useState(19);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [catalog, setCatalog] = useState<CatalogMetadata | null>(null);
  const passageId = search.get("passage");
  const offset = Number(search.get("offset") ?? 0);
  const focusEnd = Number(search.get("end") ?? offset);
  const returnParams = new URLSearchParams();
  for (const key of ["q", "exact", "period", "split"] as const) {
    const value = search.get(key);
    if (value !== null) returnParams.set(key, value);
  }
  const returnHref = returnParams.has("q")
    ? `/?${returnParams.toString()}`
    : "/";
  const navigationHref = (position: number) => {
    const nextParams = new URLSearchParams(returnParams);
    nextParams.set("offset", String(position));
    return `/reader/${params.id}?${nextParams.toString()}`;
  };

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/books/${params.id}?offset=${offset}&end=${focusEnd}`)
      .then(async (response) => ({
        response,
        body: (await response.json()) as ReaderData | { error: string },
      }))
      .then(({ response, body }) => {
        if (cancelled) return;
        if (!response.ok || "error" in body)
          throw new Error(
            "error" in body ? body.error : "Could not load this book.",
          );
        setError("");
        setData(body);
      })
      .catch((error) => {
        if (!cancelled)
          setError(
            error instanceof Error
              ? error.message
              : "Could not load this book.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [focusEnd, offset, params.id]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/metadata/${encodeURIComponent(params.id)}`, { signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setCatalog((await response.json()) as CatalogMetadata);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [params.id]);

  const copyCitation = async () => {
    if (!passageId) return;
    try {
      const response = await fetch(`/api/citations/${encodeURIComponent(passageId)}`);
      const result = (await response.json()) as { error?: string; formats?: { text: string } };
      if (!response.ok || !result.formats) throw new Error(result.error || "Citation unavailable.");
      await navigator.clipboard.writeText(result.formats.text);
      setCopyError("");
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch (failure) {
      setCopyError(failure instanceof Error ? failure.message : "Could not copy citation.");
    }
  };
  const catalogAuthors = catalog?.agents
    .filter((agent) => agent.role === "author" && agent.name)
    .map((agent) => agent.name)
    .join(" · ");

  return (
    <main className="app reader-app">
      <header className="topbar">
        <Link className="brand" href="/">
          <span className="brand-mark">
            <BookOpen size={18} />
          </span>
          <span>
            FOLIO <b>INDEX</b>
          </span>
        </Link>
        <div className="reader-top-title">
          SOURCE READER <span>·</span> PG-19 {data?.book.split.toUpperCase()}
        </div>
        <Link className="reader-back" href={returnHref}>
          <ArrowLeft size={14} /> Back to search
        </Link>
      </header>
      {error ? (
        <section className="reader-error">
          <h1>Source unavailable</h1>
          <p>{error}</p>
          <Link href={returnHref}>Return to search</Link>
        </section>
      ) : !data ? (
        <div className="reader-loading">Loading source text…</div>
      ) : (
        <>
          <div className="reader-masthead">
            <div className="reader-kicker">
              THE SOURCE READER <span>·</span>{" "}
              {data.book.publication_date ?? "PUBLICATION DATE UNKNOWN"}
            </div>
            <h1>{data.book.title}</h1>
            <div className="reader-meta">
              PG-19 book {data.book.book_id}
              <span>·</span>
              {data.source_length.toLocaleString()} characters<span>·</span>
              Source character {data.offset.toLocaleString()}
            </div>
            {catalog?.book_id === params.id && !!catalog.catalog_match && (
              <p className="reader-note">
                Gutenberg catalog · {catalog.catalog_title ?? "Title unavailable"}
                {catalogAuthors && ` · ${catalogAuthors}`}
              </p>
            )}
          </div>
          <div className="reader-toolbar">
            <Link href={returnHref} className="return-results">
              <ArrowLeft size={13} /> Return to results
            </Link>
            <div className="reader-tools">
              <button
                aria-label="Decrease text size"
                onClick={() => setSize(Math.max(16, size - 1))}
              >
                <Minus size={14} />
              </button>
              <span>TEXT SIZE</span>
              <button
                aria-label="Increase text size"
                onClick={() => setSize(Math.min(25, size + 1))}
              >
                <Plus size={14} />
              </button>
              {passageId && <>
                <i />
                <button onClick={copyCitation}>
                  <Copy size={13} />
                  {copied ? "Copied" : "Copy citation"}
                </button>
                <Link href={`/citations/${encodeURIComponent(passageId)}`}>Citation details</Link>
              </>}
            </div>
          </div>
          {copyError && <p role="alert">{copyError}</p>}
          <div className="reader-progress">
            <span
              style={{
                width: `${Math.max(0.5, (data.offset / Math.max(data.source_length, 1)) * 100)}%`,
              }}
            />
          </div>
          <article className="reading-column">
            <aside className="rights-notice">
              <strong>Project Gutenberg text notice</strong>
              <p>
                This eBook is for the use of anyone anywhere in the United
                States and most other parts of the world at no cost and with
                almost no restrictions whatsoever. You may copy it, give it away
                or re-use it under the terms of the{" "}
                <a
                  href="https://www.gutenberg.org/policy/license"
                  target="_blank"
                  rel="noreferrer"
                >
                  Project Gutenberg License
                </a>{" "}
                included with this eBook or online at www.gutenberg.org. If you
                are not located in the United States, you’ll have to check the
                laws of the country where you are located before using this
                ebook.
              </p>
            </aside>
            <div className="source-label">
              <span /> TRANSCRIPTION FROM PG-19 SOURCE TEXT{" "}
              <span className="source-range">
                CHARACTERS {data.start.toLocaleString()}–
                {data.end.toLocaleString()}
              </span>
            </div>
            <pre className="source-text" style={{ fontSize: `${size}px` }}>
              {data.focus_end > data.focus_start ? (
                <>
                  {Array.from(data.text).slice(0, data.focus_start).join("")}
                  <mark>
                    {Array.from(data.text)
                      .slice(data.focus_start, data.focus_end)
                      .join("")}
                  </mark>
                  {Array.from(data.text).slice(data.focus_end).join("")}
                </>
              ) : (
                data.text
              )}
            </pre>
            <div className="reader-navigation">
              <Link href={navigationHref(Math.max(0, data.offset - 3000))}>
                <ArrowLeft size={15} /> Earlier in source
              </Link>
              <span>
                {Math.round(
                  (data.offset / Math.max(data.source_length, 1)) * 100,
                )}
                % through text
              </span>
              <Link
                href={navigationHref(
                  Math.min(data.source_length, data.offset + 3000),
                )}
              >
                Later in source <ArrowRight size={15} />
              </Link>
            </div>
            <p className="reader-note">
              This view reproduces the PG-19 transcription. Position is measured
              in Unicode characters in the source file; page numbers are not
              supplied by this dataset. Book text terms can vary; see the{" "}
              <a
                href="https://www.gutenberg.org/policy/license"
                target="_blank"
                rel="noreferrer"
              >
                Project Gutenberg license
              </a>
              .
            </p>
          </article>
        </>
      )}
    </main>
  );
}
