-- First 50 verified accounts created after launch receive one month of NJS Pro.
-- The campaign start time is fixed when this migration is applied.
create table if not exists public.njs_launch_promo_campaign (
  id boolean primary key default true check (id = true),
  starts_at timestamptz not null default now(),
  max_claims integer not null default 50 check (max_claims = 50),
  claimed_count integer not null default 0 check (claimed_count between 0 and 50),
  created_at timestamptz not null default now()
);

insert into public.njs_launch_promo_campaign (id)
values (true)
on conflict (id) do nothing;

create table if not exists public.njs_launch_promo_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  slot_number integer not null unique check (slot_number between 1 and 50),
  claimed_at timestamptz not null default now(),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists njs_launch_promo_claims_claimed_at_idx
  on public.njs_launch_promo_claims (claimed_at desc);

alter table public.njs_launch_promo_campaign enable row level security;
alter table public.njs_launch_promo_claims enable row level security;
revoke all on public.njs_launch_promo_campaign from anon, authenticated;
revoke all on public.njs_launch_promo_claims from anon, authenticated;
grant all on public.njs_launch_promo_campaign to service_role;
grant all on public.njs_launch_promo_claims to service_role;

create or replace function public.claim_njs_launch_promo(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_campaign public.njs_launch_promo_campaign%rowtype;
  v_user_created_at timestamptz;
  v_email_confirmed_at timestamptz;
  v_existing public.njs_launch_promo_claims%rowtype;
  v_started_at timestamptz;
  v_ends_at timestamptz;
  v_slot integer;
  v_subscription_id uuid;
begin
  if p_user_id is null then
    return jsonb_build_object('claimed', false, 'reason', 'invalid_user');
  end if;

  -- Serialize all claims against the single campaign row: no two users can
  -- consume the same final slot, even when they verify simultaneously.
  select * into v_campaign
  from public.njs_launch_promo_campaign
  where id = true
  for update;

  if not found then
    raise exception 'NJS launch promotion campaign is not configured';
  end if;

  select created_at, email_confirmed_at
    into v_user_created_at, v_email_confirmed_at
  from auth.users
  where id = p_user_id;

  if not found or v_email_confirmed_at is null then
    return jsonb_build_object('claimed', false, 'reason', 'email_not_verified');
  end if;

  if v_user_created_at < v_campaign.starts_at then
    return jsonb_build_object('claimed', false, 'reason', 'account_predates_campaign');
  end if;

  select * into v_existing
  from public.njs_launch_promo_claims
  where user_id = p_user_id;

  if found then
    return jsonb_build_object(
      'claimed', true,
      'already_claimed', true,
      'slot', v_existing.slot_number,
      'starts_at', v_existing.starts_at,
      'ends_at', v_existing.ends_at
    );
  end if;

  -- Do not convert an account that already has a billing record into a free trial.
  if exists (select 1 from public.subscriptions where user_id = p_user_id) then
    return jsonb_build_object('claimed', false, 'reason', 'existing_subscription');
  end if;

  if v_campaign.claimed_count >= v_campaign.max_claims then
    return jsonb_build_object('claimed', false, 'reason', 'campaign_full');
  end if;

  v_started_at := now();
  v_ends_at := v_started_at + interval '1 month';
  v_slot := v_campaign.claimed_count + 1;

  insert into public.subscriptions (
    user_id, plan_code, status, amount_kobo, currency,
    current_period_start, current_period_end, cancel_at_period_end,
    metadata
  ) values (
    p_user_id, 'pro_monthly', 'active', 1500000, 'NGN',
    v_started_at, v_ends_at, false,
    jsonb_build_object(
      'launch_promo', true,
      'launch_promo_slot', v_slot,
      'launch_promo_days', 30,
      'launch_promo_no_auto_renewal', true
    )
  )
  returning id into v_subscription_id;

  insert into public.njs_launch_promo_claims (
    user_id, slot_number, starts_at, ends_at, subscription_id
  ) values (
    p_user_id, v_slot, v_started_at, v_ends_at, v_subscription_id
  );

  update public.njs_launch_promo_campaign
  set claimed_count = v_slot
  where id = true;

  return jsonb_build_object(
    'claimed', true,
    'already_claimed', false,
    'slot', v_slot,
    'starts_at', v_started_at,
    'ends_at', v_ends_at
  );
end;
$$;

revoke all on function public.claim_njs_launch_promo(uuid) from public, anon, authenticated;
grant execute on function public.claim_njs_launch_promo(uuid) to service_role;
