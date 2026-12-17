import { Suspense } from "react";
import { ArchiveNav } from "../../components/ArchiveNav";
import { SearchWorkspace } from "../../features/archive/SearchWorkspace";
export default function SearchPage() {
  return (
    <>
      <ArchiveNav active="/search" />
      <Suspense
        fallback={
          <main className="app archive-page">Loading search workspace…</main>
        }
      >
        <SearchWorkspace />
      </Suspense>
    </>
  );
}
