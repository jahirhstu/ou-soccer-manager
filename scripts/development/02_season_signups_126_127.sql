-- DEVELOPMENT ONLY: Supabase project vnmloamscqaqmagimfmz.
-- Copy this ENTIRE file into that project's SQL Editor and run once.
-- Take a development database backup before running either release script.
-- No production access, season closure, balance transfer or pricing activation is performed.
begin;
set local lock_timeout = '10s';
set local statement_timeout = '120s';
select pg_advisory_xact_lock(hashtext('development-migration'));

-- Stage 2: independent season signups, then exact package/drop-in pricing.

do $preflight$
begin
  if exists(select 1 from (values
    ('121','running_club_balances'),
    ('122','batch_session_nominations'),
    ('123','public_session_nomination_awards'),
    ('124','whatsapp_server_timing'),
    ('125','season_position_award_eligibility')
  ) needed(version,name) where not exists(select 1 from supabase_migrations.schema_migrations h
      where h.version=needed.version and h.name=needed.name)) then
    raise exception 'Run script 01_main_121_125.sql successfully before this file';
  end if;
  if exists(select 1 from supabase_migrations.schema_migrations where version in ('126','127'))
    or to_regclass('public.season_signups') is not null then
    raise exception 'The signup/pricing migrations are already present. Do not rerun script 02';
  end if;
end;
$preflight$;

-- Keep the preservation comparison consistent with concurrent application writes.
lock table public.players,public.seasons,public.sessions,public.payments,public.ledger_entries,
  public.session_player_charges,public.attendance,public.goals,public.session_matches,
  public.session_teams,public.session_team_players,public.session_team_lineups,
  public.club_expenses,public.club_balance_transfers in share row exclusive mode;

-- Hash original monetary/sports rows and calculated player reports.
-- Only new metadata columns with legacy defaults are excluded from comparison.
create temporary table _season_release_before(name text primary key,checksum text) on commit drop;
create or replace function pg_temp.season_release_checksums() returns table(name text,checksum text)
language plpgsql as $checksums$
declare r record; result text;
begin
  for r in select * from (values
    ('players',array[]::text[]),
    ('seasons',array['pricing_mode','member_package_amount','drop_in_rate']::text[]),
    ('sessions',array['package_session_number']::text[]),
    ('payments',array[]::text[]),
    ('ledger_entries',array[]::text[]),
    ('session_player_charges',array['rate_kind','signup_id']::text[]),
    ('attendance',array[]::text[]),
    ('goals',array[]::text[]),
    ('session_matches',array[]::text[]),
    ('session_teams',array[]::text[]),
    ('session_team_players',array[]::text[]),
    ('session_team_lineups',array[]::text[]),
    ('club_expenses',array[]::text[]),
    ('club_balance_transfers',array[]::text[]),
    ('player_season_payment_summary',array[]::text[]),
    ('player_season_stats_summary',array[]::text[]),
    ('public_player_report()',array[]::text[])
  ) v(relation_name,excluded_columns) loop
    execute $query$select md5(coalesce(string_agg(h,'' order by h),'')) from $query$
      || '(select md5((to_jsonb(t)-$1::text[])::text) h from public.' || r.relation_name || ' t) rows'
      into result using r.excluded_columns;
    name=r.relation_name; checksum=result; return next;
  end loop;
end;
$checksums$;
insert into _season_release_before select * from pg_temp.season_release_checksums();

-- ============================================================
-- SOURCE: 126_explicit_season_signups.sql
-- ============================================================
do $apply_126$
declare migration_sql text := $migration_126_source$-- Membership is independent of cash, attendance and carried player credit.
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
$migration_126_source$;
begin
  execute migration_sql;
  insert into supabase_migrations.schema_migrations(version,name,statements) values ('126','explicit_season_signups',array[migration_sql]);
end;
$apply_126$;

-- ============================================================
-- SOURCE: 127_season_package_pricing.sql
-- ============================================================
do $apply_127$
declare migration_sql text := $migration_127_source$-- Opt-in package pricing. Legacy amounts and existing charge snapshots are untouched.
alter table public.seasons add column pricing_mode text not null default 'legacy' check(pricing_mode in ('legacy','package'));
alter table public.seasons add column member_package_amount numeric(10,2);
alter table public.seasons add column drop_in_rate numeric(10,2);
alter table public.seasons add constraint season_package_configuration check(pricing_mode='legacy' or
  (member_package_amount is not null and member_package_amount>=0 and drop_in_rate is not null and drop_in_rate>=0
    and total_planned_sessions is not null and total_planned_sessions>0));
alter table public.sessions add column package_session_number integer check(package_session_number>0);
create unique index session_package_slot on public.sessions(season_id,package_session_number) where package_session_number is not null;
alter table public.session_player_charges add column rate_kind text not null default 'legacy' check(rate_kind in ('legacy','member','drop_in'));
alter table public.session_player_charges add column signup_id uuid references public.season_signups(id);

create function public.package_session_amount(p_amount numeric,p_count integer,p_number integer)
returns numeric language plpgsql immutable set search_path=public as $$
declare cents bigint;
begin
  if p_amount is null or p_amount<0 or p_amount<>round(p_amount,2) or p_count is null or p_count<1
    or p_number is null or p_number<1 or p_number>p_count then raise exception 'Invalid package session allocation'; end if;
  cents=round(p_amount*100)::bigint;
  return ((cents/p_count)+case when p_number<=cents%p_count then 1 else 0 end)::numeric/100;
end; $$;

create function public.session_rate_amount(p_session_id uuid,p_player_id uuid)
returns numeric language plpgsql stable set search_path=public as $$
declare s public.sessions%rowtype; z public.seasons%rowtype;
begin
  select * into s from public.sessions where id=p_session_id;
  select * into z from public.seasons where id=s.season_id;
  if s.id is null or z.id is null then raise exception 'Session is unavailable'; end if;
  if z.pricing_mode='legacy' then return coalesce(s.price_per_session,z.price_per_session,0); end if;
  if s.status='cancelled' then return 0; end if;
  if exists(select 1 from public.season_signups m where m.season_id=z.id and m.player_id=p_player_id
    and m.effective_from<=s.session_date and (m.cancelled_on is null or m.cancelled_on>s.session_date)) then
    return public.package_session_amount(z.member_package_amount,z.total_planned_sessions,s.package_session_number);
  end if;
  return z.drop_in_rate;
end; $$;
revoke all on function public.session_rate_amount(uuid,uuid) from public,anon;
grant execute on function public.session_rate_amount(uuid,uuid) to authenticated,service_role;

create function public.guard_season_pricing() returns trigger language plpgsql set search_path=public as $$
begin
  if (new.pricing_mode,new.member_package_amount,new.drop_in_rate,new.total_planned_sessions)
    is distinct from (old.pricing_mode,old.member_package_amount,old.drop_in_rate,old.total_planned_sessions)
    and (new.pricing_mode='package' or old.pricing_mode='package')
    and exists(select 1 from public.session_player_charges where season_id=old.id) then
    raise exception 'Package pricing is locked after charges are posted';
  end if;
  return new;
end; $$;
create trigger guard_season_pricing before update on public.seasons for each row execute function public.guard_season_pricing();

create function public.guard_package_session() returns trigger language plpgsql set search_path=public as $$
declare z public.seasons%rowtype;
begin
  -- Serialize slot allocation with configuration and other session creation.
  select * into z from public.seasons where id=new.season_id for update;
  if tg_op='UPDATE' and (new.season_id,new.package_session_number,new.session_date,new.status)
    is distinct from (old.season_id,old.package_session_number,old.session_date,old.status)
    and (z.pricing_mode='package' or old.package_session_number is not null)
    and exists(select 1 from public.session_player_charges where session_id=old.id) then
    -- Completion is normal; cancelling or moving a charged session needs explicit fee reconciliation.
    if (new.season_id,new.package_session_number,new.session_date) is distinct from (old.season_id,old.package_session_number,old.session_date)
      or new.status='cancelled' then raise exception 'Reconcile posted fees before moving or cancelling a package session'; end if;
  end if;
  if z.pricing_mode='package' and new.status<>'cancelled' then
    if new.package_session_number is null then
      if exists(select 1 from public.sessions where season_id=new.season_id and id<>new.id
        and package_session_number is not null and session_date>new.session_date) then
        raise exception 'Choose an explicit package session number for an out-of-order session';
      end if;
      select coalesce(max(package_session_number),0)+1 into new.package_session_number
        from public.sessions where season_id=new.season_id and id<>new.id;
    end if;
    if new.package_session_number>z.total_planned_sessions then raise exception 'Package session number exceeds planned sessions'; end if;
  end if;
  return new;
end; $$;
create trigger guard_package_session before insert or update on public.sessions for each row execute function public.guard_package_session();

create function public.snapshot_charge_rate() returns trigger language plpgsql set search_path=public as $$
declare s public.sessions%rowtype; z public.seasons%rowtype;
begin
  select * into s from public.sessions where id=new.session_id;
  select * into z from public.seasons where id=s.season_id for update;
  if z.pricing_mode='package' then
    if s.status='cancelled' then raise exception 'Cancelled sessions cannot be billed'; end if;
    select id into new.signup_id from public.season_signups where season_id=z.id and player_id=new.player_id
      and effective_from<=s.session_date and (cancelled_on is null or cancelled_on>s.session_date);
    new.rate_kind=case when new.signup_id is null then 'drop_in' else 'member' end;
    if new.original_amount is distinct from public.session_rate_amount(s.id,new.player_id) then
      raise exception 'Session pricing changed; refresh and confirm the charge again';
    end if;
  end if;
  return new;
end; $$;
create trigger snapshot_charge_rate before insert on public.session_player_charges for each row execute function public.snapshot_charge_rate();

create function public.configure_season_package(p_season_id uuid,p_package_amount numeric,p_session_count integer,p_drop_in_rate numeric)
returns void language plpgsql security definer set search_path=public as $$
declare z public.seasons%rowtype; r record; slot integer:=0;
begin
  select * into z from public.seasons where id=p_season_id for update;
  if z.id is null or public.can_manage_program_finance(z.program_id) is not true then raise exception 'Only an authorized manager can configure pricing'; end if;
  if p_package_amount is null or p_package_amount<0 or p_package_amount<>round(p_package_amount,2)
    or p_drop_in_rate is null or p_drop_in_rate<0 or p_drop_in_rate<>round(p_drop_in_rate,2)
    or p_session_count is null or p_session_count<1 then raise exception 'Enter valid package pricing'; end if;
  if exists(select 1 from public.session_player_charges where season_id=z.id) then raise exception 'Package pricing is locked after charges are posted'; end if;
  if (select count(*) from public.sessions where season_id=z.id and status<>'cancelled')>p_session_count then
    raise exception 'There are more sessions than package slots'; end if;
  update public.seasons set pricing_mode='package',member_package_amount=p_package_amount,
    total_planned_sessions=p_session_count,drop_in_rate=p_drop_in_rate where id=z.id;
  -- Clear old, uncharged slot assignments before assigning the chronological plan.
  update public.sessions set package_session_number=null where season_id=z.id and status='cancelled';
  if exists(select 1 from public.sessions where season_id=z.id and package_session_number>p_session_count) then
    raise exception 'An assigned package slot exceeds the new session count';
  end if;
  for r in select id from public.sessions where season_id=z.id and status<>'cancelled'
    and package_session_number is null order by session_date,id loop
    select n into slot from generate_series(1,p_session_count) n where not exists(
      select 1 from public.sessions where season_id=z.id and package_session_number=n) order by n limit 1;
    update public.sessions set package_session_number=slot where id=r.id;
  end loop;
  insert into public.audit_logs(organization_id,actor_id,action,entity_type,entity_id,old_data,new_data)
  values(z.organization_id,auth.uid(),'season_package_configured','seasons',z.id,to_jsonb(z),
    jsonb_build_object('package_amount',p_package_amount,'session_count',p_session_count,'drop_in_rate',p_drop_in_rate));
end; $$;
revoke all on function public.configure_season_package(uuid,numeric,integer,numeric) from public,anon;
grant execute on function public.configure_season_package(uuid,numeric,integer,numeric) to authenticated,service_role;

create view public.season_charge_breakdown with(security_invoker=true) as
select organization_id,program_id,season_id,rate_kind,count(*) charged_sessions,
  sum(original_amount) gross_charges,sum(waiver_amount) waived_amount,sum(amount) net_charges
from public.session_player_charges group by organization_id,program_id,season_id,rate_kind;
grant select on public.season_charge_breakdown to authenticated,service_role;

create or replace view public.player_season_payment_summary
with (security_invoker = true) as
with payment_totals as (
  select player_id, season_id,
    coalesce(sum(amount), 0) total_paid_amount,
    coalesce(sum(sessions_covered), 0) total_paid_sessions
  from public.payments
  group by player_id, season_id
),
usage as (
  select a.player_id, s.season_id,
    count(*) filter (
      where a.status in ('played', 'replacement')
        or (a.status = 'confirmed' and (s.status = 'completed' or s.session_date < (now() at time zone 'America/Toronto')::date))
    )::numeric total_played_sessions,
    coalesce(sum(case
      when a.status in ('played', 'replacement')
        or (a.status = 'confirmed' and (s.status = 'completed' or s.session_date < (now() at time zone 'America/Toronto')::date))
        then coalesce(spc.amount, public.session_rate_amount(s.id,a.player_id))
      when a.status in ('confirmed', 'played', 'replacement') and spc.id is not null
        then spc.amount
      else 0 end), 0) estimated_used_amount,
    coalesce(sum(case
      when a.status in ('played', 'replacement')
        or (a.status = 'confirmed' and (s.status = 'completed' or s.session_date < (now() at time zone 'America/Toronto')::date))
        or (a.status = 'confirmed' and spc.id is not null)
        then coalesce(spc.waiver_amount, 0)
      else 0 end), 0) waived_amount
  from public.attendance a
  join public.sessions s on s.id = a.session_id
  join public.seasons seasons on seasons.id = s.season_id
  left join public.session_player_charges spc
    on spc.session_id = a.session_id and spc.player_id = a.player_id
  group by a.player_id, s.season_id
),
ledger_totals as (
  select player_id, season_id,
    greatest(
      coalesce(sum(amount) filter (where type = 'refund_due'), 0)
        - coalesce(sum(amount) filter (where type = 'refund_paid'), 0),
      0
    ) refund_due_amount,
    coalesce(sum(amount) filter (where type = 'refund_paid'), 0) refund_paid_amount,
    coalesce(sum(case
      when type in ('credit_added', 'credit_transferred_in', 'debt_transferred_out') then coalesce(amount, 0)
      when type in ('credit_transferred_out', 'refund_paid', 'debt_transferred_in') then -coalesce(amount, 0)
      when type = 'manual_adjustment' then coalesce(amount, 0)
      else 0 end), 0) adjustment_amount
  from public.ledger_entries
  group by player_id, season_id
)
select
  p.id player_id,
  p.display_name player_name,
  s.id season_id,
  s.name season_name,
  coalesce(pt.total_paid_amount, 0) total_paid_amount,
  coalesce(pt.total_paid_sessions, 0) total_paid_sessions,
  coalesce(u.total_played_sessions, 0) total_played_sessions,
  greatest(coalesce(pt.total_paid_sessions, 0) - coalesce(u.total_played_sessions, 0), 0) remaining_sessions,
  coalesce(u.estimated_used_amount, 0) estimated_used_amount,
  greatest(coalesce(pt.total_paid_amount, 0) - coalesce(u.estimated_used_amount, 0) + coalesce(lt.adjustment_amount, 0), 0) credit_amount,
  coalesce(lt.refund_due_amount, 0) refund_due_amount,
  greatest(coalesce(u.estimated_used_amount, 0) - coalesce(pt.total_paid_amount, 0) - coalesce(lt.adjustment_amount, 0), 0) owes_money,
  coalesce(u.waived_amount, 0) waived_amount,
  coalesce(lt.refund_paid_amount, 0) refund_paid_amount
from public.players p
cross join public.seasons s
left join payment_totals pt on pt.player_id = p.id and pt.season_id = s.id
left join usage u on u.player_id = p.id and u.season_id = s.id
left join ledger_totals lt on lt.player_id = p.id and lt.season_id = s.id
where p.organization_id = s.organization_id;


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
          then coalesce(spc.amount, public.session_rate_amount(s.id,a.player_id))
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


-- Unified cash and non-cash ledger with three running balances.
-- Add date-aware player credit reconciliation without changing cash movements.
create or replace function public.admin_club_cash_report(
  p_program_id uuid, p_from date, p_to date, p_season_id uuid default null,
  p_page integer default 1, p_page_size integer default 25
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_org uuid; v_result jsonb; v_dashboard_current numeric; v_dashboard_projected numeric;
begin
  select organization_id into v_org from public.programs where id = p_program_id;
  if v_org is null or public.can_manage_program_finance(p_program_id) is not true then
    raise exception 'Only an authorized program manager can view cash reports';
  end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Enter a valid From and To date'; end if;
  if p_season_id is not null and not exists(select 1 from public.seasons where id=p_season_id
    and program_id=p_program_id and organization_id=v_org) then raise exception 'Season does not belong to this program'; end if;
  if p_page is null or p_page < 1 or (p_page_size is not null and p_page_size not in (10,25,50)) then raise exception 'Invalid pagination'; end if;
  with scoped_seasons as (
    select * from public.seasons where organization_id=v_org and program_id=p_program_id
      and (p_season_id is null or id=p_season_id)
  ), cash as (
    select p.id, 'payment'::text source, p.payment_date transaction_date, p.created_at,
      case when p.amount < 0 then 'Payment adjustment — ' else 'Payment received — ' end || coalesce(x.display_name,'Player') particulars,
      coalesce(p.reference_note,'') description, s.name season, p.amount delta
    from public.payments p join public.seasons s on s.id=p.season_id left join public.players x on x.id=p.player_id
    where s.program_id=p_program_id and p.organization_id=v_org and p.amount<>0 and (p_season_id is null or s.id=p_season_id)
    union all
    select e.id,'expense',e.expense_date,e.created_at,'Expense — ' || coalesce(nullif(e.vendor,''),e.category),
      concat_ws(' · ',e.category,e.notes,case when e.season_id is null then 'Unassigned expense' end),coalesce(s.name,'Unassigned'),-e.amount
    from public.club_expenses e left join public.seasons s on s.id=e.season_id
    where e.organization_id=v_org and e.program_id=p_program_id
      and (p_season_id is null or e.season_id=p_season_id or e.season_id is null)
    union all
    select l.id,'refund',coalesce(l.refund_date,(l.created_at at time zone 'America/Toronto')::date),l.created_at,
      'Refund — ' || coalesce(x.display_name,'Player'),concat_ws(' · ',l.description,
        case when l.refund_date is null then 'Date based on recorded creation date' end),s.name,-l.amount
    from public.ledger_entries l join public.seasons s on s.id=l.season_id left join public.players x on x.id=l.player_id
    where l.organization_id=v_org and s.program_id=p_program_id and l.type='refund_paid'
      and (p_season_id is null or s.id=p_season_id)
    union all
    select t.id,'transfer',t.transfer_date,t.created_at,
      case when t.reverses_transfer_id is not null then 'Transfer reversal' else 'Season transfer' end,
      concat_ws(' · ',src.name || ' → ' || dst.name,t.note),
      case when t.destination_season_id=p_season_id then dst.name else src.name end,
      case when t.destination_season_id=p_season_id then t.amount else -t.amount end
    from public.club_balance_transfers t join public.seasons src on src.id=t.source_season_id
    join public.seasons dst on dst.id=t.destination_season_id
    where t.organization_id=v_org and t.program_id=p_program_id and p_season_id is not null
      and p_season_id in (t.source_season_id,t.destination_season_id)

  ), cash_events as (
    select source || ':' || id event_id,transaction_date event_date,created_at stamp,source,
      particulars,description,season,delta from cash
  ), adjustments as (
    select l.*,ss.name season,coalesce(x.display_name,'Player') player_name,
      coalesce(l.transfer_date,(l.created_at at time zone 'America/Toronto')::date) event_date,
      'adjustment:' || coalesce(l.transfer_id,l.id)::text || ':' || coalesce(l.transfer_date,(l.created_at at time zone 'America/Toronto')::date)::text event_id,
      case when l.type in ('credit_added','credit_transferred_in','debt_transferred_out','manual_adjustment')
        then coalesce(l.amount,0) else -coalesce(l.amount,0) end funded
    from public.ledger_entries l join scoped_seasons ss on ss.id=l.season_id
    left join public.players x on x.id=l.player_id
    where l.organization_id=v_org and l.player_id is not null and l.type in ('credit_added','credit_transferred_in','debt_transferred_out',
      'manual_adjustment','credit_transferred_out','debt_transferred_in')
  ), session_fees as (
    select a.player_id,s.season_id,s.id session_id,ss.name season,
      coalesce(x.display_name,'Player') player_name,
      case when a.status in ('played','replacement') or s.status='completed' then s.session_date else s.session_date+1 end bill_day,
      c.id charge_id,c.amount posted_amount,c.created_at posted_stamp,
      (c.created_at at time zone 'America/Toronto')::date posted_day,
      public.session_rate_amount(s.id,a.player_id) fallback_amount
    from public.attendance a join public.sessions s on s.id=a.session_id
    join scoped_seasons ss on ss.id=s.season_id
    left join public.players x on x.id=a.player_id
    left join public.session_player_charges c on c.session_id=s.id and c.player_id=a.player_id
    where a.status in ('played','replacement','confirmed')
  ), fee_postings as (
    select 'fee-posted:' || charge_id event_id,posted_day event_date,posted_stamp stamp,'fee_posted'::text source,
      'Upcoming fee posted — ' || player_name particulars,'Advance session fee; no cash moved'::text description,
      season,player_id,season_id,0::numeric current_delta,-posted_amount projected_delta
    from session_fees where charge_id is not null and posted_day<bill_day
    union all
    select 'fee-billed:' || session_id || ':' || player_id,bill_day,bill_day::timestamp at time zone 'America/Toronto','fee_billed',
      'Session billed — ' || player_name,'Session fee applied to current player funds; no cash moved',season,player_id,season_id,
      -case when posted_day<=bill_day then posted_amount else fallback_amount end,
      case when posted_day<bill_day then 0 when posted_day=bill_day then -posted_amount else -fallback_amount end
    from session_fees
    union all
    select 'fee-corrected:' || charge_id,posted_day,posted_stamp,'fee_corrected',
      'Session charge updated — ' || player_name,'Posted amount replaces the implicit session fee; no cash moved',
      season,player_id,season_id,fallback_amount-posted_amount,fallback_amount-posted_amount
    from session_fees where charge_id is not null and posted_day>bill_day
  ), events_raw as (
    select *, 'cash'::text category from cash_events
    union all
    select event_id,event_date,min(created_at),'adjustment','Player credit / debt adjustment — ' || string_agg(distinct player_name,' / '),
      string_agg(distinct coalesce(description,type),' · '),string_agg(distinct season,' / '),0,'non_cash'
    from adjustments group by event_id,event_date
    union all
    select event_id,event_date,stamp,source,particulars,description,season,0,'non_cash' from fee_postings
    where current_delta<>0 or projected_delta<>0
  ), events as (
    select *,row_number() over(order by event_date,stamp nulls first,source,event_id) seq
    from events_raw where event_date<=p_to
  ), postings_raw as (
    select 'payment:' || p.id event_id,p.player_id,p.season_id,p.amount current_delta,p.amount projected_delta
    from public.payments p join scoped_seasons ss on ss.id=p.season_id where p.organization_id=v_org and p.amount<>0
    union all
    select 'refund:' || l.id,l.player_id,l.season_id,-l.amount,-l.amount
    from public.ledger_entries l join scoped_seasons ss on ss.id=l.season_id where l.organization_id=v_org and l.type='refund_paid'
    union all
    select event_id,player_id,season_id,funded,funded from adjustments
    union all
    select event_id,player_id,season_id,current_delta,projected_delta from fee_postings
  ), postings as (
    select e.seq,r.player_id,r.season_id,sum(r.current_delta) current_delta,sum(r.projected_delta) projected_delta
    from postings_raw r join events e on e.event_id=r.event_id group by e.seq,r.player_id,r.season_id
  ), player_running as (
    select *,sum(current_delta) over(partition by player_id,season_id order by seq) current_funds,
      sum(projected_delta) over(partition by player_id,season_id order by seq) projected_funds from postings
  ), credit_changes as (
    select seq,sum(greatest(current_funds,0)-greatest(current_funds-current_delta,0)) current_change,
      sum(greatest(projected_funds,0)-greatest(projected_funds-projected_delta,0)) projected_change
    from player_running group by seq
  ), running as (
    select e.*,sum(delta) over(order by e.seq) balance,
      sum(coalesce(c.current_change,0)) over(order by e.seq) current_credit,
      sum(coalesce(c.projected_change,0)) over(order by e.seq) projected_credit
    from events e left join credit_changes c on c.seq=e.seq
  ), opening as (
    select coalesce((select balance from running where event_date<p_from order by seq desc limit 1),0) amount,
      coalesce((select balance-current_credit from running where event_date<p_from order by seq desc limit 1),0) current_balance,
      coalesce((select balance-projected_credit from running where event_date<p_from order by seq desc limit 1),0) projected_balance
  ), closing as (
    select coalesce((select balance from running order by seq desc limit 1),0) amount,
      coalesce((select current_credit from running order by seq desc limit 1),0) current_credit,
      coalesce((select projected_credit from running order by seq desc limit 1),0) projected_credit
  ), period as (
    select *,row_number() over(order by seq) number from running where event_date>=p_from
  ), totals as (
    select count(*) count,coalesce(sum(greatest(delta,0)),0) money_in,coalesce(sum(greatest(-delta,0)),0) money_out from period
  ), paging as (
    select case when p_page_size is null then 1 else least(p_page,greatest(1,ceil(count::numeric/p_page_size)::integer)) end page from totals
  ), selected as (
    select * from period where p_page_size is null or number between
      ((select page from paging)-1)::bigint*p_page_size+1 and (select page from paging)::bigint*p_page_size
  )
  select jsonb_build_object('ledger_version',2,'opening',o.amount,'opening_current_club_balance',o.current_balance,
    'opening_projected_club_surplus',o.projected_balance,'money_in',t.money_in,'money_out',t.money_out,
    'closing',c.amount,'current_player_credit',c.current_credit,'projected_player_credit',c.projected_credit,
    'current_club_balance',c.amount-c.current_credit,'projected_club_surplus',c.amount-c.projected_credit,
    'count',t.count,'page',pg.page,'rows',coalesce((select jsonb_agg(jsonb_build_object(
      'id',event_id,'number',number,'date',event_date,'category',category,'particulars',particulars,'description',description,
      'season',season,'money_in',greatest(delta,0),'money_out',greatest(-delta,0),'balance',balance,
      'current_club_balance',balance-current_credit,'projected_club_surplus',balance-projected_credit) order by number)
      from selected),'[]'::jsonb)) into v_result
  from opening o cross join closing c cross join totals t cross join paging pg;
  -- Today's comparison makes differences in recorded dates/accounting visible.
  if p_season_id is not null and p_to=(now() at time zone 'America/Toronto')::date then
    select current_club_balance into v_dashboard_current from public.admin_dashboard_current_club_balance(p_season_id);
    select net_club_balance into v_dashboard_projected from public.admin_dashboard_season_finance(p_season_id);
    v_result := v_result || jsonb_build_object(
      'dashboard_current_difference',(v_result->>'current_club_balance')::numeric-v_dashboard_current,
      'dashboard_projected_difference',(v_result->>'projected_club_surplus')::numeric-v_dashboard_projected);
  end if;
  return v_result;
end; $$;
revoke all on function public.admin_club_cash_report(uuid,date,date,uuid,integer,integer) from public,anon;
grant execute on function public.admin_club_cash_report(uuid,date,date,uuid,integer,integer) to authenticated;

-- Native attendance and completion use the same per-player resolver.
-- Review before deployment. No historical data is modified by this migration.
create or replace function public.mobile_session_roster(p_program_id uuid,p_session_id uuid,p_offset integer default 0,p_query text default '')
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare v_session public.sessions%rowtype; v_rows jsonb;
begin
  if not public.mobile_program_access(p_program_id) or public.program_role(p_program_id) not in ('manager','captain')
    or not public.is_program_module_enabled(p_program_id,'attendance') then raise exception 'Attendance access required'; end if;
  if p_offset is null or p_offset<0 or length(coalesce(p_query,''))>100 then raise exception 'Invalid page or search'; end if;
  select * into v_session from public.sessions where id=p_session_id and program_id=p_program_id;
  if not found then raise exception 'Session not found in this program'; end if;
  select coalesce(jsonb_agg(to_jsonb(r)),'[]') into v_rows from (
    select p.id,p.display_name as name,a.status,coalesce(a.notes,'') as notes,
      coalesce(c.amount,public.session_rate_amount(v_session.id,p.id)) as session_rate,
      exists(select 1 from public.season_signups m where m.season_id=v_session.season_id and m.player_id=p.id
        and m.effective_from<=v_session.session_date and (m.cancelled_on is null or m.cancelled_on>v_session.session_date)) as season_member
    from public.players p left join public.attendance a on a.player_id=p.id and a.session_id=p_session_id
    left join public.session_player_charges c on c.player_id=p.id and c.session_id=p_session_id
    where p.organization_id=v_session.organization_id
      and (a.id is not null or exists(select 1 from public.season_signups m where m.season_id=v_session.season_id and m.player_id=p.id and m.effective_from<=v_session.session_date and (m.cancelled_on is null or m.cancelled_on>v_session.session_date)) or exists(select 1 from public.program_members pm where pm.program_id=p_program_id and pm.player_id=p.id))
      and position(lower(coalesce(p_query,'')) in lower(p.display_name))>0
    order by p.display_name,p.id limit 26 offset p_offset
  ) r;
  return jsonb_build_object('session',jsonb_build_object('id',v_session.id,'name',v_session.name,'date',v_session.session_date,'status',v_session.status),
    'rows',case when jsonb_array_length(v_rows)>25 then v_rows-25 else v_rows end,'hasMore',jsonb_array_length(v_rows)>25,
    'canComplete',public.program_role(p_program_id)='manager' and public.is_program_module_enabled(p_program_id,'activities'));
end;
$$;

create or replace function public.mobile_session_operation(p_program_id uuid,p_session_id uuid,p_action text,p_submission_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_session public.sessions%rowtype; v_old public.attendance%rowtype; v_a public.attendance%rowtype;
  v_charge public.session_player_charges%rowtype; v_existing public.audit_logs%rowtype;
  v_player uuid; v_status text; v_price numeric; v_charge_id uuid; v_ledger_id uuid;
  v_completed boolean; v_changed integer:=0; v_removed integer:=0; v_new integer:=0;
  v_payload jsonb; v_result jsonb; v_season uuid;
begin
  if not public.mobile_program_access(p_program_id) or public.program_role(p_program_id) not in ('manager','captain')
    or not public.is_program_module_enabled(p_program_id,'attendance') then raise exception 'Attendance access required'; end if;
  if p_action is null or p_action not in ('attendance','complete') or p_submission_id is null or jsonb_typeof(p_data) is distinct from 'object'
    then raise exception 'Invalid operation'; end if;
  if p_action='complete' and (public.program_role(p_program_id)<>'manager' or not public.is_program_module_enabled(p_program_id,'activities'))
    then raise exception 'Manager access required to complete sessions'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_submission_id::text,0));
  v_payload:=jsonb_build_object('programId',p_program_id,'sessionId',p_session_id,'action',p_action,'data',p_data);
  select * into v_existing from public.audit_logs where id=p_submission_id;
  if found then
    if v_existing.actor_id=auth.uid() and v_existing.action='mobile_session_operation' and v_existing.new_data->'payload'=v_payload
      then return v_existing.new_data->'result'; end if;
    raise exception 'Submission ID already used';
  end if;
  select season_id into v_season from public.sessions where id=p_session_id and program_id=p_program_id;
  if not found then raise exception 'Session not found in this program'; end if;
  perform 1 from public.seasons where id=v_season for update;
  select * into v_session from public.sessions where id=p_session_id and program_id=p_program_id for update;
  if v_session.season_id is distinct from v_season then raise exception 'Session changed; reload before saving'; end if;
  if v_session.status='cancelled' then raise exception 'Cancelled sessions cannot be changed'; end if;
  if p_action='attendance' then
    v_player:=(p_data->>'playerId')::uuid; v_status:=p_data->>'status';
    if v_status is null or v_status not in ('confirmed','played','absent','dropped','replacement','waitlisted') or length(coalesce(p_data->>'notes',''))>1000
      then raise exception 'Invalid attendance'; end if;
    if not exists(select 1 from public.players p where p.id=v_player and p.organization_id=v_session.organization_id
      and (exists(select 1 from public.program_members pm where pm.program_id=p_program_id and pm.player_id=p.id)
        or exists(select 1 from public.attendance a where a.session_id=p_session_id and a.player_id=p.id)
        or exists(select 1 from public.season_signups m where m.season_id=v_session.season_id and m.player_id=p.id and m.effective_from<=v_session.session_date and (m.cancelled_on is null or m.cancelled_on>v_session.session_date))))
      then raise exception 'Player not in this program or session'; end if;
    select * into v_old from public.attendance where session_id=p_session_id and player_id=v_player for update;
    if v_old.status is distinct from (p_data->>'expectedStatus') then raise exception 'Attendance changed; reload before saving'; end if;
    insert into public.attendance(organization_id,program_id,session_id,player_id,status,notes,created_by)
      values(v_session.organization_id,p_program_id,p_session_id,v_player,v_status,nullif(p_data->>'notes',''),auth.uid())
      on conflict(session_id,player_id) do update set status=excluded.status,notes=excluded.notes;
  end if;
  v_completed:=p_action='complete' or v_session.status='completed' or v_session.session_date<(now() at time zone 'America/Toronto')::date;
  -- Match website reconciliation: bill confirmed/played/replacement once;
  -- preserve existing amounts/waivers and remove only non-billable charges.
  for v_a in select * from public.attendance where session_id=p_session_id for update loop
    if v_a.status not in ('confirmed','played','replacement') then
      select * into v_charge from public.session_player_charges where session_id=p_session_id and player_id=v_a.player_id for update;
      if found then
        if v_charge.ledger_entry_id is not null and not exists(select 1 from public.ledger_entries where id=v_charge.ledger_entry_id
          and type='session_used' and session_id=p_session_id and player_id=v_a.player_id)
          then raise exception 'Charge ledger mismatch; administrator review required'; end if;
        delete from public.session_player_charges where id=v_charge.id;
        delete from public.ledger_entries where id=v_charge.ledger_entry_id;
        v_removed:=v_removed+1;
      end if;
    else
      if v_completed and v_a.status='confirmed' then
        update public.attendance set status='played' where id=v_a.id;
        v_changed:=v_changed+1;
      end if;
      v_price:=public.session_rate_amount(p_session_id,v_a.player_id);
      v_charge_id:=null;
      insert into public.session_player_charges(organization_id,program_id,season_id,session_id,player_id,amount,original_amount,waiver_amount,sessions_count,source,created_by)
        values(v_session.organization_id,p_program_id,v_season,p_session_id,v_a.player_id,v_price,v_price,0,1,
          case when p_action='complete' then 'session_completed' else 'manual' end,auth.uid())
        on conflict(session_id,player_id) do nothing returning id into v_charge_id;
      if v_charge_id is not null then
        insert into public.ledger_entries(organization_id,program_id,season_id,session_id,player_id,type,amount,sessions_count,description,created_by)
          values(v_session.organization_id,p_program_id,v_season,p_session_id,v_a.player_id,'session_used',v_price,1,
            case when p_action='complete' then 'Session completed' else 'Manual attendance update' end || '. Status: ' || case when v_a.status='confirmed' then 'played' else v_a.status end || '.',auth.uid())
          returning id into v_ledger_id;
        update public.session_player_charges set ledger_entry_id=v_ledger_id where id=v_charge_id;
        v_new:=v_new+1;
      end if;
    end if;
  end loop;
  if p_action='complete' then update public.sessions set status='completed' where id=p_session_id; end if;
  v_result:=jsonb_build_object('chargedPlayers',v_new,'removedCharges',v_removed,'confirmedChangedToPlayed',v_changed);
  insert into public.audit_logs(id,organization_id,actor_id,action,entity_type,entity_id,old_data,new_data)
    values(p_submission_id,v_session.organization_id,auth.uid(),'mobile_session_operation','sessions',p_session_id,
      jsonb_build_object('sessionStatus',v_session.status,'attendance',to_jsonb(v_old)),jsonb_build_object('payload',v_payload,'result',v_result));
  return v_result;
end;
$$;
revoke all on function public.mobile_session_roster(uuid,uuid,integer,text),public.mobile_session_operation(uuid,uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.mobile_session_roster(uuid,uuid,integer,text),public.mobile_session_operation(uuid,uuid,text,uuid,jsonb) to authenticated;

-- Package payments are monetary funding, not inferred fixed-price session units.
create or replace function public.mobile_record_finance(p_program_id uuid,p_kind text,p_submission_id uuid,p_data jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare
  v_org uuid; v_season public.seasons%rowtype; v_player uuid;
  v_amount numeric; v_date date; v_method text; v_note text; v_id uuid;
  v_existing public.audit_logs%rowtype;
begin
  if not public.mobile_program_access(p_program_id) or public.program_role(p_program_id)<>'manager'
    or not public.can_manage_program_finance(p_program_id,case when p_kind='expense' then 'expenses' else 'payments' end)
    then raise exception 'Manager finance access required'; end if;
  if p_submission_id is null or p_kind not in ('payment','refund','transfer','carry','expense') then raise exception 'Invalid transaction'; end if;
  select organization_id into v_org from public.programs where id=p_program_id;
  perform pg_advisory_xact_lock(hashtextextended(p_submission_id::text,0));
  select * into v_existing from public.audit_logs where id=p_submission_id;
  if found then
    if v_existing.organization_id=v_org and v_existing.actor_id=auth.uid()
      and v_existing.action='mobile_' || p_kind || '_recorded'
      and v_existing.new_data->>'program_id'=p_program_id::text and v_existing.new_data->'payload'=p_data
      then return (v_existing.new_data->>'result_id')::uuid; end if;
    raise exception 'Submission ID already used for a different transaction';
  end if;
  select * into v_season from public.seasons where id=(p_data->>'seasonId')::uuid and program_id=p_program_id;
  if not found then raise exception 'Choose a season in this program'; end if;
  if coalesce(p_data->>'amount','') !~ '^[0-9]+(\.[0-9]{1,2})?$' then raise exception 'Enter a decimal amount'; end if;
  v_amount := (p_data->>'amount')::numeric;
  v_date := (p_data->>'date')::date;
  v_method := p_data->>'method'; v_note := nullif(btrim(p_data->>'note'),'');
  if v_amount<=0 or v_amount>99999999.99 or v_date is null or v_date>current_date
    or length(coalesce(v_note,''))>300 then raise exception 'Invalid amount, date or reference'; end if;
  if p_kind<>'expense' then
    v_player := (p_data->>'playerId')::uuid;
    perform 1 from public.players where id=v_player and organization_id=v_org for update;
    if not found then raise exception 'Player does not belong to this organization'; end if;
  end if;
  if p_kind in ('payment','refund') and (v_method is null or v_method not in ('cash','e-transfer','other')) then raise exception 'Invalid payment method'; end if;
  if p_kind='refund' then
    v_id := public.record_player_refund(v_player,v_season.id,v_amount,v_date,v_method,v_note,p_submission_id);
  elsif p_kind='transfer' then
    v_id := public.transfer_player_credit(v_player,(p_data->>'recipientId')::uuid,v_season.id,v_amount,v_date,null,v_note,p_submission_id);
  elsif p_kind='carry' then
    v_id := public.carry_forward_player_balance(v_player,v_season.id,(p_data->>'destinationSeasonId')::uuid,v_amount,v_date,v_note,p_submission_id,'credit');
  elsif p_kind='payment' then
    insert into public.payments(organization_id,program_id,season_id,player_id,payment_date,amount,sessions_covered,payment_method,reference_note,created_by)
      values(v_org,p_program_id,v_season.id,v_player,v_date,v_amount,
        case when v_season.pricing_mode='package' then null when v_season.price_per_session>0 then round(v_amount/v_season.price_per_session,2) else 0 end,
        v_method,v_note,auth.uid()) returning id into v_id;
    insert into public.ledger_entries(organization_id,program_id,season_id,player_id,type,amount,sessions_count,description,created_by)
      values(v_org,p_program_id,v_season.id,v_player,'payment_received',v_amount,
        case when v_season.pricing_mode='package' then null when v_season.price_per_session>0 then round(v_amount/v_season.price_per_session,2) else 0 end,
        coalesce(v_note,'Mobile payment ' || v_id::text),auth.uid());
  else
    insert into public.club_expenses(organization_id,program_id,season_id,expense_date,category,amount,notes,created_by)
      values(v_org,p_program_id,v_season.id,v_date,p_data->>'category',v_amount,v_note,auth.uid()) returning id into v_id;
  end if;
  insert into public.audit_logs(id,organization_id,actor_id,action,entity_type,entity_id,new_data)
    values(p_submission_id,v_org,auth.uid(),'mobile_' || p_kind || '_recorded','mobile_transaction',v_id,
      jsonb_build_object('result_id',v_id,'program_id',p_program_id,'season_id',v_season.id,'amount',v_amount,'payload',p_data));
  return v_id;
end;
$$;
revoke all on function public.mobile_record_finance(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.mobile_record_finance(uuid,text,uuid,jsonb) to authenticated;


-- Additive public contract; existing session/detail report shapes remain compatible.
create function public.scoped_public_session_rates(p_organization_slug text,p_program_slug text default null)
returns table(session_id uuid,pricing_mode text,member_rate numeric,drop_in_rate numeric)
language sql stable security definer set search_path=public as $$
  select s.id,z.pricing_mode,
    case when z.pricing_mode='package' and s.package_session_number is not null
      then public.package_session_amount(z.member_package_amount,z.total_planned_sessions,s.package_session_number)
      when z.pricing_mode='legacy' then coalesce(s.price_per_session,z.price_per_session) else null end,
    case when z.pricing_mode='package' then z.drop_in_rate else coalesce(s.price_per_session,z.price_per_session) end
  from public.resolve_enabled_public_scope(p_organization_slug,p_program_slug) scope
  join public.sessions s on s.organization_id=scope.organization_id and (scope.program_id is null or s.program_id=scope.program_id)
  join public.seasons z on z.id=s.season_id and z.organization_id=scope.organization_id
  order by s.session_date desc,s.id;
$$;
revoke all on function public.scoped_public_session_rates(text,text) from public;
grant execute on function public.scoped_public_session_rates(text,text) to anon,authenticated,service_role;
$migration_127_source$;
begin
  execute migration_sql;
  insert into supabase_migrations.schema_migrations(version,name,statements) values ('127','season_package_pricing',array[migration_sql]);
end;
$apply_127$;

do $preservation$
declare changed text;
begin
  select string_agg(coalesce(b.name,a.name),', ' order by coalesce(b.name,a.name)) into changed
  from _season_release_before b full join pg_temp.season_release_checksums() a using(name)
  where b.checksum is distinct from a.checksum;
  if changed is not null then raise exception 'Preservation check failed for %. This transaction has not committed.',changed; end if;
end;
$preservation$;

commit;

-- Expected: both 126 and 127, plus migrated signup counts per season.
select version,name from supabase_migrations.schema_migrations where version in ('126','127') order by version;
select s.name,count(m.id) signup_count from public.seasons s
left join public.season_signups m on m.season_id=s.id group by s.id,s.name order by s.name;
-- Existing seasons remain in legacy pricing mode until explicitly configured.
select name,pricing_mode,member_package_amount,total_planned_sessions,drop_in_rate from public.seasons order by start_date;
