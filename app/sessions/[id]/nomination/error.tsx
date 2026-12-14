"use client";

import { useEffect } from "react";

export default function NominationError({ error, reset }: {
  error: Error & { digest?: string };
  reset(): void;
}) {
  useEffect(() => {
    console.error("Nomination page render failed", { stage: "render", digest: error.digest });
  }, [error]);
  return <div className="grid gap-3" role="alert">
    <p>Could not display nominations. If you just submitted, your votes may already be recorded. Reload to check before submitting again.</p>
    <button className="btn-secondary justify-self-start" onClick={reset}>Try loading again</button>
    {error.digest ? <p className="text-xs text-slate-500">Error reference: {error.digest}</p> : null}
  </div>;
}
