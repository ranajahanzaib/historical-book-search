import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextRequest, NextResponse } from "next/server";

const execute = promisify(execFile);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!/^(train|validation|test)-\d{1,8}-\d{5,}$/.test(id) || id.length > 80)
    return NextResponse.json({ error: "Invalid passage identifier." }, { status: 400 });
  const query = request.nextUrl.searchParams;
  const args = [
    path.resolve(process.cwd(), "../../scripts/citations.py"),
    id,
    "--origin=" + (process.env.FOLIO_PUBLIC_ORIGIN || request.nextUrl.origin),
  ];
  for (const key of ["generation", "source", "ref"]) {
    if (query.has(key)) args.push(`--${key}=${query.get(key)}`);
  }
  try {
    const { stdout } = await execute("python3", args, {
      timeout: 10000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const result = JSON.parse(stdout) as { error?: string; status?: number };
    return NextResponse.json(result, {
      status: result.status ?? 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Citation resolution is unavailable." }, { status: 503 });
  }
}
