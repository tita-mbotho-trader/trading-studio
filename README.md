# Trading Studio

Trading research and review workspace. Backtesting review is the first module; journaling is planned separately.

**Stage 07 engineering prototype only.** All application and database fixtures are synthetic. No production database, account, broker, or deployment is connected. Do not run the design migrations on a linked or production database.

## Run locally

Use Node.js 24.

```sh
npm ci
npm run dev
npm run build
npm run preview
```

Open the local Vite URL. The app uses hash routing and relative assets, so the build can run at a non-root path. Drafts are volatile and can be exported/imported; they are not yet backed by persistent storage.

## Validation

```sh
npm run test:domain
npm run test:transport
npm run test:database
npm run test:database:pg19
npm run build
npm run test:browser
```

The browser test uses a Linux Chromium binary. PostgreSQL 17 and 19 PGlite checks use minimal SQL-only Auth and Storage stubs. The separate CI Supabase job is designed to run a real, disposable local stack and exercise Auth, PostgREST and private Storage. See [Stage 07 engineering notes](docs/engineering/stage-07.md).

## Architecture

- React, TypeScript, Vite, Refine, Ant Design, Lightweight Charts.
- Supabase PostgreSQL, Auth and private Storage (integration pending). Separate `studio` tables and `api` read contract; RLS enforced.
- GitHub Pages planned for static production hosting. No deployment workflow yet.
- Never commit real trading records, original account exports, private research or credentials. Only synthetic fixtures belong here. No project license has been selected; dependencies retain their respective licenses.
