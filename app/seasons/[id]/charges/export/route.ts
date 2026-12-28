import { seasonRateLabel } from "@/lib/season-pricing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { z } from "zod";
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}) {
  const {id}=await params;
  if(!z.string().uuid().safeParse(id).success) return new Response("Invalid season",{status:400});
  const db=await createSupabaseServerClient();
  const season=await db.from("seasons").select("program_id").eq("id",id).single();
  if(season.error || !season.data) return new Response("Season unavailable",{status:404});
  const permission=await db.rpc("can_manage_program_finance",{p_program_id:season.data.program_id});
  if(permission.error || permission.data!==true) return new Response("Unauthorized",{status:403});
  // Supabase's normal row cap must not silently truncate an export.
  const rows:any[]=[];
  for(let offset=0;;offset+=500) {
    const result=await db.from("session_player_charges").select("*,players(display_name),sessions(session_date,package_session_number)")
      .eq("season_id",id).order("id").range(offset,offset+499);
    if(result.error) return new Response("Session charge export unavailable",{status:500});
    rows.push(...(result.data??[]));
    if((result.data?.length??0)<500) break;
  }
  const cell=(value:unknown)=>'"'+String(value??"").replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""')+'"';
  const table=[['Player','Date','Package slot','Rate','Original charge','Waiver','Net charge'],...rows.map(r=>[
    r.players?.display_name,r.sessions?.session_date,r.sessions?.package_session_number,seasonRateLabel(r.rate_kind),r.original_amount,r.waiver_amount,r.amount])];
  return new Response(table.map(r=>r.map(cell).join(',')).join('\r\n'),{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="season-${id}-charges.csv"`,"Cache-Control":"no-store"}});
}
