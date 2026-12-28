import {readFileSync,readdirSync} from 'node:fs';
import {expect,it} from 'vitest';
import {localDatabase} from '../../scripts/demo/local-database';

it('runs both copy-paste development bundles in order, preserves existing balances and records history',async()=>{
  const db=await localDatabase();
  const id=(n:number)=>`80000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  try{
    for(const f of readdirSync('supabase/migrations').filter(f=>/^\d{3}_.*sql$/.test(f)&&Number(f.slice(0,3))<=120).sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
    await db.exec(`create schema supabase_migrations;create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
      insert into supabase_migrations.schema_migrations values('117','waitlisted_public_status','{}');
      insert into organizations(id,name,slug,onboarding_status) values('${id(1)}','Bundle Test','bundle-test','active');
      insert into organization_enabled_programs(organization_id,program_template_id) select '${id(1)}',id from program_templates where key='soccer';
      insert into programs(id,organization_id,name,slug,activity_type,program_template_id) select '${id(2)}','${id(1)}','Soccer','soccer','soccer',id from program_templates where key='soccer';
      insert into players(id,organization_id,display_name) values('${id(3)}','${id(1)}','Member');
      insert into seasons(id,organization_id,program_id,name,start_date,price_per_session) values('${id(4)}','${id(1)}','${id(2)}','Fall','2026-10-01',13);
      insert into payments(organization_id,program_id,season_id,player_id,amount) values('${id(1)}','${id(2)}','${id(4)}','${id(3)}',195);
      insert into whatsapp_imports(organization_id,program_id,season_id,status,raw_text,parsed_json) values('${id(1)}','${id(2)}','${id(4)}','confirmed','Roster','{"importType":"season_signup","players":[{"matchedPlayerId":"${id(3)}"}]}');`);
    const before=(await db.query('select * from player_season_payment_summary')).rows;
    await db.exec(readFileSync('scripts/development/01_main_121_125.sql','utf8'));
    await db.exec(readFileSync('scripts/development/02_season_signups_126_127.sql','utf8'));
    expect((await db.query('select * from player_season_payment_summary')).rows).toEqual(before);
    expect((await db.query('select * from season_signups')).rows).toHaveLength(1);
    expect((await db.query<{version:string}>('select version from supabase_migrations.schema_migrations order by version')).rows.map(r=>r.version)).toEqual(['117','121','122','123','124','125','126','127']);
    expect((await db.query<{n:number}>('select cardinality(statements) n from supabase_migrations.schema_migrations where version=\'127\'')).rows[0].n).toBe(1);
  }finally{await db.close();}
},60000);
