import { NextRequest, NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

export async function GET(request: NextRequest) {
  const started = performance.now();
  const q = (request.nextUrl.searchParams.get("q") ?? "").trim();
  const exact = request.nextUrl.searchParams.get("exact") === "true";
  const period = request.nextUrl.searchParams.get("period") ?? "Any period";
  const split =
    request.nextUrl.searchParams.get("split") ?? "train,validation,test";
  if (!q || q.length > 300 || /[\u0000-\u001f]/.test(q))
    return NextResponse.json(
      { error: "A query between 1 and 300 characters is required." },
      { status: 400 },
    );
  try {
    const root = path.resolve(process.cwd(), "../..");
    const corpus = JSON.parse(
      await readFile(
        path.join(root, "data/processed/corpus-status.json"),
        "utf8",
      ),
    ) as {
      profile: string;
      source: string;
      books: number;
      passages: number;
      generation: string;
    };
    const database = path.join(root, "data/indexes/pg19-search.sqlite");
    const { stdout } = await execute(
      "python3",
      [
        path.join(root, "scripts/search_index.py"),
        q,
        String(exact),
        period,
        split,
        database,
      ],
      { timeout: 8000, maxBuffer: 8 * 1024 * 1024 },
    );
    const search = JSON.parse(stdout) as {
      results: Array<Record<string, unknown>>;
      total: number;
    };
    return NextResponse.json(
      {
        corpus,
        results: search.results,
        total: search.total,
        elapsed_ms: Math.round(performance.now() - started),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    const missingCorpus =
      message.includes("ENOENT") || message.includes("no such table");
    return NextResponse.json(
      {
        error: missingCorpus
          ? "The local PG-19 corpus has not been imported yet. Run the development corpus command and try again."
          : "Search is temporarily unavailable. Check the local search index and retry.",
      },
      { status: missingCorpus ? 503 : 500 },
    );
  }
}
