import { Suspense } from "react";
import { ArchiveNav } from "../../components/ArchiveNav";
import { DirectoryPage } from "../../features/research/Directory";

export default function Page() {
  return (
    <>
      <ArchiveNav active="/subjects" />
      <Suspense
        fallback={
          <main className="app archive-page">Loading research workspace…</main>
        }
      >
        <DirectoryPage kind="subjects" />
      </Suspense>
    </>
  );
}
