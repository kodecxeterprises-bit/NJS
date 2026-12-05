# NJS AI Assistant

The authenticated application now has one AI workspace at `/ai-assistant`. The previous AI Matches, AI Lead Generator, and AI Outreach routes are retained as aliases that open the new workspace.

## Tools in the assistant

1. **Sourcing brief** — sends the user's natural-language requirement to `/api/ai/parse-brief` and displays the extracted fields.
2. **Business matching** — sends the requirement to `/api/ai/match`. The Cloudflare Worker asks the configured AI provider to rank only completed NJS business profiles returned by Supabase. Candidate IDs are checked against the database result before matches are returned. Scores are relevance estimates, not guarantees or verification claims.
3. **Profile builder** — uses `/api/ai/build-profile` to create a reviewable profile draft. The user explicitly applies the suggested fields. The description polishing action uses `/api/ai/improve-description`.
4. **Lead discovery** — searches completed business profiles already registered on NJS through `/api/leads/generate`. It does not scrape the public web or manufacture contact data.
5. **Outreach studio** — drafts a message with `/api/ai/draft-outreach` and saves it through `/api/outreach/save-draft`. Sending is intentionally not advertised as available: `/api/outreach/send` returns an error until an outbound email provider is configured.

## Provider configuration

The Cloudflare Worker uses Gemini (`GEMINI_API_KEY`) as its primary AI provider, with the `gemini-2.5-flash` model. If Gemini is unavailable or its request fails, the Worker can use OpenAI as an optional fallback when `OPENAI_API_KEY` is configured; `OPENAI_MODEL` optionally selects the fallback model. If neither provider is configured, AI endpoints report that the service is unavailable. No API key belongs in frontend source or this repository.

## Where users should test

Sign in to NJS and open **NJS AI Assistant** in the sidebar, or visit `/ai-assistant`. Test the five tools from that single page. The profile, onboarding, and sourcing-needs pages no longer run separate inline AI actions; they direct users to the central assistant instead.
