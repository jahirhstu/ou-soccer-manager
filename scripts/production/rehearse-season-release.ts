/** Restore the production archive into an isolated embedded PostgreSQL instance.
 * Never connects to either hosted database. Managed Supabase services/extensions
 * are excluded; all application, Auth and migration-history rows are restored.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { checksums, authSummary, hash } from '../rehearsal/core';
import { snapshot, schemaDifferences } from '../demo/maintenance';
import { upgradeAndVerify } from './season-release-core';

export function extract(backup:string, section:string) {
  return execFileSync('/usr/local/opt/libpq@17/bin/pg_restore',[
    '--schema=public','--schema=auth','--schema=supabase_migrations',
    '--no-owner','--no-publications','--file=-',`--${section}`,join(backup,'database.dump')
  ],{encoding:'utf8',maxBuffer:100*1024*1024}).replace(/^\\(?:un)?restrict .*$/gm,'');
}
async function main(){
  const backup=resolve(process.argv[2]??'');
  const manifest=JSON.parse(readFileSync(join(backup,'manifest.json'),'utf8'));
  if(manifest.projectRef!=='uqntqbcimkyoiptvtrem'||hash(readFileSync(join(backup,'database.dump')))!==manifest.sha256)
    throw Error('Production archive identity/checksum mismatch');
  const db=new PGlite({extensions:{pgcrypto}});
  let stage='bootstrap';
  try{
    await db.exec(`set timezone='UTC'; create role anon; create role authenticated; create role service_role bypassrls;
      create role supabase_auth_admin; create role supabase_admin superuser;
      create role dashboard_user; create role supabase_read_only_user; create role authenticator;
      create schema auth; create schema extensions; create schema supabase_migrations;
      create extension pgcrypto with schema extensions; create publication supabase_realtime;`);
    stage='restore schema';await db.exec(extract(backup,'schema-only'));
    stage='restore data';await db.exec('set session_replication_role=replica');
    const sql=extract(backup,'data-only');
    const copy=/^COPY ([^\n]+) FROM stdin;\n([\s\S]*?)^\\\.\r?\n/gm;
    let cursor=0,match:RegExpExecArray|null;
    while((match=copy.exec(sql))){
      const pre=sql.slice(cursor,match.index);if(pre.trim())await db.exec(pre);
      await db.exec(`COPY ${match[1]} FROM '/dev/blob'`,{blob:new Blob([match[2]])});
      cursor=copy.lastIndex;
    }
    if(sql.slice(cursor).trim())await db.exec(sql.slice(cursor));
    await db.exec('set session_replication_role=origin; set search_path=public');
    stage='verify restored rows';
    const query=async(q:string)=>(await db.query(q)).rows as Record<string,unknown>[];
    const rows=await checksums(query),accounts=await authSummary(query);
    const rowDifferences=Object.keys({...rows,...manifest.rows}).filter(table=>JSON.stringify(rows[table])!==JSON.stringify(manifest.rows[table]));
    if(rowDifferences.length)throw Error('Application rows do not match archive manifest: '+JSON.stringify(rowDifferences.map(table=>({table,actual:rows[table],expected:manifest.rows[table]}))));
    if(JSON.stringify(accounts)!==JSON.stringify(manifest.accounts))throw Error('Auth identities/password hashes do not match');
    const differences=schemaDifferences(await snapshot(query),manifest.schema);
    if(differences.length)throw Error('Application schema differences: '+differences.join('; '));
    writeFileSync(join(backup,'restore-verification.json'),JSON.stringify({
      verifiedAt:new Date().toISOString(),sha256:manifest.sha256,
      target:'Isolated local PGlite PostgreSQL; no development or production writes',
      scope:'public, auth, supabase_migrations; application schema/row hashes and Auth account/password hashes verified',
      excluded:'Managed Supabase service schemas, extensions and infrastructure require a compatible Supabase recovery target',
      applicationTables:Object.keys(rows).length,accounts,storageObjects:manifest.storageObjects
    },null,2),{mode:0o600});
    console.log('Archive restored: application schema and all application rows match; Auth passwords/accounts verified.');
    stage='rehearse migration';
    await db.exec('begin');
    const result=await upgradeAndVerify(async q=>(await db.exec(q)).flatMap(r=>r.rows) as Record<string,unknown>[]);
    await db.exec('commit');
    writeFileSync(join(backup,'migration-rehearsal.json'),JSON.stringify({verifiedAt:new Date().toISOString(),...result},null,2),{mode:0o600});
    console.log('Migrations 126–128 rehearsed successfully; historical data, financial reports and scores preserved.');
  }catch(error:any){
    // Save details privately: SQL errors can contain personal data.
    writeFileSync(join(backup,'restore-error.private.json'),JSON.stringify({stage,message:error.message,code:error.code},null,2),{mode:0o600});
    throw Error(`Restore rehearsal stopped at ${stage}; see private restore error file`);
  }finally{await db.close();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
