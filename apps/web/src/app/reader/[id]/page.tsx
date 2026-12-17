import Reader from "../../../features/reader/Reader";
import { Suspense } from "react";

export default function ReaderPage() {
  return (
    <Suspense
      fallback={
        <main className="app reader-loading">Loading source text…</main>
      }
    >
      <Reader />
    </Suspense>
  );
}
