# NJS — Business Matchmaking Platform

NJS connects businesses, opportunities, leads and professional conversations through a React application backed by Supabase and a Cloudflare Worker.

## Technology

- React 19, Vite 8, TypeScript and Tailwind CSS 4
- Supabase Auth, Postgres, Row Level Security, Realtime and Storage
- Cloudflare Workers for production API routes and static asset delivery
- Paystack Test Mode for subscriptions and billing
- Gemini as the primary AI provider, with optional OpenAI fallback
- Firebase Authentication for Google sign-in

## Local development

Requirements: Bun 1.4.4 and Node.js 22 or newer.

1. Copy `.env.example` to `.env` and fill in the local development values.
2. Install the locked dependencies:

   ```sh
   bun install --frozen-lockfile
   ```

3. Start the local Express/Vite development server:

   ```sh
   bun run dev
   ```

The local development server listens on `http://localhost:3000`.

## Checks

```sh
bun run lint
bun run test
bun run build
```

Run tests from the repository root because some tests read SQL migrations using relative paths.

## Cloudflare deployment

Production uses `cloudflare/worker.ts` and serves the Vite build from `dist/`.

Configure the GitHub Actions secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Configure Worker runtime secrets separately in Cloudflare; never put service-role keys, Paystack secret keys or AI keys in frontend variables.

See [CLOUDFLARE-DEPLOY-SETUP.md](CLOUDFLARE-DEPLOY-SETUP.md), [BILLING_SETUP.md](BILLING_SETUP.md) and [NJS-AI-ASSISTANT.md](NJS-AI-ASSISTANT.md) for detailed configuration.

## Important security notes

- Keep `SUPABASE_SECRET_KEY`, Paystack secret keys and AI provider keys server-side as Worker secrets.
- Only use the Supabase publishable/anon key in `VITE_` browser configuration.
- Paystack billing is intentionally restricted to Test Mode in this project.
- The outreach send endpoint remains unavailable until an outbound email provider is configured.
