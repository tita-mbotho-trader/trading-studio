# Stage 07 — technical validation

The application is an engineering spike, not a production release. No personal trading data or hosted account is used.

## Locally exercised

- Real React/Refine/Ant Design shell and Lightweight Charts rendering; non-root hash routing.
- Drawing hit detection: a line at a box overlap takes priority; clicking the box interior selects the box.
- Completed-bar cutoffs, retrospective layer suppression, H4 view, mentor drawing visibility, independent-run and week isolation.
- Draft export/import; source records are not changed.
- Eight design migrations exercised with PostgreSQL 17 and 19 PGlite. Catalog checks cover 99 RLS tables, 93 views and 322 internal foreign keys. SQL tests check isolation, anonymous denial, immutable source, exact trade identity, cleaned counts, latest revision and completed-bar cutoffs.
- Supabase JS transport contract tested with a stubbed HTTP response.

## Open gates

- Stage 07.2 CI verified the actual local Supabase stack (Auth token, HTTP read contract, private Storage and isolation).
- Stage 07.3 adds bounded review-save and resume-checkpoint commands. See [scope and tests](stage-07-3.md). Stage 07.4 adds bounded concurrent HTTP save tests and a disposable recovery drill. See [scope and limitations](stage-07-4.md).
- Stage 07.5 implements a trusted-worker import and explicit transactional publication. See [scope and contract](stage-07-5.md).
- Stage 07.6 connects the bounded local UI to genuine Auth/API/Storage. See [connected workspace](stage-07-6.md).
- Hosted environment validation, real-data acceptance, operational backup automation and production disaster-recovery rehearsal.
- Production security review, accessibility and user approval of final UI. No GitHub Pages deployment until later approval.

PGlite stubs do not establish end-to-end Supabase security. A green integration job would prove only the tested local scenarios. It would not certify production readiness.
