import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

type Corpus = {
  book_records?: Array<{
    book_id: string;
    title: string;
    publication_date: number | null;
    split: string;
  }>;
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!/^\d{1,8}$/.test(id))
    return NextResponse.json(
      { error: "Unknown book identifier." },
      { status: 400 },
    );
  try {
    const base = process.cwd();
    const corpus = JSON.parse(
      await readFile(
        path.resolve(base, "../../data/processed/corpus.json"),
        "utf8",
      ),
    ) as Corpus;
    const book = corpus.book_records?.find((record) => record.book_id === id);
    if (!book)
      return NextResponse.json(
        { error: "Book is not in the active corpus." },
        { status: 404 },
      );
    const source = await readFile(
      path.resolve(base, `../../data/raw/pg19/${book.split}/${id}.txt`),
      "utf8",
    );
    const chars = Array.from(source);
    const requested = Number(request.nextUrl.searchParams.get("offset") ?? 0);
    const offset = Number.isFinite(requested)
      ? Math.min(Math.max(0, Math.trunc(requested)), chars.length)
      : 0;
    const requestedEnd = Number(
      request.nextUrl.searchParams.get("end") ?? offset,
    );
    const focusEnd = Number.isFinite(requestedEnd)
      ? Math.min(Math.max(offset, Math.trunc(requestedEnd)), chars.length)
      : offset;
    const radius = 1800;
    // A cited passage starts at the top when it is near the beginning of a
    // book; later citations keep the surrounding text for reading context.
    const start = offset < radius ? offset : Math.max(0, offset - radius);
    const end = Math.min(
      chars.length,
      Math.max(offset + radius, focusEnd + radius),
    );
    return NextResponse.json(
      {
        book,
        text: chars.slice(start, end).join(""),
        offset,
        start,
        end,
        focus_start: offset - start,
        focus_end: focusEnd - start,
        source_length: chars.length,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "The source text could not be loaded." },
      { status: 404 },
    );
  }
}
