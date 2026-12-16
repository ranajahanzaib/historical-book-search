"use client";
import { useCallback, useMemo, useSyncExternalStore } from "react";

type ReadingTools = { bookmarks?: number[]; note?: string };
const subscribe = (listener: () => void) => {
  window.addEventListener("storage", listener);
  window.addEventListener("folio:reader-tools", listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener("folio:reader-tools", listener);
  };
};
const serverSnapshot = () => "{}";

export function useReaderTools(bookId: string, offset: number) {
  const snapshot = useCallback(() => localStorage.getItem(`folio-reader-${bookId}`) ?? "{}", [bookId]);
  const raw = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const tools = useMemo<ReadingTools>(() => {
    try { return JSON.parse(raw) as ReadingTools; } catch { return {}; }
  }, [raw]);
  const update = useCallback((changes: Partial<ReadingTools>) => {
    let current: ReadingTools = {};
    try { current = JSON.parse(snapshot()) as ReadingTools; } catch {}
    localStorage.setItem(`folio-reader-${bookId}`, JSON.stringify({ ...current, ...changes }));
    window.dispatchEvent(new Event("folio:reader-tools"));
  }, [bookId, snapshot]);
  const bookmarks = tools.bookmarks ?? [];
  return { bookmarks, bookmarkSaved: bookmarks.includes(offset), note: tools.note ?? "", update };
}
