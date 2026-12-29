/** Read-only development baseline/compare; never applies migrations. */
import {readFileSync,writeFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {resolve} from 'node:path';
import postgres from 'postgres';
const historicalTables=['players','seasons','sessions','attendance','payments','ledger_entries','session_player_charges','club_expenses','club_balance_transfers',
  'goals','session_matches','session_teams','session_team_players','session_team_lineups','match_player_positions','player_performance_ratings','captain_performance_votes','session_performance_voting','performance_changes'];
async function main(){
  const operation=process.argv[2],file=process.argv[3];
  if(!['baseline','compare'].includes(operation)||!file)throw Error('Usage: tsx scripts/verify-season-signups-preservation.ts baseline|compare /private/tmp/baseline.json');
  const env=parseEnv(readFileSync('.env.local','utf8')),prod=parseEnv(readFileSync('.env.production.local','utf8'));
  const ref=new URL(env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split('.')[0];
  if(ref===new URL(prod.PRODUCTION_SUPABASE_URL!).hostname.split('.')[0]||env.DATABASE_URL===prod.PRODUCTION_DATABASE_URL)throw Error('Production target rejected');
  const url=new URL(env.DATABASE_URL!);
  if(url.hostname!==`db.${ref}.supabase.co`&&decodeURIComponent(url.username)!==`postgres.${ref}`)throw Error('Database/API target mismatch');
  const db=postgres(env.DATABASE_URL!,{max:1,prepare:false,ssl:'require',connect_timeout:15,connection:{default_transaction_read_only:true,statement_timeout:30000}});
  try{
    const snapshot=await db.begin('read only',async tx=>{
      const data:Record<string,unknown>={projectRef:ref};
      for(const table of historicalTables){
        // Additive pricing metadata does not change existing financial or sports rows.
        const remove=table==='seasons'?['pricing_mode','member_package_amount','drop_in_rate']:table==='sessions'?['package_session_number','member_rate_override','drop_in_rate_override']:table==='session_player_charges'?['rate_kind','signup_id']:[];
        const [row]=await tx.unsafe(`select count(*)::text count,md5(coalesce(string_agg(h,'' order by h),'')) hash from
          (select md5((to_jsonb(t)-$1::text[])::text) h from public."${table}" t) x`,[remove]);
        data[table]=row;
      }
      for(const view of ['player_season_payment_summary','player_season_stats_summary']){
        data[view]=(await tx.unsafe(`select coalesce(jsonb_agg(to_jsonb(t) order by player_id,season_id),'[]'::jsonb) rows from public.${view} t`))[0].rows;
      }
      data.publicReport=(await tx`select coalesce(jsonb_agg(to_jsonb(t) order by player_id,season_id),'[]'::jsonb) rows from public.public_player_report() t`)[0].rows;
      data.performance=[];
      data.finance=[];
      const seasons=await tx`select s.id,s.program_id from seasons s order by s.id`;
      for(const season of seasons){
        (data.performance as unknown[]).push({id:season.id,rows:(await tx`select public.performance_season_rows(${season.id}::uuid) rows`)[0].rows});
        const managers=await tx`select pm.profile_id from public.program_members pm join public.organization_members om on om.organization_id=pm.organization_id and om.profile_id=pm.profile_id
          where pm.program_id=${season.program_id} and pm.status='active' and pm.role='manager' and om.status='active' order by pm.profile_id limit 1`;
        if(!managers.length)throw Error(`No active program manager for season ${season.id}; finance baseline cannot be verified`);
        await tx`select set_config('request.jwt.claim.sub',${managers[0].profile_id},true)`;
        (data.finance as unknown[]).push({id:season.id,summary:await tx`select * from public.admin_dashboard_season_finance(${season.id}::uuid)`,current:await tx`select * from public.admin_dashboard_current_club_balance(${season.id}::uuid)`,
          report:(await tx`select public.admin_club_cash_report(${season.program_id}::uuid,'2000-01-01'::date,(now() at time zone 'America/Toronto')::date,${season.id}::uuid,1,null) rows`)[0].rows});
      }
      return data;
    });
    if(operation==='baseline'){
      writeFileSync(resolve(file),JSON.stringify(snapshot,null,2),{mode:0o600,flag:'wx'});
      console.log(`Development preservation baseline saved: ${resolve(file)}`);
    }else{
      const before=JSON.parse(readFileSync(resolve(file),'utf8'));
      const differences=Object.keys({...before,...snapshot}).filter(key=>JSON.stringify(before[key])!==JSON.stringify(snapshot[key]));
      if(differences.length)throw Error(`Preservation differences: ${differences.join(', ')}`);
      console.log('Verified: historical financial and sports records, player balances, dashboard figures, dated finance ledger, public reports and performance outputs are unchanged.');
    }
  }finally{await db.end({timeout:2});}
}
main().catch(error=>{console.error(error.code?`Read-only verification failed (${error.code})`:error.message);process.exitCode=1;});
