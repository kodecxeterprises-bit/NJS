create table if not exists public.autonomous_engineer_runs (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete restrict,
  source text not null default 'manual'
    check (source in ('manual', 'support_ticket', 'github_actions', 'monitoring')),
  status text not null default 'queued'
    check (status in ('queued', 'analyzing', 'completed', 'failed', 'approval_required')),
  execution_mode text not null default 'selective'
    check (execution_mode in ('guarded', 'selective', 'full')),
  title text not null,
  task text not null check (char_length(task) between 10 and 4000),
  summary text,
  diagnosis text,
  risk_level text not null default 'unknown'
    check (risk_level in ('unknown', 'low', 'medium', 'high', 'critical')),
  diagnostics jsonb not null default '{}'::jsonb,
  recommendations jsonb not null default '[]'::jsonb,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists autonomous_engineer_runs_created_at_idx
  on public.autonomous_engineer_runs (created_at desc);
create index if not exists autonomous_engineer_runs_status_idx
  on public.autonomous_engineer_runs (status, created_at desc);

create table if not exists public.autonomous_engineer_actions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.autonomous_engineer_runs(id) on delete cascade,
  action_type text not null
    check (action_type in ('diagnostic', 'create_pull_request', 'retry_workflow', 'deploy_worker', 'database_change', 'billing_change', 'security_change', 'other')),
  title text not null,
  description text not null,
  risk_level text not null default 'unknown'
    check (risk_level in ('unknown', 'low', 'medium', 'high', 'critical')),
  status text not null default 'proposed'
    check (status in ('proposed', 'approval_required', 'approved', 'rejected', 'executing', 'completed', 'failed')),
  requires_approval boolean not null default true,
  approval_reason text,
  payload jsonb not null default '{}'::jsonb,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  executed_at timestamptz,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists autonomous_engineer_actions_run_idx
  on public.autonomous_engineer_actions (run_id, created_at);

alter table public.autonomous_engineer_runs enable row level security;
alter table public.autonomous_engineer_actions enable row level security;

revoke all on public.autonomous_engineer_runs from anon, authenticated;
revoke all on public.autonomous_engineer_actions from anon, authenticated;
grant all on public.autonomous_engineer_runs to service_role;
grant all on public.autonomous_engineer_actions to service_role;
