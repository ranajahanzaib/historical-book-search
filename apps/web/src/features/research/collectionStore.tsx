"use client";
import { useSyncExternalStore } from "react";
export type CollectionItem = {
  kind: "book" | "passage";
  id: string;
  note: string;
};
export type Collection = {
  id: string;
  name: string;
  note: string;
  items: CollectionItem[];
};
const key = "folio-research-collections";
const empty = "[]";
const subscribe = (listener: () => void) => {
  window.addEventListener("storage", listener);
  window.addEventListener("folio:collections", listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener("folio:collections", listener);
  };
};
const snapshot = () => localStorage.getItem(key) ?? empty;
export function useCollections() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => empty);
  let collections: Collection[] = [];
  try {
    collections = JSON.parse(raw) as Collection[];
  } catch {}
  const save = (next: Collection[]) => {
    localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new Event("folio:collections"));
  };
  return { collections, save };
}
export function newCollection(name: string): Collection {
  return { id: crypto.randomUUID(), name: name.trim(), note: "", items: [] };
}
export function SaveToCollection({
  kind,
  id,
}: {
  kind: CollectionItem["kind"];
  id: string;
}) {
  const { collections, save } = useCollections();
  return (
    <details className="save-collection">
      <summary>Save to collection</summary>
      {collections.length === 0 && (
        <p>
          Create a collection in <a href="/collections">Research collections</a>{" "}
          first.
        </p>
      )}
      {collections.map((c) => {
        const exists = c.items.some((i) => i.id === id && i.kind === kind);
        return (
          <button
            className="quiet-button"
            key={c.id}
            disabled={exists}
            onClick={() =>
              save(
                collections.map((x) =>
                  x.id === c.id
                    ? { ...x, items: [...x.items, { kind, id, note: "" }] }
                    : x,
                ),
              )
            }
          >
            {c.name}
            {exists ? " · saved" : ""}
          </button>
        );
      })}
    </details>
  );
}
