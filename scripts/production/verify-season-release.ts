/** Independent read-only post-commit verification. */
import { readFileSync,writeFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { connections,connect,protectedTables } from '../rehearsal/core';
import { preserve,sources } from './season-release-core';
async function main(){
  const backup=resolve(process.argv[2]??'');
  const receipt=JSON.parse(readFileSync(join(backup,'production-commit.json'),'utf8'));
  const baseline=JSON.parse(readFileSync(join(backup,'production-migration-verification.json'),'utf8')).before;
  const {source}=connections();
  if(source.ref!==receipt.projectRef||source.ref!=='uqntqbcimkyoiptvtrem')throw Error('Production identity mismatch');
  const db=connect(source.url,true);
  try{
    await db.begin('isolation level repeatable read read only',async tx=>{
      const tables=[...new Set([...protectedTables,'match_player_positions','match_score_positions','player_performance_ratings',
        'captain_performance_votes','session_performance_voting','performance_changes'])].filter(t=>t in baseline.rows);
      const after=await preserve(q=>tx.unsafe(q),tables);
      const expected={...baseline,rows:Object.fromEntries(tables.map(t=>[t,baseline.rows[t]]))};
      const differences=Object.keys(expected).filter(k=>JSON.stringify(expected[k])!==JSON.stringify(after[k]));
      if(differences.length)throw Error('Post-commit data/report differences: '+differences.join(', '));
      const history=await tx`select version,name from supabase_migrations.schema_migrations where version in ('126','127','128') order by version`;
      if(history.length!==3)throw Error('Migration history incomplete');
      const members=await tx`select s.name,count(m.id)::integer members from seasons s left join season_signups m on m.season_id=s.id group by s.id,s.name order by s.name`;
      writeFileSync(join(backup,'production-post-commit-verification.json'),JSON.stringify({verifiedAt:new Date().toISOString(),projectRef:source.ref,
        readOnly:true,history,migrations:sources(),preservedTables:tables.length,verifiedSeasonReports:after.seasons.length,members},null,2),{mode:0o600});
      console.log('Independent production read-only checks passed: migration history, historical records, player balances, dashboard finance, reports and performance.');
    });
  }finally{await db.end({timeout:2});}
}
main().catch(error=>{console.error(error.code?`Verification stopped (${error.code})`:error.message);process.exitCode=1;});
