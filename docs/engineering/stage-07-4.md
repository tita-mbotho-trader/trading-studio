# Stage 07.4 — concurrency and disaster-recovery technical validation

## Scope

This stage exercises the previously approved nine migrations and guarded review/ checkpoint RPCs. It adds acceptance and recovery tooling, not a production deployment or additional strategy behavior. No source migrations or user data are changed.

## Concurrency and interrupted saves

Real Supabase Auth sessions and HTTP requests, including eight separate clients logged in as the same synthetic user:

- Eight different intents at the same base revision: one commit, seven HTTP 409 conflicts, no orphan revisions. Explicit, new-intent rebase preserves both edits.
- Two simultaneous changes to the same existing lesson: one accepted revision, a conflict for the other; stale individual object revision also rejected.
- Eight identical intent submissions: one mutation and seven replays with identical committed IDs and sequence. Same intent with different content is rejected.
- Independent runs accept simultaneous commands and maintain distinct revision heads.
- Competing checkpoint tokens select one cursor; identical retries are idempotent; no review-head advancement.
- Simulated failure before sending a request writes nothing. A deliberately discarded response after a real successful server commit is recoverable by submitting the exact same intent; no duplicated commit.

The intended UI behavior is to retain unsaved drafts and their exact request identifiers when responses are unknown, and surface conflicts without silently overwriting changes. This stage establishes the API behavior only. Durable local draft storage and recovery controls remain application implementation work.

## Backup and restoration drill

Supabase database backups and Storage object bytes are distinct. See Supabase's [database backup guidance](https://supabase.com/docs/guides/platform/backups) and [CLI restore guidance](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).

A CI-only, explicitly disposable stack captures the complete logical contents of the 99 application tables, including original trades and candles, exclusion history, prepared weeks, mentor candidates, versioned chart geometry, lessons and checkpoints. The migration-owned reference rows are reconstructed from the same migration set and verified, rather than inserted twice. Two synthetic Auth tables (users and identities) preserve the owner identifiers and password hashes for the sign-in drill. Session tokens, service configuration, secrets, external identity providers and unrelated Supabase-managed tables are not part of this logical exercise.

The source is quiescent. The runner uses the database container's own pg_dump client and separately obtains each registered private object via the Storage API. A bounded manifest records the exact migration fingerprint, per-table row counts and canonical SHA-256 row-content fingerprints, database dump checksum, and object paths, MIME types, lengths and digests. All file bytes must agree with their registered artifact digest and size. Missing or unregistered physical objects block capture; intentionally missing artifacts with no object path retain their metadata. Changes to the source table or object inventory during capture block completion. This is a fixture-scale consistency check, not an online cross-service snapshot protocol.

The workflow stops the disposable source without preservation, recreates the stack from the same nine migrations, and checks the destination contains no application or Auth data and no bucket files (except the fixed migration reference rows). It does not overwrite existing data. Missing and altered bytes must be rejected before restoration starts.

The data-only dump contains circular non-deferrable foreign keys. In one transaction, the drill temporarily removes only application FKs, loads the logical dump and recreates every original FK with full validation. A deliberately invalid restored reference must make the entire attempted transaction roll back, leaving the fresh target empty and all FK definitions intact. No global trigger or replication-role bypass is used. A successful restore compares all 101 table fingerprints, FK definitions and forced RLS. It recreates private objects through the trusted Storage API, never by manually inserting storage.objects rows, and compares the exact restored bytes and inventory. Restored users must sign in again and exercise actual Auth/HTTP/Storage security, checkpoint recovery and an idempotent pre-backup commit retry.

## Safety and limitations

- Only GitHub Actions with an explicit disposable flag, the fixed local stack/container, exact loopback endpoints and a private runner-temporary directory may invoke this drill. It cannot accept a linked or hosted database. No backup files, passwords, or real trading information are uploaded or committed. Cleanup stops the lab stack and removes the temporary backup.
- SHA-256 detects accidental corruption, not malicious modification of an unsigned manifest. The backup directory is restricted but not an encrypted or signed portable production backup format. SQL dumps are trusted fixture output, not accepted from users.
- Database and object storage are not one distributed transaction. A failed restore after database insertion leaves only a disposable unserved target; a production restore requires maintenance mode, a consistent backup boundary, isolated staging verification and a controlled cutover. This prototype does not offer a live restore button.
- A bounded concurrent test is not a full load or soak test. No production recovery-point or recovery-time objective, scheduled off-site encrypted backups, key rotation, or real account restoration is certified. Hosted Supabase tier/configuration, broader Auth settings, large datasets, import/publish, UI draft persistence and production deployment remain open.
