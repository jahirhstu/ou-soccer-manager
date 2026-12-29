import { readFileSync, readdirSync } from 'node:fs';
import { authSummary, quoteId, hash } from '../rehearsal/core';
type Query=(sql:string)=>Promise<Record<string,any>[]>;
const additions=['pricing_mode','member_package_amount','drop_in_rate','package_session_number','rate_kind','signup_id','member_rate_override','drop_in_rate_override'];
export const migrations=readdirSync('supabase/migrations').filter(f=>/^12[678]_.*\.sql$/.test(f)).sort();
export const sources=()=>migrations.map(file=>({file,sha256:hash(readFileSync(`supabase/migrations/${file}`))}));
export async function preserve(query:Query,tables:string[],auditIds?:string[]){
  const rows:Record<string,any>={};
  for(const table of tables){
    const where=table==='audit_logs'&&auditIds?` where id::text=any(array[${auditIds.map(id=>`'${id}'`).join(',')}]::text[])`:'';
    rows[table]=(await query(`select count(*)::text count,md5(coalesce(string_agg(h,'' order by h),'')) hash from
      (select md5((to_jsonb(t)-array[${additions.map(c=>`'${c}'`).join(',')}]::text[])::text) h from public.${quoteId(table)} t${where}) x`))[0];
  }
  const data:Record<string,any>={rows,accounts:await authSummary(query)};
  for(const view of ['player_season_payment_summary','player_season_stats_summary','public_player_report()'])
    data[view]=(await query(`select coalesce(jsonb_agg(to_jsonb(t) order by player_id,season_id),'[]'::jsonb) rows from public.${view} t`))[0].rows;
  data.seasons=[];
  for(const season of await query('select id,program_id from seasons order by id')){
    const manager=(await query(`select pm.profile_id from program_members pm join organization_members om
      on om.organization_id=pm.organization_id and om.profile_id=pm.profile_id where pm.program_id='${season.program_id}'::uuid
      and pm.status='active' and pm.role='manager' and om.status='active' order by pm.profile_id limit 1`))[0];
    if(!manager)throw Error('No authorized manager available for finance verification');
    await query(`select set_config('request.jwt.claim.sub','${manager.profile_id}',true)`);
    data.seasons.push({id:season.id,
      performance:(await query(`select performance_season_rows('${season.id}'::uuid) rows`))[0].rows,
      dashboard:await query(`select * from admin_dashboard_season_finance('${season.id}'::uuid)`),
      current:await query(`select * from admin_dashboard_current_club_balance('${season.id}'::uuid)`),
      cashReport:(await query(`select admin_club_cash_report('${season.program_id}'::uuid,'2000-01-01'::date,
        (now() at time zone 'America/Toronto')::date,'${season.id}'::uuid,1,null) rows`))[0].rows});
  }
  return data;
}
export async function upgradeAndVerify(query:Query){
  if((await query("select to_regclass('public.season_signups') is not null present"))[0].present)
    throw Error('Membership schema already exists; stop rather than replay migrations');
  const tables=(await query("select tablename from pg_tables where schemaname='public' order by tablename")).map(r=>String(r.tablename));
  const auditIds=(await query('select id::text from audit_logs')).map(r=>String(r.id));
  const before=await preserve(query,tables,auditIds);
  for(const file of migrations){
    await query(readFileSync(`supabase/migrations/${file}`,'utf8'));
    const [version,...parts]=file.replace(/\.sql$/,'').split('_');
    // Existing history gaps are intentionally retained; do not pretend old migrations ran.
    await query(`insert into supabase_migrations.schema_migrations(version,name) values('${version}','${parts.join('_')}')`);
  }
  const after=await preserve(query,tables,auditIds);
  const differences=Object.keys(before).filter(key=>JSON.stringify(before[key])!==JSON.stringify(after[key]));
  if(differences.length)throw Error('Historical data/report preservation failed: '+differences.join(', '));
  const allocation=(await query('select sum(package_session_amount(77,9,n))::text total from generate_series(1,9) n'))[0].total;
  if(Number(allocation)!==77)throw Error('Package allocation does not total exactly $77');
  if((await query("select count(*)::integer n from seasons where pricing_mode<>'legacy'"))[0].n!==0)
    throw Error('Existing season pricing unexpectedly changed');
  if((await query('select count(*)::integer n from sessions where member_rate_override is not null or drop_in_rate_override is not null'))[0].n!==0)
    throw Error('Existing sessions unexpectedly received override prices');
  const rateDifferences=(await query(`select count(*)::integer n from attendance a join sessions s on s.id=a.session_id
    join seasons z on z.id=s.season_id where session_rate_amount(s.id,a.player_id) is distinct from coalesce(s.price_per_session,z.price_per_session,0)`))[0].n;
  if(rateDifferences!==0)throw Error('Existing attendance rates changed');
  const signupSummary=await query(`select s.name,count(m.id)::integer members from seasons s left join season_signups m on m.season_id=s.id group by s.id,s.name order by s.name`);
  return {migrations:sources(),preservedTables:tables.length,verifiedSeasonReports:before.seasons.length,
    signupSummary,packageTotal:allocation,existingAttendanceRatesUnchanged:true,before,after};
}
