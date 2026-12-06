# NJS AI Assistant

The authenticated application now has one AI workspace at `/ai-assistant`. The previous AI Matches, AI Lead Generator, and AI Outreach routes are retained as aliases that open the new workspace.

## Tools in the assistant

1. **Sourcing brief** — sends the user's natural-language requirement to `/api/ai/parse-brief` and displays the extracted fields.
2. **Business matching** — sends the requirement to `/api/ai/match`. The Cloudflare Worker asks the configured AI provider to rank only completed NJS business profiles returned by Supabase. Candidate IDs are checked against the database result before matches are returned. Scores are relevance estimates, not guarantees or verification claims.
3. **Profile builder** — uses `/api/ai/build-profile` to create a reviewable profile draft. The user explicitly applies the suggested fields. The description polishing action uses `/api/ai/improve-description`.
4. **Global lead discovery** — searches completed NJS business profiles, Google Maps Places API (New), and external web listings through `/api/leads/generate`. Every result carries a source label; Google Maps results link back to Google Maps and web results link to their original pages. External businesses are not NJS members and are never marked NJS-verified.
5. **Outreach studio** — drafts a message with `/api/ai/draft-outreach` and saves it through `/api/outreach/save-draft`. Sending is intentionally not advertised as available: `/api/outreach/send` returns an error until an outbound email provider is configured.

## Provider configuration

The Cloudflare Worker uses Gemini as the primary AI provider, with OpenAI as an optional fallback. `GEMINI_API_KEY` configures Gemini; `OPENAI_API_KEY` and optional `OPENAI_MODEL` configure fallback. Global discovery additionally supports `GOOGLE_MAPS_API_KEY` for Places API (New) and `TAVILY_API_KEY` for external web search. These search providers are optional and fail independently, so NJS-only discovery continues to work when either external provider is not configured. Store all keys as Cloudflare Worker secrets; never place keys in frontend source or commit real keys.

## Gemini support agent

The support desk uses the same server-side AI provider. While a ticket is in **AI support** mode, Gemini can answer routine product and usage questions. Billing disputes, security-sensitive requests, uncertain answers, and explicit customer handoff requests are routed to **Human requested** instead of being guessed. Customers can use **Request a human** in the ticket conversation. An administrator can select **Take over** in the Support Inbox; sending a human reply also takes over automatically. **Return to Gemini** re-enables AI replies for that ticket. AI replies are identified as **NJS AI Support Agent**. The support agent requires the existing `GEMINI_API_KEY` Worker secret; if it is missing, automatic AI replies remain paused. Support agents can set their presence to **Available** or **Away** in the admin Support Inbox. The dashboard sends a heartbeat every 25 seconds; an agent is shown as **Offline** after 90 seconds without a heartbeat. The live roster includes agents who have checked in at least once and shows the human agent assigned to a ticket when available. New human handoffs are automatically assigned to the currently available agent with the fewest active human tickets. Assignment is serialized in the database to prevent duplicate claims and keep distribution fair. If nobody is Available, the ticket stays in **Human requested** and is assigned on the next Available-agent heartbeat. Assigned tickets switch to **Human** mode, so Gemini stops replying while the agent handles the conversation.

## Where users should test

Sign in to NJS and open **NJS AI Assistant** in the sidebar, or visit `/ai-assistant`. Test the five tools from that single page. The profile, onboarding, and sourcing-needs pages no longer run separate inline AI actions; they direct users to the central assistant instead.


## NJS Autonomous Engineer

The administrator dashboard includes an **Autonomous Engineer** workspace backed by `/api/admin/autonomous-engineer`. It uses the existing Gemini-first AI provider (with the configured OpenAI fallback) to analyze a manually submitted engineering issue and produce a risk-rated diagnosis and proposed actions.

The first implementation is intentionally read-only:
- Confirms the Worker is reachable, checks Supabase table health using counts only, and reads recent public GitHub Actions run metadata for the configured repository and branch.
- Does not send customer records, support conversations, billing payloads, credentials, or secrets to Gemini.
- Persists each investigation and its proposed actions in `autonomous_engineer_runs` and `autonomous_engineer_actions`. Both tables have RLS enabled and deny direct access to `anon` and `authenticated`; the Worker uses its server-side service role.
- The model cannot grant itself permissions. Infrastructure-changing recommendations are marked as requiring approval. Billing, Paystack, authentication, authorization, RLS, database changes, secrets, and production deployments remain human-controlled.
- Cloudflare API log access and GitHub write/PR execution are not enabled in this first slice. They require narrowly scoped credentials and a server-side action allowlist before any code repair or deployment can run.

### Selective rollout stages

1. **Investigation and audit trail** — implemented in this branch.
2. **GitHub repair proposals** — add a narrowly scoped GitHub credential; create repair branches and pull requests, run the existing CI checks, and never write directly to the default branch.
3. **Cloudflare observability** — add a scoped Cloudflare API token for read-only Worker diagnostics and logs.
4. **Selective self-healing** — allow only explicitly listed reversible actions to execute automatically after successful checks. Protected production deployments, database changes, billing changes, and security changes require explicit administrator approval.

Do not put API tokens in source files, frontend configuration, or chat. Configure them as Cloudflare Worker secrets and keep production deployment permissions separate from read-only diagnostic permissions.
