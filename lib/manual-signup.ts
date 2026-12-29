import type { ParsedWhatsAppImport } from "./types";
import { orderedSignupNames, previewSignupAllocation, type SignupAllocationContext } from "./signup-allocation";
import { signupApplies, type RateSignup } from "./season-pricing";

const cleanLine = (line: string) => line.replace(/[*_\u200b-\u200f\u2060\ufeff]/g, "").trim();

/** Capacity comes from an explicit heading, never from package size or 8v8. */
export function signupCapacityFromText(rawText: string): number | undefined {
  const capacities = rawText.split(/\r?\n/).map(cleanLine).flatMap(line => {
    if (!/^(?:max(?:imum)?(?:\s+players)?|capacity)\s*:/i.test(line)) return [];
    const match = line.match(/^(?:max(?:imum)?(?:\s+players)?|capacity)\s*:\s*(\d+)(?:\s+players?)?\s*$/i);
    if (!match) throw new Error("Enter a clear signup capacity, for example Max: 16 Players.");
    return [validateSignupCapacity(match[1])];
  });
  if (new Set(capacities).size > 1) throw new Error("Conflicting signup capacities: correct the message before importing.");
  return capacities[0];
}

export function validateSignupCapacity(value: unknown): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 200) throw new Error("Signup capacity must be a whole number from 1 to 200.");
  return number;
}

export function isManualSignupRoster(parsed: ParsedWhatsAppImport): boolean {
  return parsed.importType === "session_update"
    && /^\s*\d{1,3}[.)]\s*\S/m.test(parsed.rawText.replace(/[*_\u200b-\u200f\u2060\ufeff]/g, ""))
    && /signup|sign\s*up|head\s*count|availability|wait\s*list|here are|players/i.test(parsed.rawText)
    && ![parsed.teams, parsed.matches, parsed.goals, parsed.dropouts].some(rows => rows?.length)
    && (parsed.attendance ?? []).every(row => ["confirmed", "waitlisted"].includes(row.status));
}

export function manualSignupCapacity(parsed: ParsedWhatsAppImport, input?: unknown): number | undefined {
  if (!isManualSignupRoster(parsed)) return undefined;
  const detected = signupCapacityFromText(parsed.rawText);
  if (input == null) return detected;
  if (String(input).trim() === "" && detected == null) return undefined;
  return validateSignupCapacity(input);
}

type Scope = Pick<SignupAllocationContext, "players" | "aliases"> & {
  signups: (RateSignup & { season_id: string })[];
  seasonId: string;
  date: string;
};

export function manualSignupContext(parsed: ParsedWhatsAppImport, scope: Scope, input?: unknown): SignupAllocationContext | undefined {
  const capacity = manualSignupCapacity(parsed, input);
  if (capacity == null) return undefined;
  if (!scope.seasonId || !/^\d{4}-\d{2}-\d{2}$/.test(scope.date)
    || !Number.isFinite(Date.parse(`${scope.date}T00:00:00Z`))
    || new Date(`${scope.date}T00:00:00Z`).toISOString().slice(0, 10) !== scope.date) {
    throw new Error("Choose a target season and valid session date before allocating signup places.");
  }
  return {
    names: orderedSignupNames(parsed.rawText, parsed.players.map(player => player.name)),
    players: scope.players,
    aliases: scope.aliases,
    memberIds: scope.signups.filter(row => row.season_id === scope.seasonId && signupApplies(row, scope.date)).map(row => row.player_id),
    capacity
  };
}

export function previewManualSignup(parsed: ParsedWhatsAppImport, scope: Scope, selections: Record<string, string>, input?: unknown) {
  const context = manualSignupContext(parsed, scope, input);
  if (!context) return undefined;
  const preview = previewSignupAllocation(parsed, context, selections, true);
  preview.parsed.session = { ...preview.parsed.session, capacity: context.capacity };
  return { ...preview, context };
}
