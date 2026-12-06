ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS support_mode text NOT NULL DEFAULT 'ai'
    CHECK (support_mode IN ('ai', 'human', 'human_requested')),
  ADD COLUMN IF NOT EXISTS assigned_agent_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS human_requested_at timestamptz;

CREATE OR REPLACE FUNCTION public.enforce_support_reply_sender_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user auth.users%ROWTYPE;
  v_is_admin boolean;
  v_jwt_role text;
BEGIN
  v_jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    auth.jwt() ->> 'role'
  );

  -- The Worker may create only the explicitly identified AI-agent reply
  -- using its server-only service key. Ordinary clients cannot impersonate it.
  IF v_jwt_role = 'service_role' THEN
    IF NEW.sender_id IS NOT NULL
       OR NEW.is_admin IS NOT TRUE
       OR NEW.sender_name <> 'NJS AI Support Agent' THEN
      RAISE EXCEPTION 'Invalid service support reply identity'
        USING ERRCODE = '42501';
    END IF;

    NEW.sender_email := NULL;
    RETURN NEW;
  END IF;

  v_is_admin :=
    coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false);

  IF NOT v_is_admin THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required to submit a support reply'
        USING ERRCODE = '42501';
    END IF;

    SELECT *
      INTO v_user
      FROM auth.users
     WHERE id = auth.uid();

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Authenticated user record not found'
        USING ERRCODE = '42501';
    END IF;

    NEW.sender_id := auth.uid();
    NEW.is_admin := false;
    NEW.sender_name := coalesce(
      nullif(trim(v_user.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(v_user.raw_user_meta_data ->> 'name'), ''),
      nullif(trim(v_user.raw_user_meta_data ->> 'display_name'), ''),
      'NJS User'
    );
    NEW.sender_email := v_user.email;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL PRIVILEGES ON FUNCTION public.enforce_support_reply_sender_identity()
  FROM PUBLIC, anon, authenticated;
