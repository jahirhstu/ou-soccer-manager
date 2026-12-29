import { isManualSignupRoster, signupCapacityFromText, manualSignupCapacity, manualSignupContext } from "../manual-signup";
import { previewSignupAllocation, type SignupAllocationContext } from "../signup-allocation";
import { loadSessionPricing } from "../season-pricing";
import { importedSessionName, importPlaygroundCandidates, normalizeImportedTime } from "../import-session-details";
import { createSupabaseAdminClient } from "../supabase/admin";
import { randomUUID } from "node:crypto";
import type { SignupRun } from "../signup-import-service";
import { revalidatePath } from "next/cache";
import { whatsappParser } from "../parsers";
import { whatsappInputSchema, sessionRateOverrideSchema } from "../schemas";
import { hasPermission } from "../permissions";
import { createSupabaseServerClient, getCurrentProfile, getCurrentProgram } from "../supabase/server";
import { requireEnabledProgramModule } from "../program-access";
import { normalizePlayerName } from "../utils";
import { normalizeImportedPaymentAmountSource } from "../import-payment-source";
import { applySessionUsage } from "./session-usage";
import { assertImportIdentitySelections } from "../../packages/contracts/src/import-identity";

export type ImportContext = {
  client: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  profile: { id: string; role: "admin"; organization_id: string };
  program: { id: string };
  automaticSignup?: boolean;
  signupClaimToken?: string;
};

export async function parseWhatsAppAction(_: unknown, formData: FormData, context?: ImportContext) {
  try {
    const profile = context?.profile ?? await getCurrentProfile();
    if (!hasPermission(profile?.role, "manage_finance")) return { error: unauthorizedImportMessage(profile) };
    const rawText = String(formData.get("rawText") ?? "");
    if (formData.get("signupRunId")) {
      const db=context?.client ?? await createSupabaseServerClient();
      const program=context?.program ?? await getCurrentProgram();
      if(!profile?.organization_id || !program?.id)throw new Error("Select the signup organization and program");
      const {loadSignupRun,signupRunPreview}=await import("../signup-import-service");
      const run=await loadSignupRun(db as any,String(formData.get("signupRunId")),profile.organization_id,program.id);
      const selections=Object.fromEntries([...formData.entries()].filter(([key])=>key.startsWith("match_")).map(([key,value])=>[key.slice(6),String(value)]));
      const preview=await signupRunPreview(db as any,run,rawText,{...run.selections,...selections});
      return {parsed:preview?.parsed,allocation:preview?.allocation};
    }
    const parsed = await parseWhatsAppText(rawText);
    return { parsed };
  } catch (error) {
    return { error: friendlyImportError(error, "parse") };
  }
}

/** Shared parser and normalization for manual and scheduled imports. */
export async function parseWhatsAppText(rawText: string) {
  const parsed = await whatsappParser.parse(rawText);
  if (parsed.session) {
    parsed.session.startTime = normalizeImportedTime(parsed.session.startTime);
    parsed.session.endTime = normalizeImportedTime(parsed.session.endTime);
  }
  sanitizeParsedNames(parsed);
  applyDropoutAttendanceOverrides(parsed);
  ensureSentPaymentsAreParsed(parsed);
  ensureMatchTeamsAreParsedTeams(parsed);
  ensureTeamPlayersAreParsedPlayers(parsed);
  ensureTeamPlayersAreAttendance(parsed);
  ensureRawTextWaitlistAttendance(parsed);
  sanitizeParsedNames(parsed);
  applyDropoutAttendanceOverrides(parsed);
  if (isManualSignupRoster(parsed)) {
    const capacity = signupCapacityFromText(rawText);
    if (capacity != null) parsed.session = { ...parsed.session, capacity };
    else if (parsed.session) delete parsed.session.capacity;
  }
  return parsed;
}

export async function confirmWhatsAppImport(_: unknown, formData: FormData, context?: ImportContext) {
  let linkedRun: SignupRun | undefined;
  let linkedClient: ImportContext["client"] | undefined;
  let linkedToken: string | undefined;
  try {
    const profile = context?.profile ?? await getCurrentProfile();
    if (!hasPermission(profile?.role, "manage_finance")) return { error: unauthorizedImportMessage(profile) };
    const input = whatsappInputSchema.parse({
      rawText: formData.get("rawText"),
      seasonId: formData.get("seasonId") || undefined,
      sessionId: formData.get("sessionId") || undefined
    });
    importedSessionRateOverrides(formData);
    const parsed = JSON.parse(String(formData.get("parsedJson")));
    parsed.rawText = input.rawText;
    let manualAllocation: SignupAllocationContext | undefined;
    sanitizeParsedNames(parsed);
    applyDropoutAttendanceOverrides(parsed);
    ensureSentPaymentsAreParsed(parsed);
    const manualRoster = isManualSignupRoster(parsed);
    const matches = new Map<string, string>();
    const ignoredNames = new Set<string>();
    const updatePlayerNames = new Set<string>();
    for (const [key, value] of formData.entries()) {
      if (key.startsWith("match_") && value) {
        const parsedName = cleanImportedPlayerName(key.replace("match_", ""));
        if (value === "__ignore__") {
          ignoredNames.add(parsedName);
        } else {
          matches.set(parsedName, String(value));
        }
      }
      if (key.startsWith("update_name_") && value === "yes") {
        updatePlayerNames.add(cleanImportedPlayerName(key.replace("update_name_", "")));
      }
    }
    removeIgnoredRows(parsed, ignoredNames);
    sanitizeParsedNames(parsed);
    ensureMatchTeamsAreParsedTeams(parsed);
    ensureTeamPlayersAreParsedPlayers(parsed);
    ensureTeamPlayersAreAttendance(parsed);
    ensureRawTextWaitlistAttendance(parsed);
    sanitizeParsedNames(parsed);
    applyDropoutAttendanceOverrides(parsed);
    removeIgnoredRows(parsed, ignoredNames);

    const supabase = context?.client ?? await createSupabaseServerClient();
    const program = context?.program ?? await getCurrentProgram();
    if (!program?.id || !profile.organization_id) throw new Error("Choose an organization and program before importing.");
    await requireEnabledProgramModule(supabase, profile.organization_id, program.id, "whatsapp_import");
    if(formData.get("signupRunId")) {
      const {loadSignupRun,prepareSignupDraft,applySignupAllocation}=await import("../signup-import-service");
      linkedRun=await loadSignupRun(supabase as any,String(formData.get("signupRunId")),profile.organization_id,program.id);
      linkedClient=context?.client ?? createSupabaseAdminClient() as any;
      if(linkedRun.status==='imported')return {success:true,message:'This signup has already been imported.',sessionId:linkedRun.session_id};
      if(input.seasonId!==linkedRun.configuration.season_id || parsed.session?.date!==linkedRun.target_date)throw new Error('Signup target must match its configured season and date');
      const selections=Object.fromEntries([...formData.entries()].filter(([key])=>key.startsWith("match_")).map(([key,value])=>[cleanImportedPlayerName(key.slice(6)),String(value)]));
      let draft=await prepareSignupDraft(supabase as any,linkedRun,parsed,{...linkedRun.selections,...selections});
      if(draft.needs_review)throw new Error('Resolve every player identity and season capacity before importing');
      if(!draft.rows.some(row=>row.status==='confirmed'))throw new Error('The signup has no confirmed players');
      for(const row of draft.rows.filter(row=>row.player_id?.startsWith('__new__:'))) {
        if(context?.automaticSignup)throw new Error('Automatic imports cannot create players');
        const existing=await supabase.from('players').select('id').eq('organization_id',profile.organization_id).eq('display_name',row.name).limit(2);
        if(existing.error)throw new Error(existing.error.message);
        if((existing.data?.length??0)>1)throw new Error('Multiple existing players require explicit selection');
        let id=existing.data?.[0]?.id;
        if(!id) {
          const created=await supabase.from('players').insert({organization_id:profile.organization_id,display_name:row.name,status:'active',notes:'Explicitly created during WhatsApp signup review'}).select('id').single();
          if(created.error)throw new Error(created.error.message);id=created.data.id;
        }
        selections[row.name]=id;matches.set(row.name,id);
      }
      draft=await prepareSignupDraft(supabase as any,linkedRun,parsed,{...linkedRun.selections,...selections});
      const prepared=applySignupAllocation(parsed,draft);Object.assign(parsed,prepared);
      for(const row of draft.rows)if(row.player_id)matches.set(row.name,row.player_id);
      // Bind repeat attempts to one import history record and one unique session/date.
      const sessions=await supabase.from('sessions').select('id,status,name').eq('season_id',input.seasonId).eq('organization_id',profile.organization_id).eq('session_date',linkedRun.target_date).limit(2);
      if(sessions.error)throw new Error(sessions.error.message);
      if((sessions.data?.length??0)>1)throw new Error('Multiple sessions match this signup date');
      if(sessions.data?.[0]) {
        input.sessionId=sessions.data[0].id;
        if(sessions.data[0].status!=='scheduled')throw new Error('Signup session is completed or cancelled');
        const existing=await supabase.from('attendance').select('player_id,status').eq('session_id',input.sessionId);
        if(existing.error)throw new Error(existing.error.message);
        if(existing.data?.some(row=>!draft.rows.some(planned=>planned.player_id===row.player_id)))throw new Error('This session has attendance outside the signup roster; review it in the session before importing');
        if(context?.automaticSignup && existing.data?.length && (!linkedRun.session_id || existing.data.some(row=>draft.rows.find(planned=>planned.player_id===row.player_id)?.status!==row.status)))throw new Error('Existing attendance requires review in WhatsApp import');
      } else input.sessionId='__create__';
      if(context?.automaticSignup) {
        if(linkedRun.status!=='reading' || linkedRun.claim_token!==context.signupClaimToken || !linkedRun.claim_until || Date.parse(linkedRun.claim_until)<=Date.now())throw new Error('Signup claim expired');
        const schedule=await supabase.from('signup_import_schedules').select('enabled,updated_at').eq('id',linkedRun.schedule_id).single();
        if(schedule.error || !schedule.data?.enabled || schedule.data.updated_at!==linkedRun.configuration.updated_at)throw new Error('Signup schedule changed or was disabled');
        const owner=await supabase.from('message_worker_connections').select('id').eq('organization_id',linkedRun.organization_id).eq('instance_id',linkedRun.claimed_by).gt('lease_until',new Date().toISOString()).limit(1);
        if(owner.error || !owner.data?.length)throw new Error('Worker lease lost');
        linkedToken=linkedRun.claim_token??undefined;
      } else {
        if(linkedRun.status!=='needs_review')throw new Error('This signup is already being processed');
        linkedToken=randomUUID();
        const claim=await linkedClient!.from('signup_import_runs').update({status:'reading',claim_token:linkedToken,claim_until:new Date(Date.now()+600000).toISOString()}).eq('id',linkedRun.id).eq('status','needs_review').select('id').single();
        if(claim.error)throw new Error('This signup is already being processed');
      }
      if(!formData.get('createSessionName'))formData.set('createSessionName',sessions.data?.[0]?.name??importedSessionName(linkedRun.target_date));
      for(const [key,value] of Object.entries({createSessionDate:linkedRun.target_date,createSessionLocation:parsed.session?.location,createSessionStartTime:parsed.session?.startTime,createSessionEndTime:parsed.session?.endTime,createSessionPricePerSession:parsed.session?.pricePerSession}))if(value!=null && (key!=="createSessionLocation" || !formData.has(key)))formData.set(key,String(value));
    }
    const [{ data: identityPlayers, error: identityError }, { data: identityAliases, error: identityAliasError }] = await Promise.all([
      supabase.from("players").select("id,display_name").eq("organization_id", profile.organization_id),
      supabase.from("player_aliases").select("player_id,alias_name").eq("organization_id", profile.organization_id)
    ]);
    for(const [name,id] of matches)if(id==='__create__')matches.delete(name);
    if (identityError || identityAliasError) throw new Error(identityError?.message ?? identityAliasError?.message);
    if ((identityPlayers?.length ?? 0) >= 1000 || (identityAliases?.length ?? 0) >= 1000) throw new Error("Player matching scope exceeds the safe review limit. Contact your administrator before importing.");
    assertImportIdentitySelections((parsed.players ?? []).map((player: { name: string }) => player.name), identityPlayers ?? [], identityAliases ?? [], matches);
    if (input.seasonId && input.seasonId !== "__create__") {
      const { data: season, error } = await supabase.from("seasons").select("id")
        .eq("id", input.seasonId).eq("organization_id", profile.organization_id).eq("program_id", program.id).maybeSingle();
      if (error || !season) throw new Error("Choose a season in the current program.");
    }
    if (input.sessionId && input.sessionId !== "__create__") {
      const { data: session, error } = await supabase.from("sessions").select("id,season_id")
        .eq("id", input.sessionId).eq("organization_id", profile.organization_id).eq("program_id", program.id).maybeSingle();
      if (error || !session || (input.seasonId && input.seasonId !== session.season_id)) throw new Error("Choose a session in the selected season and program.");
    }
    if (!linkedRun && manualRoster && manualSignupCapacity(parsed, formData.has("signupCapacity") ? formData.get("signupCapacity") : undefined) != null) {
      const signups = input.seasonId && input.seasonId !== "__create__"
        ? await supabase.from("season_signups").select("id,player_id,season_id,effective_from,cancelled_on")
          .eq("organization_id",profile.organization_id).eq("program_id",program.id).eq("season_id",input.seasonId).limit(1000)
        : { data: [], error: null };
      if (signups.error) throw new Error(signups.error.message);
      if ((signups.data?.length ?? 0) >= 1000) throw new Error("Season signup scope exceeds the safe review limit.");
      const choices = Object.fromEntries([...formData.entries()].filter(([key]) => key.startsWith("match_")).map(([key,value]) => [cleanImportedPlayerName(key.slice(6)),String(value)]));
      // Ignored names remain in the source order, but never become attendance.
      const sourceParsed = { ...parsed, players: [...parsed.players, ...[...ignoredNames].filter(name => !parsed.players.some((p:any) => p.name === name)).map(name => ({name}))] };
      manualAllocation = manualSignupContext(sourceParsed, {
        players: identityPlayers ?? [], aliases: identityAliases ?? [], signups: signups.data ?? [],
        seasonId: input.seasonId ?? "", date: formValue(formData,"createSessionDate") || parsed.session?.date || ""
      }, formData.has("signupCapacity") ? formData.get("signupCapacity") : undefined);
      const preview = previewSignupAllocation(parsed, manualAllocation!, choices, true);
      if (preview.draft.needs_review) throw new Error(preview.draft.overflow ? "Season members exceed session capacity. Resolve capacity before confirming." : "Resolve or ignore every player name before confirming.");
      if (!preview.draft.rows.some(row => row.status === "confirmed")) throw new Error("The signup has no confirmed players.");
      Object.assign(parsed,preview.parsed);
      parsed.session = { ...parsed.session, capacity: manualAllocation!.capacity };
    }
    const targetSeasonId = await resolveTargetSeasonId({
      supabase,
      requestedSeasonId: input.seasonId,
      parsed,
      formData,
      actorId: profile.id,
      organizationId: profile.organization_id,
      programId: program.id
    });
    const targetSessionId = await resolveTargetSessionId({
      supabase,
      requestedSessionId: input.sessionId,
      seasonId: targetSeasonId,
      parsed,
      formData,
      actorId: profile.id,
      organizationId: profile.organization_id
    });
    if(linkedRun && targetSessionId) {
      const checkpoint=await linkedClient!.from('signup_import_runs').update({session_id:targetSessionId}).eq('id',linkedRun.id).eq('claim_token',linkedToken);
      if(checkpoint.error)throw new Error(checkpoint.error.message);
    }
    const targetSession = targetSessionId ? await getSessionStatusForImport(supabase, targetSessionId) : null;
    ensureParsedPlayersAreAttendance(parsed, Boolean(targetSessionId));

    const playerIds = await resolveImportedPlayers({
      supabase,
      parsedPlayers: parsed.players ?? [],
      matches,
      updatePlayerNames,
      actorId: profile.id,
      organizationId: profile.organization_id
    });

    if (manualAllocation) {
      const resolvedPlayers = new Map(manualAllocation.players.map(player => [player.id,player]));
      for (const player of parsed.players) {
        const id = resolvePlayerId(playerIds,player.name);
        if (id && !resolvedPlayers.has(id)) resolvedPlayers.set(id,{id,display_name:player.name});
      }
      const choices = Object.fromEntries(manualAllocation.names.map(name => [name,ignoredNames.has(name) ? "__ignore__" : resolvePlayerId(playerIds,name) ?? ""]));
      const final = previewSignupAllocation(parsed,{...manualAllocation,players:[...resolvedPlayers.values()]},choices,true);
      if (final.draft.needs_review) throw new Error("Signup identities changed; review the allocation again.");
      Object.assign(parsed,final.parsed);
    }
    for (const collection of [parsed.players, parsed.payments, parsed.attendance, parsed.goals]) {
      for (const row of collection ?? []) {
        const name = row.name ?? row.playerName ?? row.scorerName;
        const matchedPlayerId = name ? resolvePlayerId(playerIds, name) : undefined;
        const matchedScorerId = row.scorerName ? resolvePlayerId(playerIds, row.scorerName) : undefined;
        const matchedAssistId = row.assistName ? resolvePlayerId(playerIds, row.assistName) : undefined;
        if (matchedPlayerId) row.matchedPlayerId = matchedPlayerId;
        if (matchedScorerId) row.matchedScorerId = matchedScorerId;
        if (matchedAssistId) row.matchedAssistId = matchedAssistId;
      }
    }
    for (const dropout of parsed.dropouts ?? []) {
      const matchedOriginalPlayerId = dropout.originalPlayerName ? resolvePlayerId(playerIds, dropout.originalPlayerName) : undefined;
      const matchedReplacementPlayerId = dropout.replacementPlayerName ? resolvePlayerId(playerIds, dropout.replacementPlayerName) : undefined;
      if (matchedOriginalPlayerId) dropout.matchedOriginalPlayerId = matchedOriginalPlayerId;
      if (matchedReplacementPlayerId) dropout.matchedReplacementPlayerId = matchedReplacementPlayerId;
    }

    if (!targetSeasonId && (parsed.players?.length || parsed.payments?.length)) {
      return { error: "Choose a target season or choose Create season before confirming this import." };
    }
    if (parsed.importType === "session_update" && !targetSessionId && hasSessionRows(parsed)) {
      return { error: "Choose a target session or choose Create session before confirming attendance, goals, or dropouts." };
    }
    normalizeImportedAttendanceStatuses(parsed, targetSession);

    let teamIds = new Map<string, string>();
    if (targetSessionId && parsed.teams?.length) {
      teamIds = await upsertSessionTeams({
        supabase,
        sessionId: targetSessionId,
        teams: parsed.teams,
        playerIds,
        actorId: profile.id
      });
    }
    if (targetSessionId && parsed.matches?.length) {
      teamIds = await upsertSessionMatches({
        supabase,
        sessionId: targetSessionId,
        matches: parsed.matches,
        teamIds,
        actorId: profile.id
      });
    }

    const { data: importRow, error } = await supabase
      .from("whatsapp_imports")
      .upsert({
        ...(linkedRun ? {id:linkedRun.id} : {}),
        organization_id: profile.organization_id,
        season_id: targetSeasonId,
        session_id: targetSessionId,
        raw_text: input.rawText,
        parsed_json: parsed,
        status: "confirmed",
        confidence: parsed.confidence,
        created_by: profile.id,
        confirmed_by: profile.id,
        confirmed_at: new Date().toISOString()
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    const pricing = targetSessionId ? await loadSessionPricing(supabase, targetSessionId) : null;
    const creditBeforeSession =
      targetSeasonId && targetSessionId
        ? await getCreditBeforeSession(supabase, targetSeasonId, targetSessionId)
        : new Map<string, number>();

    let importedPayments = 0;
    let existingPayments = 0;
    let skippedPayments = 0;
    for (const payment of parsed.payments ?? []) {
      if (!payment.matchedPlayerId || !targetSeasonId) continue;
      const sessionPrice = pricing ? pricing.rateFor(payment.matchedPlayerId).amount : null;
      const parsedAmount = Number(payment.amount ?? 0);
      const parsedSessionsCovered = Number(payment.sessionsCovered ?? 0);
      const amountSource = normalizeImportedPaymentAmountSource(payment);
      const explicitAmount = Boolean(Number.isFinite(parsedAmount) && parsedAmount > 0 && amountSource === "player_line");
      const note = String(payment.note ?? "");
      const pendingWithoutSent = /\bpending\b/i.test(note) && !/\bsent\b/i.test(note);
      const sentWithoutAmount = Boolean(
        parsed.importType === "session_update" &&
        !explicitAmount &&
        !pendingWithoutSent &&
        (/\bsent\b/i.test(note) || (amountSource === "inferred_session_price" && parsedSessionsCovered > 0))
      );
      if (sentWithoutAmount && sessionPrice != null && (creditBeforeSession.get(payment.matchedPlayerId) ?? 0) >= sessionPrice) {
        await supabase.from("audit_logs").insert({
          actor_id: profile.id,
          action: "payment_import_skipped_credit_available",
          entity_type: "payments",
          new_data: {
            player_id: payment.matchedPlayerId,
            session_id: targetSessionId,
            season_id: targetSeasonId,
            import_id: importRow?.id,
            credit_before_session: creditBeforeSession.get(payment.matchedPlayerId) ?? 0,
            session_price: sessionPrice,
            payment
          }
        });
        continue;
      }

      const paymentAmount = Number(explicitAmount ? parsedAmount : sentWithoutAmount ? sessionPrice : null);
      if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
        skippedPayments += 1;
        await supabase.from("audit_logs").insert({
          actor_id: profile.id,
          action: "payment_import_skipped_no_amount",
          entity_type: "payments",
          new_data: {
            player_id: payment.matchedPlayerId,
            session_id: parsed.importType === "session_update" ? targetSessionId : null,
            season_id: targetSeasonId,
            import_id: importRow?.id,
            session_price: sessionPrice,
            payment
          }
        });
        continue;
      }
      const sessionsCovered =
        (Number.isFinite(parsedSessionsCovered) && parsedSessionsCovered > 0 ? parsedSessionsCovered : null) ??
        (parsed.importType === "session_update" && !pricing?.tieredPricing ? sessionsCoveredFromAmount(paymentAmount, sessionPrice) : null);
      const paymentRow = await importPaymentOnce({
        supabase,
        seasonId: targetSeasonId,
        sessionId: parsed.importType === "session_update" ? targetSessionId : null,
        playerId: payment.matchedPlayerId,
        amount: paymentAmount,
        sessionsCovered,
        amountSource,
        paymentMethod: payment.paymentMethod || "e-transfer",
        note: payment.note,
        importId: importRow?.id,
        actorId: profile.id
      });
      if (!paymentRow) {
        existingPayments += 1;
        await supabase.from("audit_logs").insert({
          actor_id: profile.id,
          action: "payment_import_skipped_existing",
          entity_type: "payments",
          new_data: {
            player_id: payment.matchedPlayerId,
            session_id: parsed.importType === "session_update" ? targetSessionId : null,
            season_id: targetSeasonId,
            import_id: importRow?.id,
            payment
          }
        });
        continue;
      }

      const { error: ledgerError } = await supabase.from("ledger_entries").insert({
        season_id: targetSeasonId,
        player_id: payment.matchedPlayerId,
        session_id: parsed.importType === "session_update" ? targetSessionId : null,
        type: "payment_received",
        amount: paymentAmount,
        sessions_count: sessionsCovered,
        description: `WhatsApp import ${importRow?.id}: ${payment.note ?? ""}`,
        created_by: profile.id
      });
      if (ledgerError) throw new Error(ledgerError.message);
      importedPayments += 1;

      await supabase.from("audit_logs").insert({
        actor_id: profile.id,
        action: "payment_imported",
        entity_type: "payments",
        entity_id: paymentRow?.id,
        new_data: payment
      });
    }

    const nonBillable=(parsed.attendance??[]).filter((row:any)=>row.matchedPlayerId&&!['confirmed','played','replacement'].includes(normalizedImportedAttendanceStatus(row.status,targetSession))).map((row:any)=>row.matchedPlayerId);
    if(targetSessionId && nonBillable.length) {
      const charges=await supabase.from('session_player_charges').select('source,waiver_amount').eq('session_id',targetSessionId).in('player_id',nonBillable);
      if(charges.error)throw new Error(charges.error.message);
      if(charges.data?.some(row=>row.source!=='whatsapp_import'||Number(row.waiver_amount??0)>0))throw new Error('Non-billable players have manual or waived charges; review those fees before changing attendance');
    }
    for (const row of parsed.attendance ?? []) {
      if (!row.matchedPlayerId || !targetSessionId) continue;
      const {error:attendanceError}=await supabase.from("attendance").upsert(
        {
          session_id: targetSessionId,
          player_id: row.matchedPlayerId,
          status: normalizedImportedAttendanceStatus(row.status, targetSession),
          created_by: profile.id
        },
        { onConflict: "session_id,player_id" }
      );
      if(attendanceError)throw new Error(attendanceError.message);
    }

    for (const goal of parsed.goals ?? []) {
      if (!goal.matchedScorerId || !targetSessionId) continue;
      await upsertImportedGoal({
        supabase,
        session_id: targetSessionId,
        scorerId: goal.matchedScorerId,
        assistPlayerId: goal.matchedAssistId,
        sessionTeamId: goal.teamName ? teamIds.get(normalizeNameKey(goal.teamName)) : null,
        team: goal.team,
        goalCount: goal.count ?? 1,
        note: goal.note,
        actorId: profile.id
      });
    }
    if (targetSessionId) {
      await cleanupDuplicateGoalsForSession(supabase, targetSessionId);
    }

    for (const dropout of parsed.dropouts ?? []) {
      if (!dropout.matchedOriginalPlayerId || !targetSessionId) continue;
      const { error: dropoutError } = await supabase.from("dropouts").insert({
        session_id: targetSessionId,
        original_player_id: dropout.matchedOriginalPlayerId,
        replacement_player_id: dropout.matchedReplacementPlayerId,
        transfer_type: dropout.transferType ?? "manual_adjustment",
        notes: dropout.note,
        created_by: profile.id
      });
      if (dropoutError) throw new Error(dropoutError.message);
      if (dropout.matchedReplacementPlayerId) {
        await syncReplacementTeamAssignment({
          supabase,
          sessionId: targetSessionId,
          originalPlayerId: dropout.matchedOriginalPlayerId,
          replacementPlayerId: dropout.matchedReplacementPlayerId,
          actorId: profile.id
        });
      }
    }

    if (targetSessionId && parsed.attendance?.length) {
      await applySessionUsage({
        supabase,
        sessionId: targetSessionId,
        actorId: profile.id,
        source: "whatsapp_import"
      });
    }

    revalidatePath("/import-whatsapp");
    revalidatePath("/dashboard");
    revalidatePath("/payments");
    revalidatePath("/players");
    revalidatePath("/public/report");
    for (const playerId of new Set(playerIds.values())) {
      revalidatePath(`/players/${playerId}`);
    }
    revalidatePath("/reports/payments");
    revalidatePath("/reports/attendance");
    revalidatePath("/seasons");
    revalidatePath("/sessions");
    if (targetSessionId) {
      revalidatePath(`/sessions/${targetSessionId}`);
      revalidatePath(`/public/sessions/${targetSessionId}/teams`);
    }
    if(linkedRun) {
      const saved=await linkedClient!.from('signup_import_runs').update({status:'imported',session_id:targetSessionId,parsed_json:parsed,selections:{...Object.fromEntries(matches),...Object.fromEntries([...ignoredNames].map(name=>[name,'__ignore__']))},error:null,claim_until:null,updated_at:new Date().toISOString()}).eq('id',linkedRun.id).eq('claim_token',linkedToken);
      if(saved.error)throw new Error(saved.error.message);
      revalidatePath('/communications');
    }
    const paymentSummary = `${importedPayments} payments recorded, ${existingPayments} already recorded.`;
    const warning = skippedPayments
      ? ` ${skippedPayments} payments skipped because no valid player-specific amount was confirmed. Review the payment rows before retrying.`
      : undefined;
    return { success: true, message: `WhatsApp import confirmed. ${paymentSummary}`, warning, sessionId:targetSessionId };
  } catch (error) {
    if(linkedRun && linkedClient && linkedToken)await linkedClient.from('signup_import_runs').update({status:'needs_review',error:error instanceof Error?error.message:'Import failed',claim_until:null}).eq('id',linkedRun.id).eq('claim_token',linkedToken).eq('status','reading');
    return { error: friendlyImportError(error, "confirm") };
  }
}

function unauthorizedImportMessage(profile: {
  email?: string | null;
  role?: string | null;
  authUserEmail?: string | null;
  authError?: string | null;
  profileError?: string | null;
} | null) {
  if (profile?.authError) {
    return `Unauthorized. Supabase auth error: ${profile.authError}. Log in again.`;
  }

  if (profile?.profileError) {
    return `Unauthorized. Logged in as ${profile.authUserEmail ?? "unknown email"}, but profile lookup failed: ${profile.profileError}`;
  }

  if (!profile) {
    return "Unauthorized. No logged-in profile was found. Log out, log back in, then run seed again if needed.";
  }

  return `Unauthorized. Logged in as ${profile.email ?? "unknown email"} with role "${profile.role ?? "none"}". WhatsApp import requires admin role.`;
}

function friendlyImportError(error: unknown, step: "parse" | "confirm") {
  const message = error instanceof Error ? error.message : String(error);
  const prefix = step === "parse" ? "Could not parse the WhatsApp message." : "Could not confirm the WhatsApp import.";

  if (/invalid input syntax for type time|invalid imported time/i.test(message)) {
    return `${prefix} One of the parsed time values is not valid. Review the session start/end time fields and use HH:MM format, or leave them blank.`;
  }

  if (/invalid input syntax for type date/i.test(message)) {
    return `${prefix} One of the parsed date values is not valid. Review the season/session date fields and use YYYY-MM-DD format.`;
  }

  if (/uuid/i.test(message)) {
    return `${prefix} A required season, session, or player selection is missing or invalid. Review the dropdown selections and try again.`;
  }

  if (/duplicate key/i.test(message)) {
    return `${prefix} Some of this information already exists. Review the selected season/session and imported names, then try again.`;
  }

  if (/permission denied|row-level security|violates row-level security/i.test(message)) {
    return `${prefix} Your account does not have database permission for this action. Make sure your profile role is admin and the migration grants were applied.`;
  }

  if (/Parsed session needs a date/i.test(message)) {
    return `${prefix} A new session needs a session date. Add it in the Review and fix section, or choose an existing session.`;
  }

  if (/Choose or create a target season/i.test(message)) {
    return `${prefix} A new session needs a target season. Choose an existing season or create the season from the parsed details.`;
  }

  return `${prefix} ${message || "Review the parsed details and try again."}`;
}

async function getSessionStatusForImport(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, sessionId: string) {
  const { data, error } = await supabase
    .from("sessions")
    .select("session_date,status")
    .eq("id", sessionId)
    .single();
  if (error) throw new Error(error.message);
  return data as { session_date: string; status: string | null } | null;
}

function normalizeImportedAttendanceStatuses(parsed: any, session: { session_date: string; status: string | null } | null) {
  for (const row of parsed.attendance ?? []) {
    row.status = normalizedImportedAttendanceStatus(row.status, session);
  }
}

function normalizedImportedAttendanceStatus(status: string | null | undefined, session: { session_date: string; status: string | null } | null) {
  if (status !== "played") return status ?? "confirmed";
  if (!session) return "played";
  return isSessionEffectivelyPlayed(session) ? "played" : "confirmed";
}

function isSessionEffectivelyPlayed(session: { session_date: string; status: string | null }) {
  return session.status === "completed" || String(session.session_date) < currentDateString();
}

function currentDateString() {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "America/Toronto",
    year: "numeric"
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

async function resolveTargetSeasonId({
  supabase,
  requestedSeasonId,
  parsed,
  formData,
  actorId,
  organizationId,
  programId
}: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  requestedSeasonId?: string;
  parsed: any;
  formData: FormData;
  actorId: string;
  organizationId: string;
  programId: string;
}) {
  if (!requestedSeasonId) return undefined;
  if (requestedSeasonId !== "__create__") {
    // Weekly automation supplies no season-edit fields. Preserve its configuration.
    const changes: Record<string, unknown> = {};
    if (formData.has("createSeasonName") && formValue(formData,"createSeasonName")) changes.name=formValue(formData,"createSeasonName");
    if (formData.has("createSeasonStartDate")) changes.start_date=nullableFormValue(formData,"createSeasonStartDate");
    if (formData.has("createSeasonEndDate")) changes.end_date=nullableFormValue(formData,"createSeasonEndDate");
    if (formData.has("createSeasonTotalSessions")) changes.total_planned_sessions=numberValue(formData,"createSeasonTotalSessions") ?? null;
    if (formData.has("createSeasonPricePerSession")) changes.price_per_session=numberValue(formData,"createSeasonPricePerSession") ?? 0;
    if (Object.keys(changes).length) {
      const { error } = await supabase.from("seasons").update(changes).eq("id",requestedSeasonId);
      if (error) throw new Error(error.message);
    }
    return requestedSeasonId;
  }

  const name = formValue(formData, "createSeasonName") || parsed.season?.name || "Imported season";
  const pricePerSession = numberValue(formData, "createSeasonPricePerSession") ?? parsed.season?.pricePerSession ?? parsed.session?.pricePerSession ?? 0;

  const { data, error } = await supabase
    .from("seasons")
    .insert({
      organization_id: organizationId,
      program_id: programId,
      name,
      start_date: formValue(formData, "createSeasonStartDate") || parsed.season?.startDate || parsed.session?.date || null,
      end_date: formValue(formData, "createSeasonEndDate") || parsed.season?.endDate || null,
      total_planned_sessions: numberValue(formData, "createSeasonTotalSessions") ?? parsed.season?.totalSessions ?? parsed.session?.totalSessions ?? null,
      price_per_session: pricePerSession,
      status: "active",
      notes: "Created from WhatsApp import",
      created_by: actorId
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id;
}

async function resolveTargetSessionId({
  supabase,
  requestedSessionId,
  seasonId,
  parsed,
  formData,
  actorId,
  organizationId
}: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  requestedSessionId?: string;
  seasonId?: string;
  parsed: any;
  formData: FormData;
  actorId: string;
  organizationId: string;
}) {
  if (!requestedSessionId) return undefined;
  if (requestedSessionId !== "__create__") {
    const location = nullableFormValue(formData, "createSessionLocation");
    const current = await supabase.from("sessions").select("playground_id,location").eq("id",requestedSessionId).eq("organization_id",organizationId).single();
    if (current.error) throw new Error(current.error.message);
    const preserve = Boolean(current.data?.playground_id && formValue(formData,"changePlayground") !== "yes" && !formValue(formData,"createSessionPlaygroundId"));
    const playground = preserve ? undefined : await findExistingPlayground(supabase, location ?? "", organizationId, parsed.rawText, formValue(formData,"createSessionPlaygroundId"));
    const sessionDate = formValue(formData, "createSessionDate") || parsed.session?.date;
    if (!sessionDate) throw new Error("Parsed session needs a date before it can be updated.");
    const duration = formValue(formData, "createSessionDuration");
    const updatePayload: Record<string, unknown> = {
      ...importedSessionRateOverrides(formData),
      playground_id: preserve ? current.data.playground_id : playground?.id ?? null,
      name: formValue(formData, "createSessionName") || importedSessionName(sessionDate),
      session_date: sessionDate,
      location: preserve ? current.data.location : playground?.name ?? location,
      start_time: normalizeImportedTime(nullableFormValue(formData, "createSessionStartTime")) ?? null,
      end_time: normalizeImportedTime(nullableFormValue(formData, "createSessionEndTime")) ?? null,
      ...(formData.has("createSessionPricePerSession") ? {price_per_session: numberValue(formData, "createSessionPricePerSession") ?? null} : {}),
      ...(numberValue(formData, "createSessionPackageNumber") != null ? {package_session_number: numberValue(formData, "createSessionPackageNumber")} : {})
    };
    if (seasonId) updatePayload.season_id = seasonId;
    if (duration) updatePayload.notes = `Duration: ${duration}. Updated from WhatsApp import.`;
    const { error } = await supabase
      .from("sessions")
      .update(updatePayload)
      .eq("id", requestedSessionId);
    if (error) throw new Error(error.message);
    return requestedSessionId;
  }
  if (!seasonId) throw new Error("Choose or create a target season before creating a session.");

  const sessionDate = formValue(formData, "createSessionDate") || parsed.session?.date;
  if (!sessionDate) throw new Error("Parsed session needs a date before it can be created.");

  const duration = formValue(formData, "createSessionDuration") || parsed.session?.duration;
  const location = formValue(formData, "createSessionLocation") || parsed.session?.location || null;
  const playground = await findExistingPlayground(supabase, location ?? "", organizationId, parsed.rawText, formValue(formData,"createSessionPlaygroundId"));
  const { data, error } = await supabase
    .from("sessions")
    .insert({
      season_id: seasonId,
      playground_id: playground?.id ?? null,
      name: formValue(formData, "createSessionName") || importedSessionName(sessionDate),
      session_date: sessionDate,
      location: playground?.name ?? location,
      start_time: normalizeImportedTime(formData.has("createSessionStartTime") ? nullableFormValue(formData, "createSessionStartTime") : parsed.session?.startTime) ?? null,
      end_time: normalizeImportedTime(formData.has("createSessionEndTime") ? nullableFormValue(formData, "createSessionEndTime") : parsed.session?.endTime) ?? null,
      price_per_session: numberValue(formData, "createSessionPricePerSession") ?? parsed.session?.pricePerSession ?? null,
      package_session_number: numberValue(formData, "createSessionPackageNumber") ?? null,
      ...importedSessionRateOverrides(formData),
      status: "scheduled",
      notes: duration ? `Duration: ${duration}. Created from WhatsApp import.` : "Created from WhatsApp import",
      created_by: actorId
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id;
}

function importedSessionRateOverrides(formData: FormData) {
  const values: Record<string, number | null> = {};
  if (formData.has("createSessionMemberRateOverride")) values.member_rate_override = sessionRateOverrideSchema.parse(formData.get("createSessionMemberRateOverride"));
  if (formData.has("createSessionDropInRateOverride")) values.drop_in_rate_override = sessionRateOverrideSchema.parse(formData.get("createSessionDropInRateOverride"));
  return values;
}

function formValue(formData: FormData, key: string) {
  const value = String(formData.get(key) ?? "").trim();
  return value || undefined;
}

function nullableFormValue(formData: FormData, key: string) {
  const value = String(formData.get(key) ?? "").trim();
  return value || null;
}

function numberValue(formData: FormData, key: string) {
  const value = formValue(formData, key);
  if (value == null) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

async function findExistingPlayground(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  name: string,
  organizationId: string,
  rawText?: string,
  selectedId?: string
) {
  const { data, error } = await supabase.from("playgrounds").select("id,name").eq("organization_id", organizationId).limit(1000);
  if (error) throw new Error(error.message);
  if ((data?.length ?? 0) >= 1000) throw new Error("Playground scope exceeds the safe matching limit.");
  if (selectedId) {
    const selected = data?.find(p=>p.id===selectedId);
    if (!selected) throw new Error("Selected playground is unavailable in this organization.");
    return selected;
  }
  const candidates = importPlaygroundCandidates(name,data ?? [],rawText);
  if (candidates.length > 1) throw new Error("Multiple playgrounds match. Select the correct playground before confirming.");
  return candidates[0];
}

async function importPaymentOnce({
  supabase,
  seasonId,
  sessionId,
  playerId,
  amount,
  sessionsCovered,
  amountSource,
  paymentMethod,
  note,
  importId,
  actorId
}: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  seasonId: string;
  sessionId: string | null | undefined;
  playerId: string;
  amount: number;
  sessionsCovered: number | null;
  amountSource?: "player_line" | "inferred_session_price" | "general_context";
  paymentMethod?: string;
  note?: string;
  importId?: string;
  actorId: string;
}) {
  if (sessionId) {
    const { data: existingLedgers, error: existingLedgerError } = await supabase
      .from("ledger_entries")
      .select("id,amount,sessions_count")
      .eq("season_id", seasonId)
      .eq("session_id", sessionId)
      .eq("player_id", playerId)
      .eq("type", "payment_received");
    if (existingLedgerError) throw new Error(existingLedgerError.message);
    const alreadyImported = (existingLedgers ?? []).some((entry) => {
      if (amountSource !== "player_line") return true;
      return sameMoney(entry.amount, amount) && sameSessions(entry.sessions_count, sessionsCovered);
    });
    if (alreadyImported) return null;
  } else {
    const { data: existingPayments, error: existingPaymentError } = await supabase
      .from("payments")
      .select("id,amount,sessions_covered,reference_note")
      .eq("season_id", seasonId)
      .eq("player_id", playerId)
      .eq("amount", amount);
    if (existingPaymentError) throw new Error(existingPaymentError.message);
    const noteFingerprint = paymentNoteFingerprint(note);
    const alreadyImported = (existingPayments ?? []).some((payment) => {
      if (!sameMoney(payment.amount, amount) || !sameSessions(payment.sessions_covered, sessionsCovered)) return false;
      const existingFingerprint = paymentNoteFingerprint(payment.reference_note);
      return !noteFingerprint || existingFingerprint === noteFingerprint;
    });
    if (alreadyImported) return null;
  }

  const { data: paymentRow, error: paymentError } = await supabase
    .from("payments")
    .insert({
      season_id: seasonId,
      session_id: sessionId,
      player_id: playerId,
      amount,
      sessions_covered: sessionsCovered,
      payment_method: paymentMethod || "e-transfer",
      reference_note: `WhatsApp import ${importId}: ${note ?? ""}`,
      created_by: actorId
    })
    .select("id")
    .single();
  if (paymentError) throw new Error(paymentError.message);

  return paymentRow;
}

async function getCreditBeforeSession(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  seasonId: string,
  sessionId: string
) {
  const { data, error } = await supabase
    .from("ledger_entries")
    .select("player_id,type,amount,session_id")
    .eq("season_id", seasonId);
  if (error) throw new Error(error.message);

  const creditByPlayer = new Map<string, number>();
  for (const entry of data ?? []) {
    if (entry.session_id === sessionId) continue;
    const amount = Number(entry.amount ?? 0);
    const current = creditByPlayer.get(entry.player_id) ?? 0;

    if (["payment_received", "credit_added", "credit_transferred_in", "debt_transferred_out"].includes(entry.type)) {
      creditByPlayer.set(entry.player_id, current + amount);
    }

    if (["session_used", "credit_transferred_out", "refund_paid", "debt_transferred_in"].includes(entry.type)) {
      creditByPlayer.set(entry.player_id, current - amount);
    }
  }

  return creditByPlayer;
}

async function upsertImportedGoal({
  supabase,
  session_id,
  scorerId,
  assistPlayerId,
  sessionTeamId,
  team,
  goalCount,
  note,
  actorId
}: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  session_id: string;
  scorerId: string;
  assistPlayerId?: string;
  sessionTeamId?: string | null;
  team?: "A" | "B";
  goalCount: number;
  note?: string;
  actorId: string;
}) {
  let query = supabase
    .from("goals")
    .select("id")
    .eq("session_id", session_id)
    .eq("scorer_id", scorerId);

  query = sessionTeamId ? query.eq("session_team_id", sessionTeamId) : query.is("session_team_id", null);
  query = team ? query.eq("team", team) : query.is("team", null);

  const { data: existingGoals, error: existingError } = await query.order("created_at", { ascending: true });
  if (existingError) throw new Error(existingError.message);

  const payload = {
    session_id,
    scorer_id: scorerId,
    assist_player_id: assistPlayerId,
    session_team_id: sessionTeamId ?? null,
    team,
    goal_count: goalCount,
    notes: note,
    created_by: actorId
  };

  const existingGoal = existingGoals?.[0];
  if (existingGoal) {
    const duplicateGoalIds = (existingGoals ?? []).slice(1).map((goal) => goal.id);
    const { error } = await supabase
      .from("goals")
      .update({
        assist_player_id: assistPlayerId,
        session_team_id: sessionTeamId ?? null,
        team,
        goal_count: goalCount,
        notes: note
      })
      .eq("id", existingGoal.id);
    if (error) throw new Error(error.message);

    if (duplicateGoalIds.length) {
      const { error: deleteError } = await supabase.from("goals").delete().in("id", duplicateGoalIds);
      if (deleteError) throw new Error(deleteError.message);
    }
    return;
  }

  const { error } = await supabase.from("goals").insert(payload);
  if (error) throw new Error(error.message);
}

async function cleanupDuplicateGoalsForSession(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  sessionId: string
) {
  const { data, error } = await supabase
    .from("goals")
    .select("id,match_id,scorer_id,assist_player_id,session_team_id,team,goal_count,notes,created_at,updated_at")
    .eq("session_id", sessionId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const grouped = new Map<string, any[]>();
  for (const goal of data ?? []) {
    const key = [goal.match_id ?? "", goal.scorer_id, goal.session_team_id ?? "", goal.team ?? "", goal.assist_player_id ?? ""].join(":");
    grouped.set(key, [...(grouped.get(key) ?? []), goal]);
  }

  for (const goals of grouped.values()) {
    if (!goals || goals.length < 2) continue;
    const keeper = goals[0];
    const latest = goals.reduce((current, goal) =>
      String(goal.updated_at ?? goal.created_at) > String(current.updated_at ?? current.created_at) ? goal : current
    );
    const duplicateIds = goals.slice(1).map((goal) => goal.id);

    const { error: updateError } = await supabase
      .from("goals")
      .update({
        goal_count: latest.goal_count,
        notes: latest.notes
      })
      .eq("id", keeper.id);
    if (updateError) throw new Error(updateError.message);

    const { error: deleteError } = await supabase.from("goals").delete().in("id", duplicateIds);
    if (deleteError) throw new Error(deleteError.message);
  }
}

function sessionsCoveredFromAmount(amount: number, sessionPrice: number | null) {
  if (!sessionPrice) return 1;
  return Number((amount / sessionPrice).toFixed(2));
}

function sameMoney(left: unknown, right: unknown) {
  return Math.abs(Number(left ?? 0) - Number(right ?? 0)) < 0.01;
}

function sameSessions(left: unknown, right: unknown) {
  return Math.abs(Number(left ?? 0) - Number(right ?? 0)) < 0.01;
}

function paymentNoteFingerprint(note: unknown) {
  return String(note ?? "")
    .replace(/WhatsApp import [0-9a-f-]+:/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function removeIgnoredRows(parsed: any, ignoredNames: Set<string>) {
  if (!ignoredNames.size) return;

  parsed.players = (parsed.players ?? []).filter((player: any) => !ignoredNames.has(player.name));
  parsed.payments = (parsed.payments ?? []).filter((payment: any) => !ignoredNames.has(payment.playerName));
  parsed.attendance = (parsed.attendance ?? []).filter((row: any) => !ignoredNames.has(row.playerName));
  parsed.goals = (parsed.goals ?? []).filter(
    (goal: any) => !ignoredNames.has(goal.scorerName) && (!goal.assistName || !ignoredNames.has(goal.assistName))
  );
  parsed.dropouts = (parsed.dropouts ?? []).filter(
    (dropout: any) =>
      !ignoredNames.has(dropout.originalPlayerName) &&
      (!dropout.replacementPlayerName || !ignoredNames.has(dropout.replacementPlayerName))
  );
  parsed.teams = (parsed.teams ?? [])
    .map((team: any) => ({
      ...team,
      captainName: team.captainName && !ignoredNames.has(team.captainName) ? team.captainName : undefined,
      players: (team.players ?? []).filter((playerName: string) => !ignoredNames.has(playerName))
    }))
    .filter((team: any) => team.players.length || team.captainName);

  parsed.warnings = [
    ...(parsed.warnings ?? []),
    ...Array.from(ignoredNames).map((name) => `Ignored parsed name during confirmation: ${name}.`)
  ];
}

function sanitizeParsedNames(parsed: any) {
  parsed.players = dedupeByName(
    (parsed.players ?? [])
      .map((player: any) => ({ ...player, name: cleanImportedPlayerName(player.name) }))
      .filter((player: any) => player.name),
    "name"
  );
  parsed.payments = dedupeByName(
    (parsed.payments ?? [])
      .map((payment: any) => ({ ...payment, playerName: cleanImportedPlayerName(payment.playerName) }))
      .filter((payment: any) => payment.playerName),
    "playerName"
  );
  parsed.attendance = dedupeAttendanceRows(
    (parsed.attendance ?? [])
      .map((row: any) => ({ ...row, playerName: cleanImportedPlayerName(row.playerName) }))
      .filter((row: any) => row.playerName)
  );
  parsed.dropouts = (parsed.dropouts ?? [])
    .map((dropout: any) => ({
      ...dropout,
      originalPlayerName: cleanImportedPlayerName(dropout.originalPlayerName),
      replacementPlayerName: dropout.replacementPlayerName ? cleanImportedPlayerName(dropout.replacementPlayerName) : undefined
    }))
    .filter((dropout: any) => dropout.originalPlayerName);
  parsed.goals = (parsed.goals ?? [])
    .map((goal: any) => ({
      ...goal,
      scorerName: cleanImportedPlayerName(goal.scorerName),
      assistName: goal.assistName ? cleanImportedPlayerName(goal.assistName) : undefined
    }))
    .filter((goal: any) => goal.scorerName);
  parsed.teams = (parsed.teams ?? []).map((team: any) => ({
    ...team,
    captainName: team.captainName ? cleanImportedPlayerName(team.captainName) : undefined,
    players: (team.players ?? []).map(cleanImportedPlayerName).filter(Boolean)
  }));
  parsed.matches = (parsed.matches ?? [])
    .map((match: any) => ({
      ...match,
      matchNumber: Number(match.matchNumber),
      teamAName: String(match.teamAName ?? "").trim(),
      teamBName: String(match.teamBName ?? "").trim(),
      teamAScore: Number(match.teamAScore),
      teamBScore: Number(match.teamBScore)
    }))
    .filter((match: any) =>
      Number.isFinite(match.matchNumber) &&
      match.teamAName &&
      match.teamBName &&
      Number.isFinite(match.teamAScore) &&
      Number.isFinite(match.teamBScore)
    );
}

function applyDropoutAttendanceOverrides(parsed: any) {
  const originals = new Set<string>();
  const replacements = new Set<string>();

  for (const dropout of parsed.dropouts ?? []) {
    const originalName = cleanImportedPlayerName(dropout.originalPlayerName);
    const replacementName = dropout.replacementPlayerName ? cleanImportedPlayerName(dropout.replacementPlayerName) : undefined;
    if (originalName) originals.add(normalizeNameKey(originalName));
    if (replacementName) replacements.add(normalizeNameKey(replacementName));
  }

  if (!originals.size && !replacements.size) return;

  const byPlayer = new Map<string, any>();
  for (const row of parsed.attendance ?? []) {
    const key = normalizeNameKey(row.playerName);
    if (!key) continue;
    byPlayer.set(key, {
      ...row,
      status: originals.has(key) ? "dropped" : replacements.has(key) ? "replacement" : row.status,
      confidence: originals.has(key) || replacements.has(key) ? "high" : row.confidence
    });
  }

  for (const dropout of parsed.dropouts ?? []) {
    const originalName = cleanImportedPlayerName(dropout.originalPlayerName);
    const replacementName = dropout.replacementPlayerName ? cleanImportedPlayerName(dropout.replacementPlayerName) : undefined;
    if (originalName) {
      byPlayer.set(normalizeNameKey(originalName), {
        playerName: originalName,
        status: "dropped",
        confidence: "high"
      });
    }
    if (replacementName) {
      byPlayer.set(normalizeNameKey(replacementName), {
        playerName: replacementName,
        status: "replacement",
        confidence: "high"
      });
    }
  }

  parsed.attendance = Array.from(byPlayer.values());
}

function cleanImportedPlayerName(name: string | null | undefined) {
  return normalizePlayerName(
    String(name ?? "")
      .replace(/\((?:sent|pending|dropped|replaced|replacement|balance will remain)\)/gi, " ")
      .replace(/\b(?:sent|pending|dropped|replaced|replacement|balance will remain)\b/gi, " ")
      .replace(/[^\p{L}\p{M}\s.'-]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function dedupeByName<T extends Record<string, any>>(rows: T[], key: keyof T) {
  const deduped = new Map<string, T>();
  for (const row of rows) {
    const normalized = normalizeNameKey(String(row[key] ?? ""));
    if (!normalized || deduped.has(normalized)) continue;
    deduped.set(normalized, row);
  }
  return Array.from(deduped.values());
}

function dedupeAttendanceRows(rows: any[]) {
  const deduped = new Map<string, any>();
  for (const row of rows) {
    const key = normalizeNameKey(row.playerName);
    const existing = deduped.get(key);
    if (!existing || attendanceStatusPriority(row.status) > attendanceStatusPriority(existing.status)) deduped.set(key, row);
  }
  return Array.from(deduped.values());
}

function attendanceStatusPriority(status: string) {
  if (status === "dropped" || status === "absent" || status === "waitlisted") return 4;
  if (status === "replacement") return 3;
  if (status === "played") return 2;
  if (status === "confirmed") return 1;
  return 0;
}

function ensureSentPaymentsAreParsed(parsed: any) {
  if (parsed.importType !== "session_update" || !parsed.rawText) return;

  const existingPayments = new Set((parsed.payments ?? []).map((payment: any) => normalizeNameKey(payment.playerName)));
  const knownNames = new Set([
    ...(parsed.players ?? []).map((player: any) => normalizeNameKey(player.name)),
    ...(parsed.attendance ?? []).map((row: any) => normalizeNameKey(row.playerName))
  ]);

  for (const line of String(parsed.rawText).split(/\r?\n/)) {
    if (!/\bsent\b/i.test(line)) continue;
    const name = extractSentPaymentName(line);
    if (!name) continue;

    const key = normalizeNameKey(name);
    if (existingPayments.has(key)) continue;

    parsed.payments ??= [];
    parsed.payments.push({
      playerName: name,
      sessionsCovered: 1,
      amountSource: "inferred_session_price",
      paymentMethod: "e-transfer",
      note: line.trim(),
      confidence: "high"
    });
    existingPayments.add(key);

    if (!knownNames.has(key)) {
      parsed.players ??= [];
      parsed.players.push({ name, confidence: "medium" });
      if (parsed.importType === "session_update") {
        parsed.attendance ??= [];
        parsed.attendance.push({ playerName: name, status: "confirmed", confidence: "medium" });
      }
      knownNames.add(key);
    }
  }
}

function extractSentPaymentName(line: string) {
  const cleaned = line
    .replace(/^\s*\d{1,3}[.)]?\s*/u, "")
    .replace(/[\u2007\u2060\u034f]/g, " ")
    .trim();
  const match = cleaned.match(/^(.+?)(?:\s*[-–:]\s*)?\bsent\b/i);
  const rawName = match?.[1]?.replace(/[^\p{L}\p{M}\s.'-]/gu, " ").replace(/\s+/g, " ").trim();
  if (!rawName || /\b(payment|interac|etransfer|e-transfer|money|amount)\b/i.test(rawName)) return undefined;
  return normalizePlayerName(rawName);
}

function ensureTeamPlayersAreParsedPlayers(parsed: any) {
  const existing = new Set((parsed.players ?? []).map((player: any) => normalizeNameKey(player.name)));
  for (const team of parsed.teams ?? []) {
    for (const playerName of teamMemberNames(team)) {
      const key = normalizeNameKey(playerName);
      if (existing.has(key)) continue;
      parsed.players ??= [];
      parsed.players.push({ name: normalizePlayerName(playerName), confidence: team.confidence ?? "medium" });
      existing.add(key);
    }
  }
}

function ensureTeamPlayersAreAttendance(parsed: any) {
  if (parsed.importType !== "session_update") return;
  const existing = new Set((parsed.attendance ?? []).map((row: any) => normalizeNameKey(row.playerName)));
  for (const team of parsed.teams ?? []) {
    for (const playerName of teamMemberNames(team)) {
      const key = normalizeNameKey(playerName);
      if (existing.has(key)) continue;
      parsed.attendance ??= [];
      parsed.attendance.push({ playerName: normalizePlayerName(playerName), status: "confirmed", confidence: team.confidence ?? "medium" });
      existing.add(key);
    }
  }
}

function ensureParsedPlayersAreAttendance(parsed: any, hasTargetSession = false) {
  if (parsed.importType !== "session_update" && !hasTargetSession) return;
  const existing = new Set((parsed.attendance ?? []).map((row: any) => normalizeNameKey(row.playerName)));
  for (const player of parsed.players ?? []) {
    const playerName = cleanImportedPlayerName(player.name);
    const key = normalizeNameKey(playerName);
    if (!key || existing.has(key)) continue;
    parsed.attendance ??= [];
    parsed.attendance.push({ playerName, status: "confirmed", confidence: player.confidence ?? "medium" });
    existing.add(key);
  }
}

function ensureRawTextWaitlistAttendance(parsed: any) {
  if (!parsed.rawText) return;
  const waitlistedNames = extractWaitlistRosterNames(String(parsed.rawText));
  if (!waitlistedNames.length) return;

  const existingPlayers = new Set((parsed.players ?? []).map((player: any) => normalizeNameKey(player.name)));
  const attendanceByPlayer = new Map((parsed.attendance ?? []).map((row: any) => [normalizeNameKey(row.playerName), row]));
  for (const playerName of waitlistedNames) {
    const key = normalizeNameKey(playerName);
    if (!key) continue;
    if (!existingPlayers.has(key)) {
      parsed.players ??= [];
      parsed.players.push({ name: playerName, confidence: "medium" });
      existingPlayers.add(key);
    }
    attendanceByPlayer.set(key, {
      ...(attendanceByPlayer.get(key) ?? {}),
      playerName,
      status: "waitlisted",
      confidence: "high"
    });
  }
  parsed.attendance = Array.from(attendanceByPlayer.values());
}

function extractWaitlistRosterNames(rawText: string) {
  const names: string[] = [];
  let inWaitlist = false;
  for (const rawLine of rawText.split(/\r?\n/)) {
    // Normalize every heading, not only Waitlist, so formatted Address/Location
    // headings terminate the list before street numbers can be read as players.
    const line = rawLine.replace(/[*_\u200b-\u200f\u2060\ufeff]/g, "").trim();
    if (!line) continue;
    if (/^(?:wait\s*list|waitlist|waiting list)(?:\s*\([^)]*\))?\s*:?\s*$/i.test(line)) {
      inWaitlist = true;
      continue;
    }
    if (/^(?:head\s*count|headcount|confirmed|confirmed players|players|address|location|venue|interac|payment)\s*:?\s*/i.test(line)) {
      inWaitlist = false;
      continue;
    }
    if (!inWaitlist) continue;
    const match = line.match(/^\s*\d{1,3}(?:[.)]\s*|\s+)[^\p{L}\p{N}]*(.+)$/u);
    if (!match) continue;
    const rawName = match[1]
      .replace(/\([^)]*\)/g, " ")
      .replace(/\[[^\]]*]/g, " ")
      .replace(/\s*[-–].*$/u, " ")
      .replace(/[^\p{L}\p{M}\s.'-]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    const playerName = cleanImportedPlayerName(rawName);
    if (playerName) names.push(playerName);
  }
  return names;
}

function ensureMatchTeamsAreParsedTeams(parsed: any) {
  const existing = new Set((parsed.teams ?? []).map((team: any) => normalizeNameKey(getTeamName(team))));
  for (const match of parsed.matches ?? []) {
    for (const teamName of [match.teamAName, match.teamBName]) {
      const key = normalizeNameKey(teamName);
      if (!key || existing.has(key)) continue;
      parsed.teams ??= [];
      parsed.teams.push({ name: teamName, label: teamName, players: [], confidence: match.confidence ?? "medium" });
      existing.add(key);
    }
  }
}

function hasSessionRows(parsed: any) {
  return Boolean(parsed.attendance?.length || parsed.goals?.length || parsed.dropouts?.length || parsed.matches?.length);
}

async function resolveImportedPlayers({
  supabase,
  parsedPlayers,
  matches,
  updatePlayerNames,
  actorId,
  organizationId
}: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  parsedPlayers: Array<{ name: string; matchedPlayerId?: string }>;
  matches: Map<string, string>;
  updatePlayerNames: Set<string>;
  actorId: string;
  organizationId: string;
}) {
  const playerIds = new Map<string, string>();
  const [{ data: existingPlayers, error }, { data: aliases, error: aliasError }] = await Promise.all([
    supabase.from("players").select("id,display_name").eq("organization_id", organizationId),
    supabase.from("player_aliases").select("player_id,alias_name,normalized_alias").eq("organization_id", organizationId)
  ]);
  if (error) throw new Error(error.message);
  if (aliasError) throw new Error(aliasError.message);

  assertImportIdentitySelections(parsedPlayers.map(player => player.name), existingPlayers ?? [], aliases ?? [], matches);

  const existingByName = new Map(
    (existingPlayers ?? []).map((player) => [normalizePlayerName(player.display_name), player.id])
  );
  const existingByAlias = new Map((aliases ?? []).map((alias) => [alias.normalized_alias, alias.player_id]));

  for (const player of parsedPlayers) {
    if (matches.has(player.name)) {
      const matchedPlayerId = matches.get(player.name)!;
      if (!(existingPlayers ?? []).some(existing => existing.id === matchedPlayerId)) throw new Error("Matched player does not belong to this organization.");
      await rememberPlayerAlias({
        supabase,
        playerId: matchedPlayerId,
        aliasName: player.name,
        actorId,
        organizationId
      });
      if (updatePlayerNames.has(player.name)) {
        const displayName = normalizePlayerName(player.name);
        const { error: updateError } = await supabase.from("players").update({ display_name: displayName }).eq("id", matchedPlayerId);
        if (updateError) throw new Error(updateError.message);
        existingByName.set(displayName, matchedPlayerId);
      }
      setPlayerId(playerIds, player.name, matchedPlayerId);
      continue;
    }

    const normalizedName = normalizePlayerName(player.name);
    const existingId = existingByName.get(normalizedName);
    if (existingId) {
      setPlayerId(playerIds, player.name, existingId);
      continue;
    }

    const aliasId = existingByAlias.get(normalizeNameKey(player.name));
    if (aliasId) {
      await rememberPlayerAlias({
        supabase,
        playerId: aliasId,
        aliasName: player.name,
        actorId,
        organizationId
      });
      setPlayerId(playerIds, player.name, aliasId);
      continue;
    }

    const { data: created, error: createError } = await supabase
      .from("players")
      .insert({ organization_id: organizationId, display_name: normalizedName, status: "active", notes: "Created from WhatsApp import" })
      .select("id")
      .single();
    if (createError) throw new Error(createError.message);
    setPlayerId(playerIds, player.name, created.id);
    existingByName.set(normalizedName, created.id);
    await rememberPlayerAlias({
      supabase,
      playerId: created.id,
      aliasName: player.name,
      actorId,
      organizationId
    });
  }

  return playerIds;
}

async function rememberPlayerAlias({
  supabase,
  playerId,
  aliasName,
  actorId,
  organizationId
}: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  playerId: string;
  aliasName: string;
  actorId: string;
  organizationId: string;
}) {
  const normalizedAlias = normalizeNameKey(aliasName);
  const { data: existing, error: existingError } = await supabase
    .from("player_aliases")
    .select("id,match_count")
    .eq("normalized_alias", normalizedAlias)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (existingError) throw new Error(existingError.message);

  if (existing) {
    const { error } = await supabase
      .from("player_aliases")
      .update({
        player_id: playerId,
        alias_name: normalizePlayerName(aliasName),
        match_count: Number(existing.match_count ?? 0) + 1,
        last_used_at: new Date().toISOString(),
        created_by: actorId
      })
      .eq("id", existing.id);
    if (error) throw new Error(error.message);
    return;
  }

  const { error } = await supabase
    .from("player_aliases")
    .insert({
      player_id: playerId,
      alias_name: normalizePlayerName(aliasName),
      normalized_alias: normalizedAlias,
      organization_id: organizationId,
      created_by: actorId,
      last_used_at: new Date().toISOString()
    });
  if (error) throw new Error(error.message);
}

function setPlayerId(playerIds: Map<string, string>, name: string, id: string) {
  playerIds.set(name, id);
  playerIds.set(normalizePlayerName(name), id);
  playerIds.set(normalizeNameKey(name), id);
}

async function upsertSessionTeams({
  supabase,
  sessionId,
  teams,
  playerIds,
  actorId
}: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  sessionId: string;
  teams: Array<{ name?: string; teamName?: string; team_name?: string; label?: string; captainName?: string; players?: string[] }>;
  playerIds: Map<string, string>;
  actorId: string;
}) {
  const teamIds = new Map<string, string>();

  for (const team of teams) {
    const teamName = getTeamName(team);
    if (!teamName) continue;
    const captainPlayerId = team.captainName ? resolvePlayerId(playerIds, team.captainName) : null;
    const teamPayload = {
      session_id: sessionId,
      name: teamName,
      label: team.label ?? teamName,
      created_by: actorId,
      ...(team.captainName ? { captain_player_id: captainPlayerId } : {})
    };
    const { data, error } = await supabase
      .from("session_teams")
      .upsert(teamPayload, { onConflict: "session_id,name" })
      .select("id,name")
      .single();
    if (error) throw new Error(error.message);

    teamIds.set(normalizeNameKey(data.name), data.id);

    for (const playerName of uniqueTeamPlayerNames(team)) {
      const playerId = resolvePlayerId(playerIds, playerName);
      if (!playerId) continue;
      await supabase.from("session_team_players").upsert(
        {
          session_team_id: data.id,
          session_id: sessionId,
          player_id: playerId,
          created_by: actorId
        },
        { onConflict: "session_id,player_id" }
      );
    }
  }

  return teamIds;
}

async function upsertSessionMatches({
  supabase,
  sessionId,
  matches,
  teamIds,
  actorId
}: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  sessionId: string;
  matches: Array<{ matchNumber: number; teamAName: string; teamBName: string; teamAScore: number; teamBScore: number }>;
  teamIds: Map<string, string>;
  actorId: string;
}) {
  for (const match of matches) {
    const teamAId = await findOrCreateSessionTeam(supabase, sessionId, match.teamAName, teamIds, actorId);
    const teamBId = await findOrCreateSessionTeam(supabase, sessionId, match.teamBName, teamIds, actorId);
    if (!teamAId || !teamBId || teamAId === teamBId) continue;
    const { error } = await supabase.from("session_matches").upsert(
      {
        session_id: sessionId,
        match_number: match.matchNumber,
        team_a_id: teamAId,
        team_b_id: teamBId,
        result_status: "played",
        team_a_score: match.teamAScore,
        team_b_score: match.teamBScore,
        created_by: actorId
      },
      { onConflict: "session_id,match_number" }
    );
    if (error) throw new Error(error.message);
  }
  return teamIds;
}

async function findOrCreateSessionTeam(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  sessionId: string,
  rawName: string,
  teamIds: Map<string, string>,
  actorId: string
) {
  const name = rawName.trim();
  if (!name) return undefined;
  const key = normalizeNameKey(name);
  const existingId = teamIds.get(key);
  if (existingId) return existingId;
  const { data, error } = await supabase
    .from("session_teams")
    .upsert({ session_id: sessionId, name, label: name, created_by: actorId }, { onConflict: "session_id,name" })
    .select("id,name")
    .single();
  if (error) throw new Error(error.message);
  teamIds.set(normalizeNameKey(data.name), data.id);
  return data.id;
}

async function syncReplacementTeamAssignment({
  supabase,
  sessionId,
  originalPlayerId,
  replacementPlayerId,
  actorId
}: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  sessionId: string;
  originalPlayerId: string;
  replacementPlayerId: string;
  actorId: string;
}) {
  const { data: originalAssignment, error } = await supabase
    .from("session_team_players")
    .select("session_team_id")
    .eq("session_id", sessionId)
    .eq("player_id", originalPlayerId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!originalAssignment?.session_team_id) return;

  const { error: deleteError } = await supabase
    .from("session_team_players")
    .delete()
    .eq("session_id", sessionId)
    .eq("player_id", originalPlayerId);
  if (deleteError) throw new Error(deleteError.message);

  const { error: upsertError } = await supabase.from("session_team_players").upsert(
    {
      session_team_id: originalAssignment.session_team_id,
      session_id: sessionId,
      player_id: replacementPlayerId,
      created_by: actorId
    },
    { onConflict: "session_id,player_id" }
  );
  if (upsertError) throw new Error(upsertError.message);
}

function getTeamName(team: { name?: string; teamName?: string; team_name?: string; label?: string }) {
  return (team.name ?? team.teamName ?? team.team_name ?? team.label ?? "").trim();
}

function uniqueTeamPlayerNames(team: { captainName?: string; players?: string[] }) {
  const names = new Map<string, string>();
  for (const playerName of teamMemberNames(team)) {
    names.set(normalizeNameKey(playerName), playerName);
  }
  return Array.from(names.values());
}

function teamMemberNames(team: { captainName?: string; players?: string[] }) {
  return [...(team.players ?? []), ...(team.captainName ? [team.captainName] : [])];
}

function resolvePlayerId(playerIds: Map<string, string>, playerName: string) {
  return playerIds.get(playerName) ?? playerIds.get(normalizePlayerName(playerName)) ?? playerIds.get(normalizeNameKey(playerName));
}

function normalizeNameKey(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase().replace(/[^a-z0-9]/g, "");
}
