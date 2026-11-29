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
