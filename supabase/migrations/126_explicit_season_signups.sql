-- Membership is independent of cash, attendance and carried player credit.
create table public.season_signups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  program_id uuid not null references public.programs(id),
  season_id uuid not null references public.seasons(id),
  player_id uuid not null references public.players(id),
  effective_from date not null default current_date,
  cancelled_on date,
  source text not null default 'manual' check(source in ('manual','confirmed_import')),
  source_import_ids uuid[] not null default '{}',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(season_id,player_id),
  check(cancelled_on is null or cancelled_on >= effective_from)
);
alter table public.season_signups enable row level security;
create policy season_signups_read on public.season_signups for select to authenticated
  using(public.can_access_program(program_id));
create policy season_signups_insert on public.season_signups for insert to authenticated
  with check(public.can_manage_program_finance(program_id));
create policy season_signups_update on public.season_signups for update to authenticated
  using(public.can_manage_program_finance(program_id)) with check(public.can_manage_program_finance(program_id));
revoke all on public.season_signups from anon,authenticated;
grant select,insert,update on public.season_signups to authenticated;
grant all on public.season_signups to service_role;

create function public.validate_season_signup() returns trigger language plpgsql set search_path=public as $$
begin
  if not exists(select 1 from public.seasons s join public.players p on p.id=new.player_id
    where s.id=new.season_id and s.program_id=new.program_id and s.organization_id=new.organization_id
      and p.organization_id=s.organization_id) then raise exception 'Signup scope does not match player and season'; end if;
  if tg_op='UPDATE' and (new.player_id,new.season_id,new.program_id,new.organization_id)
    is distinct from (old.player_id,old.season_id,old.program_id,old.organization_id) then
    raise exception 'Signup identity cannot be changed; cancel it instead';
  end if;
  new.updated_at=now(); return new;
end; $$;
create trigger validate_season_signup before insert or update on public.season_signups
  for each row execute function public.validate_season_signup();

-- UUID text comparison deliberately avoids casting unreviewed JSON values.
insert into public.season_signups(organization_id,program_id,season_id,player_id,effective_from,source,source_import_ids)
select s.organization_id,s.program_id,s.id,p.id,coalesce(s.start_date,min(w.confirmed_at)::date,min(w.created_at)::date,current_date),
  'confirmed_import',array_agg(distinct w.id)
from public.whatsapp_imports w join public.seasons s on s.id=w.season_id and s.organization_id=w.organization_id
cross join lateral jsonb_array_elements(case when jsonb_typeof(w.parsed_json->'players')='array'
  then w.parsed_json->'players' else '[]'::jsonb end) r
join public.players p on p.id::text=r->>'matchedPlayerId' and p.organization_id=s.organization_id
where w.status='confirmed' and w.parsed_json->>'importType'='season_signup' and s.program_id is not null
  and (w.program_id is null or w.program_id=s.program_id)
group by s.organization_id,s.program_id,s.id,p.id,s.start_date
on conflict(season_id,player_id) do nothing;

create function public.sync_import_season_signups() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.status='confirmed' and new.parsed_json->>'importType'='season_signup' then
    insert into public.season_signups(organization_id,program_id,season_id,player_id,effective_from,source,source_import_ids,created_by)
    select s.organization_id,s.program_id,s.id,p.id,coalesce(s.start_date,new.confirmed_at::date,current_date),
      'confirmed_import',array[new.id],new.confirmed_by
    from public.seasons s
    cross join lateral jsonb_array_elements(case when jsonb_typeof(new.parsed_json->'players')='array'
      then new.parsed_json->'players' else '[]'::jsonb end) r
    join public.players p on p.id::text=r->>'matchedPlayerId' and p.organization_id=s.organization_id
    where s.id=new.season_id and s.organization_id=new.organization_id and s.program_id is not null
      and (new.program_id is null or new.program_id=s.program_id)
    group by s.organization_id,s.program_id,s.id,p.id,s.start_date
    on conflict(season_id,player_id) do update set source_import_ids=(
      select array_agg(distinct x) from unnest(season_signups.source_import_ids||excluded.source_import_ids) x);
  end if;
  return new;
end; $$;
revoke all on function public.sync_import_season_signups() from public,anon,authenticated;
create trigger sync_import_season_signups after insert or update of status,parsed_json on public.whatsapp_imports
  for each row execute function public.sync_import_season_signups();

create function public.audit_season_signup() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into public.audit_logs(organization_id,actor_id,action,entity_type,entity_id,old_data,new_data)
  values(new.organization_id,auth.uid(),'season_signup_saved','season_signups',new.id,
    case when tg_op='UPDATE' then to_jsonb(old) else null end,to_jsonb(new));
  return new;
end; $$;
revoke all on function public.audit_season_signup() from public,anon,authenticated;
create trigger audit_season_signup after insert or update on public.season_signups
  for each row execute function public.audit_season_signup();

-- Candidates are evidence for review, never automatically enrolled from payments.
create view public.season_signup_review_candidates with(security_invoker=true) as
select p.organization_id,p.program_id,p.season_id,p.player_id,sum(p.amount)::numeric paid_amount
from public.payments p where p.session_id is null
  and not exists(select 1 from public.season_signups ss where ss.season_id=p.season_id and ss.player_id=p.player_id)
group by p.organization_id,p.program_id,p.season_id,p.player_id;
grant select on public.season_signup_review_candidates to authenticated,service_role;

create or replace function public.public_player_report()
returns table(
  player_id uuid, player_name text, season_id uuid, season_name text,
  total_paid_amount numeric, total_played_sessions numeric,
  confirmed_sessions numeric, estimated_used_amount numeric,
  credit_amount numeric, owes_money numeric, balance_amount numeric,
  goals integer, assists integer, appearances integer,
  last_attended_sessions text[], latest_session text, upcoming_session text, waitlisted_sessions numeric, upcoming_waitlisted_session text
)
language sql stable security definer set search_path = public as $$
  with signup_roster as (
    select ss.season_id,ss.organization_id,ss.player_id::text player_id
    from public.season_signups ss where ss.cancelled_on is null or ss.cancelled_on > (now() at time zone 'America/Toronto')::date
  ),
  attendance_usage as (
    select a.player_id, s.season_id,
      count(*) filter (
        where a.status in ('played', 'replacement')
          or (a.status = 'confirmed' and (s.status = 'completed' or s.session_date < (now() at time zone 'America/Toronto')::date))
      )::numeric total_played_sessions,
      count(*) filter (
        where a.status = 'confirmed'
          and s.status = 'scheduled'
          and s.session_date >= (now() at time zone 'America/Toronto')::date
      )::numeric confirmed_sessions,
      coalesce(sum(case
        when a.status in ('played', 'replacement')
          or (a.status = 'confirmed' and (s.status = 'completed' or s.session_date < (now() at time zone 'America/Toronto')::date))
          then coalesce(spc.amount, s.price_per_session, seasons.price_per_session)
        when a.status in ('confirmed', 'played', 'replacement') and spc.id is not null
          then spc.amount
        else 0 end), 0) estimated_used_amount
    from public.attendance a
    join public.sessions s on s.id = a.session_id
    join public.seasons seasons on seasons.id = s.season_id
    left join public.session_player_charges spc
      on spc.session_id = a.session_id and spc.player_id = a.player_id
    group by a.player_id, s.season_id
  ),
  scored as (
    select g.scorer_id player_id, s.season_id, coalesce(sum(g.goal_count), 0)::integer goals
    from public.goals g join public.sessions s on s.id = g.session_id
    where coalesce(g.goal_type, 'goal') = 'goal'
    group by g.scorer_id, s.season_id
  ),
  assisted as (
    select g.assist_player_id player_id, s.season_id, count(g.id)::integer assists
    from public.goals g join public.sessions s on s.id = g.session_id
    where g.assist_player_id is not null and coalesce(g.goal_type, 'goal') = 'goal'
    group by g.assist_player_id, s.season_id
  ),
  completed_sessions as (
    select ranked.player_id, ranked.season_id,
      array_agg(ranked.session_label order by ranked.session_date desc, ranked.created_at desc) last_attended_sessions,
      max(ranked.session_label) filter (where ranked.rn = 1) latest_session
    from (
      select a.player_id, s.season_id, s.session_date, s.created_at,
        coalesce(nullif(s.name, ''), s.session_date::text) session_label,
        row_number() over (partition by a.player_id, s.season_id order by s.session_date desc, s.created_at desc) rn
      from public.attendance a join public.sessions s on s.id = a.session_id
      where a.status = 'played'
        or (a.status in ('replacement', 'confirmed')
          and (s.status = 'completed' or s.session_date < (now() at time zone 'America/Toronto')::date))
    ) ranked
    where ranked.rn <= 3
    group by ranked.player_id, ranked.season_id
  ),
  waitlist_usage as (
    select a.player_id,s.season_id,count(*)::numeric waitlisted_sessions,
      (array_agg(coalesce(nullif(s.name,''),s.session_date::text) order by s.session_date,s.created_at))[1] upcoming_waitlisted_session
    from attendance a join sessions s on s.id=a.session_id
    where a.status='waitlisted' and s.status='scheduled' and s.session_date >= (now() at time zone 'America/Toronto')::date
    group by a.player_id,s.season_id
  ),
  upcoming_sessions as (
    select player_id, season_id, session_label upcoming_session
    from (
      select a.player_id, s.season_id,
        coalesce(nullif(s.name, ''), s.session_date::text) session_label,
        row_number() over (partition by a.player_id, s.season_id order by s.session_date asc, s.created_at asc) rn
      from public.attendance a join public.sessions s on s.id = a.session_id
      where a.status in ('confirmed', 'replacement')
        and s.status = 'scheduled'
        and s.session_date >= (now() at time zone 'America/Toronto')::date
    ) ranked where rn = 1
  )
  select p.id, p.display_name, s.id, s.name,
    coalesce(ps.total_paid_amount, 0),
    coalesce(u.total_played_sessions, 0),
    coalesce(u.confirmed_sessions, 0),
    coalesce(u.estimated_used_amount, 0),
    coalesce(ps.credit_amount, 0),
    coalesce(ps.owes_money, 0),
    coalesce(ps.credit_amount, 0) - coalesce(ps.owes_money, 0),
    coalesce(sc.goals, 0), coalesce(ast.assists, 0),
    coalesce(u.total_played_sessions, 0)::integer,
    coalesce(cs.last_attended_sessions, array[]::text[]),
    cs.latest_session, ups.upcoming_session, coalesce(wu.waitlisted_sessions,0), wu.upcoming_waitlisted_session
  from public.players p
  cross join public.seasons s
  left join public.player_season_payment_summary ps
    on ps.player_id = p.id and ps.season_id = s.id
  left join signup_roster sr
    on sr.player_id = p.id::text and sr.season_id = s.id
      and sr.organization_id = p.organization_id
  left join attendance_usage u on u.player_id = p.id and u.season_id = s.id
  left join scored sc on sc.player_id = p.id and sc.season_id = s.id
  left join assisted ast on ast.player_id = p.id and ast.season_id = s.id
  left join completed_sessions cs on cs.player_id = p.id and cs.season_id = s.id
  left join waitlist_usage wu on wu.player_id=p.id and wu.season_id=s.id
  left join upcoming_sessions ups on ups.player_id = p.id and ups.season_id = s.id
  where p.status = 'active' and p.organization_id = s.organization_id
    and (coalesce(wu.waitlisted_sessions,0)>0 or sr.player_id is not null
      or coalesce(ps.total_paid_amount, 0) > 0
      or coalesce(ps.credit_amount, 0) > 0
      or coalesce(ps.owes_money, 0) > 0
      or coalesce(u.total_played_sessions, 0) > 0
      or coalesce(u.confirmed_sessions, 0) > 0
      or coalesce(u.estimated_used_amount, 0) > 0
      or coalesce(sc.goals, 0) > 0
      or coalesce(ast.assists, 0) > 0
      or cs.latest_session is not null
      or ups.upcoming_session is not null)
  order by s.start_date desc nulls last, s.name, p.display_name;
$$;
