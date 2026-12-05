# NJS Cloudflare deployment setup

NJS deploys as a Cloudflare Worker with static assets from `dist/`. Do not deploy this project with Netlify CLI or require `netlify/functions`.

## GitHub Actions secrets

Configure these repository Actions secrets before running the production deployment workflow:

- `CLOUDFLARE_API_TOKEN`: Cloudflare API token with permission to edit Workers and deploy Workers Scripts for the target account.
- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account ID.
- `VITE_SUPABASE_URL`: `https://nmdzcclvjtuwidzbxvua.supabase.co`.
- `VITE_SUPABASE_ANON_KEY`: the Supabase publishable/anon key used by the browser client.

The active production workflow is `.github/workflows/validate-njs.yml`. The matching root-level copy is `CLOUDFLARE-DEPLOY-WORKFLOW.yml`. The workflow is intentionally manual (`workflow_dispatch`) so a production deployment is never triggered accidentally by an ordinary source commit. After configuring the secrets, open GitHub Actions, select **Deploy NJS to Cloudflare**, and choose **Run workflow** on `codex/supabase-auth-migration`.

The separate `.github/workflows/cloudflare-validate.yml` workflow automatically runs TypeScript validation, tests, frontend build, and Wrangler dry-run validation when this branch changes. It does not deploy.

## Cloudflare Worker runtime secrets

Set these as Worker secrets under Workers & Pages → njs → Settings → Variables and Secrets. Never put secret values in `wrangler.jsonc`, source files, or `VITE_` variables.

- `SUPABASE_SECRET_KEY`: server-only Supabase secret/service-role key used by the Worker.
- `PAYSTACK_SECRET_KEY`: Paystack secret key. Keep the Test Mode key while testing; do not switch to Live Mode without a separate launch decision.
- `PAYSTACK_WEBHOOK_SECRET`: optional separate webhook verification secret, if configured for the webhook route.
- `OPENAI_API_KEY`: primary AI provider key.
- `OPENAI_MODEL`: optional OpenAI model override.
- `GEMINI_API_KEY`: fallback AI provider key used if OpenAI is unavailable or fails.

The GitHub deploy token and account ID are not substitutes for Worker runtime secrets. The GitHub deployment workflow does not overwrite existing Worker secrets.

Also add `https://<your-worker-host>/verify-email` and `https://<your-worker-host>/reset-password` to Supabase Auth URL Configuration → Redirect URLs, along with local development URLs if used.

## Database migrations

The connected NJS Supabase project has these relevant migrations applied:

- `20261124041901_njs_app_api_tables`
- `20261205083602_njs_messaging_preferences_security`

The checked-in source file `supabase/migrations/20261205000000_njs_messaging_preferences_security.sql` contains the corrected SQL for the latter migration. The migration creates conversations automatically when connections are accepted, tightens messaging and opportunity-response RLS, and adds persistent account preferences. Existing accepted connections were backfilled. Do not apply it a second time to this project.

## Current intentional limitations

- NJS does not yet have an outbound email provider wired to `/api/outreach/send`. The endpoint deliberately returns HTTP 501 instead of claiming that a draft was emailed. Configure and verify an email provider before enabling real outreach delivery.
- Paid-plan feature entitlements and usage quotas have not yet been finalized. Do not advertise or enforce invented Pro/Enterprise limits until the product rules are agreed.
- Paystack remains in Test Mode for the current integration testing phase.
