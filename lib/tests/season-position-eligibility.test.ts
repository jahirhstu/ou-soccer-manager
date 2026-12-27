import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { isProvisionalSeasonPosition } from '../../packages/contracts/src/performance';

let db:PGlite;
const season='10000000-0000-4000-8000-000000000001';
beforeAll(async()=>{
  db=new PGlite();
  await db.exec(`
    create table seasons(id uuid,organization_id uuid,program_id uuid);
    insert into seasons values('${season}','${season}','${season}');
    create function resolve_enabled_public_scope(text,text) returns table(organization_id uuid,program_id uuid)
      language sql as $$select '${season}'::uuid,'${season}'::uuid where $1='club'$$;
    create function is_program_module_enabled(uuid,text) returns boolean language sql as $$select true$$;
    create function performance_season_rows(uuid) returns jsonb language sql as $$select current_setting('test.performance_rows')::jsonb$$;
  `);
  await db.exec(readFileSync('supabase/migrations/125_season_position_award_eligibility.sql','utf8'));
},30000);
afterAll(async()=>{await db?.close();});
const row=(name:string,position:string,matches:number,sessions:number,rating:number)=>({player_id:name,player_name:name,position,matches_played:matches,sessions_played:sessions,average_session_rating:rating});
async function leaders(rows:ReturnType<typeof row>[]){
  await db.query('select set_config($1,$2,false)',['test.performance_rows',JSON.stringify(rows)]);
  return (await db.query<{result:any}>('select scoped_public_position_leaderboards($1,$2,$3) result',['club','soccer',season])).rows[0].result;
}
it('requires both thresholds before ranking each position, retaining eligible ties',async()=>{
  const rows=['goalkeeper','defender','midfielder'].flatMap(position=>[
    row('One-match leader',position,1,1,99),row('Nine matches',position,9,3,98),
    row('Two sessions',position,10,2,97),row('Eligible A',position,10,3,60),
    row('Eligible B',position,12,4,60),row('Lower eligible',position,20,5,50)
  ]);
  const result=await leaders(rows);
  for(const position of ['goalkeeper','defender','midfielder'])expect(result[position].map((r:any)=>r.player_name)).toEqual(['Eligible A','Eligible B']);
  const retained=(await db.query<{rows:any[]}>('select performance_season_rows($1) rows',[season])).rows[0].rows;
  expect(retained).toHaveLength(rows.length);
});
it('returns empty award arrays when nobody qualifies',async()=>{
  expect(await leaders([row('Arnab','goalkeeper',1,1,66.33)])).toEqual({goalkeeper:[],defender:[],midfielder:[]});
});
it('preserves public scope validation',async()=>{
  await expect(db.query('select scoped_public_position_leaderboards($1,$2,$3)',['wrong','soccer',season])).rejects.toThrow('Public performance report is not enabled');
});
it('marks only under-threshold season award positions provisional',()=>{
  expect(isProvisionalSeasonPosition(row('A','goalkeeper',9,3,0))).toBe(true);
  expect(isProvisionalSeasonPosition(row('A','defender',10,2,0))).toBe(true);
  expect(isProvisionalSeasonPosition(row('A','midfielder',10,3,0))).toBe(false);
  expect(isProvisionalSeasonPosition(row('A','forward',1,1,0))).toBe(false);
});
