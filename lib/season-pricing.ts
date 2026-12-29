/** Money is allocated in cents so a complete package always totals exactly its price. */
export function packageSessionAmount(amount: number, count: number, slot: number) {
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isFinite(Number(amount)) || amount < 0 || Math.abs(Number(amount) * 100 - cents) > 0.00001 ||
      !Number.isInteger(count) || count < 1 || !Number.isInteger(slot) || slot < 1 || slot > count) {
    throw new Error("Choose a valid package session number before charging players.");
  }
  return (Math.floor(cents / count) + (slot <= cents % count ? 1 : 0)) / 100;
}

export type RateSignup = { id: string; player_id: string; effective_from: string; cancelled_on?: string | null };
export function signupApplies(signup: RateSignup, date: string) {
  return signup.effective_from <= date && (!signup.cancelled_on || signup.cancelled_on > date);
}
export function sessionRateDefaults(session: any) {
  const season = Array.isArray(session.seasons) ? session.seasons[0] : session.seasons;
  const hasOverrides = session.member_rate_override != null || session.drop_in_rate_override != null;
  const legacyAmount = Number(session.price_per_session ?? season?.price_per_session ?? 0);
  const memberAmount = session.member_rate_override != null ? Number(session.member_rate_override)
    : season?.pricing_mode === "package" ? session.package_session_number
      ? packageSessionAmount(Number(season.member_package_amount), Number(season.total_planned_sessions), Number(session.package_session_number)) : null
    : legacyAmount;
  const dropInAmount = Number(session.drop_in_rate_override ?? (season?.pricing_mode === "package" ? season.drop_in_rate : legacyAmount));
  return {memberAmount, dropInAmount, hasOverrides, tiered: season?.pricing_mode === "package" || hasOverrides};
}
export function resolvePlayerRate(session: any, playerId: string, signups: RateSignup[]) {
  const rates = sessionRateDefaults(session);
  if (!rates.tiered) return { amount: rates.dropInAmount, rate_kind: "legacy" as const, signup_id: null };
  const signup = signups.find(row => row.player_id === playerId && signupApplies(row, session.session_date));
  if (session.status === "cancelled") return {amount:0,rate_kind: signup ? "member" as const : "drop_in" as const,signup_id:signup?.id??null};
  if (signup && rates.memberAmount == null) throw new Error("Choose a valid package session number before charging players.");
  return signup
    ? { amount: rates.memberAmount!, rate_kind: "member" as const, signup_id: signup.id }
    : { amount: rates.dropInAmount, rate_kind: "drop_in" as const, signup_id: null };
}
export async function loadSessionPricing(db: any, sessionId: string) {
  const result = await db.from("sessions").select("*,seasons(*)").eq("id", sessionId).single();
  if (result.error) throw new Error(result.error.message);
  if (!result.data) throw new Error("Session is unavailable.");
  const season = Array.isArray(result.data.seasons) ? result.data.seasons[0] : result.data.seasons;
  const session = {...result.data,seasons:season};
  let signups: RateSignup[] = [];
  const tieredPricing = sessionRateDefaults(session).tiered;
  if (tieredPricing) {
    const rows = await db.from("season_signups").select("id,player_id,effective_from,cancelled_on").eq("season_id", session.season_id).limit(1000);
    if (rows.error) throw new Error(rows.error.message);
    if ((rows.data?.length??0)>=1000) throw new Error("Season signup scope exceeds the safe billing limit.");
    signups = rows.data ?? [];
  }
  const charges = await db.from("session_player_charges").select("player_id,amount,rate_kind,signup_id").eq("session_id",sessionId);
  if (charges.error) throw new Error(charges.error.message);
  const snapshots = new Map<string, any>((charges.data??[]).map((row:any)=>[row.player_id,row]));
  return { session, tieredPricing, rateFor: (playerId: string) => {
    const saved = snapshots.get(playerId);
    return saved ? {amount:Number(saved.amount),rate_kind:saved.rate_kind??"legacy",signup_id:saved.signup_id??null} : resolvePlayerRate(session, playerId, signups);
  } };
}

export function seasonRateLabel(kind: string) {
  return kind === "member" ? "Season member" : kind === "drop_in" ? "Drop-in" : kind === "legacy" ? "Standard" : kind;
}
