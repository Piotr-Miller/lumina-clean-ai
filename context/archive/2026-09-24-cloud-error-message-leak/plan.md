# Cloud error message leak — Implementation Plan

## Overview

A failed Cloud AI job shows the user whatever text happened to be caught upstream — Deno's `Signal timed out.`, a
Replicate 502 HTML page, a storage path that starts with the user's uuid. This plan closes both channels the owner
named: the **page** picks its copy by `error_code` and falls back to the generic message, and the **row**
(`jobs.error_message`, readable by its owner over the Data API and Realtime) holds a fixed app sentence chosen by
the code, never upstream or internal text. Diagnostic detail goes to Sentry, which already scrubs it. Bread's RGBA
rejection gets its own code, `input_has_alpha`, so the Convert-to-RGB button no longer depends on raw text.

## Current State Analysis

Full evidence: `context/changes/cloud-error-message-leak/research.md` (main report + `## Follow-up Research`).

- **Display** — `deriveDisplayError` maps six codes, then sniffs the RGBA signature, then returns
  `errorMessage ?? GENERIC_FAILED_MESSAGE` (`src/components/hooks/cloud-job-decisions.ts:141-151`). `start_failed`,
  `replicate_failed`, `callback_failed` and `abandoned` show the row's raw text. Origin of the fallback: `code` — a
  deliberate choice recorded in the doc comment (`:128-140`) on a premise the research disproved.
- **Writes** — six sites: `markJobFailed` (Edge `/start` via `start-core.ts:99-105`, `/callback` at
  `index.ts:434` and `:500-504`), `markPendingJobFailedForOwner` (`timeout.handler.ts:85-93`,
  `cancel.handler.ts:130-135`), and the two reaper updates (`photo-job.service.ts:443-449`, `:544-550`). Both
  command types take a free `errorCode: string` and `errorMessage: string` (`src/types.ts:156-181`), so any caller
  can persist any text. `start-core.ts:247-257` persists `err.message` of every non-`ProviderStartError`.
- **Sentry** — every Edge write site captures before writing (`start-core.ts:129,149,251`, `index.ts:490`) **except
  `replicate_failed`** (`index.ts:433-435`), whose `payload.error` lives only in the row today. `Sentry.init` scrubs
  `message`, exception values and `extra` (`index.ts:72-80`, `sentry-scrub.ts:63-102`).
- **Deno boundary** — the Edge import map resolves only `@/types` (`supabase/functions/enhance/deno.json`). Shared
  `src/lib/services/*.ts` modules are import-free or type-only (`bread.ts`, `replicate-webhook.ts`). `STRINGS`
  cannot cross: `enhance-strings.ts` imports `@/lib/cloud-path-mode`.
- **RGBA** — the button reads `isRgbaAlphaError(errorMessage)` off the raw row (`useCloudJob.ts:434`); the server
  writes Bread's torch error verbatim as `replicate_failed` (`replicate-webhook.ts:183-186`, `index.ts:434`). Bread is
  disabled in production.
- **Cap counting** — a failure after the claim counts (`provider_called_at`); `change.md`'s "consumed no cap slot" for
  `0b8bf6c1` predates that and is stale (research Summary).

### Carried from predecessor

none — no Predecessor line

## Definitions

| Term                | Decided meaning                                                                                                                                                                                                               | Origin                                                                          | On degenerate data                                                                                                                                                     | Verified by                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| App text            | A fixed sentence chosen **only** by the job's error code, from a closed map in the repo: no interpolation, no upstream body, no HTTP status, no vendor `error.code`, no path, no id                                           | user (decision 2, 2026-12-11)                                                   | A Sunburst `Sunburst: … (HTTP 500, code server_error)` is diagnostic detail → Sentry; the row gets the `start_failed` record sentence                                  | Phase 2 tests 2a, 2b, 2c         |
| Diagnostic detail   | Anything else known about the failure: `err.message`, upstream bodies, statuses, vendor codes. Goes to Sentry (scrubbed by `scrubSentryEvent`) and the Edge log, never to the row                                             | user (decision 2)                                                               | A 502 HTML body: scrubbed, truncated to 300 chars by Sentry's scrub; `replicate_failed` detail, today row-only, gets its own capture                                   | Phase 2 tests 2b, 2d             |
| Known code          | A value of the shared `JobErrorCode` union (below). The page shows that code's copy                                                                                                                                           | user (decision 2) + product (existing copy)                                     | `timeout` → the timeout copy (E2E freeze), `canceled` → its copy, `input_has_alpha` → the RGBA copy                                                                    | Phase 1 test 1a; E2E stall spec  |
| Unknown code        | A `failed` row whose `error_code` is null or not in the union — legacy rows, a future writer. The page shows `GENERIC_FAILED_MESSAGE`, never the row text                                                                     | user (decision 2)                                                               | null code + `Signal timed out.` → generic; `"toString"` → generic; a legacy `replicate_failed` row holding the torch text → generic, no button                         | Phase 1 tests 1b, 1c             |
| `start_failed` copy | `STRINGS.cloudErrors.genericFailed` ("Cloud processing failed. Please try again."), before or after the claim, with no statement about the cap                                                                                | user (decision 1)                                                               | A post-claim failure that counted and a pre-claim one that did not read the same                                                                                       | Phase 1 test 1a                  |
| `input_has_alpha`   | The code for Bread's 3-channel rejection, classified server-side from the torch signature `Input size must have a shape of (*, 3` anywhere in Replicate's error text; drives the RGBA copy and the button                     | user (decision 3); name: plan                                                   | Full and 300-char-truncated torch text → `input_has_alpha`; any other prediction error (`CUDA OOM`) → `replicate_failed`                                               | Phase 2 test 2d; Phase 1 test 1c |
| Legacy row          | A row whose `error_message` is not app text: written before this change, or by the old Edge Function between the Worker and Edge deploys. Phase 3 rewrites it to its code's record sentence; an unknown or null code → `null` | user (F1 triage, 2026-12-12: clean legacy rows); `null` for unknown codes: plan | `start_failed` + `Signal timed out.` → the `start_failed` sentence; `"foo"` + raw text → `null`; a row already holding its sentence → untouched; a second run → 0 rows | Phase 3 tests 3a, 3b             |

## Desired End State

- The enhance page's failure text is always one of the copy strings in `STRINGS.cloudErrors`, chosen by
  `error_code`; nothing from `jobs.error_message` reaches it.
- `jobs.error_message` on every row written from now on is the fixed record sentence for its code. The type of
  `markJobFailed` / `markPendingJobFailedForOwner` makes any other value impossible to pass.
- Rows written before the change hold no raw text either: once the new Edge Function is live, a cleanup rewrites each
  legacy row to its code's record sentence, or to `null` when its code is unknown (Phase 3).
- Every failure handled by the new code has its detail in Sentry, including `replicate_failed`. Detail that only ever
  lived in a legacy row — chiefly Bread's `replicate_failed` text, never captured elsewhere — is erased by Phase 3: an
  accepted loss (F1 triage, 2026-12-12).
- Bread's RGBA rejection is `input_has_alpha`; the Convert-to-RGB button keys off it.
- Verify: unit + Deno suites green; the closed-set tests below pass; a local Sunburst job failed through the OpenAI
  stub shows the generic copy on screen and the record sentence in its row.

### Key Discoveries:

- The shared code list belongs in `src/types.ts` (project convention, and the one module both runtimes import):
  `JobErrorCode`. Making every map `Record<JobErrorCode, string>` turns "a code without copy" into a type error.
- `deno.json` import maps accept an exact specifier key, so `"@/lib/services/job-failure"` can be mapped to
  `../../../src/lib/services/job-failure.ts` the same way `@/types` is — one alias, valid in tsc, Vitest
  (`vite-tsconfig-paths`) and Deno.
- `start-core.test.ts`'s harness already records `exceptions` (`{ err, operation }`), `messages` and `warnings`
  (`:93-108`), so the moved assertions have somewhere to go.
- `PhotoJob.error_code` stays `string | null`: legacy rows hold values the union may not, and the display must
  treat them as unknown, not crash.

## What We're NOT Doing

- No change to when a job fails, timeouts (`AbortSignal.timeout`, 30 s / 120 s), retry policy, or cap counting.
- No second `start_failed` sentence about whether the failure counted (decision 1); `provider_called_at` is not added
  to the client select.
- No reclassification of existing rows: Phase 3 rewrites their text, never their code. Rows already holding the RGBA
  torch text as `replicate_failed` stay `replicate_failed` and lose the button — Bread is disabled, so no live user can
  reach one.
- `/start`'s HTTP response body keeps its diagnostic `message` (`start-core.ts:131,260`): its callers are pg_net and
  the E2E spec, not a browser.
- The Edge log (`console.warn`) keeps diagnostic lines; it is operator-only.
- No new E2E phase: the display decision is a pure function, unit-tested. The stall spec does **not** cover the
  row-to-screen path for failure copy — its timeout text comes from the hook's local `timedOut` flag
  (`cloud-job-decisions.ts:149`, set at `useCloudJob.ts:182`) before any row is read — so Phase 2's manual Sunburst-500
  check covers that path, set up as in Manual Testing Steps. No edit to `context/archive/**` (immutable); the stale claim in
  `gpt-image-26-sunburst-delivery/plan.md:378` is superseded by this change's record, not corrected in place.

## Implementation Approach

Three phases, all in one PR. Phase 1 introduces the shared code union and makes the page choose copy by code — that
alone closes the on-page leak. Phase 2 narrows the write boundary so the row can only hold app text, moves the
detail to Sentry (adding the missing `replicate_failed` capture) and classifies `input_has_alpha` server-side. Phase 3
rewrites the rows written before Phase 2 with a re-runnable database function, applied once the new Edge Function is
live. Each phase is test-first: the inverted assertions are written first and fail on the old behaviour.

## Critical Implementation Details

- **State sequencing (Sentry before the write).** On `replicate_failed`, capture the detail (and `console.warn` its
  scrubbed form) **before** `markJobFailed`, and flush — the row will no longer hold it, so a write that throws must
  not lose the only record. Same ordering the `/callback` catch already uses (`index.ts:486-491`).
- **The RGBA button between phases.** After Phase 1 the button keys off `input_has_alpha`, which the server only
  writes after Phase 2. Harmless (Bread disabled, one PR), but do not ship Phase 1 alone.

## Phase 1: The page picks its copy by error code

### Overview

One shared code union; the display map covers every code exhaustively; unknown codes show the generic copy; the
RGBA button reads the code. Closes the on-page leak.

### Changes Required:

#### 1. Shared code vocabulary

**File**: `src/types.ts`

**Intent**: Name the closed set of `error_code` values any current writer produces, plus the new RGBA code, as the one
list both runtimes and every map are typed against.

**Contract**: `export type JobErrorCode = "start_failed" | "provider_rate_limited" | "moderation_blocked" |
"provider_timeout" | "provider_billing_limit" | "replicate_failed" | "input_has_alpha" | "callback_failed" |
"timeout" | "canceled" | "abandoned";` — the command types are narrowed in Phase 2; `PhotoJob.error_code` stays
`string | null`.

#### 2. Display decision

**File**: `src/components/hooks/cloud-job-decisions.ts`

**Intent**: Map every known code to copy, fall back to `GENERIC_FAILED_MESSAGE` for anything else, and stop reading
the row's text. Rewrite the doc comments that call the raw fallback intentional (lesson: a comment justifying a defect
reads as evidence it is acceptable).

**Contract**:

- `ERROR_CODE_MESSAGES: Readonly<Record<JobErrorCode, string>>` — `start_failed`, `replicate_failed`,
  `callback_failed`, `abandoned` → `GENERIC_FAILED_MESSAGE`; `timeout` → `TIMEOUT_MESSAGE`; `canceled` →
  `STRINGS.cloudErrors.canceled`; `input_has_alpha` → `RGBA_ALPHA_MESSAGE`; the four existing codes unchanged.
  Lookup stays `Object.hasOwn`-guarded.
- `CloudDisplayErrorInput` loses `errorMessage`; on a row-level `failed`: known code → its copy, else generic.
- `isRgbaAlphaError` and `RGBA_ALPHA_SIGNATURE` leave this module (the signature moves server-side in Phase 2).
  New pure `isAlphaInputFailure(phase, errorCode): boolean` — `phase === "failed" && errorCode === "input_has_alpha"`.

#### 3. Hook wiring

**File**: `src/components/hooks/useCloudJob.ts`

**Intent**: Drop the now-unused `error_message` from the hook (state, select at `:232`, `JobUpdateRow`, `applyStatus`)
and derive `isRgbaError` from `isAlphaInputFailure`. Rewrite the comments at `:425-433` that describe the row message
as authoritative.

**Contract**: the hook's return shape is unchanged (`errorMessage` = display copy, `isRgbaError`), so
`EnhanceWorkspace.tsx` needs no change.

#### 4. Tests

**File**: `tests/cloud-job-decisions.test.ts`

**Intent**: Invert the three pins of the raw fallback (`:96-117`, `:160-171`, `:320-327`) and cover the definitions.

**Contract**: named cases —

- **1a** table-driven over every `JobErrorCode`: the expected copy per code, including `start_failed` → generic and
  `timeout` → `TIMEOUT_MESSAGE`;
- **1b** unknown codes → generic, never the row text: `null` with `Signal timed out.`, a code outside the union
  (`"foo"`), `"toString"`; the 502-HTML string as a legacy message under `start_failed` → generic;
- **1c** `isAlphaInputFailure`: `input_has_alpha` + failed → true; legacy `replicate_failed` → false; non-failed
  phase → false.

### Success Criteria:

#### Automated Verification:

- Type checking passes: `npm run typecheck` — at planning: exit 0
- Lint passes: `npm run lint` — at planning: exit 0
- Unit tests pass, including 1a–1c: `npm run test:unit` — at planning: exit 0, 664 passed — the inverted cases are written in this phase and must fail before the change (red first)
- Formatting is clean: `npm run format:check` — at planning: exit 0

#### Manual Verification:

- The doc comments in `cloud-job-decisions.ts` and `useCloudJob.ts` no longer describe the row's text as shown to the user — surface: src/components/hooks/cloud-job-decisions.ts, src/components/hooks/useCloudJob.ts

**Implementation Note**: Manual checks are acceptance. `/rune-implement` commits a phase once its automated verification passes, then asks the human about these; a pending manual check is reported, not a blocker for the next phase.

---

## Phase 2: The row holds app text only; detail goes to Sentry

### Overview

Narrow the write boundary so the record sentence is derived from the code inside the service, switch every writer,
add the missing `replicate_failed` capture, and classify `input_has_alpha` server-side.

### Changes Required:

#### 1. Record sentences

**Files**: `src/lib/services/job-failure.ts`, `supabase/functions/enhance/deno.json`

**Intent**: One closed map from code to a neutral, fixed English record sentence (not UI copy — the page picks copy by
code, and the row must stay language-neutral). Importable from the app and the Edge Function.

**Contract**: `export const JOB_FAILURE_RECORD: Readonly<Record<JobErrorCode, string>>`; the module's only import is
`import type { JobErrorCode } from "@/types"`. `deno.json` gains the exact key
`"@/lib/services/job-failure": "../../../src/lib/services/job-failure.ts"`. Each sentence is a constant literal — no
template, no vendor name, no status.

#### 2. Write boundary

**Files**: `src/types.ts`, `src/lib/services/photo-job.service.ts`

**Intent**: Make raw text impossible to persist: the commands carry a code, the service writes the record sentence.

**Contract**: `MarkJobFailedCommand` and `MarkPendingJobFailedCommand` — `errorCode: JobErrorCode`, `errorMessage`
removed. `markJobFailed` / `markPendingJobFailedForOwner` write `error_message: JOB_FAILURE_RECORD[cmd.errorCode]`;
both reaper updates write `JOB_FAILURE_RECORD.abandoned`.

#### 3. App-side writers

**Files**: `src/lib/services/timeout.handler.ts`, `src/lib/services/cancel.handler.ts`, `src/lib/enhance-strings.ts`

**Intent**: Pass the code only. Update the `canceled` / `timeout` string comments that call them the row's
authoritative `error_message`.

**Contract**: `errorCode: "timeout"` / `"canceled"`; no `errorMessage`.

#### 4. Replicate classification

**File**: `src/lib/services/replicate-webhook.ts`

**Intent**: Classify the RGBA rejection where the prediction outcome is mapped, and return the detail separately from
the code so the caller can route it to Sentry.

**Contract**: the failed variant of `PredictionOutcome` becomes
`{ kind: "failed"; errorCode: "replicate_failed" | "input_has_alpha"; detail: string }`; `detail` is the full
`errorText`, neither redacted nor clipped here, and the torch signature test runs on it. The success-without-output case
stays `replicate_failed`.
`StartFailureCode` stays a subset of `JobErrorCode`. The module stays import-free (header rule).

#### 5. Edge writers

**Files**: `supabase/functions/enhance/start-core.ts`, `supabase/functions/enhance/index.ts`,
`supabase/functions/enhance/callback-failure.ts` (new), `supabase/functions/enhance/providers.ts`,
`supabase/functions/enhance/openai-images.ts`

**Intent**: Every Edge failure write passes a code only. `/callback`'s prediction-failed branch logs and captures the
detail before writing. Update every comment that says a thrown message is written to `jobs.error_message` or reaches
the browser.

**Contract**:

- `start-core.ts` `writeFailure` / `failInBackground` take `{ jobId, errorCode, fromStatus }`; the 300-char slice
  goes; captures stay where they are.
- `ProviderStartError.errorCode: JobErrorCode`; `SunburstFailureCode` is checked to be a subset of `JobErrorCode` at
  compile time.
- `callback-failure.ts` (new; side-effect-free like `replicate-create.ts`, because `index.ts` is not importable):
  `handlePredictionFailed(deps, { jobId, outcome })` with injected sinks
  `deps = { warn, captureMessage, flush, markJobFailed }`. It computes `scrubRedactString(outcome.detail)` once — redact the full text, then cap at 300
  (`sentry-scrub.ts:36-41`); nothing clips `detail` before that — and passes it to `warn` and to `captureMessage`
  (level `warning`, tags `route: enhance.callback`, `extra: { jobId, detail }`), awaits `flush`, then calls
  `markJobFailed` with `{ jobId, errorCode: outcome.errorCode }` only.
- `index.ts` prediction-failed branch calls `handlePredictionFailed` with `console.warn`, Sentry and the real
  `markJobFailed`. `callback_failed` write: code only. Comment at `:100-104` (MAX_ERROR_DETAIL_CHARS "bounds how much
  Replicate error text we persist") rewritten.
- `openai-images.ts` header and `failureMessage` doc: the sentence is now Sentry/log detail, not row text.

#### 6. Tests

**Files**: `supabase/functions/enhance/start-core.test.ts`, `supabase/functions/enhance/callback-failure.test.ts`
(new), `tests/photo-job-helpers.test.ts`, `tests/replicate-webhook.test.ts`, `tests/jobs.rls.test.ts`,
`tests/cancel.handler.test.ts`

**Intent**: Move every assertion that reads diagnostic detail off the row to where the detail now goes, keep the
scrubbing proofs, and add the closed-set and leak cases.

**Contract**: named cases —

- **2a** `photo-job-helpers`: for every `JobErrorCode`, `markJobFailed` and `markPendingJobFailedForOwner` write exactly
  `JOB_FAILURE_RECORD[code]`; the reaper writes the `abandoned` sentence. Every record sentence is a non-empty
  constant with no `http`, `/`, digit-status or vendor name (guard against a future template).
- **2b** `start-core.test.ts`, the two observed leaks reproduced through the real `replicateProvider`: a fetch rejecting
  with a `DOMException("Signal timed out.", "TimeoutError")`, and a 502 whose body is an HTML page → the failed command
  is `{ errorCode: "start_failed", … }` with no message field, and the captured exception carries the detail.
- **2c** the 12 row-detail assertions (`:235-238`, `:332`, `:450`, `:465`, `:589`, `:639`, `:720`, `:758`, `:771`,
  `:811`, `:820`, `:838`) re-pointed at `calls.exceptions` / `calls.messages` / `calls.warnings`; the redaction
  (`SECRET-SIGNED-TOKEN`, `r8_…`) and "no `OPENAI-INTERNAL`" checks kept against those channels.
- **2d** `replicate-webhook.test.ts`: full and 300-char-truncated torch text → `input_has_alpha`; `CUDA OOM` →
  `replicate_failed` with that detail; a 400-char error text whose email address straddles char 300 → `detail` is the
  whole text, and the app scrubber's `redactString` (`src/lib/observability/sentry-scrub.ts`, parity-tested with the
  Edge copy) of it shows `[email]` and no fragment of the address — clipping first leaves one (`jane.do`).
- **2e** `callback-failure.test.ts`: that same cap-straddling Replicate error through `handlePredictionFailed` with
  recording sinks → `warn` and `captureMessage` receive the same redacted string (`[email]`, no fragment of the
  address, at most 300 chars plus the truncation marker); `captureMessage` and `flush` happen before `markJobFailed`,
  which receives `{ jobId, errorCode }` and nothing else.
- The timeout write needs no new test file: `tests/photo-job-helpers.test.ts:282` (`markPendingJobFailedForOwner`,
  `errorCode: "timeout"`) is covered by 2a, and `tests/jobs.rls.test.ts:2654` (an owner timing out their own job) also
  expects `error_message` = `JOB_FAILURE_RECORD.timeout`.
- `jobs.rls.test.ts:1344,1365,1403` drop `errorMessage`; `:2796` expects `JOB_FAILURE_RECORD.canceled`.

#### 7. Records

**File**: `context/changes/cloud-error-message-leak/change.md`

**Intent**: Correct the stale cap claim in Notes ("consumed no cap slot") with a dated line pointing at the research
Summary — the stale-pointer lesson, applied to this change's own record.

**Contract**: one appended note under `## Notes`; nothing above it rewritten.

#### 8. OpenAI stub failure mode

**File**: `tests/e2e/helpers/openai-stub.ts`

**Intent**: Let the manual check fail a Sunburst job at the provider on purpose, so the failure copy is exercised
through the row (Realtime / catch-up), not through the hook's local timeout flag.

**Contract**: `serveOpenAiStub(options?: { failWith?: { status: number; code: string } })`. With `failWith`, a
well-formed edits call is still recorded in `edits`, then answered with that status and
`{ error: { code, message: "stub forced failure" } }`. Without it, behaviour is unchanged (the Sunburst spec still
passes).

### Success Criteria:

#### Automated Verification:

- Type checking passes: `npm run typecheck` — not run: needs Phase 1 output
- Lint passes: `npm run lint` — not run: needs Phase 1 output
- Unit tests pass, including 2a and 2d: `npm run test:unit` — not run: needs Phase 1 output
- Edge type check passes: `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` — at planning: exit 0 (with `~/.deno/bin/deno`; `deno` is not on this host's PATH)
- Edge tests pass, including 2b and 2c: `deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/` — at planning: exit 0, 108 passed (same binary) — 2b is written first and must fail before the change; 2e runs in the same suite
- No stale claim survives: ``! grep -rnE "error_message.*(browser|receives)|authoritative \`?(error_message|message)|falls? (back|through) to the row|row's (authoritative )?\`?(error_message|message)" src supabase/functions`` — at planning: exit 1 — expected until Phase 2 (7 matches: `useCloudJob.ts:426`, `cloud-job-decisions.ts:28,130,137`, `enhance-strings.ts:260`, `openai-images.ts:12`, `providers.ts:267` — every one an edit site of Phase 1 or 2)
- Integration suite passes (RLS file included): `npm test` — not run: writes (needs the local Supabase stack and resets its data)
- Formatting is clean: `npm run format:check` — at planning: exit 0

#### Manual Verification:

- On the local stack, a Sunburst job whose OpenAI stub answers 500 (set up as in Manual Testing Steps, the stub's recorded call confirming the failure came from the provider) shows "Cloud processing failed. Please try again." under Try again / Start over without a reload, and its row's `error_message` is the `start_failed` record sentence — surface: supabase/functions/enhance/start-core.ts, src/lib/services/job-failure.ts, src/components/hooks/cloud-job-decisions.ts, tests/e2e/helpers/openai-stub.ts
- The Sentry event for that failure carries the provider's status and code — surface: supabase/functions/enhance/start-core.ts, supabase/functions/enhance/providers.ts

**Implementation Note**: Manual checks are acceptance. `/rune-implement` commits a phase once its automated verification passes, then asks the human about these; a pending manual check is reported, not a blocker for the next phase.

---

## Phase 3: Legacy rows hold app text too

### Overview

Rewrite the raw text of rows written before Phase 2 — and by the old Edge Function during the rollout — so decision 2
holds for every row an owner can read (`jobs_select_own` and the table-level `grant select`,
`20260528120000_create_jobs_table.sql:85-89`, `:117`), not only for new ones. Job rows are never deleted (the 7-day
reaper removes result images only), so without this the legacy text stays readable indefinitely. The rewrite also
erases legacy row-only diagnostics — chiefly Bread's `replicate_failed` text, never captured elsewhere — an accepted
loss.

### Changes Required:

#### 1. Cleanup function

**File**: `supabase/migrations/20261212120000_scrub_legacy_job_error_messages.sql`

**Intent**: One idempotent rewrite of every legacy `error_message`, which the owner can run again after the Edge
deploy.

**Contract**: `public.scrub_legacy_job_error_messages() returns integer` (rows rewritten) — plpgsql, `SECURITY INVOKER`,
`set search_path = ''`, `revoke all … from public, anon, authenticated`, `grant execute … to service_role` (the
`admit_cloud_job` pattern). On every row whose `error_message` is not null and differs from the target, it sets
`error_message` to the record sentence of the row's code when that code is a `JobErrorCode`, else `null`. The
sentences are the same literals as `JOB_FAILURE_RECORD`. No other column is written; the `jobs_set_updated_at`
trigger (`20260528120000_create_jobs_table.sql:58-64`) still advances `updated_at` on each rewritten row, as on any
update, and stays active — admission and result retention read `created_at`, so neither moves. The migration ends with
one `select public.scrub_legacy_job_error_messages();`.

#### 2. Tests

**File**: `tests/jobs.rls.test.ts`

**Intent**: Prove the rewrite through the channel the finding is about — the owner's own Data API session.

**Contract**: named cases —

- **3a** seed failed rows through the service role: one per `JobErrorCode` holding raw text (`Signal timed out.`, a 502
  HTML body, a Sunburst `(HTTP 500, code server_error)` line), one with code `"foo"`, one with a null code, and one
  already holding its sentence; call the function; read every row back through **its owner's session** →
  `JOB_FAILURE_RECORD[code]` for known codes, `null` otherwise; each rewritten row keeps its `status`, `error_code` and
  `completed_at`; a second call returns `0`.
- **3b** `anon` and an authenticated user cannot call the function (`rpc` error), as at `:1430`.

### Success Criteria:

#### Automated Verification:

- Integration suite passes, including 3a and 3b: `npm test` — not run: writes (needs the local Supabase stack and resets its data)
- Type checking passes: `npm run typecheck` — not run: needs Phase 2 output
- Lint passes: `npm run lint` — not run: needs Phase 2 output
- Formatting is clean: `npm run format:check` — not run: needs Phase 2 output

#### Manual Verification:

- After the deploy job has shipped both the new Worker and the new Edge Function, and at least 10 minutes after the Edge deploy finished (no pre-fix Edge worker can still write by then — see Migration Notes), the owner applies the migration to production (`npx supabase db push --linked`, or re-runs the function if the migration went out earlier), and a read-only count of rows whose `error_message` is neither null nor a record sentence returns 0 — surface: supabase/migrations/20261212120000_scrub_legacy_job_error_messages.sql

**Implementation Note**: Manual checks are acceptance. `/rune-implement` commits a phase once its automated verification passes, then asks the human about these; a pending manual check is reported, not a blocker for the next phase.

---

## Testing Strategy

### Unit Tests:

- Display by code over the whole union (1a), unknown and legacy codes (1b), the RGBA predicate (1c).
- Write boundary over the whole union and the reaper (2a); RGBA classification and detail bounds (2d).

### Integration Tests:

- Edge core with the real Replicate provider reproducing both observed leaks (2b); all provider-detail assertions
  moved to the Sentry/log channels with redaction intact (2c); the callback's failure sinks receive redacted, bounded
  detail before the code-only write (2e).
- `jobs.rls.test.ts` against the local stack: the canceled row carries the record sentence.
- `jobs.rls.test.ts`: the cleanup function over seeded legacy rows, read back through each owner's session (3a);
  callable by `service_role` only (3b).

### E2E Tests:

- No new phase. `tests/e2e/cloud-stall-surfaces-timeout.spec.ts:148` must stay green (the `timeout` code maps to the
  frozen text), and the Sunburst / north-star specs, which read only `status` / `error_code`, are unaffected.

### Manual Testing Steps:

1. Start the local stack (`run-local-stack` skill) and serve `enhance` with the Sunburst env of
   `context/foundation/test-plan.md` §6.3 (`CLOUD_PIPELINE_ENABLED=true`, a `DB_WEBHOOK_SECRET`, a fake
   `OPENAI_API_KEY`, `E2E_OPENAI_BASE_URL` pointing at the stub).
2. Start the stub with `serveOpenAiStub({ failWith: { status: 500, code: "server_error" } })` from a scratch script
   (not committed).
3. Sign in, choose Cloud with `sunburst` active, submit a photo, and note the `jobId` from the create-job response.
4. Stand in for the DB trigger as `tests/e2e/sunburst-generative-edit.spec.ts:266-269` does: `POST <functionUrl>/start`
   with `Authorization: Bearer <DB_WEBHOOK_SECRET>` and `{ jobId }`; expect 202.
5. Confirm the stub recorded exactly one edits call — the failure came from the provider, after the claim.
6. Without a reload, confirm the page shows "Cloud processing failed. Please try again." under Try again / Start over.
7. Read the job row: `error_code = start_failed`, `error_message` = `JOB_FAILURE_RECORD.start_failed`.
8. Confirm the Sentry event (or the local Edge log, with no DSN) carries the HTTP status and `server_error`.

## Performance Considerations

None: one map lookup per failure.

## Migration Notes

No table change (`error_code` is plain `text`, no CHECK — `20260528120000_create_jobs_table.sql:37`); Phase 3 adds one
function and runs it once. Deploy order: CI deploys the Worker before the Edge Function (`.github/workflows/ci.yml:583`,
then `:615`), so the old Edge Function can still write raw text until its deploy finishes; the page ignores that text
either way. Migrations reach production only by the owner's `npx supabase db push --linked`, so the owner applies
Phase 3's migration only after the deploy job has shipped the new Worker and Edge Function **and** the old Edge workers
have drained. A pre-fix invocation keeps running in `waitUntil` after its 202 (`start-core.ts:154`; the OpenAI call
alone may take 120 s, `openai-images.ts:56`) and can still write raw text, but no Edge worker outlives its wall-clock
limit (150 s on Free, 400 s on Pro and above — Supabase Edge Functions limits), so wait at least 10 minutes after the
Edge deploy finishes. If the migration went out earlier, run `select public.scrub_legacy_job_error_messages();` once
more after that wait — the function is idempotent. **Rollback:** redeploying a pre-fix Worker or Edge Function
reopens a raw-text writer; after redeploying the fixed revision, repeat the wait, the function call and the count.

## References

- Research: `context/changes/cloud-error-message-leak/research.md`
- Precedent for code → copy → generic: `src/lib/services/cloud-upload.client.ts:55-67`
- Superseded premise: `context/archive/2026-12-04-gpt-image-26-sunburst-delivery/plan.md:378`

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: The page picks its copy by error code

#### Automated

- [x] 1.1 Type checking passes — fb2183d
- [x] 1.2 Lint passes — fb2183d
- [x] 1.3 Unit tests pass, including 1a–1c — fb2183d
- [x] 1.4 Formatting is clean — fb2183d

#### Manual

- [x] 1.5 The doc comments no longer describe the row's text as shown to the user — accepted at e22203aa838b7c08fea1c2ea3376b227662867df

### Phase 2: The row holds app text only; detail goes to Sentry

#### Automated

- [x] 2.1 Type checking passes — 5d52e75
- [x] 2.2 Lint passes — 5d52e75
- [x] 2.3 Unit tests pass, including 2a and 2d — 5d52e75
- [x] 2.4 Edge type check passes — 5d52e75
- [x] 2.5 Edge tests pass, including 2b and 2c — 5d52e75
- [x] 2.6 No stale claim survives — 5d52e75
- [x] 2.7 Integration suite passes (RLS file included) — 5d52e75
- [x] 2.8 Formatting is clean — 5d52e75

#### Manual

- [x] 2.9 A local Sunburst 500 shows the generic copy and the record sentence in its row — accepted at e22203aa838b7c08fea1c2ea3376b227662867df
- [x] 2.10 The Sentry event carries the provider's status and code — accepted at e22203aa838b7c08fea1c2ea3376b227662867df

### Phase 3: Legacy rows hold app text too

#### Automated

- [x] 3.1 Integration suite passes, including 3a and 3b — 3ce065a
- [x] 3.2 Type checking passes — 3ce065a
- [x] 3.3 Lint passes — 3ce065a
- [x] 3.4 Formatting is clean — 3ce065a

#### Manual

- [x] 3.5 The production cleanup, applied after the Edge deploy, leaves no non-app text — accepted at e22203aa838b7c08fea1c2ea3376b227662867df
