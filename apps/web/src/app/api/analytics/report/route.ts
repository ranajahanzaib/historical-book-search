import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const format = request.nextUrl.searchParams.get("format") ?? "md";
  const document = request.nextUrl.searchParams.get("document") ?? "report";
  if (format !== "md" && format !== "json")
    return NextResponse.json({ error: "Choose md or json." }, { status: 400 });
  if ((document !== "report" && document !== "limitations") || (document === "limitations" && format !== "md"))
    return NextResponse.json({ error: "Choose report or Markdown limitations." }, { status: 400 });

  try {
    const root = path.resolve(process.cwd(), "../..");
    const status = JSON.parse(
      await readFile(path.join(root, "data/processed/corpus-status.json"), "utf8"),
    ) as { generation?: string };
    if (!status.generation || !/^[0-9a-f]{16}$/.test(status.generation))
      return NextResponse.json({ error: "Corpus generation is unavailable." }, { status: 503 });
    const report = await readFile(
      path.join(root, "data/analytics", status.generation, `${document}.${format}`),
    );
    return new NextResponse(report, {
      headers: {
        "Content-Type": format === "json" ? "application/json; charset=utf-8" : "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="corpus-${document}-${status.generation}.${format}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
    return NextResponse.json(
      { error: missing ? "Generate the analytics report for this corpus first." : "The report is unavailable." },
      { status: missing ? 404 : 503 },
    );
  }
}
