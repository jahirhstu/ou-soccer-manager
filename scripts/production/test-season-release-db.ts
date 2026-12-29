/** Run repository pgTAP tests in transactions that ALWAYS roll back fixtures. */
import { readFileSync,readdirSync,writeFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { connections,connect } from '../rehearsal/core';
async function main(){
  const backup=resolve(process.argv[2]??'');
  const {source}=connections();
  if(source.ref!=='uqntqbcimkyoiptvtrem'||!process.argv.includes(`--confirm=${source.ref}`))throw Error('Production project confirmation required');
  const db=connect(source.url),results:Record<string,unknown>[]=[];
  try{
    for(const file of readdirSync('supabase/tests').filter(f=>f.endsWith('.sql')).sort()){
      const sql=readFileSync(`supabase/tests/${file}`,'utf8');
      if(!/^begin;/i.test(sql.trim())||!/rollback;$/i.test(sql.trim()))throw Error('Test must declare rollback isolation');
      try{
        await db.begin(async tx=>{
          await tx`set local lock_timeout='5s'`;
          await tx`set local statement_timeout='60s'`;
          await tx`set local search_path=public,extensions`;
          const response=await tx.unsafe(sql.trim().replace(/^begin;/i,'').replace(/rollback;$/i,''));
          const sets=Array.isArray(response)&&response[0]&&Array.isArray(response[0])?response:[response];
          const lines=sets.flatMap((set:any)=>Array.from(set).flatMap((r:any)=>Object.values(r).filter(v=>typeof v==='string'))) as string[];
          results.push({file,lines,passed:!lines.some(line=>/^not ok|Looks like you failed|Looks like you planned/m.test(line))});
          throw Error('TEST_ROLLBACK');
        });
      }catch(error:any){if(error.message!=='TEST_ROLLBACK')results.push({file,passed:false,code:error.code,message:error.message});}
    }
    writeFileSync(join(backup,'production-pgtap-tests.json'),JSON.stringify({verifiedAt:new Date().toISOString(),projectRef:source.ref,
      testFixturesRolledBack:true,results},null,2),{mode:0o600});
    console.log(JSON.stringify(results,null,2));
    if(results.some(r=>!r.passed))process.exitCode=1;
  }finally{await db.end({timeout:2});}
}
main().catch(error=>{console.error(error.code??error.message);process.exitCode=1;});
