create table if not exists public.external_business_inquiries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_name text not null check (char_length(trim(business_name)) between 1 and 180),
  source text not null check (source in ('openstreetmap', 'wikidata', 'overture')),
  source_listing_id text not null,
  industry text,
  location text,
  website text,
  phone text,
  email text,
  message text not null check (char_length(trim(message)) between 1 and 5000),
  contact_method text not null check (contact_method in ('whatsapp', 'email', 'phone', 'website')),
  status text not null default 'prepared' check (status in ('prepared', 'handed_off', 'claimed', 'replied', 'closed')),
  created_at timestamptz not null default now(),
  handed_off_at timestamptz
);

create index if not exists external_business_inquiries_user_created_idx
  on public.external_business_inquiries(user_id, created_at desc);

create index if not exists external_business_inquiries_listing_idx
  on public.external_business_inquiries(source, source_listing_id);

alter table public.external_business_inquiries enable row level security;
revoke all on table public.external_business_inquiries from anon, authenticated;
grant all on table public.external_business_inquiries to service_role;

comment on table public.external_business_inquiries is
  'Private user-owned inquiry log for third-party business listings. NJS records preparation and user-initiated external handoff; it does not claim external delivery or receipt.';
