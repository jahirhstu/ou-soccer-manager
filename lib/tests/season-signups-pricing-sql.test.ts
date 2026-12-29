import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { localDatabase } from '../../scripts/demo/local-database';
import { packageSessionAmount } from '../season-pricing';

let db: Awaited<ReturnType<typeof localDatabase>>;
const id=(n:number)=>`70000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const org=id(1),program=id(2),manager=id(3),member=id(4),guest=id(5),unpaid=id(6),fall=id(7),winter=id(8),historical=id(9);
let before:any, membershipSnapshot:any;
async function summary(){
  return {
    balances:(await db.query('select * from player_season_payment_summary order by player_id,season_id')).rows,
    stats:(await db.query('select * from player_season_stats_summary order by player_id,season_id')).rows,
    report:(await db.query('select * from public_player_report() order by player_id,season_id')).rows,
    dashboard:(await db.query('select * from admin_dashboard_season_finance($1)',[fall])).rows,
    performance:(await db.query('select performance_season_rows($1) rows',[fall])).rows,
    leaders:(await db.query("select scoped_public_position_leaderboards('signup-test','soccer',$1) rows",[fall])).rows,
    records:(await db.query(`select (select jsonb_agg(p order by p.id) from payments p) payments,
      (select jsonb_agg(l order by l.id) from ledger_entries l) ledger,
      (select jsonb_agg(to_jsonb(c)-array['rate_kind','signup_id'] order by c.id) from session_player_charges c) charges,
      (select jsonb_agg(g order by g.id) from goals g) goals,
      (select jsonb_agg(m order by m.id) from session_matches m) matches`)).rows
  };
}
beforeAll(async()=>{
  db=await localDatabase();
  for(const f of readdirSync('supabase/migrations').filter(f=>/^\d.*sql$/.test(f)&&Number(f.slice(0,3))<=125).sort()) await db.exec(readFileSync(`supabase/migrations/${f}`,'utf8'));
  await db.exec(`
    insert into auth.users(id,email) values('${manager}','signup-manager@test.local');
    insert into organizations(id,name,slug,onboarding_status,public_reports_enabled) values('${org}','Signup Test','signup-test','active',true);
    insert into organization_members(organization_id,profile_id,role,status) values('${org}','${manager}','admin','active');
    insert into organization_settings(organization_id,public_balances_enabled,public_payments_enabled) values('${org}',true,true) on conflict(organization_id) do update set public_balances_enabled=true,public_payments_enabled=true;
    insert into organization_enabled_programs(organization_id,program_template_id) select '${org}',id from program_templates where key='soccer';
    insert into programs(id,organization_id,name,slug,activity_type,program_template_id) select '${program}','${org}','Soccer','soccer','soccer',id from program_templates where key='soccer';
    select seed_program_modules('${program}');
    insert into program_modules(organization_id,program_id,module_key,enabled) values('${org}','${program}','public_reports',true) on conflict(program_id,module_key) do update set enabled=true;
    insert into program_members(organization_id,program_id,profile_id,role,status) values('${org}','${program}','${manager}','manager','active');
    insert into players(id,organization_id,display_name) values('${member}','${org}','Member'),('${guest}','${org}','Guest'),('${unpaid}','${org}','Unpaid');
    insert into seasons(id,organization_id,program_id,name,start_date,price_per_session,total_planned_sessions) values
      ('${fall}','${org}','${program}','Fall','2026-10-01',13,15),('${winter}','${org}','${program}','Winter','2027-01-01',8.60,9);
    insert into sessions(id,organization_id,program_id,season_id,session_date,status,price_per_session) values('${historical}','${org}','${program}','${fall}','2026-10-04','completed',13);
    insert into attendance(organization_id,program_id,session_id,player_id,status) values('${org}','${program}','${historical}','${member}','played');
    insert into payments(organization_id,program_id,season_id,player_id,amount) values('${org}','${program}','${fall}','${member}',195),('${org}','${program}','${fall}','${guest}',50);
    insert into ledger_entries(id,organization_id,program_id,season_id,session_id,player_id,type,amount,sessions_count)
      values('${id(400)}','${org}','${program}','${fall}','${historical}','${member}','session_used',9,1);
    insert into session_player_charges(organization_id,program_id,season_id,session_id,player_id,amount,original_amount,waiver_amount,waiver_reason,ledger_entry_id,source)
      values('${org}','${program}','${fall}','${historical}','${member}',9,13,4,'Historical waiver','${id(400)}','manual');
    insert into goals(organization_id,program_id,session_id,scorer_id,goal_count) values('${org}','${program}','${historical}','${member}',2);
    insert into whatsapp_imports(organization_id,program_id,season_id,status,raw_text,parsed_json) values
      ('${org}','${program}','${fall}','confirmed','Roster','{"importType":"season_signup","players":[{"matchedPlayerId":"${member}"},{"matchedPlayerId":"${unpaid}"},{"matchedPlayerId":"bad-id"}]}'),
      ('${org}','${program}','${fall}','confirmed','Roster','{"importType":"season_signup","players":[{"matchedPlayerId":"${member}"}]}');
    select set_config('request.jwt.claim.sub','${manager}',false);
  `);
  before=await summary();
  await db.exec(readFileSync('supabase/migrations/126_explicit_season_signups.sql','utf8'));
  membershipSnapshot=await summary();
  await db.exec(readFileSync('supabase/migrations/127_season_package_pricing.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/128_session_rate_overrides.sql','utf8'));
},60000);
beforeEach(async()=>{await db.exec('begin');});
afterEach(async()=>{await db.exec('rollback');});
afterAll(async()=>{await db?.close();});
async function configure(){await db.query('select configure_season_package($1,77,9,10)',[winter]);}
async function session(slot=1){
  const sid=id(100+slot);
  await db.query(`insert into sessions(id,organization_id,program_id,season_id,session_date,package_session_number)
    values($1,$2,$3,$4,$5,$6)`,[sid,org,program,winter,`2027-01-${String(slot+1).padStart(2,'0')}`,slot]);
  return sid;
}
async function enroll(player=member){await db.query("insert into season_signups(organization_id,program_id,season_id,player_id,effective_from) values($1,$2,$3,$4,'2027-01-01')",[org,program,winter,player]);}
it('preserves every legacy balance, dashboard, report, score and performance output',async()=>{expect(membershipSnapshot).toEqual(before);expect(await summary()).toEqual(before);});
it('migrates the union of reviewed rosters, including unpaid players, without enrolling a payment-only guest',async()=>{
  const rows=(await db.query<{player_id:string;source_import_ids:string[]}>('select * from season_signups where season_id=$1 order by player_id',[fall])).rows;
  expect(rows.map(r=>r.player_id)).toEqual([member,unpaid]);expect(rows[0].source_import_ids).toHaveLength(2);
  expect((await db.query<{player_id:string}>('select * from season_signup_review_candidates where season_id=$1',[fall])).rows.map(r=>r.player_id)).toEqual([guest]);
});
it('syncs duplicate confirmed imports idempotently and never reactivates a cancelled signup',async()=>{
  await db.query("update season_signups set cancelled_on='2026-12-01' where season_id=$1 and player_id=$2",[fall,member]);
  for(let i=0;i<2;i++)await db.query("update whatsapp_imports set parsed_json=parsed_json where season_id=$1",[fall]);
  const rows=(await db.query<{cancelled_on:string}>('select * from season_signups where season_id=$1',[fall])).rows;
  expect(rows).toHaveLength(2);expect(new Date(rows.find((r:any)=>r.player_id===member)!.cancelled_on).toISOString().slice(0,10)).toBe('2026-12-01');
});
it('allocates exactly $77 across 9 sessions with SQL/TypeScript parity and $10 for nonmembers',async()=>{
  await configure();await enroll();let total=0;
  for(let slot=1;slot<=9;slot++){
    const sid=await session(slot);
    const result=(await db.query<{member:string;guest:string}>('select session_rate_amount($1,$2) member,session_rate_amount($1,$3) guest',[sid,member,guest])).rows[0];
    expect(Number(result.member)).toBe(packageSessionAmount(77,9,slot));expect(Number(result.guest)).toBe(10);total+=Math.round(Number(result.member)*100);
  }
  expect(total).toBe(7700);
});
it('does not grant Winter pricing for Fall membership or carried credit',async()=>{
  await configure();const sid=await session();
  await db.query("insert into ledger_entries(organization_id,program_id,season_id,player_id,type,amount) values($1,$2,$3,$4,'credit_added',100)",[org,program,winter,member]);
  expect(Number((await db.query<{amount:string}>('select session_rate_amount($1,$2) amount',[sid,member])).rows[0].amount)).toBe(10);
});
it('uses effective dates and cancellation dates for eligibility',async()=>{
  await configure();await enroll();const sid=await session();
  await db.query("update season_signups set effective_from='2027-01-03' where season_id=$1",[winter]);
  expect(Number((await db.query<{a:string}>('select session_rate_amount($1,$2) a',[sid,member])).rows[0].a)).toBe(10);
  await db.query("update season_signups set effective_from='2027-01-01',cancelled_on='2027-01-02' where season_id=$1",[winter]);
  expect(Number((await db.query<{a:string}>('select session_rate_amount($1,$2) a',[sid,member])).rows[0].a)).toBe(10);
});
it('snapshots the selected rate, preserves posted fees and blocks silent repricing',async()=>{
  await configure();await enroll();const sid=await session();
  await db.query("insert into attendance(organization_id,program_id,session_id,player_id,status) values($1,$2,$3,$4,'confirmed')",[org,program,sid,member]);
  await db.query("insert into session_player_charges(organization_id,program_id,season_id,session_id,player_id,amount,original_amount,waiver_amount,source) values($1,$2,$3,$4,$5,8.56,8.56,0,'manual')",[org,program,winter,sid,member]);
  expect((await db.query<{rate_kind:string}>('select rate_kind from session_player_charges where session_id=$1',[sid])).rows[0].rate_kind).toBe('member');
  await db.query("update season_signups set cancelled_on='2027-01-02' where season_id=$1",[winter]);
  expect(Number((await db.query<{estimated_used_amount:string}>('select estimated_used_amount from player_season_payment_summary where season_id=$1 and player_id=$2',[winter,member])).rows[0].estimated_used_amount)).toBe(8.56);
  await expect(db.query('select configure_season_package($1,80,9,12)',[winter])).rejects.toThrow('locked');
});
it('uses per-player fallback charges consistently in balances and public reports',async()=>{
  await configure();await enroll();const sid=await session();
  await db.query("update sessions set status='completed' where id=$1",[sid]);
  for(const player of [member,guest])await db.query("insert into attendance(organization_id,program_id,session_id,player_id,status) values($1,$2,$3,$4,'played')",[org,program,sid,player]);
  const rows=(await db.query<{player_id:string;estimated_used_amount:string}>('select player_id,estimated_used_amount from public_player_report() where season_id=$1',[winter])).rows;
  expect(Number(rows.find(r=>r.player_id===member)?.estimated_used_amount)).toBe(8.56);
  expect(Number(rows.find(r=>r.player_id===guest)?.estimated_used_amount)).toBe(10);
});
it('rejects signup scope forgery and prevents anonymous direct roster access',async()=>{
  await expect(db.query("insert into season_signups(organization_id,program_id,season_id,player_id) values($1,$2,$3,$4)",[org,id(99),winter,member])).rejects.toThrow();
});
it('native completion charges a mixed member/drop-in roster atomically and idempotently',async()=>{
  await configure();await enroll();const sid=await session();
  for(const player of [member,guest])await db.query("insert into attendance(organization_id,program_id,session_id,player_id,status) values($1,$2,$3,$4,'confirmed')",[org,program,sid,player]);
  const args=[program,sid,'complete',id(301),{}];
  await db.query('select mobile_session_operation($1,$2,$3,$4,$5)',args);
  await db.query('select mobile_session_operation($1,$2,$3,$4,$5)',args);
  const charges=(await db.query<{player_id:string;amount:string;rate_kind:string}>('select player_id,amount,rate_kind from session_player_charges where session_id=$1 order by player_id',[sid])).rows;
  expect(charges.map(c=>[c.player_id,Number(c.amount),c.rate_kind])).toEqual([[member,8.56,'member'],[guest,10,'drop_in']]);
  expect((await db.query<{n:number}>("select count(*)::integer n from ledger_entries where session_id=$1 and type='session_used'",[sid])).rows[0].n).toBe(2);
});
it('native attendance exposes membership and rates without requiring payment or an account link',async()=>{
  await configure();await enroll(unpaid);const sid=await session();
  const rows=(await db.query<{data:any}>("select mobile_session_roster($1,$2,0,'') data",[program,sid])).rows[0].data.rows;
  expect(rows.find((r:any)=>r.id===unpaid)).toMatchObject({season_member:true,session_rate:8.56});
});
it('anonymous access cannot read the signup table directly',async()=>{
  await db.exec('set local role anon');
  await expect(db.query('select * from season_signups')).rejects.toThrow('permission denied');
});
it('an authenticated outsider cannot see season signup records',async()=>{
  await db.query("select set_config('request.jwt.claim.sub',$1,true)",[id(999)]);
  await db.exec('set local role authenticated');
  expect((await db.query('select * from season_signups')).rows).toEqual([]);
});
it('reconciles exact package charges across current and projected financial reports without adding cash',async()=>{
  await configure();await enroll();
  await db.query('insert into payments(organization_id,program_id,season_id,player_id,amount) values($1,$2,$3,$4,77)',[org,program,winter,member]);
  for(let slot=1;slot<=9;slot++){
    const sid=await session(slot),amount=packageSessionAmount(77,9,slot);
    await db.query("insert into attendance(organization_id,program_id,session_id,player_id,status) values($1,$2,$3,$4,'confirmed')",[org,program,sid,member]);
    await db.query("insert into session_player_charges(organization_id,program_id,season_id,session_id,player_id,amount,original_amount,waiver_amount,source) values($1,$2,$3,$4,$5,$6,$6,0,'whatsapp_import')",[org,program,winter,sid,member,amount]);
  }
  const finance=(await db.query<{total_collected:string;net_club_balance:string}>('select * from admin_dashboard_season_finance($1)',[winter])).rows[0];
  const current=(await db.query<{current_club_balance:string}>('select * from admin_dashboard_current_club_balance($1)',[winter])).rows[0];
  const report=(await db.query<{data:any}>("select admin_club_cash_report($1,'2000-01-01',current_date,$2,1,null) data",[program,winter])).rows[0].data;
  expect(Number(finance.total_collected)).toBe(77);expect(Number(finance.net_club_balance)).toBe(77);expect(Number(current.current_club_balance)).toBe(0);
  expect(Number(report.current_club_balance)).toBe(0);expect(Number(report.projected_club_surplus)).toBe(77);expect(Number(report.closing)).toBe(77);
});
it('preserves a fully waived member fee without consuming credit',async()=>{
  await configure();await enroll();const sid=await session();
  await db.query("insert into attendance(organization_id,program_id,session_id,player_id,status) values($1,$2,$3,$4,'confirmed')",[org,program,sid,member]);
  await db.query("insert into session_player_charges(organization_id,program_id,season_id,session_id,player_id,amount,original_amount,waiver_amount,waiver_reason,source) values($1,$2,$3,$4,$5,0,8.56,8.56,'Approved waiver','manual')",[org,program,winter,sid,member]);
  const row=(await db.query<{estimated_used_amount:string;waived_amount:string}>('select estimated_used_amount,waived_amount from player_season_payment_summary where season_id=$1 and player_id=$2',[winter,member])).rows[0];
  expect(Number(row.estimated_used_amount)).toBe(0);expect(Number(row.waived_amount)).toBe(8.56);
});
it('publishes both rates only within the enabled public scope',async()=>{
  await configure();const sid=await session();
  const rows=(await db.query<{session_id:string;member_rate:string;drop_in_rate:string}>("select * from scoped_public_session_rates('signup-test','soccer')")).rows;
  const row=rows.find(r=>r.session_id===sid)!;expect(Number(row.member_rate)).toBe(8.56);expect(Number(row.drop_in_rate)).toBe(10);
  expect((await db.query("select * from scoped_public_session_rates('unknown-club','soccer')")).rows).toEqual([]);
});
it('assigns existing uncharged sessions chronological slots and keeps them stable on reconfiguration',async()=>{
  for(const [n,date] of [[1,'2027-01-09'],[2,'2027-01-02']] as const)await db.query('insert into sessions(id,organization_id,program_id,season_id,session_date) values($1,$2,$3,$4,$5)',[id(500+n),org,program,winter,date]);
  await configure();await configure();
  const rows=(await db.query<{package_session_number:number}>('select package_session_number from sessions where season_id=$1 order by session_date',[winter])).rows;
  expect(rows.map(r=>r.package_session_number)).toEqual([1,2]);
});
it('releases an uncharged cancelled slot safely and never charges a cancelled package session',async()=>{
  await configure();await enroll();const sid=await session();
  await db.query("update sessions set status='cancelled' where id=$1",[sid]);
  await configure();
  expect((await db.query<{package_session_number:number|null}>('select package_session_number from sessions where id=$1',[sid])).rows[0].package_session_number).toBeNull();
  expect(Number((await db.query<{amount:string}>('select session_rate_amount($1,$2) amount',[sid,member])).rows[0].amount)).toBe(0);
});
it('rejects a stale shared-price charge instead of silently overcharging a member',async()=>{
  await configure();await enroll();const sid=await session();
  await expect(db.query("insert into session_player_charges(organization_id,program_id,season_id,session_id,player_id,amount,original_amount,source) values($1,$2,$3,$4,$5,8.60,8.60,'manual')",[org,program,winter,sid,member])).rejects.toThrow('pricing changed');
});
it('uses independent member/drop-in session overrides in package seasons',async()=>{
  await configure();await enroll();const sid=await session();
  await db.query('update sessions set member_rate_override=7,drop_in_rate_override=12 where id=$1',[sid]);
  const row=(await db.query<{member:string;guest:string}>('select session_rate_amount($1,$2) member,session_rate_amount($1,$3) guest',[sid,member,guest])).rows[0];
  expect(Number(row.member)).toBe(7);expect(Number(row.guest)).toBe(12);
  const other=await session(2);
  expect(Number((await db.query<{amount:string}>('select session_rate_amount($1,$2) amount',[other,member])).rows[0].amount)).toBe(8.56);
});
it('inherits the other rate when only one override is configured, including zero',async()=>{
  await configure();await enroll();const sid=await session();
  await db.query('update sessions set member_rate_override=0 where id=$1',[sid]);
  expect(Number((await db.query<{a:string}>('select session_rate_amount($1,$2) a',[sid,member])).rows[0].a)).toBe(0);
  expect(Number((await db.query<{a:string}>('select session_rate_amount($1,$2) a',[sid,guest])).rows[0].a)).toBe(10);
  await db.query('update sessions set member_rate_override=null,drop_in_rate_override=0 where id=$1',[sid]);
  expect(Number((await db.query<{a:string}>('select session_rate_amount($1,$2) a',[sid,member])).rows[0].a)).toBe(8.56);
  expect(Number((await db.query<{a:string}>('select session_rate_amount($1,$2) a',[sid,guest])).rows[0].a)).toBe(0);
});
it('supports member-specific overrides in legacy seasons using the same signup eligibility',async()=>{
  await enroll();const sid=await session();
  await db.query('update sessions set price_per_session=11,member_rate_override=6 where id=$1',[sid]);
  const row=(await db.query<{member:string;guest:string}>('select session_rate_amount($1,$2) member,session_rate_amount($1,$3) guest',[sid,member,guest])).rows[0];
  expect(Number(row.member)).toBe(6);expect(Number(row.guest)).toBe(11);
  await db.query('update sessions set member_rate_override=null,drop_in_rate_override=14 where id=$1',[sid]);
  expect(Number((await db.query<{a:string}>('select session_rate_amount($1,$2) a',[sid,member])).rows[0].a)).toBe(11);
});
it('native completion and all monetary reports use the session override snapshots',async()=>{
  await configure();await enroll();const sid=await session();
  await db.query('update sessions set member_rate_override=7,drop_in_rate_override=12 where id=$1',[sid]);
  for(const player of [member,guest])await db.query("insert into attendance(organization_id,program_id,session_id,player_id,status) values($1,$2,$3,$4,'confirmed')",[org,program,sid,player]);
  await db.query('select mobile_session_operation($1,$2,$3,$4,$5)',[program,sid,'complete',id(701),{}]);
  const charges=(await db.query<{player_id:string;amount:string;rate_kind:string}>('select player_id,amount,rate_kind from session_player_charges where session_id=$1 order by player_id',[sid])).rows;
  expect(charges.map(c=>[Number(c.amount),c.rate_kind])).toEqual([[7,'member'],[12,'drop_in']]);
  const rows=(await db.query<{player_id:string;estimated_used_amount:string}>('select player_id,estimated_used_amount from public_player_report() where season_id=$1 order by player_id',[winter])).rows;
  expect(rows.map(r=>Number(r.estimated_used_amount))).toEqual([7,12]);
});
it('locks overrides after a charge is posted and allows an unchanged import retry',async()=>{
  await configure();await enroll();const sid=await session();
  await db.query('update sessions set member_rate_override=7,drop_in_rate_override=12 where id=$1',[sid]);
  await db.query("insert into session_player_charges(organization_id,program_id,season_id,session_id,player_id,amount,original_amount,waiver_amount,source) values($1,$2,$3,$4,$5,7,7,0,'manual')",[org,program,winter,sid,member]);
  await db.query('update sessions set member_rate_override=7,drop_in_rate_override=12 where id=$1',[sid]);
  await expect(db.query('update sessions set drop_in_rate_override=13 where id=$1',[sid])).rejects.toThrow('locked after charges');
});
it('publishes override rates and keeps an audit trail for rate changes',async()=>{
  await configure();const sid=await session();
  await db.query('update sessions set member_rate_override=7,drop_in_rate_override=12 where id=$1',[sid]);
  const row=(await db.query<{pricing_mode:string;member_rate:string;drop_in_rate:string}>("select * from scoped_public_session_rates('signup-test','soccer') where session_id=$1",[sid])).rows[0];
  expect(row.pricing_mode).toBe('session_override');expect(Number(row.member_rate)).toBe(7);expect(Number(row.drop_in_rate)).toBe(12);
  expect((await db.query<{n:number}>("select count(*)::integer n from audit_logs where action='session_rate_overrides_saved' and entity_id=$1",[sid])).rows[0].n).toBe(1);
});
it('rejects prices with fractional cents at the database boundary',async()=>{
  await configure();const sid=await session();
  await expect(db.query('update sessions set member_rate_override=7.001 where id=$1',[sid])).rejects.toThrow();
});
it('does not allow adding overrides to an already charged legacy session',async()=>{
  await expect(db.query('update sessions set member_rate_override=6 where id=$1',[historical])).rejects.toThrow('locked after charges');
});
it('also locks the inherited legacy base rate once a tiered session has posted fees',async()=>{
  await enroll();const sid=await session();
  await db.query('update sessions set member_rate_override=6 where id=$1',[sid]);
  await db.query("insert into session_player_charges(organization_id,program_id,season_id,session_id,player_id,amount,original_amount,waiver_amount,source) values($1,$2,$3,$4,$5,6,6,0,'manual')",[org,program,winter,sid,member]);
  await expect(db.query('update sessions set price_per_session=14 where id=$1',[sid])).rejects.toThrow('locked after charges');
});
it('creates a new package session with both overrides, automatic numbering and an audit record',async()=>{
  await configure();await enroll();const sid=id(902);
  await db.query("insert into sessions(id,organization_id,program_id,season_id,session_date,member_rate_override,drop_in_rate_override) values($1,$2,$3,$4,'2027-01-03',7,12)",[sid,org,program,winter]);
  const row=(await db.query<{package_session_number:number;member:string;guest:string}>('select package_session_number,session_rate_amount(id,$2) member,session_rate_amount(id,$3) guest from sessions where id=$1',[sid,member,guest])).rows[0];
  expect(row.package_session_number).toBe(1);expect(Number(row.member)).toBe(7);expect(Number(row.guest)).toBe(12);
  expect((await db.query<{n:number}>("select count(*)::integer n from audit_logs where action='session_rate_overrides_saved' and entity_id=$1",[sid])).rows[0].n).toBe(1);
});
