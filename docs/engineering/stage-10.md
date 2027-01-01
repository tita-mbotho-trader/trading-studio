# Stage 10 — Supabase-only hosted deployment

## Approved architecture
GitHub Pages serves the React frontend. Supabase Auth, PostgreSQL (including the
existing `api` schema, RLS and RPC contracts), private Storage and the
`studio-import` Edge Function form the entire backend. Render is not required.
The Node gateway remains a disposable local-development harness; the legacy
Python parser is a reference oracle only. No changes to UI, database migrations,
or historical evidence are part of this migration.

## Implemented candidate
- A portable, lossless JS parser invoked by a TypeScript/Deno Edge Function.
  The original Python parser remains available for test parity. Numeric lexemes
  are preserved and decimal comparisons use scaled integers; the restricted
  report tokenizer never renders or executes uploaded markup.
- A shared import worker for local and hosted paths validates user identity with
  Supabase Auth, derives the owner from the verified session, verifies private
  file hashes and sizes, then calls the existing service-only import RPCs.
- The hosted function permits only the configured exact HTTPS frontend origin,
  bounded JSON requests, known routes and explicit methods. Its public config
  returns the URL and publishable key only. The function disables the platform's
  legacy JWT gate because the public config route is anonymous and protected
  routes perform explicit Auth verification; never remove that verification.
- GitHub Pages automatically deploys after the successful Stage 07 validation
  workflow for a trusted push or manual validation on `main`. The build checks
  out the verified commit SHA and checks that it is still current before
  publishing. Only the public gateway URL is built into the frontend.

## Release gates (not yet met)
1. Choose an available free-tier Supabase organisation and create a dedicated
   project. Do not use or link the disposable local config to a hosted database.
   Use an isolated deployment directory with the same reviewed migrations and
   function files; confirm the project ref before writes.
2. Apply the twelve migrations; expose the `api` schema in the Data API and
   keep `studio` private. Verify grants/RLS, private Storage and Auth (disable
   public signup, provision the owner via admin; configure the Pages site URL).
   Confirm no service credentials are in Vite, GitHub or logs.
3. Set Edge secret `STUDIO_PUBLIC_ORIGIN=https://tita-mbotho-trader.github.io`
   (origin only, no path). The function uses injected Supabase public and secret
   keys (with legacy key fallback). Deploy `studio-import` with its import map
   and explicit JWT verification configuration. Do not print secrets.
4. Verify deployed function config, CORS, anonymous denial, authenticated owner
   access, cross-owner isolation, storage integrity and complete synthetic
   ingestion, including retry/abort. Test in the actual Deno Edge runtime.
   Validate realistic import resource usage before relying on the 10 MiB file
   contract; the free runtime has CPU, memory and wall-clock limits.
5. Enable GitHub Pages GitHub Actions source. Set repository variable
   `VITE_STUDIO_GATEWAY_URL` to the actual
   `https://PROJECT_REF.supabase.co/functions/v1/studio-import/` (trailing slash).
   Successful validation on main automatically triggers Pages deployment. For
   recovery, manually run Stage 07 validation on main; failed validation never
   publishes. Verify login and browser workflow from the real HTTPS origin.
6. Privately import the original EUR/USD evidence; preserve its immutable raw
   trades and apply approved exclusions as review decisions, not source edits.
   Check counts, reconciliation, drawings, chart coverage and backup/restore.

The Edge runtime, hosted data API, deployment workflow and production import
remain unverified until those gates pass. No third-party host is provisioned.
