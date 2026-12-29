import { SessionRateSummary } from "@/components/SessionRateSummary";
import { saveSeasonSignup, cancelSeasonSignup, configureSeasonPackage } from "@/lib/actions/season-signups";
import { packageSessionAmount, seasonRateLabel } from "@/lib/season-pricing";
import { DataTable } from "@/components/DataTable";
import { StatusBadge } from "@/components/StatusBadge";
import { money } from "@/lib/utils";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AppShell } from "../../(shell)";

export default async function SeasonDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const [{ data: season }, { data: sessions }, { data: payments }, { data: stats }] = await Promise.all([
    supabase.from("seasons").select("*").eq("id", id).single(),
    supabase.from("sessions").select("*,playgrounds(name)").eq("season_id", id).order("session_date"),
    supabase.from("player_season_payment_summary").select("*").eq("season_id", id),
    supabase.from("player_season_stats_summary").select("*").eq("season_id", id)
  ]);
  const results = await Promise.all([
    supabase.from("season_signups").select("*,players(display_name)").eq("season_id",id).order("created_at"),
    supabase.from("season_signup_review_candidates").select("*").eq("season_id",id),
    supabase.from("players").select("id,display_name").eq("organization_id",season?.organization_id).order("display_name"),
    supabase.from("season_charge_breakdown").select("*").eq("season_id",id),
    supabase.rpc("can_manage_program_finance", {p_program_id:season?.program_id})
  ]);
  for (const result of results) if (result.error) throw new Error(result.error.message);
  const [{data:signups},{data:candidates},{data:players},{data:breakdown},{data:canManage}] = results;
  const today = new Intl.DateTimeFormat("en-CA", {timeZone:"America/Toronto",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const defaultCancellationDate = season?.end_date
    ? new Date(Date.parse(`${season.end_date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    : today;
  return (
    <AppShell>
      <div className="grid gap-6">
        <section className="panel p-5">
          <h1 className="page-title">{season?.name ?? "Season"}</h1>
          <div className="mt-3 flex flex-wrap gap-3 text-sm text-slate-600">
            {season?.status ? <StatusBadge status={season.status} /> : null}
            <span>{season?.start_date ?? "-"} to {season?.end_date ?? "-"}</span>
            <span>{season?.pricing_mode === "package" ? `${money(season.member_package_amount)} member package / ${season.total_planned_sessions} sessions · ${money(season.drop_in_rate)} drop-in` : `${money(season?.price_per_session)} per session`}</span>
          </div>
        </section>
        <section className="panel grid gap-3 p-5">
          <h2 className="section-title">Season signups</h2>
          <p className="text-sm text-slate-600">Membership is independent of payments and carried credit. Historical signups remain available after cancellation.</p>
          <p className="text-sm text-slate-600">The Manage date defaults to the day after the season ends, keeping the final session eligible. It is only saved when you click Cancel signup. Cancellation excludes that date and all later dates.</p>
          <DataTable rows={signups ?? []} columns={[
            {header:"Player",cell:(row:any)=>row.players?.display_name ?? row.player_id},
            {header:"Member from",cell:(row)=>row.effective_from},
            {header:"Cancelled from",cell:(row)=>row.cancelled_on ?? "—"},
            {header:"Source",cell:(row)=>row.source === "confirmed_import" ? "Confirmed roster" : "Manual"},
            {header:"Manage",cell:(row)=>canManage && !row.cancelled_on ? <form action={cancelSeasonSignup} className="flex flex-wrap gap-2"><input type="hidden" name="season_id" value={id}/><input type="hidden" name="signup_id" value={row.id}/><input aria-label="Cancellation effective date" className="input" name="cancelled_on" type="date" defaultValue={defaultCancellationDate} required/><button className="btn-secondary">Cancel signup</button></form> : "—"}
          ]}/>
          {canManage && <form action={saveSeasonSignup} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="season_id" value={id}/>
            <label className="grid gap-1 text-sm">Player<select className="input" name="player_id" required><option value="">Select player</option>{(players??[]).map((p:any)=><option key={p.id} value={p.id}>{p.display_name}</option>)}</select></label>
            <label className="grid gap-1 text-sm">Member from<input className="input" name="effective_from" type="date" defaultValue={season?.start_date ?? today} required/></label>
            <button className="btn-primary">Save signup</button>
          </form>}
          <h3 className="font-semibold">Payment-only candidates for review</h3>
          <p className="text-sm text-slate-600">These players have season-level payments but no signup record. Add a signup only after confirming membership.</p>
          <DataTable rows={candidates??[]} columns={[
            {header:"Player",cell:(row)=>(players??[]).find((p:any)=>p.id===row.player_id)?.display_name ?? row.player_id},
            {header:"Paid",cell:(row)=>money(row.paid_amount)}
          ]}/>
        </section>
        {canManage && <section className="panel grid gap-3 p-5">
          <h2 className="section-title">Member package and drop-in pricing</h2>
          <p className="text-sm text-slate-600">The member package is divided into numbered session charges in cents. Pricing locks after the first charge is posted. Signup alone does not deduct the package amount.</p>
          <form action={configureSeasonPackage} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="season_id" value={id}/>
            <label className="grid gap-1 text-sm">Member package total<input className="input" name="member_package_amount" type="number" min="0" step="0.01" defaultValue={season?.member_package_amount ?? ""} required/></label>
            <label className="grid gap-1 text-sm">Package sessions<input className="input" name="total_planned_sessions" type="number" min="1" defaultValue={season?.total_planned_sessions ?? ""} required/></label>
            <label className="grid gap-1 text-sm">Drop-in per session<input className="input" name="drop_in_rate" type="number" min="0" step="0.01" defaultValue={season?.drop_in_rate ?? ""} required/></label>
            <button className="btn-primary">Configure package pricing</button>
          </form>
          {season?.pricing_mode === "package" && <p className="text-sm">Default member allocation before session overrides: {Array.from({length:season.total_planned_sessions},(_,i)=>money(packageSessionAmount(Number(season.member_package_amount),season.total_planned_sessions,i+1))).join(" + ")} = {money(season.member_package_amount)}</p>}
        </section>}
        <section className="grid gap-3">
          <h2 className="section-title">Session charges by rate</h2>
          <a className="text-sm underline" href={`/seasons/${id}/charges/export`}>Export session charges CSV</a>
          <DataTable rows={breakdown??[]} columns={[
            {header:"Rate",cell:(row)=>seasonRateLabel(row.rate_kind)}, {header:"Player sessions",cell:(row)=>row.charged_sessions},
            {header:"Gross",cell:(row)=>money(row.gross_charges)}, {header:"Waived",cell:(row)=>money(row.waived_amount)},
            {header:"Net charges",cell:(row)=>money(row.net_charges)}
          ]}/>
        </section>
        <section className="grid gap-3">
          <h2 className="section-title">Sessions</h2>
          <DataTable rows={sessions ?? []} columns={[
            { header: "Date", cell: (row) => row.session_date },
            { header: "Playground", cell: (row: any) => row.playgrounds?.name ?? row.location ?? "-" },
            { header: "Price", cell: (row:any) => <SessionRateSummary session={{...row,seasons:season}}/> },
            { header: "Status", cell: (row) => <StatusBadge status={row.status} /> }
          ]} />
        </section>
        <section className="grid gap-3">
          <h2 className="section-title">Payment summary</h2>
          <DataTable rows={payments ?? []} columns={[
            { header: "Player", cell: (row) => row.player_name ?? "-" },
            { header: "Paid sessions", cell: (row) => row.total_paid_sessions ?? 0 },
            { header: "Played", cell: (row) => row.total_played_sessions ?? 0 },
            { header: "Remaining", cell: (row) => row.remaining_sessions ?? 0 },
            { header: "Credit", cell: (row) => money(row.credit_amount) }
          ]} />
        </section>
        <section className="grid gap-3">
          <h2 className="section-title">Stats summary</h2>
          <DataTable rows={stats ?? []} columns={[
            { header: "Player", cell: (row) => row.player_name ?? "-" },
            { header: "Goals", cell: (row) => row.goals ?? 0 },
            { header: "Assists", cell: (row) => row.assists ?? 0 },
            { header: "Appearances", cell: (row) => row.appearances ?? 0 }
          ]} />
        </section>
      </div>
    </AppShell>
  );
}
