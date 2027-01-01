# Stage 08 — application implementation

The application builds on Stage 07's verified database transactions. No new schema changes, public evidence, hosted project or deployment in this increment.

## Connected application
- Default route opens the authenticated overview. Existing synthetic chart harness remains at #/review; connected backtests at #/connected/backtests and review at #/connected/review.
- Responsive sidebar, independent-run library with status/search, authenticated overview and resume action. The selected run is shared across views. The original draft/import and review-save workflows continue to use tested transactional RPCs.
- Trade history shows original/cleaned read contracts rather than deleting evidence. Existing recorded exclusion reasons are displayed. Trade and lesson links open their review week; selected trade is shown in retrospective mode.
- Analytics uses exact 12-decimal integer arithmetic for matching-currency reported closed P/L. Unknown/foreign-currency amounts are counted separately. Simultaneous closes are grouped for cumulative P/L drawdown. This is not account equity, intratrade drawdown or reconstructed fees.
- Lessons with category/search, selected-run review progress, recorded news and research read views. No automatic trading or news filter.
- On explicit user action, settings exports a private JSON snapshot of current review/evidence records. This is not a complete backup, raw-file export or restore format.
- Primary/secondary manually classified horizontal levels are stored as ordinary versioned owner-analysis drawings with distinct labels and visibility controls. These are not the dedicated provenance-aware zone-set workflow and are retrospective only. Other original/native and mentor layers remain separate. Selected planned position labels show entry, SL, TP; actual dotted trace endpoints have visible markers.
- Server-side original evidence and review data remain independent across runs. Existing optimistic review and cursor saves are unchanged.

## Development verification
Build, exact metric unit cases, original synthetic chart browser suite and a new application smoke test with synthetic HTTP responses. Browser smoke validates navigation, authenticated read surfaces and 390px layout, not live Supabase security. The existing full CI pipeline is retained; comprehensive QA, real-data reconciliation and performance optimisation are Stage 09.

## Remaining implementation
Dedicated versioned C-zone authoring/provenance and historical availability, exclusion authoring (currently read-only), higher timeframes where source coverage supports them, news/research authoring, production backup/restore controls, hosted onboarding and worker configuration. The JForex/MT5 evidence adapters remain bounded by Stage 07.5. MT5 native export/replay is separate. Unsubmitted review forms and unresolved pending commands are not recoverable after a browser crash. Strict server-side blind-view response narrowing is still pending; current filtering hides retrospective details in the UI and only reads completed bars within the cutoff. No sensitive data or service role secrets should be committed to GitHub.
