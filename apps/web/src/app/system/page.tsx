import { Suspense } from "react";
import { ArchiveNav } from "../../components/ArchiveNav";
import { SystemPage } from "../../features/research/Observatory";

export default function Page() {
  return (
    <>
      <ArchiveNav active="/system" />
      <Suspense
        fallback={
          <main className="app archive-page">Loading research workspace…</main>
        }
      >
        <SystemPage />
      </Suspense>
    </>
  );
}
