CREATE INDEX IF NOT EXISTS support_tickets_assigned_agent_id_idx
  ON public.support_tickets (assigned_agent_id)
  WHERE assigned_agent_id IS NOT NULL;
