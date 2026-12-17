import { Suspense } from "react";
import { ArchiveNav } from "../../components/ArchiveNav";
import { SimilarPage } from "../../features/research/Similar";

export default function Page() {
  return (
    <>
      <ArchiveNav active="/similar" />
      <Suspense
        fallback={
          <main className="app archive-page">Loading research workspace…</main>
        }
      >
        <SimilarPage />
      </Suspense>
    </>
  );
}
