import { beforeEach,expect,it,vi } from 'vitest';
import { importMemoryDB } from './helpers/import-memory-db';
import { winterSignupText,winterPlayers,winterSelections,winterSignups } from './fixtures/winter-weekly-signup';
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
vi.mock('../program-access',()=>({requireEnabledProgramModule:vi.fn()}));
vi.mock('../parsers',()=>({whatsappParser:{parse:async(raw:string)=>new (await import('../parsers/rule-based')).RuleBasedWhatsAppParser().parse(raw)}}));
import { parseWhatsAppText,confirmWhatsAppImport } from '../actions/import-service';
const season='10000000-0000-4000-8000-000000000001',session='20000000-0000-4000-8000-000000000001';
let records:Record<string,any[]>;
beforeEach(()=>{
 const pricing={pricing_mode:'package',member_package_amount:77,total_planned_sessions:9,drop_in_rate:10,price_per_session:8.60};
 records={players:winterPlayers.map(p=>({...p,organization_id:'org'})),player_aliases:[],seasons:[{id:season,organization_id:'org',program_id:'program',name:'Winter',...pricing}],sessions:[{id:session,season_id:season,organization_id:'org',program_id:'program',session_date:'2027-01-03',status:'scheduled',package_session_number:1,seasons:pricing}],season_signups:winterSignups.map(s=>({...s,season_id:season,organization_id:'org',program_id:'program'})),attendance:[],session_player_charges:[],ledger_entries:[],audit_logs:[],whatsapp_imports:[],payments:[],goals:[],playgrounds:[]};
});
async function form(){
 const p=await parseWhatsAppText(winterSignupText);const f=new FormData();
 for(const [key,value] of Object.entries({rawText:winterSignupText,seasonId:season,sessionId:session,createSessionDate:'2027-01-03',createSessionPackageNumber:'1',parsedJson:JSON.stringify(p)}))f.set(key,value);
 for(const [name,id] of Object.entries(winterSelections))f.set(`match_${name}`,id);
 return f;
}
const confirm=(f:FormData)=>confirmWhatsAppImport(null,f,{client:importMemoryDB(records) as any,profile:{id:'admin',role:'admin',organization_id:'org'},program:{id:'program'}});
it('detects capacity independently of parser metadata',async()=>{
 expect((await parseWhatsAppText(winterSignupText)).session).toMatchObject({capacity:16,date:'2027-01-03'});
});
it('saves 16 confirmed, 2 waitlisted and correct package/drop-in charges exactly once',async()=>{
 const f=await form();const signups=structuredClone(records.season_signups);
 expect((await confirm(f)).error).toBeUndefined();
 expect(records.attendance.filter(r=>r.status==='confirmed')).toHaveLength(16);
 expect(records.attendance.filter(r=>r.status==='waitlisted').map(r=>r.player_id)).toEqual(['player-16','player-17']);
 expect(records.session_player_charges).toHaveLength(16);
 expect(records.session_player_charges.filter(r=>r.rate_kind==='member').map(r=>r.amount)).toEqual(Array(10).fill(8.56));
 expect(records.session_player_charges.filter(r=>r.rate_kind==='drop_in').map(r=>r.amount)).toEqual(Array(6).fill(10));
 expect(Math.round(records.session_player_charges.reduce((n,r)=>n+r.amount,0)*100)).toBe(14560);
 expect(records.payments).toHaveLength(0);expect(records.season_signups).toEqual(signups);
 expect(records.whatsapp_imports.at(-1).parsed_json.session.capacity).toBe(16);
 expect((await confirm(f)).error).toBeUndefined();expect(records.session_player_charges).toHaveLength(16);expect(records.ledger_entries).toHaveLength(16);
});
it('recomputes forged attendance/capacity on the server from the source and scoped memberships',async()=>{
 const f=await form();const p=JSON.parse(String(f.get('parsedJson')));p.attendance.forEach((r:any)=>r.status='confirmed');p.session.capacity=200;f.set('parsedJson',JSON.stringify(p));
 expect((await confirm(f)).error).toBeUndefined();expect(records.attendance.filter(r=>r.status==='confirmed')).toHaveLength(16);
});
it.each(['0','201','1.5',''])('rejects invalid edited capacity %j before any mutation',async capacity=>{
 const f=await form();f.set('signupCapacity',capacity);const before=JSON.stringify(records);
 expect((await confirm(f)).error).toContain('capacity');expect(JSON.stringify(records)).toBe(before);
});
it('rejects member overflow and unresolved identities before changing session data',async()=>{
 const f=await form();f.set('signupCapacity','9');const before=JSON.stringify(records);
 expect((await confirm(f)).error).toContain('members exceed');expect(JSON.stringify(records)).toBe(before);
 f.set('signupCapacity','16');f.set('match_Rony','');expect((await confirm(f)).error).toBeDefined();expect(JSON.stringify(records)).toBe(before);
});
it('rejects a player outside the organization and a missing source name',async()=>{
 const f=await form();f.set('match_Rocky','foreign');const before=JSON.stringify(records);
 expect((await confirm(f)).error).toContain('organization');expect(JSON.stringify(records)).toBe(before);
 const fresh=await form();const p=JSON.parse(String(fresh.get('parsedJson')));p.players=p.players.filter((r:any)=>r.name!=='Rocky');p.attendance=p.attendance.filter((r:any)=>r.playerName!=='Rocky');fresh.set('parsedJson',JSON.stringify(p));
 expect((await confirm(fresh)).error).toContain('did not preserve');expect(JSON.stringify(records)).toBe(before);
});
it('preserves explicit receipts instead of clearing them during allocation',async()=>{
 const f=await form();const p=JSON.parse(String(f.get('parsedJson')));p.payments=[{playerName:'Rocky',amount:20,amountSource:'player_line',note:'$20 paid',confidence:'high'}];f.set('parsedJson',JSON.stringify(p));
 expect((await confirm(f)).error).toBeUndefined();expect(records.payments).toHaveLength(1);expect(records.payments[0]).toMatchObject({player_id:'player-0',amount:20});
});
it('retains source ignores and reallocates open spaces',async()=>{
 const f=await form();f.set('match_Anser','__ignore__');
 expect((await confirm(f)).error).toBeUndefined();expect(records.attendance).toHaveLength(17);
 expect(records.attendance.filter(r=>r.status==='confirmed')).toHaveLength(16);
 expect(records.attendance.find(r=>r.player_id==='player-16').status).toBe('confirmed');
 expect(records.attendance.find(r=>r.player_id==='player-17').status).toBe('waitlisted');
});
it('permits all drop-ins when the target season has no eligible members',async()=>{
 records.season_signups=[];const f=await form();expect((await confirm(f)).error).toBeUndefined();
 expect(records.session_player_charges.map(r=>r.amount)).toEqual(Array(16).fill(10));
});
