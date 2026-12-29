import { allocateSignup } from "../packages/communications/src/signup-import";
import type { ImportIdentity, ImportAlias } from "../packages/contracts/src/import-identity";
import { normalizePlayerName } from "./utils";
import type { ParsedWhatsAppImport } from "./types";

export type SignupAllocationContext = { names: string[]; players: ImportIdentity[]; aliases: ImportAlias[]; memberIds: string[]; capacity: number };

export function previewSignupAllocation(parsed: ParsedWhatsAppImport, context: SignupAllocationContext, selections: Record<string, string>, preserveDetails = false) {
  const players = [...context.players];
  const choices = {...selections};
  for (const [name, value] of Object.entries(choices)) {
    if (value === "__create__") {
      const id = `__new__:${name}`;
      players.push({id, display_name:name});
      choices[name] = id;
    }
  }
  const draft = allocateSignup(context.names, players, context.aliases, new Set(context.memberIds), context.capacity, choices);
  return {draft, parsed:applySignupAllocation(parsed, draft, preserveDetails)};
}

/** Apply the shared allocation to a parser result; both UI and automatic confirmation use it. */
export function applySignupAllocation(parsed: ParsedWhatsAppImport, draft: ReturnType<typeof allocateSignup>, preserveDetails = false) {
  const prepared = structuredClone(parsed);
  prepared.players = draft.rows.filter(row => row.status !== 'ignored').map(row => ({name:row.name,matchedPlayerId:row.player_id,confidence:'high'}));
  prepared.attendance = draft.rows.filter(row => row.status !== 'ignored').map(row => ({playerName:row.name,matchedPlayerId:row.player_id,status:row.status === 'confirmed' ? 'confirmed' : 'waitlisted',confidence:'high'}));
  if (!preserveDetails) {
    prepared.payments=[];prepared.dropouts=[];prepared.teams=[];prepared.matches=[];prepared.goals=[];
  }
  return prepared;
}

/** The message's list order, rather than an LLM's output order, breaks priority ties. */
export function orderedSignupNames(rawText: string, parsedNames: string[]) {
  const lines = rawText.replace(/[\u200b-\u200f\u2060\ufeff*_]/g, '').split(/\r?\n/);
  let listStarted = false;
  let rosterEnded = false;
  const rawNames = lines.flatMap(line => {
    if (listStarted && /^(?:address|location|venue|interac|payment|check status|note|team building)\s*:/i.test(line.trim())) rosterEnded = true;
    if (rosterEnded) return [];
    const match = line.match(/^\s*\d{1,3}[.)]\s*(.+)$/u);
    if (!match) return [];
    listStarted = true;
    const clean = normalizePlayerName(match[1].replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+[-–].*$/, '').replace(/[^\p{L}\p{M}\s.'-]/gu, ' ').replace(/\s+/g, ' ').trim());
    return clean ? [clean] : [];
  });
  const key = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const result: string[] = [];
  for (const name of rawNames) {
    const parsed = parsedNames.find(n => key(n) === key(name));
    if (!parsed) throw new Error(`Parser did not preserve the numbered roster entry: ${name}`);
    if (!result.includes(parsed)) result.push(parsed);
  }
  if (!result.length) throw new Error('No numbered signup roster found; manual import required');
  // Weekly signup posts contain a complete numbered roster. Prose-derived guesses
  // cannot add participants; missing real numbered names still fail above.
  return result;
}
