import { NextRequest, NextResponse } from "next/server";

const allowed = new Set([
  "health", "corpus", "search", "books", "passages", "citations", "metadata",
  "authors", "subjects", "evaluation", "system", "analytics", "research", "openapi.json",
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  if (!path.length || !allowed.has(path[0]))
    return NextResponse.json({ error: "Unknown endpoint." }, { status: 404 });
  const suffix = path.map(encodeURIComponent).join("/");
  try {
    const upstream = await fetch(
      (process.env.FOLIO_API_URL ?? "http://127.0.0.1:3020") + "/api/v1/" + suffix + request.nextUrl.search,
      {
        cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(12000)]),
        headers: { "Accept-Encoding": "identity" },
      },
    );
    const headers = new Headers();
    for (const name of ["Content-Type", "Content-Disposition", "Cache-Control", "Retry-After"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch {
    return NextResponse.json({ error: "The backend service is unavailable." }, { status: 503 });
  }
}
