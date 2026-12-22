import { scheduleDeadline } from './timing.js';
import { dispatch, type Attempt, type DispatchDependencies } from './dispatch.js';
interface Entry { execution:Attempt; cancel:()=>void; inFlight:boolean }
export class LocalExecutionQueue {
  readonly inFlight=new Set<string>();
  private settled=new Map<string,string>();
  private entries=new Map<string,Entry>();
  constructor(private deps:DispatchDependencies & { prepare(id:string):Promise<unknown>; onError(error:unknown):void }) {}
  update(executions:Attempt[],automaticEnabled:boolean) {
    const eligible=executions.filter(e=>e.is_test||automaticEnabled);
    const ids=new Set(eligible.map(e=>e.id));
    for(const id of this.settled.keys())if(!ids.has(id))this.settled.delete(id);
    for(const [id,entry] of this.entries)if(!ids.has(id)){entry.cancel();this.entries.delete(id);}
    for(const e of eligible){
      if(this.settled.get(e.id)===executionKey(e))continue;
      const prior=this.entries.get(e.id);
      if(prior?.inFlight)continue;
      if(prior&&executionKey(prior.execution)===executionKey(e))continue;
      prior?.cancel();
      const entry:Entry={execution:e,cancel:()=>{},inFlight:false};this.entries.set(e.id,entry);
      entry.cancel=scheduleDeadline(new Date(Math.max(this.deps.now(),Date.parse(e.scheduled_at)-60000)).toISOString(),()=>void this.prepare(entry),this.deps.now);
    }
  }
  private async prepare(entry:Entry):Promise<void> {
    if(this.entries.get(entry.execution.id)!==entry)return;
    const e=entry.execution,deadline=e.is_test?Date.parse(e.expires_at!):Date.parse(e.scheduled_at)+5000;
    if(this.deps.now()>deadline){this.deps.diagnostic?.('dispatch_window_expired',{execution_id:e.id,server_time:new Date(this.deps.now()).toISOString()});this.entries.delete(e.id);return;}
    try{
      if(!await this.deps.ready()||!await this.deps.prepare(e.id)){this.retry(entry);return;}
      if(this.entries.get(e.id)!==entry)return;
      this.scheduleDispatch(entry,e.scheduled_at);
    }catch(error){this.deps.onError(error);this.retry(entry);}
  }
  private scheduleDispatch(entry:Entry,at:string) {
    entry.cancel=scheduleDeadline(at,()=>{
      if(this.entries.get(entry.execution.id)!==entry)return;
      const id=entry.execution.id;
      entry.inFlight=true;this.inFlight.add(id);
      void dispatch(entry.execution,this.deps).then(result=>{
        if(result && this.entries.get(id)===entry){
          entry.inFlight=false;this.scheduleDispatch(entry,result.retryAt);
        }else{
          this.settled.set(id,executionKey(entry.execution));if(this.entries.get(id)===entry)this.entries.delete(id);
        }
      }).catch(error=>{
        // Authorization may have committed: never retry an ambiguous response.
        this.settled.set(id,executionKey(entry.execution));if(this.entries.get(id)===entry)this.entries.delete(id);
        this.deps.onError(error);
      }).finally(()=>{this.inFlight.delete(id);});
    },this.deps.now);
  }
  private retry(entry:Entry) {
    if(this.entries.get(entry.execution.id)!==entry)return;
    const timer=setTimeout(()=>void this.prepare(entry),this.deps.now()<Date.parse(entry.execution.scheduled_at)?5000:1000);
    entry.cancel=()=>clearTimeout(timer);
  }
  invalidateSchedules(schedules:Array<{id:string;revision:number}>) {
    const revisions=new Map(schedules.map(s=>[s.id,s.revision]));
    for(const [id,entry] of this.entries){
      const e=entry.execution;
      if(!e.is_test&&e.schedule_id&&revisions.get(e.schedule_id)!==e.schedule_revision){entry.cancel();this.entries.delete(id);}
    }
  }
  stop(){for(const entry of this.entries.values())entry.cancel();this.entries.clear();}
}

function executionKey(e:Attempt){return JSON.stringify([e.id,e.body,e.group_id,e.scheduled_at,e.expires_at,e.schedule_revision]);}
