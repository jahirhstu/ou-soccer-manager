import { describe,expect,it } from 'vitest';
import { isManualSignupRoster,previewManualSignup,signupCapacityFromText } from '../manual-signup';
import { RuleBasedWhatsAppParser } from '../parsers/rule-based';
import { orderedSignupNames } from '../signup-allocation';
import { winterSignupText,winterNames,winterPlayers,winterSelections,winterSignups } from './fixtures/winter-weekly-signup';
const scope={players:winterPlayers,aliases:[],signups:winterSignups,seasonId:'winter',date:'2027-01-03'};
async function parsed(){return new RuleBasedWhatsAppParser().parse(winterSignupText);}
describe('manual weekly signup allocation',()=>{
 it('fills the supplied roster to 16 and leaves only Arif/Shaiful waitlisted',async()=>{
  const p=await parsed();const before=structuredClone(p);
  const result=previewManualSignup(p,scope,winterSelections)!;
  expect(result.context.names).toEqual(winterNames);expect(result.context.capacity).toBe(16);
  expect(result.draft.needs_review).toBe(false);
  expect(result.parsed.attendance.filter(row=>row.status==='confirmed')).toHaveLength(16);
  expect(result.parsed.attendance.filter(row=>row.status==='waitlisted').map(row=>row.playerName)).toEqual(['Arif','Shaiful']);
  expect(result.parsed.payments).toEqual([]);expect(p).toEqual(before);
 });
 it.each(['*Max:* 16 Players','_Capacity:_ 16','\u2060Maximum players: 16 players'])('reads explicit formatted capacity %s',heading=>{
  expect(signupCapacityFromText(heading)).toBe(16);
 });
 it('does not infer capacity from 8v8, roster length or package sessions',async()=>{
  const p=await parsed();p.rawText=p.rawText.replace('*Max:* 16 Players','');
  expect(previewManualSignup(p,scope,winterSelections)).toBeUndefined();
  expect(previewManualSignup(p,scope,winterSelections,'16')?.draft.rows.filter(row=>row.status==='confirmed')).toHaveLength(16);
 });
 it.each(['Max: 0','Max: 201','Max: many','Max: 16\nCapacity: 21'])('rejects invalid/conflicting capacity %s',text=>{
  expect(()=>signupCapacityFromText(text)).toThrow();
 });
 it('reallocates when capacity, date, season or identity changes',async()=>{
  const p=await parsed();
  expect(previewManualSignup(p,scope,winterSelections,12)?.draft.rows.filter(r=>r.status==='confirmed')).toHaveLength(12);
  const lateScope={...scope,signups:[...winterSignups,{id:'late',player_id:'player-17',season_id:'winter',effective_from:'2027-01-04',cancelled_on:null}]};
  expect(previewManualSignup(p,lateScope,winterSelections)?.draft.rows.find(r=>r.name==='Shaiful')?.status).toBe('waitlisted');
  expect(previewManualSignup(p,{...lateScope,date:'2027-01-04'},winterSelections)?.draft.rows.find(r=>r.name==='Shaiful')?.status).toBe('confirmed');
  expect(previewManualSignup(p,{...lateScope,seasonId:'summer'},winterSelections)?.draft.rows.find(r=>r.name==='Shaiful')?.status).toBe('waitlisted');
  const changed={...winterSelections,Rafi:'player-17'};
  expect(previewManualSignup(p,scope,changed)?.draft.rows.find(r=>r.name==='Rafi')?.member).toBe(false);
 });
 it('blocks unresolved identities and member overflow; deduplicates IDs and supports ignores',async()=>{
  const p=await parsed();expect(previewManualSignup(p,scope,{...winterSelections,Rony:''})?.draft.needs_review).toBe(true);
  expect(previewManualSignup(p,scope,winterSelections,9)?.draft.overflow).toBe(true);
  const duplicate=previewManualSignup(p,scope,{...winterSelections,'Rony Khan':'player-5'})!;
  expect(duplicate.parsed.attendance.filter(row=>row.matchedPlayerId==='player-5')).toHaveLength(1);
  const ignored=previewManualSignup(p,scope,{...winterSelections,Anser:'__ignore__'})!;
  expect(ignored.parsed.players.some(row=>row.name==='Anser')).toBe(false);
  expect(ignored.parsed.attendance.find(row=>row.playerName==='Arif')?.status).toBe('confirmed');
 });
 it('uses cancellation-exclusive eligibility and allows an all-drop-in roster',async()=>{
  const p=await parsed();const cancelled=scope.signups.map(row=>({...row,cancelled_on:'2027-01-03'}));
  expect(previewManualSignup(p,{...scope,signups:cancelled},winterSelections)?.draft.rows.every(row=>!row.member)).toBe(true);
 });
 it('preserves explicit payments and skips season, match and cancellation imports',async()=>{
  const p=await parsed();p.payments=[{playerName:'Rocky',amount:20,amountSource:'player_line',confidence:'high'}];
  expect(previewManualSignup(p,scope,winterSelections)?.parsed.payments).toEqual(p.payments);
  expect(isManualSignupRoster({...p,importType:'season_signup'})).toBe(false);
  expect(isManualSignupRoster({...p,goals:[{scorerName:'Rocky'} as any]})).toBe(false);
  expect(isManualSignupRoster({...p,attendance:[{playerName:'Rocky',status:'absent',confidence:'high'}]})).toBe(false);
 });
 it('keeps source order despite parser reordering and rejects missing source names',async()=>{
  const p=await parsed();p.players.reverse();expect(previewManualSignup(p,scope,winterSelections)?.context.names).toEqual(winterNames);
  p.players=p.players.filter(player=>player.name!=='Anser');expect(()=>previewManualSignup(p,scope,winterSelections)).toThrow('did not preserve');
  expect(orderedSignupNames('Players\n1. Rocky\n_Address:_\n15. Maple Grove Rd',['Rocky'])).toEqual(['Rocky']);
 });
});
