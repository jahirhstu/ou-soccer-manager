-- Season awards require at least 10 matches across 3 sessions in the ranked position.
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
