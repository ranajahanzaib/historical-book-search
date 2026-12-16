"use client";
import * as Select from "@radix-ui/react-select";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { Fragment, useDeferredValue, useMemo, useState } from "react";
import { getJSON, type BookList } from "../../lib/api";
import { useArchiveStore } from "../../stores/archive";

export function Library() {
  const [filter, setFilter] = useState("");
  const deferredFilter = useDeferredValue(filter);
  const [split, setSplit] = useState("all");
  const { view, setView } = useArchiveStore();
  const {
    data,
    error,
    isPending,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ["library", split, deferredFilter, view],
    initialPageParam: "",
    queryFn: ({ signal, pageParam }) => {
      const params = new URLSearchParams({ limit: "100" });
      if (split !== "all") params.set("split", split);
      if (deferredFilter.trim()) params.set("q", deferredFilter.trim());
      if (view === "chronological" || view === "grouped")
        params.set("sort", view);
      if (pageParam) params.set("cursor", pageParam);
      return getJSON<BookList>(`/api/books?${params}`, signal);
    },
    getNextPageParam: (last) => last.next_cursor,
  });
  const books = useMemo(
    () => data?.pages.flatMap((page) => page.results) ?? [],
    [data],
  );
  return (
    <main className="app archive-page">
      <div className="library-heading">
        <div>
          <div className="section-kicker">THE READING ROOM</div>
          <h1>Library</h1>
          <p>Browse indexed historical books and open their source text.</p>
        </div>
        <strong>{data?.pages[0]?.total.toLocaleString() ?? "—"} titles</strong>
      </div>
      <div className="library-controls">
        <input
          aria-label="Filter library"
          placeholder="Filter by title or author"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <Select.Root value={split} onValueChange={setSplit}>
          <Select.Trigger className="select-trigger" aria-label="Collection">
            <Select.Value />
            <ChevronDown size={14} />
          </Select.Trigger>
          <Select.Portal>
            <Select.Content className="select-content">
              <Select.Viewport>
                {[
                  ["all", "All collections"],
                  ["train", "Training"],
                  ["validation", "Validation"],
                  ["test", "Test"],
                ].map(([value, label]) => (
                  <Select.Item
                    className="select-item"
                    value={value}
                    key={value}
                  >
                    <Select.ItemText>{label}</Select.ItemText>
                    <Select.ItemIndicator>
                      <Check size={13} />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.Viewport>
            </Select.Content>
          </Select.Portal>
        </Select.Root>
        <div className="view-switch" aria-label="Library view">
          {(["grid", "table", "chronological", "grouped"] as const).map(
            (item) => (
              <button
                key={item}
                aria-pressed={view === item}
                onClick={() => setView(item)}
              >
                {item[0].toUpperCase() + item.slice(1)}
              </button>
            ),
          )}
        </div>
      </div>
      {isPending && <p>Loading catalog…</p>}
      {error && <p role="alert">{error.message}</p>}
      {view === "table" ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Author</th>
                <th>Year</th>
                <th>Collection</th>
                <th>Source length</th>
              </tr>
            </thead>
            <tbody>
              {books.map((book) => (
                <tr key={book.book_id}>
                  <td>
                    <Link href={`/books/${book.book_id}`}>{book.title}</Link>
                  </td>
                  <td>{book.authors?.join(", ") || "—"}</td>
                  <td>{book.publication_date ?? "Unknown"}</td>
                  <td>{book.split}</td>
                  <td>{book.source_characters.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={`book-grid view-${view}`}>
          {books.map((book, index) => (
            <Fragment key={book.book_id}>
              {view === "grouped" &&
                (index === 0 || books[index - 1].split !== book.split) && (
                  <h2 className="book-group-heading">
                    {book.split} collection
                  </h2>
                )}
              {view === "chronological" &&
                (index === 0 ||
                  books[index - 1].publication_date !==
                    book.publication_date) && (
                  <h2 className="book-group-heading">
                    {book.publication_date ?? "Date unknown"}
                  </h2>
                )}
              <article className="book-card">
                <div className="book-card-kicker">
                  {view === "grouped"
                    ? book.split.toUpperCase()
                    : `PG-${book.book_id}`}
                </div>
                <h2>
                  <Link href={`/books/${book.book_id}`}>{book.title}</Link>
                </h2>
                <p>{book.authors?.join(" · ") || "Author unlisted"}</p>
                <div>
                  {book.publication_date ?? "Date unknown"} <span>·</span>{" "}
                  {book.source_characters.toLocaleString()} characters
                </div>
                <Link
                  className="advanced-link"
                  href={`/reader/${book.book_id}`}
                >
                  Read source →
                </Link>
              </article>
            </Fragment>
          ))}
        </div>
      )}
      {data && (
        <p className="library-limit">
          Showing {books.length} of {data.pages[0].total.toLocaleString()}{" "}
          titles.
          {hasNextPage && (
            <>
              {" "}
              <button
                className="quiet-button"
                disabled={isFetchingNextPage}
                onClick={() => void fetchNextPage()}
              >
                {isFetchingNextPage ? "Loading…" : "Load more titles"}
              </button>
            </>
          )}
        </p>
      )}
    </main>
  );
}
