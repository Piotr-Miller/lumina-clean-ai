<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud E2E specs restore only what they changed, and refuse a live dispatch

- **Plan**: `context/changes/cloud-e2e-teardown-guards/plan.md`
- **Scope**: full (phases 1–3)
- **Session**: fresh
- **Base**: `ac00ff0630c4832ba3c91030ac1f6f13c70cf00f` (explicit)
- **Head**: `335a9b32b35efb8e48b1fdc18c770129d8a4baa6`
- **Worktree**: excluded
- **Checks ran at**: `335a9b32b35efb8e48b1fdc18c770129d8a4baa6`
- **Manual acceptance**: 0 of 3 confirmed — pending: 1.5, 2.6, 3.6
- **Date**: 2026-12-24
- **Verdict**: REJECTED
- **Findings**: 1 critical, 1 warning, 0 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | FAIL    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | WARNING |

## Findings

### F1 — The preflight and Wrangler can resolve different database targets

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff worth pausing over
- **Dimension**: Safety & Quality
- **Location**: `tests/e2e/helpers/dispatch-preflight.ts:48`
- **Detail**: The preflight's parser returns the first matching assignment. The pinned Wrangler uses dotenv to load `.dev.vars`, which takes the last assignment. A read-only comparison with synthetic values confirmed the two parsers select different loopback ports from the same input. A duplicate value left after a local stack change can let the preflight query the CLI stack while create-job uses a different, potentially dispatch-enabled stack. This leaves plan-review F1 open for that configuration.
- **Fix**: Derive the Worker binding and the checked origin from one effective configuration using Wrangler’s parsing semantics, and cover duplicate assignments before the Vault query.
  - Strength: Checks the value the app uses to submit jobs.
  - Tradeoff: Requires sharing the launch configuration or verifying the effective binding.
  - Confidence: HIGH — parser divergence was reproduced without a stack.
  - Blind spot: The isolated check did not launch a Worker or submit a job.
- **Decision**: FIXED — the preflight now fails closed when `.dev.vars` (or `supabase status`) assigns the URL more than once, `export ` and colon forms included, and reads a single assignment with dotenv's quote and comment handling, unit-tested for a duplicate, quoted values and an `export ` prefix. Was: ACCEPTED — Lead decision 2026-12-24 (the owner asked the Lead to run this change; the owner may overturn): fix. Do not imitate dotenv: the preflight fails closed when `.dev.vars` assigns `SUPABASE_URL` more than once (in any form, `export ` prefix included), and reads a single assignment with dotenv's quote handling (single, double or no quotes, trailing comment on an unquoted value). Unit-test a duplicate assignment, quoted values and an `export ` prefix. Applied in the impl-review fix commit.

### F2 — A timed-out path restore can continue writing after teardown

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff worth pausing over
- **Dimension**: Safety & Quality
- **Location**: `tests/e2e/helpers/teardown.ts:24` and `tests/e2e/helpers/cloud-paths.ts:177`
- **Detail**: The timeout bounds the wait through `Promise.race`. It does not stop the multi-write restore. If its pending RPC later settles while the worker is still alive, the restore can initiate more writes after the runner moved on. A rejection after timeout is also absent from the aggregated result. The never-settling unit case verifies that later steps start, leaving late settlement uncovered. The restore-first ordering addresses the original stalled-close case in plan-review F3.
- **Fix**: Pass a deadline or cancellation signal into the restore and check it before every read and write. Cancel supported in-flight calls and test that a late response cannot trigger another write.
  - Strength: Prevents the abandoned restore from initiating further writes.
  - Tradeoff: Requires propagating the deadline through the store interface.
  - Confidence: HIGH — the race leaves the underlying promise running.
  - Blind spot: A database write already accepted by the server may still commit. Treat that outcome as unknown until read back.
- **Decision**: FIXED — `runTeardown` now aborts each step's `AbortSignal` at its timeout and logs a late rejection, and `restoreCloudPaths` checks the signal before every read and write and passes it to Supabase via `.abortSignal()`, unit-tested so a late-settling first write never triggers a second. Was: ACCEPTED — Lead decision 2026-12-24: fix. `runTeardown` gives each step an `AbortSignal` that fires at its timeout; `restoreCloudPaths` checks it before every read and every write and passes it to the Supabase calls that accept one (`.abortSignal()`), so a timed-out restore never starts another write. A step that rejects after its timeout is still reported (the runner records it as `<label>: timed out after <n> s`; a late rejection is logged, not lost). Unit-test that a late-settling first write does not trigger a second write. Applied in the impl-review fix commit.

## Verification

| Progress          | Evidence                                                                                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1–1.2, 2.1, 3.1 | `npm run test:unit` exited 0. 45 files and 839 tests passed, including all three focused suites.                                                                                                                                      |
| 1.3, 2.2, 3.2     | `npm run typecheck` exited 0.                                                                                                                                                                                                         |
| 1.4, 2.3, 3.3     | Local ESLint exited 0 on the slider, the three unit test files, and `tests/e2e`.                                                                                                                                                      |
| 2.4–2.5, 3.4–3.5  | Implementer ran the local suite and both staged breaks, per Lead. The review did not rerun them or write to the database. Phase 3’s staged close failure covers a rejection. It does not exercise a timed-out restore settling later. |

## Review Notes

- **Bookkeeping in diff**: `change.md`, `conduct/usage.md`, `plan-brief.md`, `plan.md`, and `reviews/plan-review.md` under the change directory.
- Excluded the pre-existing working-tree note in `change.md` from implementation evidence and preserved it in the status update.
- Phase 1 preserves the single-thumb name and omits the label prop when delegating to Radix. All six job-submitting specs adopt preflight. Both path-switching specs adopt the shared restore and cleanup runner.
- The review-fix commit documents exclusive stack use as the accepted operating constraint for plan-review F2. It also makes every nonempty Vault result block dispatch, closing the false-pass case in plan-review F4.
- The lesson filter selected 37 of 41 entries. Mutation testing did not apply because the change modifies the E2E harness around the mapped risks and leaves their underlying application behavior intact.

## Re-review 2 (2026-12-24)

- **Scope**: full — incremental verification of `335a9b3..1839bb7`
- **Session**: fresh
- **Base**: `335a9b32b35efb8e48b1fdc18c770129d8a4baa6` (previous round)
- **Head**: `1839bb7304b7a60ddb0f768a01fd61ce5b6881ed`
- **Worktree**: excluded
- **Checks ran at**: `1839bb7304b7a60ddb0f768a01fd61ce5b6881ed`
- **Manual acceptance**: 0 of 3 confirmed — pending: 1.5, 2.6, 3.6
- **Verdict**: REJECTED
- **Findings**: 1 critical, 0 warnings, 0 observations
- **Closes**: F2

### F3 — The preflight still misses a duplicate assignment Wrangler accepts

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff worth pausing over
- **Dimension**: Safety & Quality
- **Location**: `tests/e2e/helpers/dispatch-preflight.ts:57`
- **Detail**: F1 remains open. The new reader counts duplicates line by line. Wrangler's dotenv parser accepts whitespace, including a newline, between a key and its assignment separator. A read-only comparison with synthetic config confirmed the preflight saw one URL on port 54321 while dotenv selected a second URL on port 64321. The guard can still verify a different stack from the one configured for create-job.
- **Fix**: Use one source for the Worker binding and the checked origin, or verify the binding with Wrangler's parser. Include a duplicate assignment split across lines in the regression check.
  - Strength: Removes the parser disagreement demonstrated by both review rounds.
  - Tradeoff: Requires a shared launch value or a shared parser.
  - Confidence: HIGH — the two parsers returned different origins from identical synthetic input.
  - Blind spot: The isolated comparison did not launch a Worker or submit a job.
- **Decision**: FIXED — the preflight now counts every whole-word `SUPABASE_URL` in the raw `.dev.vars` text and refuses unless there is exactly one, on a single canonical `[export ]SUPABASE_URL=<url>` line, unit-tested with the split-line duplicate, a key and `=value` on separate lines, the token in a comment and in another key's value, and the canonical forms. Was: ACCEPTED — Lead decision 2026-12-24 (the owner may overturn): fix without a shared parser. Wrangler 4.113.0 bundles dotenv 16.3.1 while `node_modules` holds 17.4.2 (via Sentry), so importing dotenv would only move the divergence. Instead the preflight counts every whole-word occurrence of `SUPABASE_URL` in the raw `.dev.vars` text (any line, comment or value; dotenv keys are literal `[\w.-]+`, so every assignment of that key contains the token) and fails closed unless there is exactly one; that one occurrence must sit on a single canonical line, `[export ]SUPABASE_URL=<url>` with optional matching quotes and nothing but whitespace or a comment after it, or the preflight fails closed. Any mistake can only over-count, never under-count. Unit-test the reviewer's split-line duplicate, a key on one line and `=value` on the next, the token inside a comment and inside another key's value (both refused), and the canonical forms that pass. Also silence the late-rejection `no-console` lint warning the way the repo does elsewhere. Applied in the F3 fix commit.

- **Notes**: MAXIM and Sunburst both pass the timeout signal to path restoration. The late-settlement test confirms an aborted first write cannot trigger a second and the runner logs the late rejection. A write already accepted by Postgres can still commit. The unit suite passed 843 tests, type checking passed, and ESLint exited 0 with one `no-console` warning on the late-rejection log. E2E and database verification were outside the requested read-only pass. No other regression was found in the diff. Bookkeeping in diff includes `change.md` and this report. Mutation testing did not apply to the changed test helpers.

## Re-review 3 (2026-12-24)

- **Scope**: full — incremental verification of `1839bb7..cb80e34`
- **Session**: fresh
- **Base**: `1839bb7304b7a60ddb0f768a01fd61ce5b6881ed` (previous round)
- **Head**: `cb80e34b92cf9139e6cd24cd4162218ec5b328bc`
- **Worktree**: excluded
- **Checks ran at**: `cb80e34b92cf9139e6cd24cd4162218ec5b328bc`
- **Manual acceptance**: 0 of 3 confirmed — pending: 1.5, 2.6, 3.6
- **Verdict**: REJECTED
- **Findings**: 1 critical, 0 warnings, 0 observations
- **Closes**: none

### F4 — A canonical line can resolve to a different Worker origin

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff worth pausing over
- **Dimension**: Safety & Quality
- **Location**: `tests/e2e/helpers/dispatch-preflight.ts:95`
- **Detail**: The raw token count catches the split-line duplicate from F3. Dotenv 16.3.1 uses literal keys with boundaries covered by that count. The subsequent line check still accepts a double-quoted value containing literal backslash escapes. Wrangler's bundled parser decodes `\n` and `\r` into control characters, which the URL parser strips. The preflight retains the backslash, which the URL parser treats as a path separator. An in-memory comparison of the committed helper with Wrangler's bundled parser confirmed that one synthetic value resolves to `http://localhost` in the guard and `http://localhost.example.invalid` in the Worker. A second comparison confirmed that a canonical-looking line inside another variable's multiline quoted value is accepted by the guard even though dotenv sees no assignment to `SUPABASE_URL`. F3's stack-identity guarantee remains unresolved.
- **Fix**: Keep the fail-closed approach. Require the complete configuration to fit a grammar with no multiline values, and require the target value to be a plain HTTP(S) origin with no escapes, control characters, credentials, or extra URL components. Pin both mismatches against the bundled parser.
  - Strength: Checks assignment boundaries and origin agreement without a runtime dependency on a second dotenv version.
  - Tradeoff: Some otherwise valid Wrangler configurations will be refused.
  - Confidence: HIGH — both discrepancies were reproduced against the pinned parser.
  - Blind spot: The isolated comparison did not launch a Worker or submit a job.
- **Decision**: FIXED — `.dev.vars` must now be printable ASCII in blank, `#` comment or one-line `[export ]KEY=VALUE` lines (quoted values closed on their line with no backslash), with the F3 token count kept and the one SUPABASE_URL a bare `http(s)://<host>:<port>` origin, unit-tested with both reviewer cases, a non-ASCII character, a backtick value and a URL with a path. Was: ACCEPTED — owner decision 2026-12-24 ("Ostatnia runda, potem merge"): fix with a strict whole-file grammar, then one last re-review. (1) Every character of `.dev.vars` must be printable ASCII, tab, LF or CR, and line breaks are normalised as dotenv does (`\r\n?` → `\n`); anything else is refused. (2) Every line must be blank, a `#` comment, or `[export ]KEY=VALUE` with `KEY` in `[A-Za-z0-9_.-]+` and no whitespace before `=`; a VALUE whose first non-blank character is `'`, `"` or a backtick must close on the same line and contain no backslash. A line outside that grammar — the opening line of a multiline value included — refuses the file. (3) The one `SUPABASE_URL` value must be a bare origin, `http(s)://<host>:<port>` with an optional trailing `/`: no backslash, credentials, path, query or fragment. (4) The whole-word token count from F3 stays. Reasons never echo a value. Unit-test both reviewer cases (the `\n` escape in a double-quoted URL and the canonical line inside another key's multiline value), a non-ASCII character, a backtick value and a URL with a path. **Residual risk accepted by the owner:** after this round, a finding that needs a deliberately obfuscated `.dev.vars` is recorded as accepted residual risk and does not block the merge; the guard exists to catch a stale or duplicated local config, not an adversarial one.

- **Notes**: Bookkeeping in diff includes this report. All 862 unit tests passed, type checking passed, and ESLint exited 0 without warnings. No other regression was found in the diff. E2E and database verification were outside the read-only pass. Mutation testing did not apply to the changed test helpers.

## Re-review 4 (2026-12-24)

- **Scope**: full — incremental verification of `cb80e34..2d265d0`
- **Session**: fresh
- **Base**: `cb80e34b92cf9139e6cd24cd4162218ec5b328bc` (previous round)
- **Head**: `2d265d0548f21de890a74b718268d1357f1d80d0`
- **Worktree**: excluded
- **Checks ran at**: `2d265d0548f21de890a74b718268d1357f1d80d0`
- **Manual acceptance**: 0 of 3 confirmed — pending: 1.5, 2.6, 3.6
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 0 observations
- **Closes**: F4

None.

- **Notes**: Bookkeeping in diff includes this report. The whole-file grammar rejects both F4 reproductions and the earlier split-line duplicate. A synthetic comparison against Wrangler's bundled dotenv 16.3.1 found agreement on the URL value in all 104,544 accepted configurations tested. The comparison covered quote styles, export prefixes, comments, line endings, and adjacent assignments. No other regression or additional deliberately crafted divergence was found in this pass. The owner's F4 residual-risk decision stands. All 872 unit tests passed, type checking passed, and ESLint exited 0 without warnings. E2E and database verification were outside the read-only pass. Mutation testing did not apply to the changed test helper.
