# Cloud error message leak — Plan Brief

> Full plan: `context/changes/cloud-error-message-leak/plan.md`
> Research: `context/changes/cloud-error-message-leak/research.md`

## What & Why

When a Cloud AI job fails, the enhance page shows whatever text was caught upstream: Deno's `Signal timed out.`, a
Replicate 502 HTML page, or a storage path starting with the user's uuid. The same text sits in `jobs.error_message`,
which the job's owner can read through the API. Since the public Sunburst beta opened (2026-12-06), real users can hit
this through `start_failed`, the code most failures land on.

## Starting Point

`deriveDisplayError` maps six codes to copy and otherwise shows the row's raw text. Six write sites persist free text,
and the Edge core writes `err.message` for every error that is not the provider's own. All Edge writers send the error
to Sentry first, except Replicate's prediction failure, whose detail lives only in the row.

## Desired End State

The page always shows one of the `STRINGS.cloudErrors` copy strings, chosen by `error_code`; anything unknown shows
"Cloud processing failed. Please try again.". Every new row holds a fixed record sentence for its code — the types
make anything else impossible to write. Rows written before the change are rewritten the same way once the new Edge
Function is live and its old workers have drained. The detail of every failure the new code handles goes to Sentry,
scrubbed; legacy row-only detail (chiefly Bread's `replicate_failed` text) is erased — an accepted loss. Bread's RGBA
rejection has its own code, `input_has_alpha`, which drives the Convert-to-RGB button.

## Key Decisions Made

| Decision                  | Choice                                                                                                                                                            | Why (1 sentence)                                                                                                                  | Source                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `start_failed` copy       | The existing generic message, no "counted / didn't count" variant                                                                                                 | It covers failures before and after the claim; cap exhaustion already has its own message                                         | Research (owner)           |
| Scope                     | Fix both the page and the row                                                                                                                                     | The owner can read the row over the API, so a UI-only fix closes one channel of two                                               | Research (owner)           |
| RGBA                      | A dedicated code, `input_has_alpha`, classified server-side                                                                                                       | Once the row holds only app text, the button can no longer sniff Bread's error                                                    | Research (owner)           |
| Enforcement               | Typed code at the write: the commands carry `JobErrorCode`, the service derives the text                                                                          | No future writer can leak again; a code without copy fails typecheck                                                              | Plan (owner)               |
| Row text                  | Neutral English record sentence per code, not UI copy                                                                                                             | The page picks copy by code anyway, the row stays language-neutral, and Deno cannot import `STRINGS`                              | Plan (assumption)          |
| Shared module across Deno | `src/lib/services/job-failure.ts`, mapped as an exact key in `deno.json`                                                                                          | Same mechanism as `@/types`; one alias valid in tsc, Vitest and Deno                                                              | Plan                       |
| Legacy rows               | A re-runnable cleanup function rewrites them to the record sentence (`null` for unknown codes), applied in production after the Edge deploy and a 10-minute drain | The owner reads the whole row over the API, and job rows are never deleted                                                        | Plan review F1, F5 (owner) |
| E2E                       | No new E2E phase; a manual Sunburst-500 check through an OpenAI stub failure mode                                                                                 | The decision is a pure function; the stall spec shows its timeout copy before any row is read, so it does not cover row-to-screen | Plan review F3 (owner)     |

## Scope

**In scope:**

- `JobErrorCode` union; display map exhaustive over it; generic fallback; RGBA button by code
- Command types narrowed; service writes the record sentence; all six write sites switched
- Sentry capture for `replicate_failed`; `input_has_alpha` classification in `mapPredictionToOutcome`
- Tests moved from row text to the Sentry/log channels, with redaction proofs kept; stale comments rewritten
- The callback's failure handling extracted into a testable module that redacts the full detail before capping it
- A cleanup function and migration for legacy rows; an opt-in failure mode for the OpenAI stub

**Out of scope:**

- Timeouts, retry policy, cap counting; a cap-aware `start_failed` sentence
- Reclassifying existing rows (their text is rewritten, never their code); `/start`'s HTTP response body; Edge log
  lines; `context/archive/**`

## Architecture / Approach

`src/types.ts` declares the closed code list. The client maps code → `STRINGS` copy; the service maps code → record
sentence from `job-failure.ts` and is the only place `error_message` is set. Every diagnostic string travels by
`captureException` / `captureMessage`, whose `beforeSend` scrub already redacts URLs and tokens and bounds length.

## Phases at a Glance

| Phase                                    | What it delivers                                          | Key risk                                                                                            |
| ---------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1. The page picks its copy by error code | No raw text on screen; RGBA button keyed off the code     | Button inert until Phase 2 writes `input_has_alpha` — ship both in one PR                           |
| 2. The row holds app text only           | Closed-set row text, Sentry detail, server-side RGBA code | ~15 test call sites change; a diagnostic assertion dropped instead of moved loses a scrub proof     |
| 3. Legacy rows hold app text too         | Re-runnable cleanup of rows written before the change     | Run too early, a draining pre-fix Edge worker writes raw text after it; rollback means repeating it |

**Prerequisites:** none beyond the local toolchain (`~/.deno/bin/deno` for the Edge checks); the local Supabase stack
for `npm test` and the manual check. Production acceptance of Phase 3 needs the owner's `db push` after the deploy.
**Estimated effort:** ~2 sessions across 3 phases.

## Open Risks & Assumptions

- The record sentences are assumed acceptable as neutral English; if the owner wants them to equal the UI copy, only
  `job-failure.ts` changes.
- `deno.json` exact-specifier mapping is assumed to resolve under the pinned Supabase CLI's Deno at deploy as it does
  for `@/types`; `deno check` in CI catches a failure before deploy.

## Success Criteria (Summary)

- A failed Cloud job never shows internal or upstream text — only our copy, generic for anything unexpected.
- No job row holds anything but a fixed sentence for its code (or `null`): new rows by type, legacy rows by the
  cleanup, confirmed in production by a read-only count after the drain; new failures' detail is in Sentry.
- Bread's transparency rejection still offers Convert to RGB.
