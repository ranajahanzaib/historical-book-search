"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

const formats = [
  ["text", "Plain text"], ["markdown", "Markdown"], ["bibtex", "BibTeX"],
  ["ris", "RIS"], ["csl-json", "CSL-JSON"], ["apa", "APA"],
  ["mla", "MLA"], ["chicago", "Chicago"],
] as const;
type Format = (typeof formats)[number][0];
const extensions: Record<Format, string> = {
  text: "txt", markdown: "md", bibtex: "bib", ris: "ris",
  "csl-json": "json", apa: "txt", mla: "txt", chicago: "txt",
};
type Citation = {
  book: { title: string; publication_date: number | null; book_id: string };
  passage: { id: string; text: string; start: number; end: number; paragraph: number };
  generation: string;
  segmentation_version: string;
  source_checksum: string;
  source_url: string;
  permalink: string;
  formats: Record<Format, string>;
};

export default function CitationPage() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams().toString();
  const [citation, setCitation] = useState<Citation | null>(null);
  const [error, setError] = useState("");
  const [format, setFormat] = useState<Format>("text");
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/citations/${encodeURIComponent(id)}?${search}`, { signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json()) as Citation & { error?: string };
        if (!response.ok) throw new Error(body.error || "Citation unavailable.");
        setCitation(body);
        setError("");
        if (!search) {
          const canonical = new URL(body.permalink);
          window.history.replaceState(null, "", canonical.pathname + canonical.search);
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setCitation(null);
          setError(failure instanceof Error ? failure.message : "Citation unavailable.");
        }
      });
    return () => controller.abort();
  }, [id, search]);

  const copy = async () => {
    if (!citation) return;
    try {
      await navigator.clipboard.writeText(citation.formats[format]);
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Copy unavailable. Select the citation text below.");
    }
  };

  const download = () => {
    if (!citation) return;
    const blob = new Blob([citation.formats[format]], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${citation.passage.id}.${extensions[format]}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <main className="app reader-app">
      <header className="topbar">
        <Link className="brand" href="/">FOLIO <b>INDEX</b></Link>
        <Link className="reader-back" href="/">Back to search</Link>
      </header>
      <section className="citation-page">
        <p className="reader-kicker">SOURCE CITATION</p>
        {error ? <><h1>Citation unavailable</h1><p role="alert">{error}</p></> : !citation ? (
          <p role="status">Verifying citation…</p>
        ) : <>
          <h1>{citation.book.title}</h1>
          <p>PG-19 · {citation.book.publication_date ?? "Date unknown"} · Paragraph {citation.passage.paragraph}</p>
          <blockquote>{citation.passage.text}</blockquote>
          <p>Passage {citation.passage.id} · Source characters {citation.passage.start}–{citation.passage.end}</p>
          <p>Dataset {citation.generation} · {citation.segmentation_version}</p>
          <p className="citation-checksum">Source SHA-256: {citation.source_checksum}</p>
          <p><a href={citation.source_url}>Original source</a> · <a href={citation.permalink}>Versioned permalink</a> ·{" "}
            <Link href={`/reader/${citation.book.book_id}?offset=${citation.passage.start}&end=${citation.passage.end}`}>Read in book</Link>
          </p>
          <label htmlFor="citation-format">Citation format </label>
          <select id="citation-format" value={format} onChange={(event) => { setFormat(event.target.value as Format); setCopyStatus(""); }}>
            {formats.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <pre className="citation-output">{citation.formats[format]}</pre>
          <button onClick={copy}>Copy citation</button>{" "}
          <button onClick={download}>Download citation</button> <span role="status">{copyStatus}</span>
        </>}
      </section>
    </main>
  );
}
