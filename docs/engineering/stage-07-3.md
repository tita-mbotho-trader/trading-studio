# Stage 07.3 — durable review transaction prototype

## Implemented contract

The ninth migration adds two tightly scoped authenticated RPCs. The first eight migrations are unchanged. Existing schema is reused; new history rows are appended, not overwritten.

- `api.save_review_commit(run, week, expected_head, intent_token, reason, operations)`: one ready run and previously prepared week; 1–100 ordered operations, at most 256 KiB of normalized JSON. A server-derived SHA-256 over PostgreSQL JSONB text including contract version, week, expected revision, reason and typed operations is stored in the existing intent ledger. Order matters; retries must send the same full request. Digest is an internal consistency fingerprint, not a verified source-file digest or portable package digest.
- `api.save_checkpoint(run, expected_write_token, write_token, checkpoint)`: optimistic cursor save, independent of review commits. Confirmed revision, same-scope week/review, at-entry cutoff and supported chart timeframes are checked. No stage completion inferred. Exact latest-token replay returns the same result; after a newer checkpoint, an older retry conflicts rather than overwriting the cursor.
- Bigint revisions and exact prices travel as strings. The client preserves the intent token and full request on uncertain responses. A stale base, object revision or checkpoint token returns explicit HTTP 409 (PostgREST SQLSTATE PT409), not a retryable PostgreSQL serialization error; caller must fetch the latest revision and deliberately rebase, not silently overwrite.

The bounded review operations are: existing weekly summary; actual-trade assessment (entry week checked); missed opportunity; hypothetical mentor position; horizontal, trendline, rectangle or exact-version mentor reference; run lesson. New/edit roots and full geometry/child sets are transactionally appended. Mentor positions are unassessed and retrospective; they never create actual trades. Only existing verified selections are preserved; candidate selection, C-zone evidence and source associations need their own validated commands. Lesson and drawing retirement is non-destructive; retirement of linked parents is deliberately unsupported until descendant policy is verified. No historical availability claim is accepted via this RPC.

## Security boundaries

A dedicated NOLOGIN, NOINHERIT, NOBYPASSRLS role owns the two security-definer functions, uses fixed search_path=pg_catalog and schema-qualified relations, and receives only required owner-scoped SELECT/INSERT privileges, review-head UPDATE and checkpoint-column UPDATE. No role membership for browser users; PUBLIC/anon execute revoked. Client-supplied owner, arbitrary fields, SQL, source mutations, raw HTML, non-inert drawing styles, malformed exact values and cross-run references are rejected. Auth UID is the only owner/actor source. A private no-argument helper reads auth.uid() under the migration owner, avoiding an unsupported auth-schema grant on hosted Supabase; the writer can execute only that narrow helper, not read Auth tables. The migration resolves the administrative role to a quoted literal identifier when provisioning SET-only membership (no inherited writer privileges); this avoids a reported Supabase role-hook failure for direct CURRENT_USER grants.

## Evidence

Shared tests run in PGlite 17/19 and via real authenticated Supabase HTTP:
- Reject foreign/anonymous caller, stale head, unknown keys, empty command and malformed geometry.
- Late operation failure leaves counts/head unchanged; reusing the unsuccessful intent for a valid save succeeds.
- Save a week, assessment, missed setup, two mentor candidates, four drawings and a lesson in one commit; re-read all from a new authenticated client in full Supabase integration.
- Unchanged replay returns original IDs/sequence; changed payload with same token fails.
- Reject stale object revision, duplicate root, reparenting, invalid precision/geometry and future position references.
- Revisions and exact old anchors remain queryable, independent run has its own head, retirement preserves history.
- Cursor save re-read, stale/duplicate token and invalid cutoff/scope rejection; no review-head advancement.
- Direct mutation of source/review tables and checkpoint denied.

## Deliberately pending

The existing React prototype still uses its disposable local draft repository; live UI wiring and import preview/acceptance workflow belong to application implementation. The review-save command proves atomic annotation batches, not source-file import/finalization. Creating/publishing a run or preparing calendar weeks still requires future guarded commands. Package verification and source-file publication, races under parallel clients, database + Storage backup/restore and production deployment remain independent gates. No real account or data has been connected.
