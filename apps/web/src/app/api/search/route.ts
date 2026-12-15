import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

const periods: Record<string, [number | null, number | null]> = {
  "Before 1700": [null, 1699],
  "1700–1799": [1700, 1799],
  "1800–1850": [1800, 1850],
  "1851–1918": [1851, 1918],
};

export async function GET(request: NextRequest) {
  const started = performance.now();
  const q = (request.nextUrl.searchParams.get("q") ?? "").trim();
  const exact = request.nextUrl.searchParams.get("exact") === "true";
  const period = request.nextUrl.searchParams.get("period") ?? "Any period";
  const splits = (request.nextUrl.searchParams.get("split") ?? "train,validation,test")
    .split(",").filter((s) => ["train", "validation", "test"].includes(s));
  if (!q || q.length > 300 || /[\u0000-\u001f]/.test(q))
    return NextResponse.json(
      { error: "A query between 1 and 300 characters is required." },
      { status: 400 },
    );
  if (!splits.length)
    return NextResponse.json({ error: "Select a valid corpus split." }, { status: 400 });
  try {
    const root = path.resolve(process.cwd(), "../..");
    const corpus = JSON.parse(await readFile(
      path.join(root, "data/processed/corpus-status.json"), "utf8",
    )) as { profile: string; source: string; books: number; passages: number; generation: string };
    const [from, to] = periods[period] ?? [null, null];
    const response = await fetch(
      `${process.env.FOLIO_SEARCH_URL ?? "http://127.0.0.1:3010"}/internal/search`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q, exact, splits, year_from: from, year_to: to }),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      },
    );
    const search = (await response.json()) as {
      results: Array<Record<string, unknown>>; total: number; generation: string; error?: string;
    };
    if (!response.ok)
      return NextResponse.json({ error: search.error ?? "Search failed." }, { status: response.status });
    if (search.generation !== corpus.generation)
      return NextResponse.json({ error: "The search index belongs to a different corpus generation." }, { status: 503 });
    return NextResponse.json(
      { corpus, results: search.results, total: search.total, elapsed_ms: Math.round(performance.now() - started) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "Search is unavailable. Prepare the corpus and start the search service." },
      { status: 503 },
    );
  }
}
