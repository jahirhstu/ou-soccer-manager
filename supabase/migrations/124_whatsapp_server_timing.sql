-- Additive protocol: older workers retain their existing coordination/authorization API.
create function public.message_worker_coordinate_timed(p_worker_id uuid,p_token text,p_instance_id uuid,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb;
begin
  result:=public.message_worker_coordinate(p_worker_id,p_token,p_instance_id,p_data);
  return result || jsonb_build_object('server_time',clock_timestamp());
end $$;

create function public.message_worker_authorize(p_worker_id uuid,p_token text,p_instance_id uuid,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb; e public.message_executions%rowtype; stamp timestamptz;
begin
  -- Existing authorization validates credentials, lease, configuration and destination,
  -- and holds the worker/execution locks until this transaction completes.
  result:=public.message_worker(p_worker_id,p_token,p_instance_id,'authorize',p_data);
  stamp:=clock_timestamp();
  if result is not null then
    return jsonb_build_object('outcome','authorized','execution',result,'server_time',stamp);
  end if;
  select x.* into e from public.message_executions x
    join public.message_worker_connections w on w.organization_id=x.organization_id
    where w.id=p_worker_id and x.id=(p_data->>'id')::uuid;
  if e.status='pending' and e.phase='prepared' and e.attempt_id is null
    and e.instance_id=p_instance_id and stamp<e.scheduled_at then
    return jsonb_build_object('outcome','too_early','scheduled_at',e.scheduled_at,'server_time',stamp);
  end if;
  return jsonb_build_object('outcome','not_authorized','server_time',stamp);
end $$;

revoke all on function public.message_worker_coordinate_timed(uuid,text,uuid,jsonb) from public;
revoke all on function public.message_worker_authorize(uuid,text,uuid,jsonb) from public;
grant execute on function public.message_worker_coordinate_timed(uuid,text,uuid,jsonb) to anon,authenticated;
grant execute on function public.message_worker_authorize(uuid,text,uuid,jsonb) to anon,authenticated;
