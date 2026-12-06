CREATE TABLE IF NOT EXISTS public.support_agents (
  agent_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  presence_status text NOT NULL DEFAULT 'away'
    CHECK (presence_status IN ('available', 'away')),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS support_agents_last_seen_at_idx
  ON public.support_agents (last_seen_at DESC);

ALTER TABLE public.support_agents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.support_agents FROM anon, authenticated;
GRANT ALL ON TABLE public.support_agents TO service_role;
