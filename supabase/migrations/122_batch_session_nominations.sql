-- One RPC transaction ensures that a failed category rolls back the whole ballot.
create or replace function public.submit_session_performance_nominations(
  p_session_id uuid, p_nominations jsonb
) returns void language plpgsql security definer set search_path=public as $$
declare nomination jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_nominations is null or jsonb_typeof(p_nominations) <> 'array' then
    raise exception 'Submit between one and three nominations';
  end if;
  if jsonb_array_length(p_nominations) not between 1 and 3 then
    raise exception 'Submit between one and three nominations';
  end if;
  for nomination in select value from jsonb_array_elements(p_nominations) loop
    if jsonb_typeof(nomination) <> 'object'
      or jsonb_typeof(nomination->'category') is distinct from 'string'
      or (nomination->>'category') not in ('goalkeeper','defender','midfielder')
      or jsonb_typeof(nomination->'player_id') is distinct from 'string'
      or (nomination->>'player_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Each nomination needs a valid category and player';
    end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_nominations) n group by n->>'category' having count(*)>1) then
    raise exception 'Select each category only once';
  end if;
  if exists(select 1 from jsonb_array_elements(p_nominations) n group by (n->>'player_id')::uuid having count(*)>1) then
    raise exception 'Select a different player for each category';
  end if;
  perform 1 from public.sessions where id=p_session_id for update;
  if not found then raise exception 'Session not found'; end if;
  -- The existing function enforces access and voting rules and writes audit entries.
  -- Its row lock is already held by this transaction.
  for nomination in select value from jsonb_array_elements(p_nominations) loop
    perform public.submit_session_performance_nomination(
      p_session_id, nomination->>'category', (nomination->>'player_id')::uuid
    );
  end loop;
end;
$$;
revoke all on function public.submit_session_performance_nominations(uuid,jsonb) from public,anon;
grant execute on function public.submit_session_performance_nominations(uuid,jsonb) to authenticated;
