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
  const snapshot = request.nextUrl.searchParams.get("snapshot");
  if (!/^\d{1,8}$/.test(id) || (snapshot !== null && !/^[0-9a-f]{64}$/.test(snapshot)))
    return NextResponse.json({ error: "Invalid book or snapshot identifier." }, { status: 400 });
  const args = [path.resolve(process.cwd(), "../../scripts/query_metadata.py"), id];
  if (snapshot) args.push(`--snapshot=${snapshot}`);
  try {
    const { stdout } = await execute("python3", args, { timeout: 5000, maxBuffer: 2 * 1024 * 1024 });
    const result = JSON.parse(stdout) as { status?: number };
    return NextResponse.json(result, {
      status: result.status ?? 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "The metadata store is unavailable." }, { status: 503 });
  }
}
