-- Optional per-session prices. NULL inherits the season/default rate; zero is a valid free rate.
alter table public.sessions add column member_rate_override numeric;
alter table public.sessions add column drop_in_rate_override numeric;
alter table public.sessions add constraint session_member_rate_override_valid check(
  member_rate_override is null or (member_rate_override between 0 and 99999999.99 and member_rate_override=round(member_rate_override,2)));
alter table public.sessions add constraint session_drop_in_rate_override_valid check(
  drop_in_rate_override is null or (drop_in_rate_override between 0 and 99999999.99 and drop_in_rate_override=round(drop_in_rate_override,2)));

create or replace function public.session_rate_amount(p_session_id uuid,p_player_id uuid)
returns numeric language plpgsql stable set search_path=public as $$
declare s public.sessions%rowtype; z public.seasons%rowtype; member boolean;
begin
  select * into s from public.sessions where id=p_session_id;
  select * into z from public.seasons where id=s.season_id;
  if s.id is null or z.id is null then raise exception 'Session is unavailable'; end if;
  if z.pricing_mode='legacy' and s.member_rate_override is null and s.drop_in_rate_override is null then
    return coalesce(s.price_per_session,z.price_per_session,0);
  end if;
  if s.status='cancelled' then return 0; end if;
  member=exists(select 1 from public.season_signups m where m.season_id=z.id and m.player_id=p_player_id
    and m.effective_from<=s.session_date and (m.cancelled_on is null or m.cancelled_on>s.session_date));
  if member then
    if s.member_rate_override is not null then return s.member_rate_override; end if;
    if z.pricing_mode='package' then return public.package_session_amount(z.member_package_amount,z.total_planned_sessions,s.package_session_number); end if;
    return coalesce(s.price_per_session,z.price_per_session,0);
  end if;
  return coalesce(s.drop_in_rate_override,case when z.pricing_mode='package' then z.drop_in_rate else coalesce(s.price_per_session,z.price_per_session,0) end);
end; $$;

-- Editing a price after any fee is posted must not give later roster additions a different base rate.
create function public.guard_session_rate_overrides() returns trigger language plpgsql set search_path=public as $$
begin
  if (new.member_rate_override,new.drop_in_rate_override) is distinct from (old.member_rate_override,old.drop_in_rate_override)
    or (new.price_per_session is distinct from old.price_per_session and (new.member_rate_override is not null or new.drop_in_rate_override is not null or old.member_rate_override is not null or old.drop_in_rate_override is not null)) then
    perform 1 from public.seasons where id=new.season_id for update;
    if exists(select 1 from public.session_player_charges where session_id=old.id) then
      raise exception 'Session price overrides are locked after charges are posted';
    end if;
  end if;
  return new;
end; $$;
create trigger guard_session_rate_overrides before update on public.sessions
  for each row execute function public.guard_session_rate_overrides();

create or replace function public.snapshot_charge_rate() returns trigger language plpgsql set search_path=public as $$
declare s public.sessions%rowtype; z public.seasons%rowtype;
begin
  select season.* into z from public.seasons season join public.sessions x on x.season_id=season.id where x.id=new.session_id for update of season;
  select * into s from public.sessions where id=new.session_id;
  if z.pricing_mode='package' or s.member_rate_override is not null or s.drop_in_rate_override is not null then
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

create function public.audit_session_rate_overrides() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if (tg_op='INSERT' and (new.member_rate_override is not null or new.drop_in_rate_override is not null))
    or (tg_op='UPDATE' and (new.member_rate_override,new.drop_in_rate_override) is distinct from (old.member_rate_override,old.drop_in_rate_override)) then
    insert into public.audit_logs(organization_id,actor_id,action,entity_type,entity_id,old_data,new_data)
    values(new.organization_id,coalesce(auth.uid(),new.created_by),'session_rate_overrides_saved','sessions',new.id,
      case when tg_op='UPDATE' then jsonb_build_object('member_rate_override',old.member_rate_override,'drop_in_rate_override',old.drop_in_rate_override) else null end,
      jsonb_build_object('member_rate_override',new.member_rate_override,'drop_in_rate_override',new.drop_in_rate_override));
  end if;
  return new;
end; $$;
revoke all on function public.audit_session_rate_overrides() from public,anon,authenticated;
create trigger audit_session_rate_overrides after insert or update on public.sessions
  for each row execute function public.audit_session_rate_overrides();

-- Existing function signature stays compatible; session_override is an additive display mode.
create or replace function public.scoped_public_session_rates(p_organization_slug text,p_program_slug text default null)
returns table(session_id uuid,pricing_mode text,member_rate numeric,drop_in_rate numeric)
language sql stable security definer set search_path=public as $$
  select s.id,case when s.member_rate_override is not null or s.drop_in_rate_override is not null then 'session_override' else z.pricing_mode end,
    coalesce(s.member_rate_override,case when z.pricing_mode='package' and s.package_session_number is not null
      then public.package_session_amount(z.member_package_amount,z.total_planned_sessions,s.package_session_number)
      when z.pricing_mode='legacy' then coalesce(s.price_per_session,z.price_per_session) else null end),
    coalesce(s.drop_in_rate_override,case when z.pricing_mode='package' then z.drop_in_rate else coalesce(s.price_per_session,z.price_per_session) end)
  from public.resolve_enabled_public_scope(p_organization_slug,p_program_slug) scope
  join public.sessions s on s.organization_id=scope.organization_id and (scope.program_id is null or s.program_id=scope.program_id)
  join public.seasons z on z.id=s.season_id and z.organization_id=scope.organization_id
  order by s.session_date desc,s.id;
$$;
