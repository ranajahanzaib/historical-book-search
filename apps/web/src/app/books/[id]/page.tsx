"use client";
import type { ReaderResponse } from "@folio/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArchiveNav } from "../../../components/ArchiveNav";
import { getJSON } from "../../../lib/api";
import { SaveToCollection } from "../../../features/research/collectionStore";
type Metadata = {
  catalog_title?: string | null;
  catalog_match?: number;
  agents?: Array<{ role: string; name: string | null }>;
};
export default function BookPage() {
  const { id } = useParams<{ id: string }>();
  const book = useQuery({
    queryKey: ["book", id],
    queryFn: ({ signal }) =>
      getJSON<ReaderResponse>(
        `/api/books/${encodeURIComponent(id)}?offset=0&end=1800`,
        signal,
      ),
  });
  const metadata = useQuery({
    queryKey: ["metadata", id],
    queryFn: ({ signal }) =>
      getJSON<Metadata>(`/api/metadata/${encodeURIComponent(id)}`, signal),
  });
  const authors = metadata.data?.agents
    ?.filter((x) => x.role === "author" && x.name)
    .map((x) => x.name)
    .join(" · ");
  return (
    <>
      <ArchiveNav />
      <main className="app archive-page detail-page">
        {book.isPending ? (
          <p>Loading book…</p>
        ) : book.error ? (
          <p role="alert">{book.error.message}</p>
        ) : (
          book.data && (
            <>
              <div className="section-kicker">
                BOOK RECORD · PG-{book.data.book.book_id}
              </div>
              <h1>{book.data.book.title}</h1>
              <p className="detail-deck">
                {authors ||
                  "Author information is not available in the catalog."}
              </p>
              <div className="detail-facts">
                <span>
                  Publication date{" "}
                  <b>{book.data.book.publication_date ?? "Unknown"}</b>
                </span>
                <span>
                  Collection <b>{book.data.book.split}</b>
                </span>
                <span>
                  Source length{" "}
                  <b>{book.data.source_length.toLocaleString()} characters</b>
                </span>
                <span>
                  Catalog match{" "}
                  <b>
                    {metadata.data?.catalog_match ? "Verified" : "Unmatched"}
                  </b>
                </span>
              </div>
              <div className="detail-actions">
                <Link className="search-button" href={`/reader/${id}`}>
                  Read full source →
                </Link>
                <Link
                  className="quiet-button"
                  href={`/search?q=${encodeURIComponent(book.data.book.title)}`}
                >
                  Search within archive
                </Link>
              </div>
              <SaveToCollection kind="book" id={id}/>
              <section className="book-excerpt">
                <div className="section-kicker">OPENING SOURCE EXCERPT</div>
                <pre>{book.data.text}</pre>
              </section>
              <p className="reader-note">
                Transcription supplied by the indexed PG-19 source. Character
                offsets refer to Unicode characters in the source file.
              </p>
            </>
          )
        )}
      </main>
    </>
  );
}
