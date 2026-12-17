import { Suspense } from "react";
import { ArchiveNav } from "../../components/ArchiveNav";
import { InformationPage } from "../../features/research/Observatory";

export default function Page() {
  return (
    <>
      <ArchiveNav active="/methodology" />
      <Suspense
        fallback={
          <main className="app archive-page">Loading research workspace…</main>
        }
      >
        <InformationPage />
      </Suspense>
    </>
  );
}
