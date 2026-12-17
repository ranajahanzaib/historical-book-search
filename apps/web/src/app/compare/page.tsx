import { Suspense } from "react";
import { ArchiveNav } from "../../components/ArchiveNav";
import { ComparePage } from "../../features/research/Compare";

export default function Page() {
  return (
    <>
      <ArchiveNav active="/compare" />
      <Suspense
        fallback={
          <main className="app archive-page">Loading research workspace…</main>
        }
      >
        <ComparePage />
      </Suspense>
    </>
  );
}
