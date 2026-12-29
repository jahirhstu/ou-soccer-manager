"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { confirmWhatsAppImport, parseWhatsAppAction } from "@/lib/actions/import";
import type { ParsedWhatsAppImport, Player, PlayerAlias, Playground, Season, Session } from "@/lib/types";
import { importedSessionName, importPlaygroundCandidates } from "@/lib/import-session-details";
import { isManualSignupRoster, previewManualSignup } from "@/lib/manual-signup";
import { previewSignupAllocation, type SignupAllocationContext } from "@/lib/signup-allocation";
import { resolvePlayerRate, seasonRateLabel, type RateSignup } from "@/lib/season-pricing";
import { money } from "@/lib/utils";
import { PlayerSelect } from "./FormControls";
import { importIdentityCandidates } from "@/packages/contracts/src/import-identity";

type RateOverrides = Partial<Pick<Session,"member_rate_override"|"drop_in_rate_override"|"price_per_session">>;
type SessionWithPlayground = Session & { playgrounds?: { name?: string | null } | null };
type PlayerReportRow = {
  player_id: string;
  season_id: string;
  balance_amount: number | string | null;
};
type LedgerEntryRow = {
  player_id: string;
  season_id: string;
  session_id: string | null;
  type: string;
  amount: number | string | null;
  sessions_count: number | string | null;
};
type SessionChargeRow = {
  player_id: string;
  session_id: string;
  amount: number | string | null;
  original_amount?: number | string | null;
  waiver_amount?: number | string | null;
  rate_kind?: string;
};
type SessionAttendanceRow = {
  player_id: string;
  session_id: string;
  status: string;
};

export function ImportReviewTable({
  initialImport,
  aliases,
  ledgerEntries,
  playerReports,
  players,
  playgrounds,
  seasons,
  sessionAttendance,
  sessionCharges,
  sessions,
  seasonSignups = []
}: {
  seasonSignups?: (RateSignup & {season_id:string})[];
  initialImport?: {runId:string;rawText:string;parsed?:ParsedWhatsAppImport;allocation?:SignupAllocationContext;seasonId:string;sessionId:string;selections:Record<string,string>;status:string;error?:string};
  aliases: PlayerAlias[];
  ledgerEntries: LedgerEntryRow[];
  playerReports: PlayerReportRow[];
  players: Player[];
  playgrounds: Playground[];
  seasons: Season[];
  sessionAttendance: SessionAttendanceRow[];
  sessionCharges: SessionChargeRow[];
  sessions: SessionWithPlayground[];
}) {
  const [state, action, pending] = useActionState(parseWhatsAppAction, (initialImport?.parsed ? {parsed:initialImport.parsed,allocation:initialImport.allocation} : null) as { parsed?: ParsedWhatsAppImport; allocation?: SignupAllocationContext; error?: string } | null);
  const [confirmState, confirmAction, confirmPending] = useActionState(
    confirmWhatsAppImport,
    null as { success?: boolean; message?: string; warning?: string; error?: string } | null
  );
  const [rawText, setRawText] = useState(initialImport?.rawText ?? "");
  const [matchSelections, setMatchSelections] = useState<Record<string, string>>(initialImport?.selections ?? {});
  let allocationContext = state?.allocation;
  let allocationPreview = state?.parsed && allocationContext
    ? previewSignupAllocation(state.parsed, allocationContext, matchSelections)
    : undefined;
  let parsed = allocationPreview?.parsed ?? state?.parsed;
  let matchPlayers = allocationContext ? allocationContext.names.map(name => ({name})) : parsed?.players ?? [];
  const playersByName = new Map(players.map((player) => [normalizeName(player.display_name), player.id]));
  const playersById = new Map(players.map((player) => [player.id, player]));
  const aliasesByName = new Map(aliases.map((alias) => [alias.normalized_alias, alias]));
  const parsedSeasonName = parsed?.season?.name ?? guessSeasonName(parsed);
  const parsedSessionName = defaultImportedSessionName(parsed);
  const parsedSessionDate = parsed?.session?.date;
  const matchedSeasonByName = parsedSeasonName ? seasons.find((season) => normalizeName(season.name) === normalizeName(parsedSeasonName)) : undefined;
  const signupSeason = !initialImport && parsed && isManualSignupRoster(parsed) && parsedSessionDate
    ? matchedSeasonByName ?? seasons.filter(season => dateInSeason(parsedSessionDate,season))
      .sort((a,b) => Number(b.status === "active") - Number(a.status === "active") || Number(a.status === "archived") - Number(b.status === "archived"))[0]
    : undefined;
  const matchedSession = parsed ? findMatchingSession(parsed, signupSeason ? sessions.filter(session => session.season_id === signupSeason.id) : sessions) : undefined;
  const matchedSeason =
    matchedSeasonByName
      ? matchedSeasonByName
      : matchedSession
      ? seasons.find((season) => season.id === matchedSession.season_id)
      : signupSeason ?? (parsedSessionDate
        ? seasons.find((season) => dateInSeason(parsedSessionDate, season))
        : undefined);
  const shouldOfferSeasonCreate = Boolean(
    parsed && !matchedSeason && (parsed.players.length || parsed.payments.length || parsedSeasonName || parsed.season?.startDate || parsed.session?.pricePerSession)
  );
  const shouldOfferSessionCreate = Boolean(
    parsed &&
      !matchedSession &&
      parsed.importType === "session_update" &&
      (parsed.attendance.length || parsed.payments.length || parsed.goals.length || parsed.dropouts.length || parsed.teams.length || parsed.session)
  );
  const fixWarnings = parsed
    ? buildFixWarnings({
        parsed,
        matchedSeason,
        matchedSession,
        shouldOfferSeasonCreate,
        shouldOfferSessionCreate,
        parsedSeasonName
      })
    : [];
  const defaultSeasonId = initialImport?.seasonId ?? matchedSeason?.id ?? (shouldOfferSeasonCreate ? "__create__" : "");
  const defaultSessionId = initialImport?.sessionId ?? matchedSession?.id ?? (shouldOfferSessionCreate && parsed?.importType === "session_update" ? "__create__" : "");
  const [selectedSeasonId, setSelectedSeasonId] = useState(defaultSeasonId);
  const [selectedSessionId, setSelectedSessionId] = useState(defaultSessionId);
  const selectedSeason = seasons.find((season) => season.id === selectedSeasonId);
  const selectedSession = sessions.find((session) => session.id === selectedSessionId);
  const [slotEdit, setSlotEdit] = useState<{key:string;value:string} | null>(null);
  const slotKey = `${selectedSeasonId}:${selectedSessionId}`;
  const [rateEdit,setRateEdit]=useState<{key:string;member:string;dropIn:string}|null>(null);
  const memberInput=rateEdit?.key===slotKey ? rateEdit.member : String(selectedSession?.member_rate_override??"");
  const dropInInput=rateEdit?.key===slotKey ? rateEdit.dropIn : String(selectedSession?.drop_in_rate_override??"");
  const [legacyPriceEdit,setLegacyPriceEdit]=useState<{key:string;value:string}|null>(null);
  const legacyPriceInput=legacyPriceEdit?.key===slotKey ? legacyPriceEdit.value : String(selectedSession ? selectedSession.price_per_session??"" : parsed?.session?.pricePerSession??"");
  const rateOverrides:RateOverrides={price_per_session:legacyPriceInput===""?null:Number(legacyPriceInput),member_rate_override:memberInput===""?null:Number(memberInput),drop_in_rate_override:dropInInput===""?null:Number(dropInInput)};
  const ratesLocked=Boolean(selectedSession && sessionCharges.some(c=>c.session_id===selectedSession.id));

  const [dateEdit,setDateEdit] = useState<{key:string;value:string} | null>(null);
  const pricingDate = dateEdit?.key === slotKey ? dateEdit.value : selectedSession?.session_date ?? parsed?.session?.date ?? "";
  const packageSlot = slotEdit?.key === slotKey ? Number(slotEdit.value) : selectedSession?.package_session_number ?? Math.max(0,...sessions.filter(s=>s.season_id===selectedSeasonId).map(s=>s.package_session_number??0))+1;

  const manualRoster = Boolean(!initialImport && state?.parsed && isManualSignupRoster(state.parsed));
  const [capacityEdit,setCapacityEdit] = useState<{key:string;value:string} | null>(null);
  const capacityKey = `${slotKey}:${state?.parsed?.rawText ?? ""}`;
  const capacityInput = capacityEdit?.key === capacityKey ? capacityEdit.value : String(state?.parsed?.session?.capacity ?? "");
  let manualAllocationError: string | undefined;
  if (manualRoster && state?.parsed) {
    try {
      const manualPreview = previewManualSignup(state.parsed, {
        players, aliases, signups: seasonSignups, seasonId: selectedSeasonId, date: pricingDate
      }, matchSelections, capacityInput);
      if (manualPreview) {
        allocationContext = manualPreview.context;
        allocationPreview = manualPreview;
        parsed = manualPreview.parsed;
        matchPlayers = manualPreview.context.names.map(name => ({name}));
        if (!manualPreview.draft.rows.some(row => row.status === "confirmed")) manualAllocationError = "The signup has no confirmed players.";
      }
    } catch (error) {
      manualAllocationError = error instanceof Error ? error.message : "Review signup capacity and identities.";
    }
  }

  const [locationEdit, setLocationEdit] = useState<{key:string; text:string; id:string} | null>(null);
  const locationKey = `${selectedSessionId}:${state?.parsed?.rawText ?? ""}`;
  const editingLocation = locationEdit?.key === locationKey ? locationEdit : null;
  const originalLocation = selectedSession?.playgrounds?.name ?? selectedSession?.location ?? parsed?.session?.location ?? "";
  const locationText = editingLocation?.text ?? originalLocation;
  const playgroundCandidates = importPlaygroundCandidates(locationText, playgrounds, parsed?.rawText);
  const existingPlayground = !editingLocation && selectedSession?.playground_id ? playgrounds.find(p=>p.id===selectedSession.playground_id) : undefined;
  const selectedGround = editingLocation?.id ? playgrounds.find(p=>p.id===editingLocation.id) : existingPlayground ?? (playgroundCandidates.length===1 ? playgroundCandidates[0] : undefined);
  const selectedPlayground = selectedGround?.name ?? locationText;
  const ambiguousPlayground = !selectedGround && playgroundCandidates.length > 1;

  useEffect(() => {
    if (state?.parsed) {
      toast.success(`Message parsed successfully via ${parserMethodLabel(state.parsed)}.`);
    }
    if (state?.error) {
      toast.error(state.error);
    }
  }, [state?.parsed, state?.error]);

  useEffect(() => {
    if (confirmState?.success) {
      toast.success(confirmState.message ?? "Import confirmed successfully.");
      if (confirmState.warning) toast.warning(confirmState.warning);
    }
    if (confirmState?.error) {
      toast.error(confirmState.error);
    }
  }, [confirmState]);

  useEffect(() => {
    setSelectedSeasonId(defaultSeasonId);
    setSelectedSessionId(defaultSessionId);
    if (parsed) {
      setMatchSelections((current) => Object.fromEntries(
        matchPlayers.map((player) => [
          player.name,
          (allocationContext ? current[player.name] ?? initialImport?.selections[player.name] : state?.parsed?.players.find(row=>row.name===player.name)?.matchedPlayerId) ?? getDefaultMatchValue(player.name, players, playersByName, aliasesByName)
        ])
      ));
    }
  }, [defaultSeasonId, defaultSessionId, parsed?.rawText]);

  return (
    <div className="grid gap-5">
      {initialImport?.error && <p className="panel p-4 text-sm text-amber-800">{initialImport.error}. Correct the message below and parse again.</p>}
      {initialImport && <p className="panel p-4 text-sm">Signup run: {initialImport.status === 'imported' ? 'Already imported — preview only.' : 'Review the shared season-priority allocation, resolve names, and confirm to save attendance and charges.'}{!initialImport.rawText ? ' No extracted message is available yet.' : ''}</p>}
      <form action={action} className="grid gap-3">
        {initialImport && <input type="hidden" name="signupRunId" value={initialImport.runId}/>}
        {initialImport && Object.entries({...initialImport.selections,...matchSelections}).map(([name,value])=><input key={name} type="hidden" name={`match_${name}`} value={value}/>)}
        <textarea
          className="input min-h-56 p-3 leading-6"
          name="rawText"
          onChange={(event) => setRawText(event.target.value)}
          placeholder="Paste WhatsApp chat text here"
          required
          value={rawText}
        />
        <button className="btn-secondary w-fit" disabled={pending}>
          {pending ? "Parsing..." : "Parse draft"}
        </button>
      </form>

      {state?.error ? <p className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{state.error}</p> : null}
      {confirmState?.error ? <p className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{confirmState.error}</p> : null}
      {confirmState?.success ? <p className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{confirmState.message}</p> : null}
      {confirmState?.warning ? <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{confirmState.warning}</p> : null}

      {parsed ? (
        <form action={confirmAction} className="grid gap-4">
          {initialImport && <input type="hidden" name="signupRunId" value={initialImport.runId}/>}
          {initialImport && Object.entries({...initialImport.selections,...matchSelections}).filter(([name,value])=>value==='__ignore__'&&!matchPlayers.some(player=>player.name===name)).map(([name,value])=><input key={name} type="hidden" name={`match_${name}`} value={value}/>)}
          <input name="rawText" type="hidden" value={parsed.rawText} />
          <input name="parsedJson" type="hidden" value={JSON.stringify(manualRoster ? state?.parsed : parsed)} />
          <details className="panel overflow-hidden">
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink">LLM/parser JSON</summary>
            <pre className="max-h-96 overflow-auto border-t border-line bg-slate-950 p-4 text-xs leading-5 text-emerald-100">
              {JSON.stringify(parsed, null, 2)}
            </pre>
          </details>
          <ParserSummary parsed={parsed} />
          <details className="panel overflow-hidden" open>
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink">Import target</summary>
            <div className="grid gap-3 border-t border-line p-4">
              <div>
                <h2 className="text-sm font-semibold">Detected import type</h2>
                <p className="mt-1 text-sm capitalize text-slate-600">{parsed.importType.replace("_", " ")}</p>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Target season
                  <select
                    className="input"
                    name="seasonId"
                    onChange={(event) => setSelectedSeasonId(event.target.value)}
                    required
                    value={selectedSeasonId}
                  >
                    <option value="">Select season</option>
                    {shouldOfferSeasonCreate ? <option value="__create__">Create season: {parsedSeasonName ?? "parsed season"}</option> : null}
                    {seasons.map((season) => <option key={season.id} value={season.id}>{season.name}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Target session {parsed.importType === "season_signup" ? "(optional)" : ""}
                  <select
                    className="input"
                    name="sessionId"
                    onChange={(event) => setSelectedSessionId(event.target.value)}
                    required={parsed.importType === "session_update"}
                    value={selectedSessionId}
                  >
                    <option value="">Select session</option>
                    {shouldOfferSessionCreate ? <option value="__create__">Create session: {parsedSessionName ?? parsed.session?.date ?? "parsed session"}</option> : null}
                    {sessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {session.session_date} {session.name ? `- ${session.name}` : ""} {session.playgrounds?.name ?? session.location ? `- ${session.playgrounds?.name ?? session.location}` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {parsedSeasonName || parsed.season ? (
                <p className="text-xs text-slate-500">
                  Parsed season: {parsedSeasonName ?? "Unnamed season"}
                  {matchedSeason ? ` - matched ${matchedSeason.name}` : shouldOfferSeasonCreate ? " - ready to create" : ""}
                </p>
              ) : null}
              {parsed.session?.date ? (
                <p className="text-xs text-slate-500">
                  Parsed date: {parsed.session.date}
                  {matchedSession ? ` - matched session ${matchedSession.session_date}` : " - no exact session date match found"}
                </p>
              ) : null}
              {parsed.session?.location || parsedSessionName || parsed.session?.duration ? (
                <p className="text-xs text-slate-500">
                  Parsed session: {[parsedSessionName, parsed.session?.location, parsed.session?.duration].filter(Boolean).join(" / ")}
                </p>
              ) : null}
            </div>
          </details>
          <ImpactPreview
            aliasesByName={aliasesByName}
            ledgerEntries={ledgerEntries}
            parsed={parsed}
            playerReports={playerReports}
            players={players}
            playersByName={playersByName}
            matchSelections={matchSelections}
            seasonId={selectedSeasonId === "__create__" ? undefined : selectedSeasonId}
            selectedSeason={selectedSeason}
            selectedSession={selectedSession}
            creatingSession={selectedSessionId === "__create__"}
            requireExplicitIdentity={Boolean(initialImport)}
            sessionAttendance={sessionAttendance}
            sessionCharges={sessionCharges}
            seasonSignups={seasonSignups}
            packageSlot={packageSlot}
            pricingDate={pricingDate}
            rateOverrides={rateOverrides}
          />
          <details className="overflow-hidden rounded border border-amber-200 bg-amber-50" open>
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-amber-900">Review and fix parsed details</summary>
            <div className="grid gap-3 border-t border-amber-200 p-4">
              <h2 className="text-sm font-semibold text-amber-900">Review and fix parsed details</h2>
              <p className="mt-1 text-sm text-amber-800">
                These fields create new season/session records or update the selected existing records. Correct anything the parser missed before confirming.
              </p>
              {fixWarnings.length ? (
                <ul className="grid gap-1 text-sm text-amber-800">
                  {fixWarnings.map((warning) => <li key={warning}>{warning}</li>)}
                </ul>
              ) : (
                <p className="text-sm text-amber-800">No blocking issues detected, but review these values if the message format was unusual.</p>
              )}
              <div className="grid gap-3 md:grid-cols-2">
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Season name
                  <input className="input bg-white" defaultValue={selectedSeason?.name ?? parsedSeasonName ?? ""} key={`season-name-${selectedSeasonId}-${parsed.rawText.length}`} name="createSeasonName" placeholder="Season name" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Season price per session
                  <input className="input bg-white" defaultValue={selectedSeason?.price_per_session ?? parsed.season?.pricePerSession ?? parsed.session?.pricePerSession ?? ""} key={`season-price-${selectedSeasonId}-${parsed.rawText.length}`} min="0" name="createSeasonPricePerSession" disabled={selectedSeason?.pricing_mode === "package"} placeholder="0.00" step="0.01" type="number" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Season start date
                  <input className="input bg-white" defaultValue={selectedSeason?.start_date ?? parsed.season?.startDate ?? parsed.session?.date ?? ""} key={`season-start-${selectedSeasonId}-${parsed.rawText.length}`} name="createSeasonStartDate" type="date" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Season end date
                  <input className="input bg-white" defaultValue={selectedSeason?.end_date ?? parsed.season?.endDate ?? ""} key={`season-end-${selectedSeasonId}-${parsed.rawText.length}`} name="createSeasonEndDate" type="date" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Planned sessions
                  <input className="input bg-white" defaultValue={selectedSeason?.total_planned_sessions ?? parsed.season?.totalSessions ?? parsed.session?.totalSessions ?? ""} key={`season-total-${selectedSeasonId}-${parsed.rawText.length}`} min="0" name="createSeasonTotalSessions" type="number" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Session name
                  <input className="input bg-white" defaultValue={selectedSession?.name ?? parsedSessionName ?? ""} key={`session-name-${selectedSessionId}-${parsed.rawText.length}`} name="createSessionName" placeholder="Session name" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Session date
                  <input className="input bg-white" defaultValue={selectedSession?.session_date ?? parsed.session?.date ?? ""} key={`session-date-${selectedSessionId}-${parsed.rawText.length}`} name="createSessionDate" type="date" onChange={e=>setDateEdit({key:slotKey,value:e.target.value})} />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Playground / location
                  <input className="input bg-white" value={editingLocation && !editingLocation.id ? editingLocation.text : selectedPlayground} onChange={event=>setLocationEdit({key:locationKey,text:event.target.value,id:""})} list="playground-options" name="createSessionLocation" placeholder="Location" />
                  <input type="hidden" name="createSessionPlaygroundId" value={selectedGround?.id ?? ""}/>
                  <input type="hidden" name="changePlayground" value={editingLocation ? "yes" : "no"}/>
                  {playgroundCandidates.length > 1 && <select className="input" aria-label="Choose existing playground" value={selectedGround?.id ?? ""} required={ambiguousPlayground} onChange={event=>setLocationEdit({key:locationKey,text:locationText,id:event.target.value})}>
                    <option value="">Select the correct playground</option>
                    {playgroundCandidates.map(ground=><option key={ground.id} value={ground.id}>{ground.name}</option>)}
                  </select>}
                  {ambiguousPlayground && <span className="text-sm text-amber-800">Multiple playgrounds match. Select the correct playground before confirming.</span>}
                  <datalist id="playground-options">
                    {playgrounds.map((playground) => <option key={playground.id} value={playground.name} />)}
                  </datalist>
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Start time
                  <input className="input bg-white" defaultValue={selectedSession?.start_time ?? parsed.session?.startTime ?? ""} key={`session-start-${selectedSessionId}-${parsed.rawText.length}`} name="createSessionStartTime" type="time" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  End time
                  <input className="input bg-white" defaultValue={selectedSession?.end_time ?? parsed.session?.endTime ?? ""} key={`session-end-${selectedSessionId}-${parsed.rawText.length}`} name="createSessionEndTime" type="time" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Duration note
                  <input className="input bg-white" defaultValue={parsed.session?.duration ?? ""} name="createSessionDuration" placeholder="Example: 90 minutes" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Legacy session price override
                  <input className="input bg-white" value={legacyPriceInput} onChange={e=>setLegacyPriceEdit({key:slotKey,value:e.target.value})} min="0" name="createSessionPricePerSession" placeholder="Optional" step="0.01" type="number" disabled={selectedSeason?.pricing_mode === "package" || (ratesLocked && (selectedSession?.member_rate_override != null || selectedSession?.drop_in_rate_override != null))} />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Member price override
                  <input className="input bg-white" name="createSessionMemberRateOverride" min="0" max="99999999.99" step="0.01" type="number" placeholder="Use normal member rate" disabled={ratesLocked} value={memberInput} onChange={e=>setRateEdit({key:slotKey,member:e.target.value,dropIn:dropInInput})}/>
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Drop-in price override
                  <input className="input bg-white" name="createSessionDropInRateOverride" min="0" max="99999999.99" step="0.01" type="number" placeholder="Use normal drop-in rate" disabled={ratesLocked} value={dropInInput} onChange={e=>setRateEdit({key:slotKey,member:memberInput,dropIn:e.target.value})}/>
                </label>
                <p className="text-xs text-slate-600 md:col-span-2">{ratesLocked ? "Session rates are locked because fees have already been posted." : "Blank uses the normal rate; 0 is free. Session overrides can change the package total. Other sessions are not rebalanced."}</p>
                {selectedSeason?.pricing_mode === "package" && <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Package session number (1–{selectedSeason.total_planned_sessions})
                  <input className="input bg-white" name="createSessionPackageNumber" type="number" min="1" max={selectedSeason.total_planned_sessions ?? undefined} required value={packageSlot || ""} onChange={e=>setSlotEdit({key:slotKey,value:e.target.value})}/>
                  <span className="text-xs">Member charges follow the exact package allocation. Drop-ins: {money(selectedSeason.drop_in_rate ?? 0)}.</span>
                </label>}
              </div>
            </div>
          </details>
          {manualRoster && <section className="panel grid min-w-0 gap-3 p-4 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:items-end">
            <label className="grid min-w-0 gap-1 text-sm font-medium">Session capacity
              <input className="input w-full min-w-0" name="signupCapacity" type="number" min="1" max="200" step="1" placeholder="Enter capacity" value={capacityInput} onChange={event => setCapacityEdit({key:capacityKey,value:event.target.value})} />
            </label>
            <div className="min-w-0 text-sm" aria-live="polite">
              {allocationPreview ? <p className="font-semibold">{allocationPreview.draft.rows.filter(row => row.status === "confirmed").length} confirmed · {allocationPreview.draft.rows.filter(row => row.status === "waitlisted").length} waitlisted · capacity {allocationContext?.capacity}</p> : <p>{manualAllocationError ? "Allocation needs review." : "No capacity detected. Enter a capacity to fill available places."}</p>}
              <p className="mt-1 text-slate-600">Eligible season members first, then message order. Open places are filled from both lists.</p>
            </div>
            {manualAllocationError && <p role="alert" className="text-sm text-amber-800 sm:col-span-2">{manualAllocationError}</p>}
          </section>}
          <ReviewBlock title="Attendance" rows={allocationPreview ? allocationPreview.draft.rows.filter(row=>row.status!=="ignored").map(row=>`${row.name}: ${row.status}`) : parsed.attendance.map(row=>`${row.playerName}: ${row.status}`)}/>
          <ReviewBlock
            title="Teams"
            rows={(parsed.teams ?? []).map((row) => {
              const captain = row.captainName ? `Captain: ${row.captainName}. ` : "";
              const teamName = row.name ?? row.teamName ?? row.team_name ?? row.label ?? "Unnamed team";
              return `${teamName}: ${captain}${row.players.join(", ")}`;
            })}
          />
          <ReviewBlock title="Game scores" rows={(parsed.matches ?? []).map((row) => `Game ${row.matchNumber}: ${row.teamAName} ${row.teamAScore}-${row.teamBScore} ${row.teamBName}`)} />
          <ReviewBlock title="Dropouts" rows={parsed.dropouts.map((row) => `${row.originalPlayerName}${row.replacementPlayerName ? ` -> ${row.replacementPlayerName}` : ""}`)} />
          <ReviewBlock title="Goals" rows={parsed.goals.map((row) => `${row.scorerName}${row.assistName ? ` assisted by ${row.assistName}` : ""}${row.teamName ? ` (${row.teamName})` : ""} x${row.count ?? 1}`)} />
          <details className="panel overflow-hidden" open>
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink">Match names</summary>
            <div className="grid gap-2 border-t border-line p-4 md:grid-cols-2">
              {[...matchPlayers]
                .sort((a, b) => matchPriority(a.name, players, playersByName, aliasesByName) - matchPriority(b.name, players, playersByName, aliasesByName))
                .map((player) => {
                  const candidates = importIdentityCandidates(player.name, players, aliases);
                  const ambiguous = candidates.length > 1;
                  const exactPlayerId = ambiguous ? undefined : playersByName.get(normalizeName(player.name));
                  const suggestion = getPlayerSuggestion(player.name, players, playersByName, aliasesByName);
                  const matchedPlayerId = ambiguous ? undefined : exactPlayerId ?? suggestion?.playerId;
                  const suggestedPlayer = matchedPlayerId ? playersById.get(matchedPlayerId) : undefined;
                  const isSuggested = !exactPlayerId && Boolean(suggestion);
                  const statusStyles = matchStatusStyles({ exactPlayerId, matchedPlayerId: ambiguous ? "review" : matchedPlayerId });
                  return (
                <div className={`grid gap-2 rounded-md border p-3 text-sm ${statusStyles.card}`} key={player.name}>
                  <div className={`flex flex-wrap items-center justify-between gap-2 font-medium ${statusStyles.text}`}>
                    <span>{player.name}</span>
                    <span className={`rounded px-2 py-0.5 text-[11px] font-semibold uppercase ${statusStyles.badge}`}>
                      {ambiguous ? "Warning" : exactPlayerId ? "Good" : matchedPlayerId ? "Warning" : "Critical"}
                    </span>
                  </div>
                  {ambiguous ? <p className="text-xs text-amber-800">Multiple possible players: {candidates.map(candidate => candidate.display_name).join(", ")}. Select the correct player or ignore this row.</p> : isSuggested && suggestedPlayer ? (
                    <p className="text-xs text-amber-800">
                      Suggested: {suggestedPlayer.display_name} {suggestion?.reason ? `(${suggestion.reason})` : ""}
                    </p>
                  ) : !matchedPlayerId ? (
                    <p className="text-xs text-rose-700">No match found. Choose an existing player, ignore this row, or allow a new player to be created.</p>
                  ) : (
                    <p className="text-xs text-emerald-700">Exact player name match found.</p>
                  )}
                  <PlayerSelect
                    includeCreate={Boolean(initialImport)}
                    emptyLabel={initialImport || ambiguous ? "Select a player to confirm identity" : "Create new player if not matched"}
                    includeIgnore
                    name={`match_${player.name}`}
                    onChange={(value) => setMatchSelections((current) => ({ ...current, [player.name]: value }))}
                    players={players}
                    required={ambiguous}
                    value={matchSelections[player.name] ?? matchedPlayerId ?? ""}
                  />
                  {!exactPlayerId && !ambiguous ? (
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                      <input className="h-4 w-4 rounded border-line" name={`update_name_${player.name}`} type="checkbox" value="yes" />
                      Update selected player's name to "{player.name}"
                    </label>
                  ) : null}
                  {matchedPlayerId ? (
                    <p className="text-xs text-slate-500">Confirming this match will remember "{player.name}" as an alias for future imports.</p>
                  ) : null}
                </div>
                  );
                })}
            </div>
          </details>
          {parsed.warnings.length ? <ReviewBlock title="Warnings" rows={parsed.warnings} warning /> : null}
          {allocationPreview?.draft.needs_review && <p className="text-sm text-amber-800">{allocationPreview.draft.overflow ? "Season members exceed session capacity. Resolve capacity before confirming." : "Resolve or ignore every player name before confirming. Attendance updates automatically."}</p>}
          <button className="btn-primary w-fit" disabled={ambiguousPlayground || pending || confirmPending || initialImport?.status === "imported" || Boolean(manualAllocationError) || Boolean(allocationPreview?.draft.needs_review)}>
            {confirmPending ? "Confirming..." : "Confirm import"}
          </button>
        </form>
      ) : null}
    </div>
  );
}

function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeAliasKey(name: string) {
  return normalizeName(name).replace(/[^a-z0-9]/g, "");
}

function matchPriority(
  name: string,
  players: Player[],
  playersByName: Map<string, string>,
  aliasesByName: Map<string, PlayerAlias>
) {
  if (importIdentityCandidates(name, players, Array.from(aliasesByName.values())).length > 1) return 0;
  const exactPlayerId = playersByName.get(normalizeName(name));
  if (exactPlayerId) return 3;
  if (getPlayerSuggestion(name, players, playersByName, aliasesByName)) return 1;
  return 2;
}

function matchStatusStyles({
  exactPlayerId,
  matchedPlayerId
}: {
  exactPlayerId?: string;
  matchedPlayerId?: string;
}) {
  if (exactPlayerId) {
    return {
      card: "border-emerald-200 bg-emerald-50",
      text: "text-emerald-800",
      badge: "bg-emerald-100 text-emerald-800"
    };
  }
  if (matchedPlayerId) {
    return {
      card: "border-amber-200 bg-amber-50",
      text: "text-amber-900",
      badge: "bg-amber-100 text-amber-800"
    };
  }
  return {
    card: "border-rose-200 bg-rose-50",
    text: "text-rose-900",
    badge: "bg-rose-100 text-rose-800"
  };
}

function getPlayerSuggestion(
  name: string,
  players: Player[],
  playersByName: Map<string, string>,
  aliasesByName: Map<string, PlayerAlias>
) {
  const normalized = normalizeName(name);
  const exactPlayerId = playersByName.get(normalized);
  if (exactPlayerId) return { playerId: exactPlayerId, reason: "exact name" };

  const alias = aliasesByName.get(normalizeAliasKey(name));
  if (alias) return { playerId: alias.player_id, reason: `previous match: ${alias.alias_name}` };

  let best: { playerId: string; score: number; reason: string } | undefined;
  for (const player of players) {
    const playerName = normalizeName(player.display_name);
    const score = nameSimilarity(normalized, playerName);
    if (!best || score > best.score) {
      best = { playerId: player.id, score, reason: `${Math.round(score * 100)}% similar to ${player.display_name}` };
    }
  }

  return best && best.score >= 0.58 ? best : undefined;
}

function nameSimilarity(a: string, b: string) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))) {
    return Math.min(a.length, b.length) / Math.max(a.length, b.length) + 0.25;
  }
  const distance = levenshtein(a, b);
  return 1 - distance / Math.max(a.length, b.length);
}

function levenshtein(a: string, b: string) {
  const rows = Array.from({ length: a.length + 1 }, (_, index) => [index, ...Array(b.length).fill(0)]);
  for (let column = 1; column <= b.length; column++) rows[0][column] = column;
  for (let row = 1; row <= a.length; row++) {
    for (let column = 1; column <= b.length; column++) {
      rows[row][column] =
        a[row - 1] === b[column - 1]
          ? rows[row - 1][column - 1]
          : Math.min(rows[row - 1][column - 1], rows[row][column - 1], rows[row - 1][column]) + 1;
    }
  }
  return rows[a.length][b.length];
}

function buildFixWarnings({
  parsed,
  matchedSeason,
  matchedSession,
  shouldOfferSeasonCreate,
  shouldOfferSessionCreate,
  parsedSeasonName
}: {
  parsed: ParsedWhatsAppImport;
  matchedSeason?: Season;
  matchedSession?: Session;
  shouldOfferSeasonCreate: boolean;
  shouldOfferSessionCreate: boolean;
  parsedSeasonName?: string;
}) {
  const warnings: string[] = [];

  if ((parsed.players.length || parsed.payments.length) && !matchedSeason && !shouldOfferSeasonCreate) {
    warnings.push("Target season is required. Choose an existing season, or provide season details so a new season can be created.");
  }

  if (shouldOfferSeasonCreate && !parsedSeasonName) {
    warnings.push("Season name was not detected. Enter a season name before using Create season.");
  }

  if (parsed.importType === "session_update" && !matchedSession && !shouldOfferSessionCreate) {
    warnings.push("Target session is required for attendance, payments, goals, or teams. Add a session date or choose an existing session.");
  }

  if (shouldOfferSessionCreate && !parsed.session?.date) {
    warnings.push("Session date was not detected. Enter a session date before using Create session.");
  }

  if (parsed.payments.some((payment) => payment.amount == null && payment.sessionsCovered == null)) {
    warnings.push("Some payments have no amount or session count. Review payment rows; these payments will be skipped unless the message says Sent for a selected session.");
  }

  if (parsed.goals.length && !parsed.attendance.length && !matchedSession) {
    warnings.push("Goals were detected but no session was matched. Choose or create the session so goals can be saved.");
  }

  if (!parsed.players.length && !parsed.attendance.length && !parsed.payments.length && !parsed.teams.length) {
    warnings.push("No importable player, payment, attendance, or team rows were detected. Review the WhatsApp message format before confirming.");
  }

  return warnings;
}

function defaultImportedSessionName(parsed?: ParsedWhatsAppImport) {
  if (!parsed?.session?.date) return parsed?.session?.name;
  try { return importedSessionName(parsed.session.date); }
  catch { return parsed.session.name; }
}

function guessSeasonName(parsed?: ParsedWhatsAppImport) {
  if (!parsed?.rawText || parsed.importType !== "season_signup") return undefined;
  const firstLine = parsed.rawText.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return firstLine && /\bseason\b/i.test(firstLine) ? firstLine : undefined;
}

function findMatchingSession(parsed: ParsedWhatsAppImport, sessions: SessionWithPlayground[]) {
  const parsedDate = parsed.session?.date;
  const parsedLocation = parsed.session?.location;
  const parsedName = parsed.session?.name;
  return sessions.find((session) => {
    if (parsedDate && session.session_date !== parsedDate) return false;
    if (parsedName && session.name && normalizeName(session.name) === normalizeName(parsedName)) return true;
    const sessionLocation = session.playgrounds?.name ?? session.location;
    if (parsedLocation && sessionLocation && normalizeName(sessionLocation) === normalizeName(parsedLocation)) return true;
    return Boolean(parsedDate && !parsedName && !parsedLocation);
  });
}

function dateInSeason(date: string, season: Season) {
  if (season.start_date && date < season.start_date) return false;
  if (season.end_date && date > season.end_date) return false;
  return true;
}

function parserMethodLabel(parsed: ParsedWhatsAppImport) {
  return parsed.parser?.engine === "llm" ? "LLM" : "Rule based";
}

function ParserSummary({ parsed }: { parsed: ParsedWhatsAppImport }) {
  const parser = parsed.parser ?? { engine: "rule_based" as const, provider: "rule_based" as const };
  const engineLabel = parser.engine === "llm" ? "LLM parser" : "Rule-based parser";
  const providerLabel = parser.provider === "rule_based" ? "Rule based" : parser.provider.toUpperCase();

  return (
    <details className="panel overflow-hidden" open>
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink">Parser details</summary>
      <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-3">
        <MiniSummary label="Parsed by" value={engineLabel} tone={parser.engine === "llm" ? "good" : "neutral"} />
        <MiniSummary label="Parser name" value={[providerLabel, parser.model].filter(Boolean).join(" / ")} tone={parser.fallbackUsed ? "warn" : "neutral"} />
        <MiniSummary label="Confidence" value={parsed.confidence} tone={parsed.confidence === "high" ? "good" : parsed.confidence === "medium" ? "warn" : "bad"} />
        {parser.fallbackUsed ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 sm:col-span-3">
            The configured LLM parser was requested, but this result came from the rule-based fallback.
          </p>
        ) : null}
      </div>
    </details>
  );
}

function ImpactPreview({
  aliasesByName,
  ledgerEntries,
  matchSelections,
  parsed,
  playerReports,
  players,
  playersByName,
  seasonId,
  selectedSeason,
  selectedSession,
  creatingSession = false,
  requireExplicitIdentity = false,
  sessionAttendance,
  sessionCharges,
  seasonSignups = [],
  packageSlot,
  pricingDate,
  rateOverrides = {}
}: {
  aliasesByName: Map<string, PlayerAlias>;
  ledgerEntries: LedgerEntryRow[];
  matchSelections: Record<string, string>;
  parsed: ParsedWhatsAppImport;
  playerReports: PlayerReportRow[];
  players: Player[];
  playersByName: Map<string, string>;
  seasonId?: string;
  selectedSeason?: Season;
  selectedSession?: SessionWithPlayground;
  creatingSession?: boolean;
  requireExplicitIdentity?: boolean;
  sessionAttendance: SessionAttendanceRow[];
  sessionCharges: SessionChargeRow[];
  seasonSignups?: (RateSignup & {season_id:string})[];
  packageSlot?: number;
  pricingDate?: string;
  rateOverrides?: RateOverrides;
}) {
  const rows = buildImpactRows({
    aliasesByName,
    ledgerEntries,
    matchSelections,
    parsed,
    playerReports,
    players,
    playersByName,
    seasonId,
    selectedSeason,
    selectedSession,
    creatingSession,
    requireExplicitIdentity,
    sessionAttendance,
    sessionCharges,
    seasonSignups,
    packageSlot,
    pricingDate,
    rateOverrides
  });

  return (
    <details className="panel overflow-hidden" open>
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink">Estimated payment impact</summary>
      <div className="border-t border-line p-4">
        <h2 className="text-sm font-semibold">Estimated payment impact</h2>
        <p className="mt-1 text-sm text-slate-500">
          Based on the selected season/session and current name match selections. Review this before confirming import.
        </p>
      </div>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[840px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Player</th>
                <th className="px-4 py-3">Rate</th><th className="px-4 py-3">Current</th>
                <th className="px-4 py-3">Payment added</th>
                <th className="px-4 py-3">Session charge</th>
                <th className="px-4 py-3">After import</th>
                <th className="px-4 py-3">Changed status</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((row) => (
                <tr key={row.name}>
                  <td className="px-4 py-3 font-medium text-ink">
                    {row.name}
                    {row.createsNew ? <span className="ml-2 rounded bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">New player</span> : null}
                    {!row.matched ? <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Unmatched</span> : null}
                  </td>
                  <td className="px-4 py-3">{seasonRateLabel(row.rateKind)}</td><td className="px-4 py-3">{signedMoney(row.currentBalance)}</td>
                  <td className="px-4 py-3 text-emerald-700">{row.paymentAdded ? `+${money(row.paymentAdded)}` : money(0)}</td>
                  <td className={`px-4 py-3 ${row.sessionCharge < 0 ? "text-emerald-700" : "text-rose-700"}`}>
                    {row.sessionCharge > 0 ? `-${money(row.sessionCharge)}` : row.sessionCharge < 0 ? `+${money(Math.abs(row.sessionCharge))}` : money(0)}
                  </td>
                  <td className="px-4 py-3 font-semibold">{signedMoney(row.afterBalance)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-1 text-xs font-semibold ${changeTone(row.changeStatus)}`}>{row.changeStatus}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-1 text-xs font-semibold ${row.matched ? balanceTone(row.afterBalance) : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"}`}>
                      {row.matched ? balanceLabel(row.afterBalance) : "Review match"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="p-4 text-sm text-slate-500">No matched players with payment or attendance impact yet.</p>
      )}
    </details>
  );
}

function buildImpactRows({
  aliasesByName,
  ledgerEntries,
  matchSelections,
  parsed,
  playerReports,
  players,
  playersByName,
  seasonId,
  selectedSeason,
  selectedSession,
  creatingSession = false,
  requireExplicitIdentity = false,
  sessionAttendance,
  sessionCharges,
  seasonSignups = [],
  packageSlot,
  pricingDate,
  rateOverrides = {}
}: {
  aliasesByName: Map<string, PlayerAlias>;
  ledgerEntries: LedgerEntryRow[];
  matchSelections: Record<string, string>;
  parsed: ParsedWhatsAppImport;
  playerReports: PlayerReportRow[];
  players: Player[];
  playersByName: Map<string, string>;
  seasonId?: string;
  selectedSeason?: Season;
  selectedSession?: SessionWithPlayground;
  creatingSession?: boolean;
  requireExplicitIdentity?: boolean;
  sessionAttendance: SessionAttendanceRow[];
  sessionCharges: SessionChargeRow[];
  seasonSignups?: (RateSignup & {season_id:string})[];
  packageSlot?: number;
  pricingDate?: string;
  rateOverrides?: RateOverrides;
}) {

  const names = new Set<string>();
  parsed.players.forEach((row) => names.add(row.name));
  parsed.attendance.forEach((row) => names.add(row.playerName));
  parsed.payments.forEach((row) => names.add(row.playerName));
  parsed.dropouts.forEach((row) => {
    names.add(row.originalPlayerName);
    if (row.replacementPlayerName) names.add(row.replacementPlayerName);
  });

  return Array.from(names)
    .map((name) => {
      const match = resolvePreviewMatch(name, matchSelections, players, playersByName, aliasesByName, !requireExplicitIdentity);
      if (match.ignored) return null;
      const playerId = match.playerId;
      let rate:{amount:number;rate_kind:string};
      try {
        rate=resolvePlayerRate({...selectedSession,session_date:pricingDate ?? selectedSession?.session_date ?? parsed.session?.date ?? "",price_per_session:selectedSession?.price_per_session ?? parsed.session?.pricePerSession,package_session_number:packageSlot,seasons:selectedSeason,...rateOverrides},playerId??"__new__",seasonSignups.filter(s=>s.season_id===seasonId));
      } catch { rate={amount:0,rate_kind:"Select a valid package slot"}; }
      const snapshot = playerId && selectedSession ? sessionCharges.find(c=>c.session_id===selectedSession.id && c.player_id===playerId) : undefined;
      if (snapshot) rate={amount:Number(snapshot.amount),rate_kind:snapshot.rate_kind??"legacy"};
      const sessionPrice = rate.amount;
      const currentBalance = playerId ? getCurrentBalance(playerReports, playerId, seasonId) : 0;
      const paymentAdded = estimatePaymentAdded({
        ledgerEntries,
        parsed,
        playerId,
        playerName: name,
        createsNewPlayer: match.createsNew,
        seasonId,
        sessionId: selectedSession?.id,
        sessionPrice
      });
      const sessionCharge = estimateSessionCharge({
        parsed,
        playerId,
        playerName: name,
        selectedSession,
        creatingSession,
        sessionAttendance,
        sessionCharges,
        sessionPrice,
        createsNewPlayer: match.createsNew
      });
      const afterBalance = currentBalance + paymentAdded - sessionCharge;
      return {
        name,
        rateKind:rate.rate_kind,
        currentBalance,
        paymentAdded,
        sessionCharge,
        afterBalance,
        matched: Boolean(playerId) || match.createsNew,
        createsNew: match.createsNew,
        changeStatus: impactChangeStatus({ matched: Boolean(playerId) || match.createsNew, paymentAdded, sessionCharge })
      };
    })
    .filter(Boolean) as Array<{
      name: string;
      rateKind: string;
      currentBalance: number;
      paymentAdded: number;
      sessionCharge: number;
      afterBalance: number;
      matched: boolean;
      createsNew: boolean;
      changeStatus: string;
    }>;
}

function estimatePaymentAdded({
  ledgerEntries,
  parsed,
  playerId,
  playerName,
  createsNewPlayer,
  seasonId,
  sessionId,
  sessionPrice
}: {
  ledgerEntries: LedgerEntryRow[];
  parsed: ParsedWhatsAppImport;
  playerId?: string;
  playerName: string;
  createsNewPlayer: boolean;
  seasonId?: string;
  sessionId?: string;
  sessionPrice: number;
}) {
  const payment = parsed.payments.find((row) => normalizeName(row.playerName) === normalizeName(playerName));
  if (!payment || (!playerId && !createsNewPlayer)) return 0;
  const amount = Number(payment.amount ?? 0);
  const explicitAmount = amount > 0 && payment.amountSource === "player_line";
  const note = String(payment.note ?? "");
  const pendingWithoutSent = /\bpending\b/i.test(note) && !/\bsent\b/i.test(note);
  const sentWithoutAmount =
    parsed.importType === "session_update" &&
    !explicitAmount &&
    !pendingWithoutSent &&
    (/\bsent\b/i.test(note) || (payment.amountSource === "inferred_session_price" && Number(payment.sessionsCovered ?? 0) > 0));
  if (!explicitAmount && !sentWithoutAmount) return 0;

  if (playerId && sessionId && seasonId) {
    const existing = ledgerEntries.some((entry) => entry.player_id === playerId && entry.session_id === sessionId && entry.season_id === seasonId && entry.type === "payment_received");
    if (existing && !explicitAmount) return 0;
    const sessionsCovered = Number(payment.sessionsCovered ?? 0);
    const sameExplicitPayment = ledgerEntries.some(
      (entry) =>
        entry.player_id === playerId &&
        entry.session_id === sessionId &&
        entry.season_id === seasonId &&
        entry.type === "payment_received" &&
        sameMoney(entry.amount, amount) &&
        sameMoney(entry.sessions_count, sessionsCovered)
    );
    if (explicitAmount && sameExplicitPayment) return 0;
  }

  if (playerId && sentWithoutAmount && sessionId && seasonId && sessionPrice > 0) {
    const creditBeforeSession = getCreditBeforeSession(ledgerEntries, playerId, seasonId, sessionId);
    if (creditBeforeSession >= sessionPrice) return 0;
  }

  return explicitAmount ? amount : sessionPrice;
}

function estimateSessionCharge({
  parsed,
  playerId,
  playerName,
  selectedSession,
  creatingSession = false,
  sessionAttendance,
  sessionCharges,
  sessionPrice,
  createsNewPlayer
}: {
  parsed: ParsedWhatsAppImport;
  playerId?: string;
  playerName: string;
  selectedSession?: SessionWithPlayground;
  creatingSession?: boolean;
  sessionAttendance: SessionAttendanceRow[];
  sessionCharges: SessionChargeRow[];
  sessionPrice: number;
  createsNewPlayer: boolean;
}) {
  if ((!playerId && !createsNewPlayer) || (!selectedSession && !creatingSession) || !sessionPrice) return 0;
  const attendance = getImportAttendanceForPlayer(parsed.attendance, playerName);
  if (!attendance) return 0;
  if (createsNewPlayer || !selectedSession) return ["confirmed", "played", "replacement"].includes(attendance.status) ? sessionPrice : 0;
  const existingCharge = sessionCharges.find((charge) => charge.player_id === playerId && charge.session_id === selectedSession.id);
  const billable = ["confirmed", "played", "replacement"].includes(attendance.status);
  if (billable) return existingCharge ? 0 : sessionPrice;
  return existingCharge ? -Number(existingCharge.amount) : 0;
}

function getImportAttendanceForPlayer(attendanceRows: ParsedWhatsAppImport["attendance"], playerName: string) {
  const rows = attendanceRows.filter((row) => normalizeName(row.playerName) === normalizeName(playerName));
  return rows.sort((left, right) => attendanceStatusPriority(right.status) - attendanceStatusPriority(left.status))[0];
}

function attendanceStatusPriority(status: string) {
  if (status === "dropped" || status === "absent" || status === "waitlisted") return 4;
  if (status === "replacement") return 3;
  if (status === "played") return 2;
  if (status === "confirmed") return 1;
  return 0;
}

function isBillableAttendanceStatus(status: string | undefined) {
  return status === "confirmed" || status === "played" || status === "replacement";
}

function getDefaultMatchedPlayerId(
  name: string,
  players: Player[],
  playersByName: Map<string, string>,
  aliasesByName: Map<string, PlayerAlias>
) {
  if (importIdentityCandidates(name, players, Array.from(aliasesByName.values())).length > 1) return undefined;
  return playersByName.get(normalizeName(name)) ?? getPlayerSuggestion(name, players, playersByName, aliasesByName)?.playerId;
}

function getDefaultMatchValue(
  name: string,
  players: Player[],
  playersByName: Map<string, string>,
  aliasesByName: Map<string, PlayerAlias>
) {
  return getDefaultMatchedPlayerId(name, players, playersByName, aliasesByName) ?? "";
}

function resolvePreviewMatch(
  name: string,
  matchSelections: Record<string, string>,
  players: Player[],
  playersByName: Map<string, string>,
  aliasesByName: Map<string, PlayerAlias>,
  allowImplicitNewPlayer = true
) {
  const selected = matchSelections[name] ?? getDefaultMatchValue(name, players, playersByName, aliasesByName);
  if (selected === "__create__") return { ignored: false, createsNew: true, playerId: undefined };
  if (selected === "__ignore__") return { ignored: true, createsNew: false, playerId: undefined };
  if (!selected && importIdentityCandidates(name, players, Array.from(aliasesByName.values())).length > 1) return { ignored: false, createsNew: false, playerId: undefined };
  if (!selected) return { ignored: false, createsNew: allowImplicitNewPlayer, playerId: undefined };
  return { ignored: false, createsNew: false, playerId: selected };
}

function getCurrentBalance(playerReports: PlayerReportRow[], playerId: string, seasonId?: string) {
  if (!seasonId) return 0;
  const row = playerReports.find((report) => report.player_id === playerId && report.season_id === seasonId);
  return Number(row?.balance_amount ?? 0);
}

function getCreditBeforeSession(ledgerEntries: LedgerEntryRow[], playerId: string, seasonId: string, sessionId: string) {
  return ledgerEntries
    .filter((entry) => entry.player_id === playerId && entry.season_id === seasonId && entry.session_id !== sessionId)
    .reduce((total, entry) => {
      const amount = Number(entry.amount ?? 0);
      if (["payment_received", "credit_added", "credit_transferred_in", "debt_transferred_out"].includes(entry.type)) return total + amount;
      if (["session_used", "credit_transferred_out", "refund_paid", "debt_transferred_in"].includes(entry.type)) return total - amount;
      return total;
    }, 0);
}

function MiniSummary({ label, value, tone }: { label: string; value: string; tone: "good" | "warn" | "bad" | "neutral" }) {
  const toneClass =
    tone === "good"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : tone === "warn"
        ? "border-amber-200 bg-amber-50 text-amber-800"
        : tone === "bad"
          ? "border-rose-200 bg-rose-50 text-rose-800"
          : "border-line bg-slate-50 text-slate-700";
  return (
    <div className={`rounded-md border px-3 py-2 ${toneClass}`}>
      <p className="text-[11px] font-semibold uppercase opacity-70">{label}</p>
      <p className="mt-1 text-sm font-semibold capitalize">{value || "-"}</p>
    </div>
  );
}

function signedMoney(value: number) {
  if (value > 0) return `+${money(value)}`;
  if (value < 0) return `-${money(Math.abs(value))}`;
  return money(0);
}

function balanceLabel(value: number) {
  if (value > 0) return `Credit ${money(value)}`;
  if (value < 0) return `Owes ${money(Math.abs(value))}`;
  return "Settled";
}

function balanceTone(value: number) {
  if (value > 0) return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200";
  if (value < 0) return "bg-rose-50 text-rose-700 ring-1 ring-rose-200";
  return "bg-slate-100 text-slate-700 ring-1 ring-slate-200";
}

function impactChangeStatus({ matched, paymentAdded, sessionCharge }: { matched: boolean; paymentAdded: number; sessionCharge: number }) {
  if (!matched) return "Needs match";
  if (paymentAdded > 0 && sessionCharge > 0) return "Payment + charge";
  if (paymentAdded > 0) return "Payment added";
  if (sessionCharge > 0) return "Charge added";
  if (sessionCharge < 0) return "Charge removed";
  return "No balance change";
}

function changeTone(status: string) {
  if (status === "Needs match") return "bg-amber-50 text-amber-700 ring-1 ring-amber-200";
  if (status === "Payment added") return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200";
  if (status === "Charge added") return "bg-rose-50 text-rose-700 ring-1 ring-rose-200";
  if (status === "Payment + charge") return "bg-sky-50 text-sky-700 ring-1 ring-sky-200";
  if (status === "Charge removed") return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200";
  return "bg-slate-100 text-slate-700 ring-1 ring-slate-200";
}

function sameMoney(a: number | string | null, b: number | string | null) {
  return Math.abs(Number(a ?? 0) - Number(b ?? 0)) < 0.01;
}

function ReviewBlock({ title, rows, warning = false }: { title: string; rows: string[]; warning?: boolean }) {
  return (
    <details className="panel overflow-hidden">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink">{title}</summary>
      <div className="border-t border-line p-4">
        {rows.length ? (
          <ul className="grid gap-2 text-sm text-slate-700">
            {rows.map((row, index) => <li className={warning ? "text-amber-700" : ""} key={index}>{row}</li>)}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">None detected.</p>
        )}
      </div>
    </details>
  );
}
