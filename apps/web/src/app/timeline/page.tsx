import { Suspense } from "react";
import { ArchiveNav } from "../../components/ArchiveNav";
import { TimelinePage } from "../../features/research/Timeline";

export default function Page() {
  return (
    <>
      <ArchiveNav active="/timeline" />
      <Suspense
        fallback={
          <main className="app archive-page">Loading research workspace…</main>
        }
      >
        <TimelinePage />
      </Suspense>
    </>
  );
}
