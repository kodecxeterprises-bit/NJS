ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS creation_idempotency_key uuid,
  ADD COLUMN IF NOT EXISTS creation_request_hash text;

CREATE UNIQUE INDEX IF NOT EXISTS support_tickets_user_creation_key_uidx
  ON public.support_tickets (user_id, creation_idempotency_key)
  WHERE creation_idempotency_key IS NOT NULL;

ALTER TABLE public.support_replies
  ADD COLUMN IF NOT EXISTS idempotency_key uuid;

CREATE UNIQUE INDEX IF NOT EXISTS support_replies_ticket_sender_idempotency_uidx
  ON public.support_replies (ticket_id, sender_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
