# Trading Studio

Trading research and review workspace. Backtesting review is the first module; journaling is planned separately.

**Stage 10 Supabase-only deployment candidate — local verification; hosted gates pending.** All repository fixtures are synthetic. No production database, account, broker, or deployment is connected. Do not run the design migrations on a linked or production database.

## Run locally

Use Node.js 24.

```sh
npm ci
npm run dev
npm run build
npm run preview
```

Open the local Vite URL. The app uses hash routing and relative assets, so the build can run at a non-root path. The default route opens the authenticated application. The isolated engineering demo is available at `#/review` and uses synthetic data and volatile drafts. The connected workspace uses the gated local server, authenticated immutable import, review-commit and resume-checkpoint APIs. See the connected workspace notes before running it.

## Validation

```sh
npm run test:domain
npm run test:transport
node --experimental-strip-types --test tests/metrics.test.mjs
node --test tests/recovery-bundle.test.mjs tests/import-parser.test.mjs tests/gateway.test.mjs tests/edge-import.test.mjs
STUDIO_PORTABLE_PARSER=1 node --test tests/import-parser.test.mjs
npm run test:database
npm run test:database:pg19
npm run build
npm run test:browser
node tests/application.browser.mjs
```

The browser test uses a Linux Chromium binary. PostgreSQL 17 and 19 PGlite checks use minimal SQL-only Auth and Storage stubs. The separate CI Supabase job is designed to run a real, disposable local stack and exercise Auth, PostgREST and private Storage. See [Stage 07 engineering notes](docs/engineering/stage-07.md), [Stage 07.3 durable review API](docs/engineering/stage-07-3.md), and [Stage 07.4 concurrency and recovery drill](docs/engineering/stage-07-4.md), and [Stage 07.5 import contract](docs/engineering/stage-07-5.md).

## Architecture

- React, TypeScript, Vite, Refine, Ant Design, Lightweight Charts.
- Supabase PostgreSQL, Auth and private Storage (disposable integration under CI; hosted setup pending). Separate `studio` tables and `api` read contract; RLS enforced.
- GitHub Pages static hosting via automatic deployment after successful main-branch validation; Supabase Edge Functions provide the hosted import gateway. Render is not required.
- Never commit real trading records, original account exports, private research or credentials. Only synthetic fixtures belong here. No project license has been selected; dependencies retain their respective licenses.

[Stage 07.6 connected review workspace](docs/engineering/stage-07-6.md) — local disposable gateway and authenticated browser workflow.

[Stage 08 application implementation](docs/engineering/stage-08.md) — connected workspace and reporting surfaces.

[Stage 09 validation and release gates](docs/engineering/stage-09.md).

[Stage 10 — Supabase-only deployment](docs/engineering/stage-10.md).
