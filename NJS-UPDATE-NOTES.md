# NJS bundle update notes

This bundle is a complete source-tree replacement, not a patch archive.

## Changes included

- Switched Cloudflare AI provider order to Gemini (`gemini-2.5-flash`) first.
- Added an optional OpenAI fallback when `OPENAI_API_KEY` is configured and Gemini is unavailable or fails.
- Sends the Gemini API key in the `x-goog-api-key` request header instead of the URL query string.
- Replaced the stale Netlify GitHub Actions workflow at `.github/workflows/validate-njs.yml` with the existing Cloudflare build/deploy workflow.
- Renamed the package/workspace from `react-example` to `njs` in `package.json` and `bun.lock`.
- Corrected the VS Code browser launch URL to port 3000, matching the local Express/Vite server.
- Added `.env.example` with variable names and blank values only.
- Updated the README and AI/Cloudflare setup documentation to describe the actual project and provider configuration.

## Verification performed

- Confirmed the source archive contained 102 files (about 980 KB) and extracted all of them.
- Confirmed JSON configuration files parse successfully.
- Confirmed the active Cloudflare workflow matches the root Cloudflare workflow template.
- Transpiled all 53 TypeScript/TSX files with zero syntax diagnostics.
- A full TypeScript check, dependency installation, unit-test run and Vite production build were not completed because the archive has no installed dependencies and package installation/network access was unavailable in this environment. Run the repository's GitHub Actions workflow to perform the dependency-backed checks and deployment.

## Important configuration

Keep Worker secrets (`SUPABASE_SECRET_KEY`, `PAYSTACK_SECRET_KEY`, `GEMINI_API_KEY`, optional `OPENAI_API_KEY`) in Cloudflare secrets, not in frontend variables or committed files. Keep Paystack in Test Mode as implemented.
