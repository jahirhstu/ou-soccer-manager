import {expect,it} from 'vitest';
import {resolvePlayerRate,sessionRateDefaults} from '../season-pricing';
import {sessionSchema} from '../schemas';
const member={id:'signup',player_id:'member',effective_from:'2027-01-01',cancelled_on:null};
const session={session_date:'2027-01-03',status:'scheduled',package_session_number:1,price_per_session:13,seasons:{pricing_mode:'package',member_package_amount:77,total_planned_sessions:9,drop_in_rate:10}};
it('resolves null, partial and zero overrides without changing the season package',()=>{
 expect(resolvePlayerRate({...session,member_rate_override:7,drop_in_rate_override:12},'member',[member]).amount).toBe(7);
 expect(resolvePlayerRate({...session,member_rate_override:7,drop_in_rate_override:12},'guest',[member]).amount).toBe(12);
 expect(resolvePlayerRate({...session,member_rate_override:0},'member',[member]).amount).toBe(0);
 expect(resolvePlayerRate({...session,member_rate_override:0},'guest',[member]).amount).toBe(10);
 expect(resolvePlayerRate({...session,drop_in_rate_override:12},'member',[member]).amount).toBe(8.56);
 expect(resolvePlayerRate(session,'member',[member]).amount).toBe(8.56);
});
it('uses membership dates and defaults correctly with legacy session overrides',()=>{
 const legacy={...session,seasons:{pricing_mode:'legacy',price_per_session:15},member_rate_override:6};
 expect(resolvePlayerRate(legacy,'member',[member]).amount).toBe(6);
 expect(resolvePlayerRate(legacy,'guest',[member]).amount).toBe(13);
 expect(resolvePlayerRate(legacy,'member',[{...member,cancelled_on:'2027-01-03'}]).amount).toBe(13);
 expect(sessionRateDefaults(legacy).tiered).toBe(true);
 expect(resolvePlayerRate({...legacy,member_rate_override:null},'member',[member]).rate_kind).toBe('legacy');
});
it('validates whole-cent nonnegative prices and preserves blank versus zero',()=>{
 const base={season_id:'10000000-0000-4000-8000-000000000001',session_date:'2027-01-03'};
 expect(sessionSchema.parse({...base,member_rate_override:'  ',drop_in_rate_override:'0'})).toMatchObject({member_rate_override:null,drop_in_rate_override:0});
 for(const price of ['-1','7.001','Infinity','bad'])expect(sessionSchema.safeParse({...base,member_rate_override:price}).success).toBe(false);
});
