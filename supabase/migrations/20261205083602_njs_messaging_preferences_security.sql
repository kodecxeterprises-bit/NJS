-- NJS messaging lifecycle, participant security, preferences, and opportunity response hardening.

create or replace function public.create_njs_conversation_for_accepted_connection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from 'accepted' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status is not distinct from new.status then
    return new;
  end if;

  insert into public.conversations (user_a, user_b)
  values (least(new.requester_id, new.recipient_id), greatest(new.requester_id, new.recipient_id))
  on conflict (user_a, user_b) do nothing;

  return new;
end;
$$;

revoke all on function public.create_njs_conversation_for_accepted_connection() from public, anon, authenticated;

-- Replace the previous invoker trigger: after INSERT privileges are revoked,
-- conversation creation must happen only through the locked-down trigger above.
drop trigger if exists connections_create_conversation on public.connections;
drop trigger if exists njs_create_conversation_after_connection_insert on public.connections;
create trigger njs_create_conversation_after_connection_insert
after insert on public.connections
for each row
when (new.status = 'accepted')
execute function public.create_njs_conversation_for_accepted_connection();

drop trigger if exists njs_create_conversation_after_connection_accept on public.connections;
create trigger njs_create_conversation_after_connection_accept
after update of status on public.connections
for each row
when (new.status = 'accepted' and old.status is distinct from new.status)
execute function public.create_njs_conversation_for_accepted_connection();

insert into public.conversations (user_a, user_b)
select least(requester_id, recipient_id), greatest(requester_id, recipient_id)
from public.connections
where status = 'accepted'
on conflict (user_a, user_b) do nothing;

-- Remove both historical policy names and replace them with accepted-pair checks.
drop policy if exists "Conversation participants can read" on public.conversations;
drop policy if exists "Accepted partners can read conversations" on public.conversations;
drop policy if exists "Accepted connection participants can read conversations" on public.conversations;
create policy "Accepted connection participants can read conversations"
on public.conversations
for select
to authenticated
using (
  (user_a = (select auth.uid()) or user_b = (select auth.uid()))
  and exists (
    select 1
    from public.connections cn
    where cn.status = 'accepted'
      and (
        (cn.requester_id = conversations.user_a and cn.recipient_id = conversations.user_b)
        or (cn.requester_id = conversations.user_b and cn.recipient_id = conversations.user_a)
      )
  )
);

drop policy if exists "Conversation participants can create" on public.conversations;
drop policy if exists "Accepted partners can create conversations" on public.conversations;
revoke insert on public.conversations from anon, authenticated;

drop policy if exists "Participants can read messages" on public.messages;
drop policy if exists "Accepted partners can read messages" on public.messages;
drop policy if exists "Accepted connection participants can read messages" on public.messages;
create policy "Accepted connection participants can read messages"
on public.messages
for select
to authenticated
using (
  exists (
    select 1
    from public.conversations conv
    join public.connections cn
      on cn.status = 'accepted'
     and (
       (cn.requester_id = conv.user_a and cn.recipient_id = conv.user_b)
       or (cn.requester_id = conv.user_b and cn.recipient_id = conv.user_a)
     )
    where conv.id = messages.conversation_id
      and (conv.user_a = (select auth.uid()) or conv.user_b = (select auth.uid()))
  )
);

drop policy if exists "Participants can send own messages" on public.messages;
drop policy if exists "Accepted partners can send own messages" on public.messages;
drop policy if exists "Accepted connection participants can send own messages" on public.messages;
create policy "Accepted connection participants can send own messages"
on public.messages
for insert
to authenticated
with check (
  sender_id = (select auth.uid())
  and exists (
    select 1
    from public.conversations conv
    join public.connections cn
      on cn.status = 'accepted'
     and (
       (cn.requester_id = conv.user_a and cn.recipient_id = conv.user_b)
       or (cn.requester_id = conv.user_b and cn.recipient_id = conv.user_a)
     )
    where conv.id = messages.conversation_id
      and (conv.user_a = (select auth.uid()) or conv.user_b = (select auth.uid()))
  )
);

drop policy if exists "Recipients can respond to requests" on public.connections;
create policy "Recipients can respond to pending requests"
on public.connections
for update
to authenticated
using (
  recipient_id = (select auth.uid())
  and status = 'pending'
)
with check (
  recipient_id = (select auth.uid())
  and status in ('accepted', 'rejected')
);

drop policy if exists "Users can respond as themselves" on public.opportunity_responses;
create policy "Users can respond to open opportunities as themselves"
on public.opportunity_responses
for insert
to authenticated
with check (
  responder_id = (select auth.uid())
  and exists (
    select 1
    from public.opportunities o
    where o.id = opportunity_id
      and o.status = 'open'
      and o.owner_id <> (select auth.uid())
  )
);

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ai_rigor text not null default 'standard'
    check (ai_rigor in ('standard', 'broad', 'strict')),
  auto_signal_extraction boolean not null default true,
  notify_connection_requests boolean not null default true,
  notify_opportunities boolean not null default true,
  notify_messages boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_preferences enable row level security;

drop policy if exists "Users can read own preferences" on public.user_preferences;
create policy "Users can read own preferences"
on public.user_preferences
for select
to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Users can create own preferences" on public.user_preferences;
create policy "Users can create own preferences"
on public.user_preferences
for insert
to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists "Users can update own preferences" on public.user_preferences;
create policy "Users can update own preferences"
on public.user_preferences
for update
to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

grant select, insert, update on public.user_preferences to authenticated;
grant all on public.user_preferences to service_role;

create or replace function public.create_njs_connection_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid;
  recipient_id uuid;
  actor_name text;
  enabled boolean;
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    actor_id := new.requester_id;
    recipient_id := new.recipient_id;
  elsif tg_op = 'UPDATE'
    and old.status is distinct from new.status
    and new.status = 'accepted' then
    actor_id := new.recipient_id;
    recipient_id := new.requester_id;
  else
    return new;
  end if;

  select coalesce(up.notify_connection_requests, true)
    into enabled
  from (select 1) seed
  left join public.user_preferences up on up.user_id = recipient_id;

  if not coalesce(enabled, true) then
    return new;
  end if;

  select coalesce(nullif(bp.business_name, ''), 'A business')
    into actor_name
  from public.business_profiles bp
  where bp.owner_id = actor_id
  limit 1;

  insert into public.notifications (user_id, type, title, message, link)
  values (
    recipient_id,
    case when new.status = 'accepted' then 'connection_accepted' else 'connection_request' end,
    case when new.status = 'accepted' then 'Connection accepted' else 'New connection request' end,
    case
      when new.status = 'accepted'
        then coalesce(actor_name, 'A business') || ' accepted your connection request.'
      else coalesce(actor_name, 'A business') || ' wants to connect with you.'
    end,
    '/connections'
  );

  return new;
end;
$$;

create or replace function public.create_njs_message_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipient uuid;
  sender_name text;
  enabled boolean;
begin
  select case
    when c.user_a = new.sender_id then c.user_b
    else c.user_a
  end
  into recipient
  from public.conversations c
  where c.id = new.conversation_id
    and (c.user_a = new.sender_id or c.user_b = new.sender_id);

  if recipient is null then
    return new;
  end if;

  select coalesce(up.notify_messages, true)
    into enabled
  from (select 1) seed
  left join public.user_preferences up on up.user_id = recipient;

  if not coalesce(enabled, true) then
    return new;
  end if;

  select coalesce(nullif(bp.business_name, ''), 'A business')
    into sender_name
  from public.business_profiles bp
  where bp.owner_id = new.sender_id
  limit 1;

  insert into public.notifications (user_id, type, title, message, link)
  values (
    recipient,
    'new_message',
    'New message',
    coalesce(sender_name, 'A business') || ' sent you a message.',
    '/messages'
  );

  return new;
end;
$$;

-- These functions are trigger-only SECURITY DEFINER routines, not public RPCs.
revoke all privileges on function public.create_njs_connection_notification() from public, anon, authenticated;
revoke all privileges on function public.create_njs_message_notification() from public, anon, authenticated;
