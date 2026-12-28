import { seasonRateLabel } from "@/lib/season-pricing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { money } from "@/lib/utils";

export async function SeasonChargeBreakdown({seasonId}: {seasonId:string}) {
  const db=await createSupabaseServerClient();
  const {data,error}=await db.from("season_charge_breakdown").select("*").eq("season_id",seasonId);
  if(error) throw new Error(error.message);
  return <section className="panel grid gap-3 p-4">
    <h2 className="section-title">Session charges by rate</h2>
    <p className="text-sm text-slate-600">Season totals across all dates, including posted upcoming fees. These charges may use existing player credit; they are separate from cash collected.</p>
    <div className="flex flex-wrap gap-6">{(data??[]).map((row:any)=><div key={row.rate_kind}><p className="text-sm capitalize">{seasonRateLabel(row.rate_kind)}</p><p className="text-xl font-semibold">{money(row.net_charges)}</p><p className="text-xs text-slate-500">{row.charged_sessions} player sessions · {money(row.waived_amount)} waived</p></div>)}</div>
    <a className="text-sm underline" href={`/seasons/${seasonId}/charges/export`}>Export session charges CSV</a>
  </section>;
}
