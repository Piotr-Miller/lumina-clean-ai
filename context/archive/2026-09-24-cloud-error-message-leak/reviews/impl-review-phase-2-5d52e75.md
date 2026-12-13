<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud error message leak

- **Plan**: `context/changes/cloud-error-message-leak/plan.md`
- **Scope**: Phase 2 (phases 1–3)
- **Session**: fresh
- **Base**: `fb2183d6ea1d0ca266ce0848619b6b264d06d04d` (Progress, Phase 1 commit)
- **Head**: `5d52e75f4753dfc653e10d2c83d43eda59b04763`
- **Worktree**: included(`context/changes/cloud-error-message-leak/plan.md`, Phase 2 Progress SHA annotations)
- **Checks ran at**: `5d52e75f4753dfc653e10d2c83d43eda59b04763` (integration and committed-tree formatting in a temporary checkout)
- **Manual acceptance**: 0 of 2 confirmed — pending: 2.9, 2.10
- **Date**: 2026-12-12
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 1 warning, 3 observations (F4 linked from F1 during triage)

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — Structured callback errors bypass sensitive-field redaction

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/callback-failure.ts:46`
- **Detail**: The mapper supports object-valued provider errors and serializes them at `src/lib/services/replicate-webhook.ts:175–182`. The new callback path passes that string through the URL, token-pattern, and email filters, then sends it to the Edge log and Sentry. The key-based filter in `supabase/functions/enhance/sentry-scrub.ts:44–52` can recognize fields such as `authorization`, `cookie`, and `token` on an object. Both sinks receive text at this point, so an opaque value under one of those keys can survive. The Sentry event scrub encounters the same serialized text in `extra.detail`. The jobs row still receives only the fixed sentence.
- **Fix**: Keep structured provider error data available to the callback, redact sensitive keys before serializing it for either sink, and retain classification on the full error and the final diagnostic length bound.
  - Strength: Reuses the existing sensitive-field filter and preserves the same diagnostic text across both sinks.
  - Tradeoff: Changes the mapper-to-callback payload and requires a structured-error regression case.
  - Confidence: HIGH — the mapper has a tested object branch and both sinks consume the string produced from it.
  - Blind spot: The tests establish the supported shape. They provide no sample of an actual provider callback containing an opaque credential.
- **Decision**: FIXED — Fix (review's: carry the structured error); `mapPredictionToOutcome` hands a structured error on as the object, classification still runs on its whole serialized text, and `handlePredictionFailed` runs `scrubRedactDeep` before serializing, then `scrubRedactString` bounds it; regression cases in `callback-failure.test.ts` and `tests/replicate-webhook.test.ts`, deliberate break (no key redaction) fails; siblings: `supabase/functions/enhance/providers.ts` `boundedErrorDetail` tracked in F4 (FIXED), `supabase/functions/enhance/openai-images.ts` `openAiDetail` n/a (reads only the code, type and message string fields, never serializes an object); reopened: none

### F2 — Callback tests miss two ways to lose diagnostic detail

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/callback-failure.test.ts:31`, `tests/replicate-webhook.test.ts:216`
- **Detail**: Test 2e records the call to `flush` and resolves it immediately, so its order assertion can pass while the write races delivery. In a scratch copy both Deno callback tests passed after changing the helper to call `flush` without awaiting it. Separately, a scoped Stryker mutant erased the missing-output diagnostic in `src/lib/services/replicate-webhook.ts:203`. The mapper test checks the failure code and leaves the detail unasserted. Operators would lose the explanation that the provider reported success with no output URL.
- **Fix**: Hold the mock flush unresolved and assert that the write waits, then pin the missing-output diagnostic in the existing mapper test.
- **Decision**: FIXED — Fix; the flush mock stays pending until released and the test asserts the write has not run (deliberate break `void deps.flush()` fails), and the succeeded-without-output mapper test pins the detail; siblings: `supabase/functions/enhance/start-core.ts` n/a (it flushes after its failure write by design, so a failed write's event is sent, and `start-core.test.ts:552` already pins that order with a recorded sequence); reopened: none

### F3 — The cancel test still describes UI copy as the stored message

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: `tests/cancel.handler.test.ts:242`
- **Detail**: Phase 2 lists this test among the assertion updates. The unchanged assertion calls `STRINGS.cloudErrors.canceled` the canonical row-level message and only checks that it contains the word “canceled”. The row now gets `JOB_FAILURE_RECORD.canceled`. The RLS suite checks the stored sentence and the display suite checks the page copy.
- **Fix**: Remove the obsolete cancel-copy assertion and its now-unused `STRINGS` import.
- **Decision**: FIXED — Fix; removed the obsolete describe block and the unused `STRINGS` import from `tests/cancel.handler.test.ts`; siblings: `tests/cloud-job-decisions.test.ts:155` n/a (it maps the `canceled` code to the page's copy, which is the display contract, not row text); reopened: none

### F4 — The `/start` Replicate error body skips sensitive-key redaction

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/providers.ts:145`
- **Detail**: Linked from F1 as a sibling. Pre-existing (commit `9ad20f9`), outside Phase 2's diff. `boundedErrorDetail` decodes Replicate's JSON error body and runs only `scrubRedactString`, so an opaque value under a sensitive key would reach Sentry and `/start`'s answer. The usual Replicate envelope carries no credentials.
- **Fix**: When the body parses as a JSON object or array, run `scrubRedactDeep` before re-serializing it, then the existing string scrub and bound.
- **Decision**: FIXED — Fix; `keyRedactedJson` in `providers.ts`, regression case in `start-core.test.ts` (deliberate break fails); the plain-text 422 case keeps its old path; siblings: none (same search as F1); reopened: none

## Review Notes

- **Bookkeeping in diff**: `change.md`, `plan.md`, `conduct/phase-1-summary.md`, `conduct/triage-impl-review-phase-1-fb2183d.md`, `conduct/usage.md`, and `reviews/impl-review-phase-1-fb2183d.md`, all under `context/changes/cloud-error-message-leak/`.
- **Excluded local path**: `context/changes/cloud-error-message-leak/conduct/phase-2-summary.md` is untracked. The working-directory format check named it as the sole failure. The check passed on the recorded commit.
- The lesson selector matched 37 of 41 entries for implementation review. The directly relevant rules cover owner-scoped mutations, watchdog and catch-up sequencing, Deno coverage, stale pointers, and tests that establish the actual behavior.
- All four production `error_message` assignments now resolve fixed record sentences. Timeout and cancel preserve the atomic owner filter, the reapers keep their status and age scopes, and callback dispatch remains behind signature and prediction-ID checks. Admission, provider-call markers, and source deletion after a guarded transition retain their existing behavior.
- The hook and display-test edits carry the approved Phase 1 F1 fix. Both delivery paths share the snapshot mapper. The retention spike edits migrate callers included in root TypeScript checking to the narrowed commands.
- **2.1** `npm run typecheck` exited 0 with no TypeScript diagnostics.
- **2.2** `npm run lint` exited 0 with 0 errors and 102 warnings, the same count as the Phase 1 review.
- **2.3** `npm run test:unit` exited 0. Vitest reported 717 tests in 40 files.
- **2.4** `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0 with no diagnostics using the installed `~/.deno/bin/deno`.
- **2.5** `deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0 with 112 tests and 14 steps passed.
- **2.6** The plan's stale-claim search passed. The underlying `grep -rnE` exited 1 with no matches and no diagnostic.
- **2.7** `npm test` exited 0 with 804 tests in 41 files, including 87 in `jobs.rls.test.ts`. The disposable Supabase stack used an isolated project ID and ports.
- **2.8** `npm run format:check` exited 0 in a clean checkout of `5d52e75`. Prettier reported “All matched files use Prettier code style!”.
- `acceptance-state.sh` exited 0 and returned `pending` for 2.9 (browser and stored sentence after a stubbed Sunburst 500) and 2.10 (provider status and code in the Sentry event).
- **Scoped mutation check**: Test-plan risk #1 maps to callback classification and the terminal timeout write (plan Phase 2 §§3–5). Risks #4 and #5 map to the owner guard and failure/abandonment cleanup in the narrowed write helpers (plan Phase 2 §2 and research “What decision 2 touches”). Stryker exited 0, with 40 killed, 3 surviving and 6 uncovered in the scoped lines of `photo-job.service.ts`, `replicate-webhook.ts`, and `timeout.handler.ts`. The missing-output survivor is in F2. The two optional-chain survivors and uncovered reaper count fallback concern null results on successful multi-row `select` calls, where the normal no-match result is an empty array. Four uncovered timeout mutations affect the terminal write or response and are covered by the real Supabase route cases, which the mutation runner excludes. The fifth changes a log label.
- **Triage (2026-12-12)**: F1–F4 fixed in the worktree on top of `5d52e75`; the verdict still speaks only for `5d52e75`. Post-fix checks: `deno test` 115 passed, `deno check` 0, `npm run test:unit` 717 passed, `npm run typecheck` 0, `npm run lint` 0 errors (102 warnings, unchanged), prettier clean on the touched files. `npm test` (integration) was not re-run. No Manual row was `[x]`, so nothing was reopened.

## Re-review 2 (2026-12-12)

- **Scope**: Phase 2 (phases 1–3)
- **Session**: fresh
- **Base**: `5d52e75f4753dfc653e10d2c83d43eda59b04763` (previous round)
- **Head**: `5d52e75f4753dfc653e10d2c83d43eda59b04763`
- **Worktree**: included(`src/lib/services/replicate-webhook.ts`, `supabase/functions/enhance/callback-failure.ts`, `supabase/functions/enhance/callback-failure.test.ts`, `supabase/functions/enhance/providers.ts`, `supabase/functions/enhance/start-core.test.ts`, `tests/cancel.handler.test.ts`, `tests/replicate-webhook.test.ts`, `context/changes/cloud-error-message-leak/{plan,change}.md`)
- **Checks ran at**: `5d52e75f4753dfc653e10d2c83d43eda59b04763` with the listed edits. Integration used a disposable copy with a unique Supabase project ID and ports.
- **Manual acceptance**: 0 of 2 confirmed — pending: 2.9, 2.10
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 1 warning, 1 observation
- **Closes**: F1, F2, F3, F4 for the cases they identified. F5 records a remaining gap in the same redaction rule.

### F5 — Structured error diagnostics retain API key values

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/sentry-scrub.ts:34`, `supabase/functions/enhance/callback-failure.ts:49`, `supabase/functions/enhance/providers.ts:164`
- **Detail**: The shared filter recognizes `apikey` and `x-api-key` but misses `api_key`. A synthetic structured error sent through the real callback helper retained the opaque `api_key` value in both the Edge log and the Sentry payload while redacting the `authorization` control. Both the callback and the Replicate create-error path use this filter before serializing the object. Once serialized, the string filter cannot recognize the opaque value by its key. The job row still receives fixed app copy. The fixture establishes the diagnostic behavior. Actual provider payloads were outside this check.
- **Fix**: Recognize the separated API key spelling in both mirrored scrubbers, then pin it in scrubber parity and Replicate diagnostic tests.
- **Decision**: FIXED — Fix; `apikey` → `api[-_]?key` in `SCRUB_SENSITIVE_KEY_RE` (`supabase/functions/enhance/sentry-scrub.ts`) and `SENSITIVE_KEY_RE` (`src/lib/observability/sentry-scrub.ts`); `api_key` pinned in the parity payload, the direct key test (plus `api-key`), the callback structured-error test and the `/start` JSON-error test; deliberate break (Deno copy back to `apikey`) fails 4 tests including parity; siblings: `src/lib/observability/sentry-scrub.ts` fixed (mirror), no other sensitive-key filter in `src/`, `supabase/`, `tests/` or `packages/code-reviewer/src`; reopened: none

### F6 — Callback tests miss the fallback for absent provider detail

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `tests/replicate-webhook.test.ts:255`, `src/lib/services/replicate-webhook.ts:215`
- **Detail**: Test-plan risk #1 covers reaching a terminal state through the callback. The Phase 2 mapper and callback helper determine how a failed or canceled prediction reaches that write. The canceled fixture omits `error` and asserts only `kind`. Stryker left four variants of the structured-value guard alive. Returning the absent field directly would hand `undefined` to diagnostic formatting, throw before the code-only write and send the callback down the `callback_failed` catch path. Returning raw null loses the fallback explanation. Returning a raw scalar bypasses the intended string conversion. The current mapper handles these cases.
- **Fix**: Assert the complete failed outcome for omitted and null errors, plus one scalar error, in the existing mapper suite.
- **Decision**: FIXED — Fix; the canceled case now asserts the full outcome with the `prediction failed` fallback, plus new cases for `error: null` (fallback) and `error: 42` (detail `"42"`) in `tests/replicate-webhook.test.ts`; deliberate break (`detail: payload.error ?? text`) fails the scalar case; siblings: none (the succeeded-without-output and structured cases already assert full outcomes); reopened: none

### Round 2 notes

- **Bookkeeping in diff**: `context/changes/cloud-error-message-leak/plan.md` and `change.md`.
- Excluded local paths were `conduct/usage.md`, `conduct/phase-2-summary.md`, `conduct/triage-impl-review-phase-2-5d52e75.md`, and the saved review, all under the change folder. The saved review supplied the prior boundary and decisions.
- The lesson selector matched 37 of 41 entries. The owner-scoped write, Deno coverage and stale-pointer rules apply. The plan still describes a string-only outcome and a single callback scrub. The earlier triage explicitly approved keeping structured detail until key redaction, so the changed contract is recorded here as an approved departure.
- F1 and F4 pass their opaque authorization and token field tests. F2 passes the held-flush test and the missing-output diagnostic assertion. F3 removed the obsolete cancel copy assertion. The existing display and RLS assertions still cover their respective strings.
- **2.1–2.3** TypeScript, lint and Vitest unit checks exited 0. ESLint reported 102 existing warnings. Vitest passed 717 tests in 40 files.
- **2.4–2.5** Deno type checking exited 0. Deno passed 115 tests and 14 steps.
- **2.6** The plan's stale-claim search passed. The underlying grep exited 1 without matches.
- **2.7** `npm test` exited 0 with 804 tests in 41 files, including all 87 RLS tests. The disposable Supabase stack was stopped after the run.
- **2.8** Prettier exited 0 and reported that all matched files use Prettier code style, both in the working directory and in a copy of the scoped tree.
- The acceptance script exited 0 and reported 2.9 and 2.10 pending.
- A fresh Stryker cache isolated the run to `src/lib/services/replicate-webhook.ts:196-220`. The command exited 0 with 24 mutants killed and 4 surviving. F6 covers all four survivors.
- **Triage (2026-12-12)**: F5 and F6 fixed in the worktree on top of `5d52e75`; the verdict still speaks only for `5d52e75`. Post-fix checks: `deno test` 115 passed, `deno check` 0, `npm run test:unit` 719 passed, `npm run typecheck` 0, `npm run lint` 0 errors (102 warnings, unchanged), prettier clean on the touched files. `npm test` (integration) and Stryker were not re-run. Manual rows 2.9 and 2.10 are still pending, so nothing was reopened.

## Re-review 3 (2026-12-12)

- **Scope**: Phase 2 (phases 1–3)
- **Session**: fresh
- **Base**: `5d52e75f4753dfc653e10d2c83d43eda59b04763` (previous round)
- **Head**: `5d52e75f4753dfc653e10d2c83d43eda59b04763`
- **Worktree**: included(`context/changes/cloud-error-message-leak/change.md`, `context/changes/cloud-error-message-leak/plan.md`, `src/lib/observability/sentry-scrub.ts`, `src/lib/services/replicate-webhook.ts`, `supabase/functions/enhance/callback-failure.test.ts`, `supabase/functions/enhance/callback-failure.ts`, `supabase/functions/enhance/providers.ts`, `supabase/functions/enhance/sentry-scrub.test.ts`, `supabase/functions/enhance/sentry-scrub.ts`, `supabase/functions/enhance/start-core.test.ts`, `tests/cancel.handler.test.ts`, `tests/replicate-webhook.test.ts`)
- **Checks ran at**: `5d52e75f4753dfc653e10d2c83d43eda59b04763` with the listed edits applied to a temporary checkout. Integration used a disposable Supabase project on separate ports.
- **Manual acceptance**: 0 of 2 confirmed — pending: 2.9, 2.10
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 0 observations
- **Closes**: F5, F6

None.

### Round 3 notes

- **Bookkeeping in diff**: `context/changes/cloud-error-message-leak/change.md` and `context/changes/cloud-error-message-leak/plan.md`.
- Excluded local paths under the change folder were `conduct/usage.md`, `conduct/phase-2-summary.md`, `conduct/triage-impl-review-phase-2-5d52e75.md`, and this report. The report supplied the prior boundary and decisions.
- The lesson selector matched 37 of 41 entries. The re-review checked the Deno/app scrubber parity, the terminal callback mapping, and the owner-scoped failure writes.
- F5 is verified by the mirrored key filter and tests of the callback log, the Sentry payload, and the Replicate create-error path. F6 is verified by whole-outcome assertions for absent, null, and scalar errors. The code-only job writes and the fixed row sentences remain in place.
- **2.1** `npm run typecheck` exited 0 with no diagnostics. The temporary checkout needed the generated Astro declarations for type checking and lint; both passed after those declarations were copied from the source checkout.
- **2.2** `npm run lint` exited 0 with 0 errors and the same 102 warnings as the prior round.
- **2.3** `npm run test:unit` exited 0 with 719 tests in 40 files.
- **2.4** `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0.
- **2.5** `deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0 with 115 tests and 14 steps passed.
- **2.6** The plan's stale-claim search passed. The underlying grep exited 1 with no matches or diagnostics.
- **2.7** `npm test` exited 0 with 806 tests in 41 files, including all 87 tests in `jobs.rls.test.ts`.
- **2.8** `npm run format:check` exited 0 and reported that all matched files use Prettier code style.
- The acceptance script exited 0 and reported 2.9 and 2.10 as pending. The recorded acceptance still calls for the local Sunburst 500 check and confirmation of the provider status and code in Sentry.
- **Scoped mutation check**: Test-plan risk #1 maps to the terminal callback classification and the failure write that follows it. Stryker on `src/lib/services/replicate-webhook.ts:196-222` exited 0 with all 29 mutants killed.
