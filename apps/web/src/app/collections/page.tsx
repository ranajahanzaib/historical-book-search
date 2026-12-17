import { Suspense } from "react";
import { ArchiveNav } from "../../components/ArchiveNav";
import { CollectionsPage } from "../../features/research/CollectionsPage";

export default function Page() {
  return (
    <>
      <ArchiveNav active="/collections" />
      <Suspense
        fallback={
          <main className="app archive-page">Loading research workspace…</main>
        }
      >
        <CollectionsPage />
      </Suspense>
    </>
  );
}
