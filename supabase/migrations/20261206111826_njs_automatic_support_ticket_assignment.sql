create or replace function public.assign_waiting_support_tickets(
  p_ticket_id uuid default null,
  p_limit integer default 25
)
returns table(ticket_id uuid, assigned_agent_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ticket record;
  v_agent_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('njs_support_ticket_assignment'));

  for v_ticket in
    select st.id
    from public.support_tickets st
    where st.support_mode = 'human_requested'
      and st.assigned_agent_id is null
      and (p_ticket_id is null or st.id = p_ticket_id)
      and st.status not in ('resolved', 'closed')
    order by st.human_requested_at nulls last, st.created_at, st.id
    limit greatest(1, least(coalesce(p_limit, 25), 100))
    for update skip locked
  loop
    select sa.agent_id
      into v_agent_id
    from public.support_agents sa
    where sa.presence_status = 'available'
      and sa.last_seen_at >= now() - interval '90 seconds'
    order by
      (
        select count(*)
        from public.support_tickets active
        where active.assigned_agent_id = sa.agent_id
          and active.support_mode = 'human'
          and active.status not in ('resolved', 'closed')
      ) asc,
      sa.last_seen_at desc,
      sa.agent_id
    limit 1;

    if v_agent_id is null then
      exit;
    end if;

    update public.support_tickets st
      set support_mode = 'human',
          assigned_agent_id = v_agent_id,
          human_requested_at = null,
          updated_at = now()
    where st.id = v_ticket.id
      and st.support_mode = 'human_requested'
      and st.assigned_agent_id is null;

    if found then
      ticket_id := v_ticket.id;
      assigned_agent_id := v_agent_id;
      return next;
    end if;

    v_agent_id := null;
  end loop;
end;
$$;

revoke all on function public.assign_waiting_support_tickets(uuid, integer) from public, anon, authenticated;
grant execute on function public.assign_waiting_support_tickets(uuid, integer) to service_role;
