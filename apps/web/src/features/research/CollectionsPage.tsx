"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { getJSON, type BookRecord } from "../../lib/api";
import {
  newCollection,
  useCollections,
  type Collection,
  type CollectionItem,
} from "./collectionStore";
import type { Citation } from "./types";

function validImport(value: unknown): value is Collection[] {
  if (!Array.isArray(value)) return false;
  return value.every(
    (c) =>
      c &&
      typeof c.id === "string" &&
      typeof c.name === "string" &&
      typeof c.note === "string" &&
      Array.isArray(c.items) &&
      c.items.every(
        (i: CollectionItem) =>
          i &&
          (i.kind === "book" || i.kind === "passage") &&
          typeof i.id === "string" &&
          typeof i.note === "string",
      ),
  );
}
function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const csv = (s: string) => '"' + s.replaceAll('"', '""') + '"';
export function CollectionsPage() {
  const { collections, save } = useCollections();
  const [active, setActive] = useState("");
  const [name, setName] = useState("");
  const [format, setFormat] = useState("json");
  const [selected, setSelected] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const current = collections.find((c) => c.id === active) ?? collections[0];
  const update = (next: Collection) =>
    save(collections.map((c) => (c.id === next.id ? next : c)));
  const itemKey = (i: CollectionItem) => i.kind + ":" + i.id;
  const reorder = (index: number, delta: number) => {
    const items = [...current.items];
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    [items[index], items[target]] = [items[target], items[index]];
    update({ ...current, items });
  };
  async function exportItems(onlySelected: boolean) {
    if (!current) return;
    const items = onlySelected
      ? current.items.filter((i) => selected.includes(itemKey(i)))
      : current.items;
    try {
      if (format === "json" && !onlySelected) {
        download(
          "collection.json",
          JSON.stringify({ ...current, items }, null, 2),
          "application/json",
        );
        return;
      }
      const resolved = await Promise.all(
        items.map(async (item) => {
          if (item.kind === "passage") {
            const c = await getJSON<Citation>(
              "/api/citations/" + encodeURIComponent(item.id),
            );
            return {
              ...item,
              title: c.book.title,
              formats: c.formats,
              link: c.permalink,
            };
          }
          const b = await getJSON<{ book: BookRecord }>(
            "/api/books/" + encodeURIComponent(item.id),
          );
          const title = b.book.title.replace(/[{}\n\r]/g, " ");
          return {
            ...item,
            title,
            link: "/books/" + item.id,
            formats: {
              bibtex: "@book{pg" + item.id + ", title={" + title + "}}",
              ris: "TY  - BOOK\nTI  - " + title + "\nER  - ",
            },
          };
        }),
      );
      if (format === "json") {
        download("citations.json", JSON.stringify({ ...current, items: resolved }, null, 2), "application/json");
        setStatus("Export prepared.");
        return;
      }
      let content = "";
      if (format === "csv")
        content = [
          "kind,id,title,note,link",
          ...resolved.map((r) =>
            [r.kind, r.id, r.title, r.note, r.link].map(csv).join(","),
          ),
        ].join("\n");
      else if (format === "md")
        content =
          "# " +
          current.name +
          "\n\n" +
          current.note +
          "\n\n" +
          resolved
            .map((r) => "- [" + r.title + "](" + r.link + ") · " + r.note)
            .join("\n");
      else
        content = resolved
          .map((r) => r.formats[format === "bib" ? "bibtex" : "ris"])
          .join("\n\n");
      download("collection." + format, content, "text/plain");
      setStatus("Export prepared.");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Export unavailable.");
    }
  }
  return (
    <main className="app archive-page research-page">
      <div className="section-kicker">PERSONAL RESEARCH</div>
      <h1>Collections</h1>
      <p className="research-deck">
        Collections and notes are stored only on this device in your browser.
      </p>
      <form
        className="research-inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const c = newCollection(name);
          save([...collections, c]);
          setActive(c.id);
          setName("");
          setSelected([]);
        }}
      >
        <input
          required
          aria-label="New collection name"
          placeholder="Collection name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="search-button">Create collection</button>
      </form>
      <input
        hidden
        ref={file}
        type="file"
        accept=".json,application/json"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const parsed: unknown = JSON.parse(await f.text());
            const list = Array.isArray(parsed) ? parsed : [parsed];
            if (!validImport(list)) throw new Error("Invalid collection file.");
            const imported = list.map((c) => ({
              ...c,
              id: crypto.randomUUID(),
            }));
            save([...collections, ...imported]);
            if (imported[0]) setActive(imported[0].id);
            setStatus("Collection imported.");
          } catch (err) {
            setStatus(err instanceof Error ? err.message : "Import failed.");
          }
          e.target.value = "";
        }}
      />
      <button className="quiet-button" onClick={() => file.current?.click()}>
        Import JSON
      </button>
      <div className="research-columns">
        <aside className="research-card">
          <h2>Your collections</h2>
          {collections.map((c) => (
            <button
              className="collection-choice"
              aria-pressed={current?.id === c.id}
              key={c.id}
              onClick={() => {
                setActive(c.id);
                setSelected([]);
              }}
            >
              {c.name} · {c.items.length}
            </button>
          ))}
        </aside>
        {current && (
          <section className="research-card">
            <label className="research-field">
              Collection name
              <input
                value={current.name}
                onChange={(e) => update({ ...current, name: e.target.value })}
              />
            </label>
            <label className="research-field">
              Research notes
              <textarea
                value={current.note}
                onChange={(e) => update({ ...current, note: e.target.value })}
              />
            </label>
            <button
              className="quiet-button"
              onClick={() => {
                if (window.confirm("Delete this collection?")) {
                  save(collections.filter((c) => c.id !== current.id));
                  setActive("");
                  setSelected([]);
                }
              }}
            >
              Delete collection
            </button>
            <h2>Saved items</h2>
            {current.items.map((item, index) => (
              <article className="collection-item" key={itemKey(item)}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.includes(itemKey(item))}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, itemKey(item)]
                          : selected.filter((k) => k !== itemKey(item)),
                      )
                    }
                  />{" "}
                  <Link
                    href={
                      "/" +
                      (item.kind === "book" ? "books" : "passages") +
                      "/" +
                      encodeURIComponent(item.id)
                    }
                  >
                    {item.kind} {item.id}
                  </Link>
                </label>
                <input
                  aria-label={"Note for " + item.id}
                  placeholder="Research note"
                  value={item.note}
                  onChange={(e) =>
                    update({
                      ...current,
                      items: current.items.map((v, i) =>
                        i === index ? { ...v, note: e.target.value } : v,
                      ),
                    })
                  }
                />
                <button
                  className="quiet-button"
                  disabled={index === 0}
                  onClick={() => reorder(index, -1)}
                >
                  Up
                </button>
                <button
                  className="quiet-button"
                  disabled={index === current.items.length - 1}
                  onClick={() => reorder(index, 1)}
                >
                  Down
                </button>
                <button
                  className="quiet-button"
                  onClick={() =>
                    update({
                      ...current,
                      items: current.items.filter((_, i) => i !== index),
                    })
                  }
                >
                  Remove
                </button>
              </article>
            ))}
            <div className="research-inline">
              <select
                aria-label="Export format"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                <option value="json">JSON</option>
                <option value="csv">CSV</option>
                <option value="md">Markdown</option>
                <option value="bib">BibTeX</option>
                <option value="ris">RIS</option>
              </select>
              <button
                className="quiet-button"
                onClick={() => void exportItems(false)}
              >
                Export collection
              </button>
              <button
                className="quiet-button"
                disabled={!selected.length}
                onClick={() => void exportItems(true)}
              >
                Export selected citations
              </button>
            </div>
          </section>
        )}
      </div>
      <p role="status">{status}</p>
    </main>
  );
}
