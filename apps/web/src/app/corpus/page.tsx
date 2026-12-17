import { Suspense } from "react";
import { ArchiveNav } from "../../components/ArchiveNav";
import { CorpusPage } from "../../features/research/Observatory";

export default function Page() {
  return (
    <>
      <ArchiveNav active="/corpus" />
      <Suspense
        fallback={
          <main className="app archive-page">Loading research workspace…</main>
        }
      >
        <CorpusPage />
      </Suspense>
    </>
  );
}
