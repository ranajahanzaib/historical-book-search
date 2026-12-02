import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

export async function GET() {
  try {
    const root = path.resolve(process.cwd(), "../..");
    const corpus = JSON.parse(
      await readFile(
        path.join(root, "data/processed/corpus-status.json"),
        "utf8",
      ),
    ) as {
      profile: string;
      books: number;
      passages: number;
      generation: string;
    };
    return NextResponse.json({ status: "ok", app: "Folio Index", corpus });
  } catch {
    return NextResponse.json({
      status: "degraded",
      app: "Folio Index",
      corpus: {
        profile: "not yet imported",
        books: 0,
        passages: 0,
        generation: "unbuilt",
      },
    });
  }
}
