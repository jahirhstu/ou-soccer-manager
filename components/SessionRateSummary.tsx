import { sessionRateDefaults } from "@/lib/season-pricing";
import { money } from "@/lib/utils";

export function SessionRateSummary({session}: {session:any}) {
  const rates=sessionRateDefaults(session);
  if (!rates.tiered) return <>{session.price_per_session == null ? "Season default" : money(Number(session.price_per_session))}</>;
  const season=Array.isArray(session.seasons)?session.seasons[0]:session.seasons;
  return <>{season?.pricing_mode === "package" ? `Slot ${session.package_session_number??"—"}: ` : ""}Member {rates.memberAmount == null ? "—" : money(rates.memberAmount)} / drop-in {money(rates.dropInAmount)}{rates.hasOverrides ? " (session override)" : ""}</>;
}
