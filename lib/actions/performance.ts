"use server";

import { revalidatePath } from "next/cache";
import { hasPermission } from "../permissions";
import { createSupabaseServerClient, getCurrentProfile } from "../supabase/server";
import { requireEnabledProgramModule } from "../program-access";
import { revalidatePerformanceViews } from "../performance-cache";
import type { NominationSubmission } from "../../packages/contracts/src/performance";

function percentValue(value: FormDataEntryValue | null) {
  if (value == null || value === "") return null;
  const numberValue = Number(value);
  if (!Number.isInteger(numberValue) || numberValue < 0 || numberValue > 100) {
    throw new Error("Skill ratings must be whole numbers from 0 to 100.");
  }
  return numberValue;
}

export async function savePlayerPerformanceRatings(_: unknown, formData: FormData) {
  try {
    const profile = await getCurrentProfile();
    if (!hasPermission(profile?.role, "manage_attendance")) throw new Error("Only admins and captains can update player performance.");
    if (!profile?.organization_id) throw new Error("No organization found for this account.");

    const programId = String(formData.get("program_id") ?? "");
    if (!programId) throw new Error("Choose a program before saving ratings.");

    const supabase = await createSupabaseServerClient();
    await requireEnabledProgramModule(supabase, profile.organization_id, programId, "teams");
    const { data: program, error: programError } = await supabase
      .from("programs")
      .select("id,organization_id")
      .eq("id", programId)
      .maybeSingle();
    if (programError) throw new Error(programError.message);
    if (!program || program.organization_id !== profile.organization_id) throw new Error("Program not found for this organization.");

    const playerIds = Array.from(new Set(
      Array.from(formData.keys())
        .filter((key) => key.startsWith("attack_"))
        .map((key) => key.replace("attack_", ""))
        .filter(Boolean)
    ));

    for (const playerId of playerIds) {
      const attacking = percentValue(formData.get(`attack_${playerId}`));
      const defending = percentValue(formData.get(`defense_${playerId}`));
      const goalkeeping = percentValue(formData.get(`goalkeeping_${playerId}`));
      const notesKey = `notes_${playerId}`;
      const hasNotesInput = formData.has(notesKey);
      const notes = hasNotesInput ? String(formData.get(notesKey) ?? "").trim() || null : null;

      if (attacking == null && defending == null && goalkeeping == null && (!hasNotesInput || notes == null)) {
        const { error } = await supabase
          .from("player_performance_ratings")
          .delete()
          .eq("program_id", programId)
          .eq("player_id", playerId)
          .eq("organization_id", profile.organization_id);
        if (error) throw new Error(error.message);
        continue;
      }

      const ratingRow = {
        attacking_skill_percent: attacking,
        defending_skill_percent: defending,
        goalkeeping_skill_percent: goalkeeping,
        organization_id: profile.organization_id,
        player_id: playerId,
        program_id: programId,
        updated_by: profile.id,
        created_by: profile.id,
        ...(hasNotesInput ? { notes } : {})
      };

      const { error } = await supabase
        .from("player_performance_ratings")
        .upsert(ratingRow, { onConflict: "program_id,player_id" });
      if (error) throw new Error(error.message);
    }

    revalidatePath("/performance");
    revalidatePath("/sessions");
    revalidatePath("/public/sessions");
    return { success: true, message: "Player ratings saved." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not save player ratings." };
  }
}

export async function updatePerformance(sessionId: string, operation: "nomination" | "authorize" | "close", payload: Record<string, unknown>) {
  const db = await createSupabaseServerClient();
  const requests = {
    nomination: { name: "submit_session_performance_nomination", args: { p_session_id: sessionId, p_category: payload.category, p_player_id: payload.playerId } },
    authorize: { name: "authorize_session_performance_nominator", args: { p_session_id: sessionId, p_player_id: payload.playerId, p_authorized: payload.authorized } },
    close: { name: "close_performance_voting", args: { p_session_id: sessionId, p_closed: payload.closed } }
  };
  const request = requests[operation];
  if (!request) return { error: "Unknown operation" };
  const { error } = await db.rpc(request.name, request.args);
  if (error) return { error: error.message };
  revalidatePerformanceViews(sessionId);
  return { success: true };
}

export async function submitPerformanceNominations(
  sessionId: string,
  nominations: NominationSubmission[]
): Promise<{ success?: true; error?: string; warning?: string }> {
  try {
    const db = await createSupabaseServerClient();
    const { error } = await db.rpc("submit_session_performance_nominations", {
      p_session_id: sessionId,
      p_nominations: nominations
    });
    if (error) {
      if (error.code !== "P0001") console.error("Nomination batch failed", { sessionId, stage: "save", code: error.code });
      return { error: error.code ? error.message : "Could not confirm the save. Reload to check your recorded nominations before retrying." };
    }
  } catch {
    console.error("Nomination batch failed", { sessionId, stage: "save" });
    return { error: "Could not confirm the save. Reload to check your recorded nominations before retrying." };
  }
  try {
    revalidatePerformanceViews(sessionId);
  } catch {
    console.error("Nomination refresh failed", { sessionId, stage: "revalidate" });
    return { success: true, warning: "Nominations saved. Reload to see your recorded votes." };
  }
  return { success: true };
}
