# Privacy Notice and 7-Day Result Retention Implementation Plan

## Overview

Before the public Sunburst beta opens, the site gets a privacy notice at `/privacy` with a link to it on every page. Result images are deleted 7 days after they are made, and the FAQ states each retention period truthfully. Today the site has no privacy page, no contact address and no account deletion, and it keeps result images forever. Owner decisions 2026-12-06: privacy page first; contact `privacy@luminacleanai.com`; results deleted after 7 days; accounts deleted on an emailed request; a small beta on Sunburst once this ships.

## Current State Analysis

- **No privacy or terms page, no footer, no contact address** in `src/`. `src/layouts/Layout.astro:62-81` renders `<Nav />` then `<slot />` and nothing after it. The only address on record is the sending address `no-reply@luminacleanai.com` (`context/foundation/production-config.md:76`).
- **Source photos:**
  - Every terminal transition deletes the source inline.
  - The hourly reaper deletes any `source.*` object older than 23 h: cron `reaper-hourly` (`supabase/migrations/20260614130000_reaper_schedule.sql`) → Edge `/reap` (`supabase/functions/enhance/index.ts:512-532`) → `sweepAbandonedSourcesGlobally` (`src/lib/services/photo-job.service.ts`, pass 2).
  - Pass 2 reads the paths through the `security definer` RPC `stale_source_object_paths` (`supabase/migrations/20260614120000_reaper_stale_source_paths.sql`), granted to `service_role` only.
  - `/reap` deliberately runs while the pipeline is paused (origin `code`, documented in `index.ts:517-518`).
- **Result images are never deleted.** They live at `{user_id}/{job_id}/result.{attemptId}.{ext}` (`supabase/functions/enhance/complete.ts:61`). `deleteJobResult` runs only when a duplicate completion loses a race.
- **`jobs` rows are kept forever.** They are removed only by the `on delete cascade` from `auth.users`, and that cascade does not reach Storage objects.
- **No account deletion** exists anywhere in the app.
- **FAQ copy** (`src/lib/enhance-strings.ts`):
  - Bread: "the source file is automatically deleted within 24 hours" (`:66`).
  - Sunburst override (`:323-333`): leaves that claim out "until OpenAI's data retention is checked".
- **Nothing shows old results:** there is no history view, and `src/pages/dashboard.astro` shows only the email. Deleting a result file breaks no page.
- **Data flows** (code facts gathered 2026-12-06):

  | Flow                      | What is sent or stored                                                                                              | Origin |
  | ------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
  | Supabase (prod eu-west-3) | auth, `jobs` and the `photos` bucket                                                                                | `code` |
  | Cloudflare                | Worker; its logs are kept (`wrangler.jsonc:18-20`)                                                                  | `code` |
  | OpenAI (Sunburst)         | the EXIF-free redrawn JPEG with fixed params; no user id                                                            | `code` |
  | Replicate (Bread)         | a signed URL plus `gamma`/`strength`; EXIF kept unless the orientation tag is 2-8                                   | `code` |
  | Resend (eu-west-1)        | auth e-mail through Supabase SMTP                                                                                   | `code` |
  | Sentry                    | browser, Worker and Edge; `sendDefaultPii: false`, with scrubbing; user and job UUIDs can remain; region unrecorded | `code` |
  | Cookies                   | `sb-*` (session) and `lc-last-activity` (30-min idle sign-out, 7 days); no analytics                                | `code` |

- **OpenAI API terms** (developers.openai.com/api/docs/guides/your-data, read 2026-12-06): API data is not used for training by default. `/v1/images/edits` has 30-day abuse-monitoring retention, and flagged images may be kept longer for review. Zero data retention is by approval only; this project has not requested it.

### Carried from predecessor

none — no Predecessor line

## Definitions

| Term                     | Decided meaning                                                                                                                                                                          | Origin                                                            | On degenerate data                                                                                                                                                         | Verified by           |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Result older than 7 days | A `photos` object whose name matches `%/result.%` and whose `storage.objects.created_at` is more than 167 h ago. The hourly tick puts the worst-case age at ≤ 7 days                     | user (7 days); plan (167 h, mirroring the 23 h + 1 h source rule) | Exactly 167 h: not yet stale (strict `<`, like the source RPC). A `source.*` object is never matched. A result whose `jobs` row is gone is still deleted (status-agnostic) | 1.2 integration cases |
| Controller               | The owner, named on `/privacy` with the name the owner supplies                                                                                                                          | user                                                              | —                                                                                                                                                                          | 2.8                   |
| Contact address          | `privacy@luminacleanai.com`, a mailbox or forwarding alias the owner creates                                                                                                             | user                                                              | —                                                                                                                                                                          | 3.6                   |
| Account deletion         | On an emailed request, within 30 days, the owner deletes the auth user, which cascades `jobs`, and the user's `photos/{user_id}/` prefix. Steps are documented in `production-config.md` | user                                                              | A user with no jobs deletes cleanly. Objects must be deleted explicitly because the cascade does not reach Storage                                                         | 2.9                   |
| Sentry region            | Stated on `/privacy` as the owner confirms it from the Sentry organization settings                                                                                                      | user                                                              | —                                                                                                                                                                          | 3.5                   |

## Desired End State

- `/privacy` is a prerendered page in the sitemap, linked from a footer on every page. It names the controller and the contact address and lists:
  - what is collected and for what purpose;
  - each processor and its region;
  - the retention of each kind of data: source ≤ 24 h, result ≤ 7 days, job records until account deletion, OpenAI up to 30 days, flagged images longer;
  - the cookies;
  - users' rights and how to exercise them.
- The hourly reaper also deletes result images older than 167 h, and `/reap` reports how many it deleted. Results that already exist in production are deleted on the first tick after the migration.
- The FAQ answers state the retention truthfully for both Cloud AI paths.
- `production-config.md` holds the manual account-deletion procedure.
- Every live pointer that restated "results kept" or the old 24 h-only wording is updated in the same phase.

### Key Discoveries:

- The reaper pattern to copy: RPC `stale_source_object_paths` plus pass 2 in `src/lib/services/photo-job.service.ts`. Each pass is isolated in its own try/catch, never throws, warns at the batch cap and captures through `captureWarning`.
- `tests/jobs.rls.test.ts:2385` already drives the reaper against real storage with `retentionMs` overrides. New result cases follow the same pattern.
- Guide pages show the static-page pattern: `export const prerender = true`, `<Layout title description canonical>` (`src/pages/guides/[slug].astro:10, 35-41`). The sitemap includes any prerendered page not under `auth`, `dashboard` or `admin` (`astro.config.mjs:32-35`).

## What We're NOT Doing

- Self-service account deletion (owner decision: an emailed request is enough for the beta).
- Deleting or anonymising `jobs` rows. They carry the counted-job history that admission and caps need.
- Terms of service or a cookie banner. Only strictly necessary cookies are set, so no consent banner is needed. Whether a ToS is needed is the owner's call, outside this change.
- Stripping EXIF on the Bread path. Bread is inactive; the notice states the Bread behaviour as it is.
- Applying for OpenAI zero data retention or signing the DPA. These are owner actions; the notice states the default terms.
- Lifting the pauses. That is the owner's act after Phase 3, outside this plan.
- Legal review. The owner checks the wording; the agent gives no legal advice.

## Implementation Approach

Phase 1 extends retention in the reaper, which already exists and runs while paused, rather than adding a new mechanism. Phase 2 writes the notice from the code facts above and changes the FAQ and every pointer together (lesson "Writing a fact into its canonical home…"). Phase 3 is the production rollout: migration, deploy, a verified reaper tick, and the owner's inputs and mailbox.

## Critical Implementation Details

- **Ordering:** the result-retention migration and the deploy must both be live before the notice promises 7 days. Both land in the same PR, the migration is pushed to production before the PR merges (as in the Sunburst rollout), and Phase 3 verifies a real tick.
- **Silent degradation:** a failed result pass must warn and call `captureWarning` with its consequence ("result images past 7 days were NOT deleted"), like pass 2 (lesson "A best-effort integration that degrades silently…").

## Phase 1: Delete result images after 7 days

### Overview

Add a `security definer` RPC that lists stale result objects, plus a third reaper pass that deletes them, with integration tests against real storage.

### Changes Required:

#### 1. RPC migration

**File**: `supabase/migrations/20261206120000_reaper_stale_result_paths.sql`

**Intent**: List `photos` objects named `%/result.%` and older than a given number of seconds, oldest first, bounded, for the reaper to delete.

**Contract**: `public.stale_result_object_paths(older_than_seconds integer, max_rows integer) returns table (name text)`, with `security definer`, `set search_path = ''` and `stable`. It mirrors `stale_source_object_paths`. It revokes from `public`, `anon` and `authenticated` and grants execute to `service_role` only.

#### 2. Reaper pass 3

**File**: `src/lib/services/photo-job.service.ts`

**Intent**: Add `RESULT_RETENTION_MS = 601_200_000` (167 h) and a third isolated pass in `sweepAbandonedSourcesGlobally`, which deletes the paths the new RPC returns. It warns at the cap, and a failure warns and captures with the consequence.

**Contract**:

- `opts` gains `resultRetentionMs?: number`.
- The return type becomes `{ flipped: number; deleted: number; resultsDeleted: number }`.
- Passes 1 and 2 behave exactly as before.

#### 3. `/reap` response

**File**: `supabase/functions/enhance/index.ts`

**Intent**: Report the result deletions so the Phase 3 check can read them.

**Contract**: `/reap` returns `{ swept, resultsDeleted }`, where `swept` keeps its current meaning. The comment at `:512-518` also names result retention.

#### 4. Tests

**File**: `tests/jobs.rls.test.ts`

**Intent**: Real-storage cases in the existing `sweepAbandonedSourcesGlobally` describe block:

- a result object is deleted with `resultRetentionMs: 0`;
- a fresh result is kept with a 1-year retention;
- a `source.*` object is never touched by the result pass;
- a result whose job row is gone is still deleted.

**Contract**: The existing source and flip cases pass unchanged. Their pass is now isolated by also passing `resultRetentionMs: ONE_YEAR_MS`.

### Success Criteria:

#### Automated Verification:

- Migration applies on the local stack: `npx supabase db reset` — not run: writes
- Reaper integration cases pass: `npx vitest run tests/jobs.rls.test.ts -t sweepAbandonedSourcesGlobally` — not run: needs Phase 1 output (and the local stack)
- Unit tests pass: `npm run test:unit` — at planning: exit 0 (targeted run of `tests/photo-job-helpers.test.ts` and `tests/landing-copy.test.ts`)
- Typecheck passes: `npm run typecheck` — at planning: exit 0
- Lint passes: `npm run lint` — at planning: exit 0
- Edge Function checks pass: `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/index.ts` — not run: needs Phase 1 output
- Deliberate break: with the RPC's `like` pattern changed to `'%/source.%'`, the "source never touched by the result pass" case fails; it passes after the revert — not run: needs Phase 1 output
- Scoped mutation run on Risk #5 code: `npx stryker run --mutate "src/lib/services/photo-job.service.ts"` — not run: needs Phase 1 output

#### Manual Verification:

- The owner reads the migration and agrees that results older than 167 h, including every existing production result, will be deleted on the first tick — surface: supabase/migrations/20261206120000_reaper_stale_result_paths.sql

**Implementation Note**: Manual checks are acceptance. `/rune-implement` commits a phase once its automated verification passes, then asks about these.

---

## Phase 2: Privacy notice, footer and retention copy

### Overview

Add the `/privacy` page and a site-wide footer link, state the retention truthfully in the FAQ, document manual account deletion and update every pointer to the old retention claims. **Prerequisite:** before this phase commits, the owner supplies the controller name exactly as it should appear, and the Sentry region from the organization settings.

### Changes Required:

#### 1. Privacy page

**File**: `src/pages/privacy.astro`

**Intent**: A plain-English notice. It covers:

- controller and contact;
- what is collected and why;
- processors and regions;
- retention by kind of data;
- OpenAI's 30-day abuse-monitoring retention and no-training default, and the different behaviour of the Bread path;
- cookies;
- rights (access, deletion, objection, complaint to a supervisory authority);
- account deletion by e-mail within 30 days;
- a "last updated" date.

It names no data flow the code does not have.

**Contract**: `export const prerender = true`; `<Layout title="Privacy — LuminaClean AI" description=… canonical="/privacy/">`, styled like the guide pages.

#### 2. Footer

**Files**: `src/components/Footer.astro`, `src/layouts/Layout.astro`

**Intent**: A small footer after `<slot />` on every page, with links to Privacy and to `mailto:privacy@luminacleanai.com`.

**Contract**: rendered once per page by `Layout.astro`.

#### 3. FAQ retention copy

**Files**: `src/lib/enhance-strings.ts`, `tests/landing-copy.test.ts`

**Intent**:

- The Bread answer adds that the result is deleted within 7 days.
- The Sunburst answer restores the source ≤ 24 h claim, adds the result ≤ 7 days and OpenAI's up-to-30-days retention, and links the notice.
- The "withheld until checked" comment is replaced.

**Contract**: The `faq` item `"Is my photo uploaded anywhere?"` on both paths. Tests pin the wording for both.

#### 4. Records and pointers

**Files**: `context/foundation/production-config.md`, `context/foundation/tech-stack.md`, `context/foundation/roadmap.md`, `context/foundation/test-plan.md`, `idea-notes.md`

**Intent**:

- Add a "Privacy requests and account deletion" procedure to `production-config.md`. It deletes the `photos/{user_id}/` objects, then the auth user, then checks that the `jobs` rows are gone.
- Update every pointer that states retention or "no privacy page".
- Grep the old wording first ("within 24 hours", "24h retention", "kept indefinitely", "no privacy") and update each hit or point it to `/privacy`.
- Never edit `context/archive/`.

**Contract**: The grep output is recorded in the phase summary.

### Success Criteria:

#### Automated Verification:

- Landing-copy tests pass with the new wording for both paths: `npx vitest run tests/landing-copy.test.ts` — at planning: exit 0 — the new assertions turn it red until Phase 2
- Unit tests pass: `npm run test:unit` — at planning: exit 0
- Typecheck and lint pass: `npm run typecheck && npm run lint` — at planning: exit 0
- Format check passes: `npm run format:check` — not run: needs Phase 2 output
- The build contains the page and the sitemap entry: `npm run build`, then grep `dist/` for `/privacy/` in the sitemap and for `privacy@luminacleanai.com` (by content, not exit code) — not run: writes

#### Manual Verification:

- The owner reads `/privacy` in the browser and confirms every statement matches what they know about the service — surface: src/pages/privacy.astro
- The footer appears on the landing, guide, enhance and auth pages and links to `/privacy` — surface: src/components/Footer.astro, src/layouts/Layout.astro
- The owner confirms the controller name on the page is exactly as supplied — surface: src/pages/privacy.astro
- The owner reads the account-deletion procedure and agrees to follow it within 30 days of a request — surface: context/foundation/production-config.md

**Implementation Note**: Manual checks are acceptance; see Phase 1.

---

## Phase 3: Production rollout

### Overview

Apply the migration, deploy, prove that a real reaper tick deletes old results, and confirm the owner's inputs and mailbox. After this the owner may lift the pauses (outside this plan). **Prerequisite (owner decision 2026-12-06):** OpenAI's and Cloudflare's DPAs already apply through their terms (OpenAI's is incorporated into its Services Agreement; Cloudflare's into its Self-Serve Subscription Agreement), so no signing blocks the beta; signing OpenAI's form is recommended (owner decision 2026-12-06, superseding the earlier signing prerequisite). Also (owner decision 2026-12-06, after an external review): the owner unticks `enabled` for the `bread` path in `/admin/cloud`, because `/privacy` says Bread is switched off.

### Changes Required:

#### 1. Rollout record

**File**: `context/foundation/production-config.md`

**Intent**: Record the date the migration was applied, the deploy SHA and the first tick's `resultsDeleted` (or the count of result objects before and after). Remove any stale "pending" wording.

**Contract**: a dated entry under the Supabase/retention section.

### Success Criteria:

#### Automated Verification:

- (paid) Migration applied to production: `npx supabase db push --linked` after `--dry-run` shows only `20261206120000` — artifact: `context/foundation/production-config.md` — not run: external
- (paid) Deploy succeeded on master after the merge: `gh run view <run> --json jobs` shows `deploy success` — artifact: `context/foundation/production-config.md` — not run: external
- (paid) Production has no result object older than 7 days after the next tick: `npx supabase db query --linked "select count(*) from storage.objects where bucket_id='photos' and name like '%/result.%' and created_at < now() - interval '7 days'" -o json` returns 0 — artifact: `context/foundation/production-config.md` — not run: external

#### Manual Verification:

- The owner opens https://luminacleanai.com/privacy and the footer link on the live site
- The owner confirms that the Sentry region on the page matches Sentry → Settings → Organization — surface: src/pages/privacy.astro
- An e-mail sent to `privacy@luminacleanai.com` reaches the owner

**Implementation Note**: After 3.6, the beta switches belong to the owner: untick "paused" in `/admin/cloud` and remove `CLOUD_DAILY_CAP`.

---

## Testing Strategy

### Unit Tests:

- FAQ wording on both paths (`tests/landing-copy.test.ts`).

### Integration Tests:

- The reaper's result pass against real local storage: deleted when stale, kept when fresh, sources untouched, orphaned results deleted. The source and flip passes are unchanged.

### E2E Tests:

- None. No browser-level risk: the page is static, and the footer is checked manually (2.7).

### Manual Testing Steps:

1. Read `/privacy` against the facts in "Current State Analysis".
2. Visit four page types and follow the footer link.
3. After the rollout, query production for result objects older than 7 days.

## Performance Considerations

Pass 3 is bounded by `SWEEP_MAX` (100) per tick. A backlog of existing production results drains over hourly ticks; the cap warning makes that visible.

## Migration Notes

New function only; no table changes. Rollback: `drop function public.stale_result_object_paths(integer, integer);`. Pass 3 then fails, warning and capturing, and the other passes keep running. Deleted results cannot be restored; that is the intended behaviour.

## References

- Reaper: `supabase/migrations/20260614120000_reaper_stale_source_paths.sql`, `src/lib/services/photo-job.service.ts`, `supabase/functions/enhance/index.ts:512`
- Page pattern: `src/pages/guides/[slug].astro`
- OpenAI data controls: https://developers.openai.com/api/docs/guides/your-data

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Delete result images after 7 days

#### Automated

- [x] 1.1 Migration applies on the local stack — 645b203
- [x] 1.2 Reaper integration cases pass — 645b203
- [x] 1.3 Unit tests pass — 645b203
- [x] 1.4 Typecheck passes — 645b203
- [x] 1.5 Lint passes — 645b203
- [x] 1.6 Edge Function checks pass — 645b203
- [x] 1.7 Deliberate break — 645b203
- [x] 1.8 Scoped mutation run on Risk #5 code — 645b203

#### Manual

- [x] 1.9 The owner reads the migration and agrees that results older than 167 h, including every existing production result, will be deleted on the first tick — accepted at 645b203cae121e9be60d97c23926d9704b2b8f8f

### Phase 2: Privacy notice, footer and retention copy

#### Automated

- [x] 2.1 Landing-copy tests pass with the new wording for both paths — a5b5a13
- [x] 2.2 Unit tests pass — a5b5a13
- [x] 2.3 Typecheck and lint pass — a5b5a13
- [x] 2.4 Format check passes — a5b5a13
- [x] 2.5 The build contains the page and the sitemap entry — a5b5a13

#### Manual

- [x] 2.6 The owner reads /privacy in the browser and confirms every statement matches what they know about the service — accepted at 30ad0c3aab4c44fe5949955de70e96ab56c22b5b
- [x] 2.7 The footer appears on the landing, guide, enhance and auth pages and links to /privacy — accepted at 30ad0c3aab4c44fe5949955de70e96ab56c22b5b
- [x] 2.8 The owner confirms the controller name on the page is exactly as supplied — accepted at 30ad0c3aab4c44fe5949955de70e96ab56c22b5b
- [x] 2.9 The owner reads the account-deletion procedure and agrees to follow it within 30 days of a request — accepted at 3247e79c67827e97eb18bc0dbed0d0d8b1fd7946

### Phase 3: Production rollout

#### Automated

- [x] 3.1 Migration applied to production — 9500002
- [x] 3.2 Deploy succeeded on master after the merge — 9500002
- [x] 3.3 Production has no result object older than 7 days after the next tick — 9500002

#### Manual

- [x] 3.4 The owner opens https://luminacleanai.com/privacy and the footer link on the live site — accepted at 3247e79c67827e97eb18bc0dbed0d0d8b1fd7946
- [x] 3.5 The owner confirms that the Sentry region on the page matches Sentry settings — accepted at 95000020b7c89a205bfd3deb7ab923e1b5d22b40
- [x] 3.6 An e-mail sent to privacy@luminacleanai.com reaches the owner — accepted at 3247e79c67827e97eb18bc0dbed0d0d8b1fd7946
