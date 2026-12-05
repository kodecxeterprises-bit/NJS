# NJS repair bundle

This is a **complete project archive** for the `codex/supabase-auth-migration` branch. It is designed for the existing `NJS.zip` extraction workflow, which locates the project folder and replaces the repository's project files.

## Included repairs

- Creates one canonical conversation automatically when a connection is accepted; backfills conversations for existing accepted connections.
- Tightens Supabase RLS so conversations and messages require an accepted connection, clients cannot create arbitrary conversations, recipients can only respond to pending connection requests, and opportunity responses require an open opportunity owned by someone else.
- Removes the duplicate connection-accepted notification insert from the Worker. The database trigger now owns the acceptance notification.
- Persists AI matching and notification preferences in Supabase. Matching rigor and explicit signal extraction preferences are applied to AI business matching.
- Makes OpenAI the primary AI provider and Gemini 2.5 Flash the fallback.
- Makes account profile, email, and password changes perform real Supabase updates instead of showing a success message without saving.
- Replaces the obsolete Netlify deployment workflow with a manual Cloudflare production deployment workflow.
- Adds tests for OpenAI-primary/Gemini-fallback behaviour.

## Required order

1. Put this archive in the repository root as `NJS.zip`, then run your existing **Extract NJS Project** workflow on `codex/supabase-auth-migration`.
2. The extraction workflow deliberately excludes `.github/`. Open the new root-level `CLOUDFLARE-DEPLOY-WORKFLOW.yml`, copy its complete contents, and replace `.github/workflows/validate-njs.yml` in GitHub with those contents. This disables the obsolete Netlify deployment and provides manual Cloudflare deployment.
3. In Supabase Dashboard → SQL Editor, run the complete new migration:
   `supabase/migrations/20261205000000_njs_messaging_preferences_security.sql`
   Run it **once**. It is additive and includes a backfill for accepted connections.
4. In GitHub Actions, run **NJS Cloudflare Validation** and confirm it succeeds.
5. When ready to publish, run **Deploy NJS to Cloudflare** manually.

## Required GitHub Actions secrets

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

## Required Cloudflare Worker secrets

Keep these in Cloudflare Worker settings, never in this ZIP or source control:

- `SUPABASE_SECRET_KEY`
- `PAYSTACK_SECRET_KEY` (keep your existing Paystack Test Mode key while testing)
- `PAYSTACK_WEBHOOK_SECRET` if configured
- `OPENAI_API_KEY` (primary AI provider)
- `OPENAI_MODEL` (optional model override; defaults to `gpt-6-luna`)
- `GEMINI_API_KEY` (AI fallback)

The deploy workflow does not create or overwrite Worker secrets. It deploys the code and built static assets only.

## Deliberately not guessed

The existing Pricing page explicitly says feature limits and paid-plan entitlements have not been finalized. The repository does not define an approved Free/Pro/Enterprise feature matrix, AI credit allowances, usage caps, overage rules, or renewal access rules. This bundle therefore does **not** invent paid-plan quotas or gate features on arbitrary limits. The existing credit display and Paystack Test Mode are preserved. Once you confirm the plan matrix, server-side entitlement enforcement can be added safely.

The "New RFPs in My Sector" notification switch is shown as unavailable because the current project has no sector-matching alert generator. Connection-request and direct-message notification preferences are active and enforced by database triggers.

## Validation note

The source archive did not include installed dependencies. A local TypeScript/test run could not be completed in this environment because the project dependencies were unavailable. The included GitHub Actions validation workflow installs the committed Bun lockfile and runs TypeScript validation, all tests, the frontend build, and a Wrangler dry run. Do not treat the ZIP as deployed until that workflow and the manual deployment both succeed.
