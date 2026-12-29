import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach,expect,it,vi } from 'vitest';
import { winterSignupText,winterPlayers,winterSelections,winterSignups } from './fixtures/winter-weekly-signup';
import { RuleBasedWhatsAppParser } from '../parsers/rule-based';
const mocks=vi.hoisted(()=>({parse:vi.fn(),confirm:vi.fn(),parsed:null as any,selections:{} as Record<string,string>}));
vi.mock('../actions/import',()=>({parseWhatsAppAction:mocks.parse,confirmWhatsAppImport:mocks.confirm}));
vi.mock('react',async importOriginal=>{
 const actual=await importOriginal<typeof import('react')>();
 return {...actual,useActionState:(action:any,initial:any)=>action===mocks.parse?[{parsed:mocks.parsed},()=>{},false]:[initial,()=>{},false],useState:(initial:any)=>initial && typeof initial==='object' && !Object.keys(initial).length?[mocks.selections,()=>{}]:actual.useState(initial)};
});
import { ImportReviewTable } from '../../components/ImportReviewTable';
const props=()=>({players:winterPlayers,aliases:[],ledgerEntries:[],playerReports:[],playgrounds:[],sessionAttendance:[],sessionCharges:[],sessions:[],seasons:[{id:'winter',name:'Winter 2027',status:'active',start_date:'2027-01-03',end_date:'2027-03-28',pricing_mode:'package',member_package_amount:77,total_planned_sessions:9,drop_in_rate:10,price_per_session:8.60}],seasonSignups:winterSignups});
beforeEach(async()=>{mocks.parsed=await new RuleBasedWhatsAppParser().parse(winterSignupText);mocks.parsed.session.capacity=16;mocks.selections={...winterSelections};});
it('shows 16/2 counts, promoted attendance and rates without changing input data',()=>{
 const input=props();const before=JSON.stringify(input);const html=renderToStaticMarkup(<ImportReviewTable {...input as any}/>);
 expect(html).toContain('16 confirmed · 2 waitlisted · capacity 16');
 expect(html).toContain('Anser: confirmed');expect(html).toContain('Rubayet: confirmed');expect(html).toContain('Arif: waitlisted');expect(html).toContain('Shaiful: waitlisted');
 expect(html).toContain('name="signupCapacity"');expect(html).toContain('Eligible season members first');
 expect(html).toContain('8.56');expect(html).toContain('10.00');
 expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Confirm import/);
 expect(JSON.stringify(input)).toBe(before);
 const source=html.match(/name="parsedJson"[^>]*value="([^"]+)"/)![1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&#x27;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>');
 expect(JSON.parse(source).attendance.filter((row:any)=>row.status==='waitlisted')).toHaveLength(8);
});
it('disables confirmation until an ambiguous identity is resolved',()=>{
 mocks.selections.Rony='';const html=renderToStaticMarkup(<ImportReviewTable {...props() as any}/>);
 expect(html).toContain('Rony: unresolved');expect(html).toContain('Resolve or ignore every player name');expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm import/);
});
it('retains the old preview when capacity is not present',()=>{
 mocks.parsed.rawText=mocks.parsed.rawText.replace('*Max:* 16 Players','');delete mocks.parsed.session.capacity;
 const html=renderToStaticMarkup(<ImportReviewTable {...props() as any}/>);
 expect(html).toContain('No capacity detected.');expect(html).toContain('Anser: waitlisted');
});
it('does not display allocation controls on season signup or match updates',()=>{
 mocks.parsed.importType='season_signup';expect(renderToStaticMarkup(<ImportReviewTable {...props() as any}/>)).not.toContain('name="signupCapacity"');
 mocks.parsed.importType='session_update';mocks.parsed.teams=[{name:'Team A',players:[]}];expect(renderToStaticMarkup(<ImportReviewTable {...props() as any}/>)).not.toContain('name="signupCapacity"');
});

it('prefers active Winter over overlapping archived Fall and its sessions',()=>{
 const input=props();input.seasons.unshift({id:'fall',name:'Fall 2026',status:'archived',start_date:'2026-10-04',end_date:'2027-04-25',price_per_session:13} as any);
 const html=renderToStaticMarkup(<ImportReviewTable {...{...input,sessions:[{id:'fall-session',season_id:'fall',session_date:'2027-01-03'}]} as any}/>);
 expect(html).toContain('<option value="winter" selected="">Winter 2027</option>');
 expect(html).toContain('16 confirmed · 2 waitlisted');expect(html).toContain('name="createSessionPackageNumber"');
});
