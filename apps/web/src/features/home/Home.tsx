"use client";

import type { SearchHit, SearchMode, SearchResponse } from "@folio/contracts";
import { SpellingEditor, type Variants } from "../../components/SpellingEditor";
import Link from "next/link";
import { ResearchMenu } from "../../components/ResearchMenu";

import {
  Archive,
  ArrowDownUp,
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  Command,
  Compass,
  Copy,
  ExternalLink,
  FileText,
  Filter,
  ListFilter,
  Moon,
  Search,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

type Hit = SearchHit;
type Payload = SearchResponse;

const years = [
  "Any period",
  "Before 1700",
  "1700–1799",
  "1800–1850",
  "1851–1918",
];
const subscribeSaved = (callback: () => void) => {
  window.addEventListener("storage", callback);
  window.addEventListener("folio:saved", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("folio:saved", callback);
  };
};
const getSavedSnapshot = () => localStorage.getItem("folio-saved") ?? "[]";
const getSavedServerSnapshot = () => "[]";

export default function Home() {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [results, setResults] = useState<Hit[]>([]);
  const [total, setTotal] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [corpus, setCorpus] = useState<Payload["corpus"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [exact, setExact] = useState(false);
  const [period, setPeriod] = useState("Any period");
  const [activeTab, setActiveTab] = useState("Passages");
  const [sortMode, setSortMode] = useState("Relevance");
  const [dark, setDark] = useState(false);
  const savedJSON = useSyncExternalStore(
    subscribeSaved,
    getSavedSnapshot,
    getSavedServerSnapshot,
  );
  const saved = useMemo(() => {
    try {
      return JSON.parse(savedJSON) as string[];
    } catch {
      return [];
    }
  }, [savedJSON]);
  const initialized = useRef(false);
  const [copied, setCopied] = useState("");
  const [citationError, setCitationError] = useState("");
  const [showFilters, setShowFilters] = useState(true);
  const [error, setError] = useState("");
  const [splits, setSplits] = useState(["train", "validation", "test"]);
  const [variants, setVariants] = useState<Variants>({});
  const [variantQuery, setVariantQuery] = useState("");
  const [explain, setExplain] = useState(false);
  const [mode, setMode] = useState<SearchMode>("lexical");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [filters, setFilters] = useState<Payload["applied_filters"]>();

  const runSearch = useCallback(
    async (
      value = query,
      selectedSplits = splits,
      selectedPeriod = period,
      selectedExact = exact,
      options: { variants?: Variants; explain?: boolean; mode?: SearchMode } = {},
    ) => {
      const q = value.trim();
      if (!q) return;
      setBusy(true);
      setError("");
      setSubmitted(q);
      const params = new URLSearchParams({
        q,
        exact: String(selectedExact),
        period: selectedPeriod,
        split: selectedSplits.join(","),
      });
      const selectedVariants = selectedExact ? {} : options.variants ?? (q === variantQuery ? variants : {});
      const selectedExplain = options.explain ?? explain;
      const selectedMode = options.mode ?? mode;
      if (Object.keys(selectedVariants).length) params.set("variants", JSON.stringify(selectedVariants));
      if (selectedExplain) params.set("explain", "true");
      if (selectedMode !== "lexical") params.set("mode", selectedMode);
      setVariants(selectedVariants);
      setVariantQuery(q);
      history.replaceState(null, "", `?${params.toString()}`);
      try {
        const response = await fetch(`/api/search?${params}`, {
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok)
          throw new Error(`Search service returned ${response.status}`);
        const data = (await response.json()) as Payload;
        setResults(data.results);
        setTotal(data.total);
        setElapsed(data.elapsed_ms);
        setCorpus(data.corpus);
        setWarnings(data.warnings ?? []);
        setFilters(data.applied_filters);
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "Search failed. Please try again.",
        );
      } finally {
        setBusy(false);
      }
    },
    [exact, period, query, splits, variantQuery, variants, explain, mode],
  );

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const params = new URLSearchParams(location.search);
    const q = params.get("q");
    if (q) {
      const selectedExact = params.get("exact") === "true";
      const selectedPeriod = years.includes(params.get("period") ?? "")
        ? params.get("period")!
        : "Any period";
      const selectedSplits = (params.get("split") ?? "train,validation,test")
        .split(",")
        .filter((value) => ["train", "validation", "test"].includes(value));
      let selectedVariants: Variants = {};
      try {
        const parsed: unknown = JSON.parse(params.get("variants") ?? "{}");
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
          Object.values(parsed).every((value) => Array.isArray(value) && value.every((term) => typeof term === "string")))
          selectedVariants = parsed as Variants;
      } catch {}
      const selectedExplain = params.get("explain") === "true";
      const rawMode = params.get("mode");
      const selectedMode: SearchMode = rawMode === "hybrid" || rawMode === "semantic" ? rawMode : "lexical";
      queueMicrotask(() => {
        setQuery(q);
        setExact(selectedExact);
        setPeriod(selectedPeriod);
        setSplits(selectedSplits);
        setVariants(selectedVariants);
        setVariantQuery(q);
        setExplain(selectedExplain);
        setMode(selectedMode);
        void runSearch(q, selectedSplits, selectedPeriod, selectedExact, { variants: selectedVariants, explain: selectedExplain, mode: selectedMode });
      });
    }
    void fetch("/api/health")
      .then((response) => response.json())
      .then((body) => {
        if (body.corpus) setCorpus(body.corpus as Payload["corpus"]);
      })
      .catch(() => undefined);
    const focus = (event: KeyboardEvent) => {
      if (
        (event.key === "/" && !(event.target instanceof HTMLInputElement)) ||
        ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")
      ) {
        event.preventDefault();
        document.getElementById("search-box")?.focus();
      }
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, [runSearch]);

  const toggleSave = (id: string) => {
    const next = saved.includes(id)
      ? saved.filter((x) => x !== id)
      : [...saved, id];
    localStorage.setItem("folio-saved", JSON.stringify(next));
    window.dispatchEvent(new Event("folio:saved"));
  };
  const copy = async (hit: Hit) => {
    try {
      const response = await fetch(`/api/citations/${encodeURIComponent(hit.id)}`);
      const citation = (await response.json()) as { error?: string; formats?: { text: string } };
      if (!response.ok || !citation.formats) throw new Error(citation.error || "Citation unavailable.");
      await navigator.clipboard.writeText(citation.formats.text);
      setCitationError("");
      setCopied(hit.id);
      setTimeout(() => setCopied(""), 1700);
    } catch (error) {
      setCitationError(error instanceof Error ? error.message : "Could not copy the citation.");
    }
  };
  const countLabel = useMemo(() => total.toLocaleString("en-US"), [total]);
  const visibleHits = useMemo(() => {
    const hits =
      activeTab === "Books"
        ? [...new Map(results.map((hit) => [hit.book_id, hit])).values()]
        : [...results];
    if (sortMode === "Earliest date")
      hits.sort(
        (a, b) =>
          (a.publication_date ?? Infinity) - (b.publication_date ?? Infinity),
      );
    if (sortMode === "Latest date")
      hits.sort(
        (a, b) =>
          (b.publication_date ?? -Infinity) - (a.publication_date ?? -Infinity),
      );
    return hits;
  }, [activeTab, results, sortMode]);
  const readerHref = (hit: Hit) => {
    const params = new URLSearchParams({
      offset: String(hit.start),
      end: String(hit.end),
      passage: hit.id,
      q: submitted,
      exact: String(exact),
      period,
      split: splits.join(","),
    });
    if (variantQuery === submitted && Object.keys(variants).length) params.set("variants", JSON.stringify(variants));
    if (explain) params.set("explain", "true");
    if (mode !== "lexical") params.set("mode", mode);
    return `/reader/${hit.book_id}?${params.toString()}`;
  };

  return (
    <main className={dark ? "app dark" : "app"}>
      <header className="topbar">
        <a className="brand" href="#">
          <span className="brand-mark">
            <BookOpen size={18} />
          </span>
          <span>
            FOLIO <b>INDEX</b>
          </span>
        </a>
        <nav className="topnav" aria-label="Main navigation">
          <a className="nav-active" href="/search">
            Search
          </a>
          <a href="/library">Reading room</a>
          <Link href="/corpus">About the corpus</Link>
          <ResearchMenu/>
        </nav>
        <div className="top-actions">
          <span className="corpus-pill">
            <i /> PG-19 · {corpus?.profile ?? "sample corpus"}
          </span>
          <button
            className="icon-button"
            aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
            onClick={() => setDark(!dark)}
          >
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </header>

      <section className="intro" id="search">
        <div className="hero-grid">
        <div className="hero-main">
        <div className="eyebrow">
          <span className="eyebrow-line" /> A DIGITAL RESEARCH LIBRARY{" "}
          <span className="eyebrow-line" />
        </div>
        <h1>
          Search the <em>written past.</em>
        </h1>
        <p className="intro-copy">
          Explore the full texts of books published before 1919.
          <br className="desktop-only" /> Every result leads back to its source.
        </p>
        <form
          className="search-form"
          onSubmit={(e) => {
            e.preventDefault();
            runSearch();
          }}
        >
          <Search size={20} />
          <input
            id="search-box"
            aria-label="Search full text"
            placeholder="Try a phrase, person, place, or idea…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="clear-query"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                setSubmitted("");
                setResults([]);
                setVariants({});
                setVariantQuery("");
                setWarnings([]);
                history.replaceState(null, "", location.pathname);
              }}
            >
              <X size={15} />
            </button>
          )}
          <kbd>
            <Command size={11} /> K
          </kbd>
          <button className="search-button" type="submit" disabled={busy}>
            {busy ? <span className="spinner" /> : "Search"}
            <ArrowRight size={15} />
          </button>
        </form>
        <div className="search-tools">
          <span>SEARCH IN</span>
          <span className="tool-select">
            <FileText size={14} /> Full text
          </span>
          <span className="tool-divider" />
          <label className="exact-switch">
            <input
              type="checkbox"
              checked={exact}
              onChange={(e) => setExact(e.target.checked)}
            />
            <span className="switch" /> Exact phrase
          </label>
          <button
            className="advanced-link"
            onClick={() => setShowFilters(!showFilters)}
          >
            <SlidersHorizontal size={14} /> Advanced search
          </button>
        </div>
        <div className="search-options">
          <label>
            Retrieval mode{" "}
            <select value={mode} onChange={(e) => {
              const next = e.target.value as SearchMode;
              setMode(next);
              if (submitted) void runSearch(submitted, splits, period, exact, { mode: next });
            }}>
              <option value="lexical">Lexical</option>
              <option value="hybrid">Hybrid</option>
              <option value="semantic">Semantic</option>
            </select>
          </label>
          <label>
            <input type="checkbox" checked={explain} onChange={(e) => {
              setExplain(e.target.checked);
              if (submitted) void runSearch(submitted, splits, period, exact, { explain: e.target.checked });
            }} /> Ranking inspector
          </label>
          {!exact && <SpellingEditor key={query} query={query} applied={query.trim() === variantQuery ? variants : {}} onApply={(next) => {
            setVariants(next);
            setVariantQuery(query.trim());
            void runSearch(query, splits, period, exact, { variants: next });
          }} />}
        </div>
        </div>
        <aside className="hero-aside">
          <div className="section-kicker">A COLLECTION TO EXPLORE</div>
          <h2>Find the language of another time.</h2>
          <p>Search across complete historical texts, then follow each passage to its source.</p>
          <div className="suggestion-list"><span>START WITH A QUESTION</span>{["natural philosophy", "the history of medicine", "life in London"].map((suggestion) => <button key={suggestion} onClick={() => { setQuery(suggestion); void runSearch(suggestion); }}>{suggestion}<ArrowRight size={13}/></button>)}</div>
          <div className="hero-stats"><div><strong>{corpus ? corpus.books.toLocaleString() : "—"}</strong><span>indexed books</span></div><div><strong>{corpus ? corpus.passages.toLocaleString() : "—"}</strong><span>searchable passages</span></div></div>
          <Link className="advanced-link" href="/advanced">Build a query <ArrowRight size={14}/></Link>
        </aside>
        </div>
      </section>

      <section className="workspace" id="collection">
        <div className="workspace-head">
          <div>
            <div className="section-kicker">
              THE READING ROOM <span className="rule" />
            </div>
            <h2>
              {submitted ? (
                <>
                  Results for <em>“{submitted}”</em>
                </>
              ) : (
                "A world of books, waiting."
              )}
            </h2>
          </div>
          <div className="workspace-meta">
            <span>
              <span className="status-dot" />{" "}
              {corpus
                ? `${corpus.books.toLocaleString()} books indexed`
                : "Corpus ready"}
            </span>
            <span className="meta-separator">·</span>
            <span>Full-text collection</span>
          </div>
        </div>
        <div className="workspace-grid">
          <aside className={`filters ${showFilters ? "" : "filters-hidden"}`}>
            <div className="filter-head">
              <span>
                <Filter size={15} /> Refine results
              </span>
              <button
                className="quiet-button"
                onClick={() => {
                  setPeriod("Any period");
                  setSplits(["train", "validation", "test"]);
                  if (submitted)
                    runSearch(
                      submitted,
                      ["train", "validation", "test"],
                      "Any period",
                    );
                }}
              >
                Reset
              </button>
            </div>
            <div className="filter-group">
              <div className="filter-title">
                PUBLICATION PERIOD <ChevronDown size={14} />
              </div>
              <select
                className="period-select"
                aria-label="Publication period"
                value={period}
                onChange={(e) => {
                  setPeriod(e.target.value);
                  if (submitted) runSearch(submitted, splits, e.target.value);
                }}
              >
                {years.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
              <p className="filter-note">
                PG-19 publication dates only; unknown dates are excluded from
                period filters.
              </p>
            </div>
            <div className="filter-group">
              <div className="filter-title">
                PG-19 SPLIT <ChevronDown size={14} />
              </div>
              {(
                [
                  ["train", "Training", "28,602"],
                  ["validation", "Validation", "50"],
                  ["test", "Test", "100"],
                ] as const
              ).map(([key, name, count]) => (
                <label className="check-row" key={key}>
                  <input
                    type="checkbox"
                    checked={splits.includes(key)}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...splits, key]
                        : splits.filter((x) => x !== key);
                      setSplits(next);
                      if (submitted) runSearch(submitted, next);
                    }}
                  />{" "}
                  {name} <small>{count}</small>
                </label>
              ))}
              <p className="filter-note">
                Split counts describe the source dataset. Indexed counts above
                reflect this local corpus.
              </p>
            </div>
            <div className="filter-foot">
              <CircleHelp size={14} /> How are results ranked?
            </div>
          </aside>

          <div className="results-area">
            <div className="results-toolbar">
              <div className="tabs" role="tablist">
                {["Passages", "Books"].map((tab) => (
                  <button
                    role="tab"
                    aria-selected={activeTab === tab}
                    className={activeTab === tab ? "tab active" : "tab"}
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                  >
                    {tab}
                    <span>
                      {tab === "Passages"
                        ? countLabel
                        : new Set(results.map((x) => x.book_id)).size}
                    </span>
                  </button>
                ))}
              </div>
              <div className="sort-controls">
                <button
                  className="filter-toggle"
                  onClick={() => setShowFilters(!showFilters)}
                >
                  <ListFilter size={14} /> Filters
                </button>
                <label className="sort-button">
                  <ArrowDownUp size={14} />
                  <select
                    aria-label="Sort results"
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value)}
                  >
                    <option>Relevance</option>
                    <option>Earliest date</option>
                    <option>Latest date</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="results-summary">
              {submitted ? (
                <>
                  <strong>
                    {busy
                      ? "Searching…"
                      : activeTab === "Books"
                        ? visibleHits.length.toLocaleString("en-US")
                        : countLabel}{" "}
                    {activeTab.toLowerCase()}
                  </strong>{" "}
                  matching <span>“{submitted}”</span>
                  <span className="summary-time">
                    {elapsed ? `${elapsed} ms` : ""}
                  </span>
                </>
              ) : (
                <>
                  <strong>Begin with a question</strong>
                  <span>
                    {" "}
                    Search across the words, ideas, and lives held in historical
                    books.
                  </span>
                </>
              )}
            </div>
            {error && (
              <div className="error-banner" role="alert">
                {error}
                <button onClick={() => runSearch()}>
                  <ArrowRight size={13} /> Retry
                </button>
              </div>
            )}
            {warnings.map((warning) => <p className="search-warning" role="status" key={warning}>{warning}</p>)}
            {citationError && (
              <div className="error-banner" role="alert">
                {citationError}
                <button onClick={() => setCitationError("")}>Dismiss</button>
              </div>
            )}
            {submitted && results.length > 0 && (
              <aside className="rights-notice">
                <strong>Project Gutenberg text notice</strong>
                <p>
                  This eBook is for the use of anyone anywhere in the United
                  States and most other parts of the world at no cost and with
                  almost no restrictions whatsoever. You may copy it, give it
                  away or re-use it under the terms of the{" "}
                  <a
                    href="https://www.gutenberg.org/policy/license"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Project Gutenberg License
                  </a>{" "}
                  included with this eBook or online at www.gutenberg.org. If
                  you are not located in the United States, you’ll have to check
                  the laws of the country where you are located before using
                  this ebook.
                </p>
              </aside>
            )}
            {!submitted ? (
              <div className="welcome-panel">
                <div className="welcome-seal">
                  <Compass size={27} />
                </div>
                <div>
                  <div className="panel-label">A NOTE FROM THE ARCHIVE</div>
                  <h3>Find a thought, a phrase, a trace.</h3>
                  <p>
                    Search full texts from the PG-19 collection. Begin with a
                    distinctive line or a subject you want to follow through
                    time.
                  </p>
                  <div className="suggestions">
                    <span>Try:</span>
                    {[
                      "the nature of memory",
                      "voyage to the Arctic",
                      "electric light",
                    ].map((s) => (
                      <button
                        onClick={() => {
                          setQuery(s);
                          runSearch(s);
                        }}
                        key={s}
                      >
                        {s}
                        <ArrowRight size={12} />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : busy ? (
              <div className="loading-state">
                <span className="spinner large" />{" "}
                <span>Searching the indexed books…</span>
              </div>
            ) : results.length === 0 ? (
              <div className="empty-state">
                <Archive size={25} />
                <h3>No passages found</h3>
                <p>Try a shorter phrase or remove the date restriction.</p>
              </div>
            ) : (
              <div className="result-list" aria-live="polite">
                {visibleHits.map((hit, index) => (
                  <article className="result" key={hit.id}>
                    <div className="result-index">
                      {String(index + 1).padStart(2, "0")}
                    </div>
                    <div className="result-content">
                      <div className="result-bookline">
                        <a href={readerHref(hit)} className="book-title">
                          {hit.title}
                        </a>
                        <span className="result-date">
                          {hit.publication_date ?? "Date unknown"}
                        </span>
                        <span className="result-bookid">
                          PG-19 · {hit.split}
                        </span>
                      </div>
                      <p className="passage">
                        {highlight(hit.passage, submitted, exact, Object.values(variants).flat())}
                      </p>
                      <div className="result-bottom">
                        <span>
                          <BookOpen size={13} /> Source text · characters{" "}
                          {hit.start.toLocaleString()}–
                          {hit.end.toLocaleString()}
                        </span>
                        <span className="score">
                          SCORE {hit.score.toFixed(3)}
                        </span>
                      </div>
                      {explain && (
                        <details className="ranking-details">
                          <summary>Ranking details</summary>
                          <dl>
                            <dt>Lexical rank</dt><dd>{hit.lexical_rank ?? "Unavailable"}</dd>
                            <dt>BM25 score</dt><dd>{hit.bm25_score?.toFixed(4) ?? "Unavailable"}</dd>
                            <dt>Semantic rank</dt><dd>{hit.semantic_rank ?? "Unavailable"}</dd>
                            <dt>Vector similarity</dt><dd>{hit.similarity?.toFixed(4) ?? "Unavailable"}</dd>
                            <dt>Fusion score</dt><dd>{hit.fusion_score?.toFixed(4) ?? "Unavailable"}</dd>
                            <dt>Reranker score</dt><dd>{hit.reranker_score?.toFixed(4) ?? "Unavailable"}</dd>
                            <dt>Matching terms</dt><dd>{hit.matched_terms?.join(", ") || "Unavailable"}</dd>
                            <dt>Applied filters</dt><dd>{filters ? JSON.stringify(filters) : "Unavailable"}</dd>
                          </dl>
                        </details>
                      )}
                      <div className="result-actions">
                        <button onClick={() => copy(hit)}>
                          {copied === hit.id ? (
                            <Check size={13} />
                          ) : (
                            <Copy size={13} />
                          )}{" "}
                          {copied === hit.id
                            ? "Citation copied"
                            : "Copy citation"}
                        </button>
                        <button onClick={() => toggleSave(hit.id)}>
                          {saved.includes(hit.id) ? (
                            <Check size={13} />
                          ) : (
                            <Bookmark size={13} />
                          )}{" "}
                          {saved.includes(hit.id) ? "Saved" : "Save passage"}
                        </button>
                        <a href={`/citations/${encodeURIComponent(hit.id)}`}>Citation details</a>
                        <a href={readerHref(hit)}>
                          Read in book <ExternalLink size={12} />
                        </a>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
            <div className="results-footer">
              <span>
                <span className="status-dot" />{" "}
                {corpus
                  ? `${corpus.passages.toLocaleString()} passages indexed`
                  : "Search index connected"}
              </span>
              <a href="#about">
                Corpus notes <ArrowRight size={12} />
              </a>
            </div>
          </div>
        </div>
      </section>

      <footer className="footer" id="about">
        <div className="footer-brand">
          <BookOpen size={15} /> FOLIO INDEX
        </div>
        <span>Research begins with the source.</span>
        <div>
          <a
            href="https://github.com/google-deepmind/pg19"
            target="_blank"
            rel="noreferrer"
          >
            About PG-19 <ExternalLink size={11} />
          </a>
          <span>·</span>
          <Link href="/api/health" prefetch={false}>System status</Link>
          <span>·</span>
          <a
            href="https://www.gutenberg.org/policy/terms_of_use"
            target="_blank"
            rel="noreferrer"
          >
            Dataset terms
          </a>
          <span>·</span>
          <span className="footer-note">
            Source: Google DeepMind PG-19 · Text rights vary by work
          </span>
        </div>
      </footer>
    </main>
  );
}

function highlight(text: string, query: string, exact: boolean, variants: string[] = []) {
  if (!query) return text;
  const terms = exact
    ? [query]
    : query
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .concat(variants)
        .sort((a, b) => b.length - a.length);
  const escaped = terms
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .filter(Boolean);
  if (!escaped.length) return text;
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "gi"));
  return parts.map((p, i) =>
    terms.some((t) => p.toLowerCase() === t.toLowerCase()) ? (
      <mark key={i}>{p}</mark>
    ) : (
      p
    ),
  );
}
