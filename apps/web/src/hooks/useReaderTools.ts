"use client";
import { useCallback, useEffect, useState } from "react";

type ReadingTools = { bookmarks?: number[]; note?: string };
export function useReaderTools(bookId: string, offset: number) {
  const [tools, setTools] = useState<ReadingTools>({});
  useEffect(() => {
    try {
      setTools(
        JSON.parse(
          localStorage.getItem(`folio-reader-${bookId}`) ?? "{}",
        ) as ReadingTools,
      );
    } catch {
      setTools({});
    }
  }, [bookId, offset]);
  const update = useCallback(
    (changes: Partial<ReadingTools>) => {
      let current: ReadingTools = {};
      try {
        current = JSON.parse(
          localStorage.getItem(`folio-reader-${bookId}`) ?? "{}",
        );
      } catch {}
      const next = { ...current, ...changes };
      for (const key of Object.keys(next) as Array<keyof ReadingTools>)
        if (next[key] === undefined) delete next[key];
      localStorage.setItem(`folio-reader-${bookId}`, JSON.stringify(next));
      setTools(next);
    },
    [bookId],
  );
  const bookmarks = tools.bookmarks ?? [];
  return {
    bookmarks,
    bookmarkSaved: bookmarks.includes(offset),
    note: tools.note ?? "",
    update,
  };
}
