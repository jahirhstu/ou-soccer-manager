-- DEVELOPMENT ONLY: Supabase project vnmloamscqaqmagimfmz.
-- Copy this ENTIRE file into that project's SQL Editor and run once.
-- Take a development database backup before running either release script.
-- No production access, season closure, balance transfer or pricing activation is performed.
begin;
set local lock_timeout = '10s';
set local statement_timeout = '120s';
select pg_advisory_xact_lock(hashtext('development-migration'));

-- Stage 1: update the running cash ledger and bring main features through 125.

do $preflight$
begin
  if to_regclass('supabase_migrations.schema_migrations') is null then raise exception 'Migration history is missing; inspect development before continuing'; end if;
  if exists(select 1 from supabase_migrations.schema_migrations where version >= '121') then
    raise exception 'Migration 121 or later is already recorded. Do not rerun script 01; inspect the current state';
  end if;
  if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.admin_club_cash_report(uuid,date,date,uuid,integer,integer)'))
    is distinct from 'c14d1ae6998c73c033e59be875e8339a' then
    raise exception 'The existing cash report differs from the inspected migration-120 baseline. Stop and reinspect development';
  end if;
  if to_regprocedure('public.admin_dashboard_current_club_balance(uuid)') is null then
    raise exception 'Migration 118 current-balance function is required';
  end if;
  if to_regclass('public.season_signups') is not null then raise exception 'Season signups already exist; do not rerun'; end if;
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
-- SOURCE: 121_running_club_balances.sql
-- ============================================================
do $apply_121$
declare migration_sql text := $migration_121_source$-- Unified cash and non-cash ledger with three running balances.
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
      coalesce(s.price_per_session,ss.price_per_session,0) fallback_amount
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
$migration_121_source$;
begin
  execute migration_sql;
  insert into supabase_migrations.schema_migrations(version,name,statements) values ('121','running_club_balances',array[migration_sql]);
end;
$apply_121$;

-- ============================================================
-- SOURCE: 122_batch_session_nominations.sql
-- ============================================================
do $apply_122$
declare migration_sql text := $migration_122_source$-- One RPC transaction ensures that a failed category rolls back the whole ballot.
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
$migration_122_source$;
begin
  execute migration_sql;
  insert into supabase_migrations.schema_migrations(version,name,statements) values ('122','batch_session_nominations',array[migration_sql]);
end;
$apply_122$;

-- ============================================================
-- SOURCE: 123_public_session_nomination_awards.sql
-- ============================================================
do $apply_123$
declare migration_sql text := $migration_123_source$-- Public aggregate awards use the same valid votes as the nomination screen.
create function public.scoped_public_session_nomination_awards(
  p_organization_slug text,
  p_program_slug text,
  p_session_id uuid
) returns table(category text, player_id uuid, player_name text, nominations bigint)
language sql stable security definer set search_path=public as $$
  with ranked as (
    select vote.category, vote.player_id, player.display_name player_name,
      count(*) nominations,
      dense_rank() over(partition by vote.category order by count(*) desc) award_rank
    from public.resolve_enabled_public_scope(p_organization_slug,p_program_slug) scope
    join public.sessions session on session.organization_id=scope.organization_id
      and (scope.program_id is null or session.program_id=scope.program_id)
      and session.id=p_session_id
    join public.valid_performance_votes vote on vote.session_id=session.id
    join public.players player on player.id=vote.player_id
    where public.is_program_module_enabled(session.program_id,'public_reports')
    group by vote.category,vote.player_id,player.display_name
  )
  select ranked.category,ranked.player_id,ranked.player_name,ranked.nominations
  from ranked where award_rank=1
  order by ranked.category,ranked.player_name,ranked.player_id;
$$;
revoke all on function public.scoped_public_session_nomination_awards(text,text,uuid) from public;
grant execute on function public.scoped_public_session_nomination_awards(text,text,uuid) to anon,authenticated;
$migration_123_source$;
begin
  execute migration_sql;
  insert into supabase_migrations.schema_migrations(version,name,statements) values ('123','public_session_nomination_awards',array[migration_sql]);
end;
$apply_123$;

-- ============================================================
-- SOURCE: 124_whatsapp_server_timing.sql
-- ============================================================
do $apply_124$
declare migration_sql text := $migration_124_source$-- Additive protocol: older workers retain their existing coordination/authorization API.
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
$migration_124_source$;
begin
  execute migration_sql;
  insert into supabase_migrations.schema_migrations(version,name,statements) values ('124','whatsapp_server_timing',array[migration_sql]);
end;
$apply_124$;

-- ============================================================
-- SOURCE: 125_season_position_award_eligibility.sql
-- ============================================================
do $apply_125$
declare migration_sql text := $migration_125_source$-- Season awards require at least 10 matches across 3 sessions in the ranked position.
-- Performance reports retain every rated player, including provisional players.
create or replace function public.scoped_public_position_leaderboards(
  p_organization_slug text,p_program_slug text,p_season_id uuid
) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare result jsonb;
begin
  if not exists(
    select 1 from public.resolve_enabled_public_scope(p_organization_slug,p_program_slug) scope
    join public.seasons s on s.organization_id=scope.organization_id
      and (scope.program_id is null or s.program_id=scope.program_id)
    where s.id=p_season_id and public.is_program_module_enabled(s.program_id,'public_reports')
  ) then raise exception 'Public performance report is not enabled for this season'; end if;
  with rated as (
    select value,(value->>'position') position,(value->>'average_session_rating')::numeric rating
    from jsonb_array_elements(public.performance_season_rows(p_season_id)) value
  ), ranked as (
    select *,dense_rank() over(partition by position order by rating desc) rank
    from rated where position in('goalkeeper','defender','midfielder') and rating is not null
      and (value->>'matches_played')::integer >= 10
      and (value->>'sessions_played')::integer >= 3
  )
  select jsonb_build_object(
    'goalkeeper',coalesce((select jsonb_agg(value order by value->>'player_name') from ranked where position='goalkeeper' and rank=1),'[]'::jsonb),
    'defender',coalesce((select jsonb_agg(value order by value->>'player_name') from ranked where position='defender' and rank=1),'[]'::jsonb),
    'midfielder',coalesce((select jsonb_agg(value order by value->>'player_name') from ranked where position='midfielder' and rank=1),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;
$migration_125_source$;
begin
  execute migration_sql;
  insert into supabase_migrations.schema_migrations(version,name,statements) values ('125','season_position_award_eligibility',array[migration_sql]);
end;
$apply_125$;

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

select version,name from supabase_migrations.schema_migrations where version between '121' and '125' order by version;
