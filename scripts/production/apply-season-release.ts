/** Guarded production-only, atomic upgrade; requires a verified restore rehearsal. */
import { readFileSync,writeFileSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { connections,connect,hash,quoteId,checksums,authSummary } from '../rehearsal/core';
import { snapshot,schemaDifferences } from '../demo/maintenance';
import { sources,upgradeAndVerify } from './season-release-core';

async function main(){
  const backup=resolve(process.argv[2]??'');
  const apply=process.argv.includes('--apply');
  const {source}=connections();
  if(source.ref!=='uqntqbcimkyoiptvtrem'||!process.argv.includes(`--confirm=${source.ref}`))
    throw Error('Explicit production project confirmation required');
  const manifest=JSON.parse(readFileSync(join(backup,'manifest.json'),'utf8'));
  const restore=JSON.parse(readFileSync(join(backup,'restore-verification.json'),'utf8'));
  const rehearsal=JSON.parse(readFileSync(join(backup,'migration-rehearsal.json'),'utf8'));
  if(manifest.projectRef!==source.ref||restore.sha256!==manifest.sha256||hash(readFileSync(join(backup,'database.dump')))!==manifest.sha256)
    throw Error('Backup identity/integrity/restore verification mismatch');
  if(JSON.stringify(rehearsal.migrations)!==JSON.stringify(sources()))throw Error('Migration sources differ from restored rehearsal');
  const db=connect(source.url);
  let result:any;
  try{
    await db.begin(async tx=>{
      await tx`set local lock_timeout='10s'`;
      await tx`set local statement_timeout='120s'`;
      await tx`select pg_advisory_xact_lock(hashtext('production-season-release'))`;
      const tables=await tx`select tablename from pg_tables where schemaname='public' order by tablename`;
      await tx.unsafe(`lock table ${tables.map(r=>`public.${quoteId(r.tablename)}`).join(',')} in share row exclusive mode`);
      if(schemaDifferences(await snapshot(q=>tx.unsafe(q)),manifest.schema).length)
        throw Error('Production schema changed since backup; take and rehearse a fresh backup');
      if(JSON.stringify(await checksums(q=>tx.unsafe(q),true))!==JSON.stringify(manifest.protectedRows)
        ||JSON.stringify(await authSummary(q=>tx.unsafe(q)))!==JSON.stringify(manifest.accounts))
        throw Error('Business records or accounts changed since backup; take and rehearse a fresh backup');
      result=await upgradeAndVerify(q=>tx.unsafe(q));
      result={...result,verifiedAt:new Date().toISOString(),projectRef:source.ref,archiveSha256:manifest.sha256,committed:apply};
      writeFileSync(join(backup,apply?'production-migration-verification.json':'production-rollback-rehearsal.json'),JSON.stringify(result,null,2),{mode:0o600});
      if(!apply)throw Error('VERIFIED_ROLLBACK');
    });
    // Only this receipt proves COMMIT was acknowledged by the database.
    writeFileSync(join(backup,'production-commit.json'),JSON.stringify({projectRef:source.ref,committedAt:new Date().toISOString(),migrations:sources()},null,2),{mode:0o600});
    console.log(JSON.stringify({projectRef:source.ref,committed:true,migrations:result.migrations.map((m:any)=>m.file),
      preservedTables:result.preservedTables,verifiedSeasonReports:result.verifiedSeasonReports,signupSummary:result.signupSummary},null,2));
  }catch(error:any){
    if(error.message==='VERIFIED_ROLLBACK'){console.log('Production transaction rehearsal passed and rolled back; no schema/data changes committed.');return;}
    writeFileSync(join(backup,'production-error.private.json'),JSON.stringify({code:error.code,message:error.message},null,2),{mode:0o600});
    throw Error('Production upgrade stopped. Check the private error, COMMIT receipt and database migration history before retrying; a connection failure during COMMIT can leave its outcome uncertain.');
  }finally{await db.end({timeout:2});}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
