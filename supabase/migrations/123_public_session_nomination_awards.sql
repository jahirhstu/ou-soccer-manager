-- Public aggregate awards use the same valid votes as the nomination screen.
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
