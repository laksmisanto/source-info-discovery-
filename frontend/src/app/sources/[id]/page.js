import { Suspense } from "react";
import SourceDetailsClient from "./source-details-client";

async function SourceDetailsRoute({ params }) {
  const { id } = await params;

  return <SourceDetailsClient sourceId={id} />;
}

export default function SourceDetailsPage({ params }) {
  return (
    <Suspense
      fallback={
        <main className="p-8 text-slate-400">
          Loading source details...
        </main>
      }
    >
      <SourceDetailsRoute params={params} />
    </Suspense>
  );
}
