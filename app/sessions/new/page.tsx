import { PlaygroundSelect, ProgramSelect, SeasonSelect } from "@/components/FormControls";
import { saveSession } from "@/lib/actions/crud";
import { createSupabaseServerClient, getCurrentProgram } from "@/lib/supabase/server";
import { AppShell } from "../../(shell)";

export default async function NewSessionPage() {
  const supabase = await createSupabaseServerClient();
  const currentProgram = await getCurrentProgram();
  let seasonsQuery = supabase.from("seasons").select("*").order("name");
  if (currentProgram?.id) seasonsQuery = seasonsQuery.eq("program_id", currentProgram.id);
  const [{ data: seasons }, { data: playgrounds }, { data: programs }] = await Promise.all([
    seasonsQuery,
    supabase.from("playgrounds").select("*").order("name"),
    supabase.from("programs").select("*").eq("id", currentProgram?.id ?? "").eq("status", "active")
  ]);
  return (
    <AppShell>
      <form action={saveSession} className="panel grid max-w-xl gap-3 p-5">
        <h1 className="section-title">New session</h1>
        <ProgramSelect programs={programs ?? []} defaultValue={currentProgram?.id} emptyLabel="Use selected season program" />
        <SeasonSelect seasons={seasons ?? []} />
        <input className="input" name="name" placeholder="Session name" />
        <input className="input" name="session_date" type="date" required />
        <PlaygroundSelect playgrounds={playgrounds ?? []} />
        <input className="input" name="location" placeholder="New playground name or location" />
        <input className="input" name="start_time" type="time" />
        <input className="input" name="end_time" type="time" />
        <label className="grid gap-1 text-sm">Package session number (optional for chronological creation)<input className="input" name="package_session_number" type="number" min="1" /></label>
        <input className="input" name="price_per_session" placeholder="Legacy season price override" step="0.01" type="number" />
        <fieldset className="grid gap-3 rounded border border-line p-3">
          <legend className="px-1 text-sm font-semibold">Prices for this session (optional)</legend>
          <p className="text-sm text-slate-600">Leave either field blank to use its normal season rate. Enter 0 for a free session. Overrides change this session only and can change the season package total; other sessions are not rebalanced.</p>
          <label className="grid gap-1 text-sm">Member price override<input className="input" name="member_rate_override" type="number" min="0" max="99999999.99" step="0.01" placeholder="Use normal member rate" /></label>
          <label className="grid gap-1 text-sm">Drop-in price override<input className="input" name="drop_in_rate_override" type="number" min="0" max="99999999.99" step="0.01" placeholder="Use normal drop-in rate" /></label>
        </fieldset>
        <select className="input" name="status"><option value="scheduled">Scheduled</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select>
        <textarea className="input min-h-24" name="notes" placeholder="Notes" />
        <button className="btn-primary w-fit">Save</button>
      </form>
    </AppShell>
  );
}
