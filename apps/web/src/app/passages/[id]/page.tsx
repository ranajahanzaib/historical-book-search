"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArchiveNav } from "../../../components/ArchiveNav";
import { getJSON } from "../../../lib/api";
import { SaveToCollection } from "../../../features/research/collectionStore";
type Citation = {
  book: {
    book_id: string;
    title: string;
    publication_date: number | null;
    split: string;
  };
  passage: {
    id: string;
    text: string;
    start: number;
    end: number;
    paragraph: number;
    reference: string;
  };
  generation: string;
  source_url: string;
  permalink: string;
  formats: Record<string, string>;
};
export default function PassagePage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, isPending } = useQuery({
    queryKey: ["passage", id],
    queryFn: ({ signal }) =>
      getJSON<Citation>(`/api/passages/${encodeURIComponent(id)}`, signal),
  });
  return (
    <>
      <ArchiveNav />
      <main className="app archive-page detail-page">
        {isPending ? (
          <p>Loading passage citation…</p>
        ) : error ? (
          <p role="alert">{error.message}</p>
        ) : (
          data && (
            <>
              <div className="section-kicker">
                SOURCE PASSAGE · {data.passage.reference}
              </div>
              <h1>{data.book.title}</h1>
              <p className="detail-deck">
                {data.book.publication_date ?? "Date unknown"} · paragraph{" "}
                {data.passage.paragraph} · characters{" "}
                {data.passage.start.toLocaleString()}–
                {data.passage.end.toLocaleString()}
              </p>
              <blockquote className="passage-quote">
                {data.passage.text}
              </blockquote>
              <div className="detail-facts">
                <span>
                  Passage <b>{data.passage.id}</b>
                </span>
                <span>
                  Collection <b>{data.book.split}</b>
                </span>
                <span>
                  Corpus generation <b>{data.generation}</b>
                </span>
              </div>
              <div className="detail-actions">
                <Link
                  className="search-button"
                  href={`/reader/${data.book.book_id}?offset=${data.passage.start}&end=${data.passage.end}&passage=${encodeURIComponent(id)}`}
                >
                  View in source reader →
                </Link>
                <Link
                  className="quiet-button"
                  href={`/books/${data.book.book_id}`}
                >
                  Book record
                </Link>
              </div>
              <SaveToCollection kind="passage" id={id}/>
              <Link className="quiet-button" href={"/similar?id="+encodeURIComponent(id)}>Compare passages</Link>
              <section className="book-excerpt">
                <h2>Citation formats</h2>
                {Object.entries(data.formats).map(([format, value]) => (
                  <details key={format}>
                    <summary>{format.toUpperCase()}</summary>
                    <pre>{value}</pre>
                  </details>
                ))}
              </section>
              <a href={data.source_url}>Original source record ↗</a>
            </>
          )
        )}
      </main>
    </>
  );
}
