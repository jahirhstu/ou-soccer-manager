"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient, getCurrentProfile } from "../supabase/server";
import { hasPermission } from "../permissions";

async function managerSeason(form: FormData) {
  const profile = await getCurrentProfile();
  if (!profile?.organization_id || !hasPermission(profile.role, "manage_finance")) throw new Error("Unauthorized");
  const id = z.string().uuid().parse(form.get("season_id"));
  const db = await createSupabaseServerClient();
  const { data: season, error } = await db.from("seasons").select("id,organization_id,program_id,start_date").eq("id", id).eq("organization_id", profile.organization_id).single();
  if (error) throw new Error(error.message);
  const authority = await db.rpc("can_manage_program_finance", { p_program_id: season.program_id });
  if (authority.error || authority.data !== true) throw new Error("Only an authorized program manager can manage season signups");
  return { db, season, profile };
}
function refresh(id: string) {
  for (const path of [`/seasons/${id}`, "/dashboard", "/import-whatsapp", "/public/report"]) revalidatePath(path);
}
export async function saveSeasonSignup(form: FormData) {
  const { db, season, profile } = await managerSeason(form);
  const playerId = z.string().uuid().parse(form.get("player_id"));
  const date = z.string().date().parse(form.get("effective_from"));
  const { error } = await db.from("season_signups").upsert({organization_id:season.organization_id,program_id:season.program_id,
    season_id:season.id,player_id:playerId,effective_from:date,cancelled_on:null,source:"manual",created_by:profile.id}, {onConflict:"season_id,player_id"});
  if (error) throw new Error(error.message);
  refresh(season.id);
}
export type CancelSeasonSignupState = { error?: string; success?: boolean } | null;

export async function cancelSeasonSignup(_state: CancelSeasonSignupState, form: FormData): Promise<CancelSeasonSignupState> {
  const { db, season } = await managerSeason(form);
  const signupId = z.string().uuid().parse(form.get("signup_id"));
  const parsedDate = z.string().date().safeParse(form.get("cancelled_on"));
  if (!parsedDate.success) return { error: "Enter a valid cancellation date." };
  const date = parsedDate.data;
  const { data: signup, error: lookupError } = await db.from("season_signups")
    .select("effective_from").eq("id", signupId).eq("season_id", season.id).maybeSingle();
  if (lookupError) return { error: lookupError.message };
  if (!signup) return { error: "Signup not found in this season." };
  if (date < signup.effective_from) return {
    error: `Cancellation date must be on or after Member from (${signup.effective_from}).`
  };
  const { data: updated, error } = await db.from("season_signups").update({cancelled_on:date})
    .eq("id",signupId).eq("season_id",season.id).select("id").maybeSingle();
  if (error) return { error: error.message };
  if (!updated) return { error: "Signup could not be cancelled. Refresh the page and try again." };
  refresh(season.id);
  return { success: true };
}
export async function configureSeasonPackage(form: FormData) {
  const { db, season } = await managerSeason(form);
  const amount = z.coerce.number().nonnegative().multipleOf(0.01).parse(form.get("member_package_amount"));
  const count = z.coerce.number().int().positive().parse(form.get("total_planned_sessions"));
  const dropIn = z.coerce.number().nonnegative().multipleOf(0.01).parse(form.get("drop_in_rate"));
  const { error } = await db.rpc("configure_season_package", {p_season_id:season.id,p_package_amount:amount,p_session_count:count,p_drop_in_rate:dropIn});
  if (error) throw new Error(error.message);
  refresh(season.id);
}
