import { AppShell } from "../../../(shell)";
import { SessionNominations } from "@/components/SessionNominations";
import type { PerformanceData } from "@/packages/contracts/src/performance";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function SessionNominationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await createSupabaseServerClient();
  let data: PerformanceData | null = null;
  let loadError = false;
  try {
    const result = await db.rpc("session_performance", { p_session_id: id });
    data = result.data;
    loadError = Boolean(result.error) || !data || !data.session
      || !Array.isArray(data.teams) || !Array.isArray(data.matches) || !Array.isArray(data.awards);
    if (loadError) console.error("Nomination page load failed", { sessionId: id, stage: "load", code: result.error?.code });
  } catch {
    loadError = true;
    console.error("Nomination page load failed", { sessionId: id, stage: "load" });
  }
  return <AppShell><div className="grid gap-5">
    <header><h1 className="page-title">Nomination</h1><p className="text-sm text-slate-500">{data?.session?.name}</p></header>
    {loadError ? <p role="alert" className="text-red-700">Could not load nominations. If you just submitted, your votes may already be recorded. Reload to check.</p> : <SessionNominations data={data as PerformanceData} />}
  </div></AppShell>;
}
