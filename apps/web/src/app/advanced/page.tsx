"use client";
import { ArchiveNav } from "../../components/ArchiveNav";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export default function AdvancedPage() {
  const router = useRouter();
  const [terms, setTerms] = useState([""]);
  const [operator, setOperator] = useState("AND");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [mode, setMode] = useState("hybrid");
  function submit(event: React.FormEvent) {
    event.preventDefault();
    const q = terms
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => `"${value.replaceAll('"', '\\"')}"`)
      .join(` ${operator} `);
    if (!q) return;
    const params = new URLSearchParams({ q, mode });
    if (from) params.set("year_from", from);
    if (to) params.set("year_to", to);
    router.push(`/search?${params}`);
  }
  return (
    <>
      <ArchiveNav active="/advanced" />
      <main className="app archive-page">
        <div className="advanced-builder">
          <div className="section-kicker">QUERY BUILDER</div>
          <h1>Build a precise search.</h1>
          <p>
            Combine phrases and publication dates, then review the matching
            passages in the archive workspace.
          </p>
          <form onSubmit={submit} className="builder-form">
            <h2>Search terms</h2>
            {terms.map((term, index) => (
              <div className="builder-row" key={index}>
                <label>
                  Phrase {index + 1}
                  <input
                    autoFocus={index === 0}
                    value={term}
                    onChange={(e) =>
                      setTerms(
                        terms.map((v, i) => (i === index ? e.target.value : v)),
                      )
                    }
                    placeholder="e.g. natural philosophy"
                  />
                </label>
                {terms.length > 1 && (
                  <button
                    type="button"
                    className="quiet-button"
                    onClick={() =>
                      setTerms(terms.filter((_, i) => i !== index))
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            <div className="builder-actions">
              <button
                type="button"
                className="quiet-button"
                onClick={() => setTerms([...terms, ""])}
              >
                + Add phrase
              </button>
              <label>
                Match terms
                <select
                  value={operator}
                  onChange={(e) => setOperator(e.target.value)}
                >
                  <option>AND</option>
                  <option>OR</option>
                </select>
              </label>
            </div>
            <div className="builder-actions">
              <label>
                Published from
                <input
                  type="number"
                  min="1000"
                  max="1918"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  placeholder="1600"
                />
              </label>
              <label>
                Published to
                <input
                  type="number"
                  min="1000"
                  max="1918"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="1918"
                />
              </label>
              <label>
                Retrieval mode
                <select value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="lexical">Lexical</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="semantic">Semantic</option>
                </select>
              </label>
            </div>
            <button className="search-button" type="submit">
              Search archive <span>→</span>
            </button>
          </form>
          <Link href="/search">Open search workspace →</Link>
        </div>
      </main>
    </>
  );
}
