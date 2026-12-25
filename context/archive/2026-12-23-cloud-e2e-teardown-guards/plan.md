# Cloud E2E specs restore only what they changed, and refuse a live dispatch — Implementation Plan

## Overview

This plan closes the three review follow-ups that `maxim-cloud-path` queued in `context/changes/maxim-cloud-path/follow-ups/review-fixes.md`, as the owner decided on 2026-12-23:

- **Slider thumb names.** `src/components/ui/slider.tsx` gives every thumb of a multi-thumb slider the same name, or none.
- **Dispatch preflight.** The cloud E2E specs assume that automatic dispatch is inert, but nothing checks this before they submit a job.
- **Path teardown.** The two specs that switch the active Cloud path rewrite every `cloud_paths` row on teardown. Their teardown hook stops at the first failure, so an earlier step that throws skips the restore.

## Current State Analysis

- **Slider.** `src/components/ui/slider.tsx:47-54` renders one `SliderPrimitive.Thumb` per value and passes the same `aria-label={ariaLabel}` to every thumb.
  - Radix names two thumbs "Minimum" and "Maximum" on its own, and three or more "Value N of M".
  - An explicit label overrides those names, and so does an explicit `undefined`: the Phase 6 review saw "Range" twice with a label and two unnamed sliders without one (`maxim-cloud-path/reviews/impl-review-phase-6-f3eefba.md` F3).
  - The only caller, `src/components/enhance/ParameterPanel.tsx:133-147`, passes one value, so it renders one thumb. Its name ("Brightness (gamma)") is located by `tests/e2e/maxim-denoise-path.spec.ts:368`.
- **Dispatch.** Inserting a job fires the `public.handle_queued_job()` trigger (`supabase/migrations/20260608120000_jobs_webhook_vault.sql:26-50`). It reads two Vault secrets, `edge_function_url` and `db_webhook_secret`.
  - The trigger returns without dispatching when either secret is null or empty. With both set, it POSTs `/start`.
  - The hourly reaper (`20260614130000_reaper_schedule.sql:25-38`) reads the same pair.
  - Origin `code`: the specs depend on this, and nothing asserts it beforehand. The stall spec checks only afterwards that `provider_called_at` is null (`tests/e2e/cloud-stall-surfaces-timeout.spec.ts:167-175`).
  - `vault` is not an exposed PostgREST schema (`supabase/config.toml:13`), and no RPC reads it. A service-role client therefore cannot see the secret names.
  - The repository's only privileged read path is the pinned CLI, `supabase db query --local -o json`. See `privilegedQuery` in `tests/jobs.rls.test.ts:262-286`, which handles both of its JSON shapes.
  - `tests/env.ts` cannot be imported by an E2E helper: it has side effects at `:71-79`.
- **Six specs submit a Cloud job** through the create-job route:
  - north-star `:157`
  - chroma `:106`
  - sunburst `:254`
  - maxim `:283`
  - stall `:127`
  - orientation `:238`

  The follow-up named only the first four. Stall and orientation run in the `chromium` project, in parallel with the cloud chain (`playwright.config.ts:54-100`).

- **Path teardown.** `sunburst-generative-edit.spec.ts:137-164` and `maxim-denoise-path.spec.ts:177-204` each keep their own copy of `readPaths`/`updatePath` (`:92-126` and `:78-129`). Each `afterEach` runs three steps in order:
  1. Close the stub or fixture.
  2. Delete the job and storage objects. The `{ error }` results are ignored.
  3. Rewrite **every** row through `update_cloud_path`, originally active row first.

  This has three consequences:
  - A throw in step 1 or 2 skips step 3.
  - The first failed rewrite stops the remaining ones.
  - Rewriting an unchanged row still sets `updated_by = null` and advances `revision` (`20261203113101_cloud_policy_revisions.sql:72-91`).

  `update_cloud_path` cannot deactivate a path except by activating another one (`:34-96`).

- **Fixture close.** `tests/e2e/helpers/fixture-server.ts:69-75` documents `close()` as idempotent, but it rejects on a second call. `openai-stub.ts:164-173` guards its close with a flag.
- **Unit tests for E2E helpers** already exist in three places, all importing from `./e2e/helpers/…`:
  - `tests/replicate-stub.helpers.test.ts`
  - `tests/expect-response-format.test.ts`
  - `tests/worker-restart-retry.test.ts`

  Vitest includes `tests/**/*.test.ts` and has no jsdom (`vitest.config.ts:7-9`).

- **`tests/e2e/RULES.md`**:
  - `:13-16` says to clean up in `afterEach` and delete exactly what the test created.
  - `:61-63` says to reuse the helpers in `tests/e2e/helpers/`.
  - `:67-69` requires the service-role client to come from `helpers/env.ts`.
  - It has no rule about a preflight or about teardown errors.

### Carried from predecessor

| Item                                                                                                   | Source (path + finding)                                                                                        | Disposition                                     | Addressed in |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------ |
| Cleanup rewrites every path, can be skipped by an earlier teardown failure, ignores job/storage errors | `context/changes/maxim-cloud-path/reviews/impl-review-phase-6-f3eefba.md` round 0 F1 (ACCEPTED → follow-up #1) | carried forward                                 | Phase 3      |
| Cloud specs assume automatic dispatch is inert                                                         | same report, round 0 F2 (ACCEPTED → follow-up #2)                                                              | carried forward                                 | Phase 2      |
| Slider wrapper drops or duplicates thumb names                                                         | same report, round 0 F3 (ACCEPTED → follow-up #3)                                                              | carried forward                                 | Phase 1      |
| The three items above, as queued work                                                                  | `context/changes/maxim-cloud-path/follow-ups/review-fixes.md` #1–#3                                            | carried forward                                 | Phases 1–3   |
| Phase 2, 4 and 5 findings of `maxim-cloud-path`                                                        | `reviews/impl-review-phase-2-3723c8a.md`, `-phase-4-419d400.md`, `-phase-5-fc0a8b2.md`                         | resolved (all FIXED or closed by a later round) | —            |
| `maxim-cloud-path` carry-forward summary                                                               | `context/changes/maxim-cloud-path/plan.md` `### Carried from predecessor`                                      | resolved: "none — no Predecessor line"          | —            |

## Definitions

| Term                   | Decided meaning                                                                                                                                                                                                                                                                        | Origin                                                                                  | On degenerate data                                                                                                                                                                                     | Verified by |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| Live dispatch          | The local Vault holds a secret **named** `edge_function_url` or `db_webhook_secret`, whatever its value.                                                                                                                                                                               | user (follow-up #2, approved 2026-12-23; read as "has neither")                         | Only one name present, or a present name with an empty value: the trigger would be inert, but the preflight still fails and names the secret. No rows: the check passes. Secret values are never read. | 2.1, 2.5    |
| Verifiable stack       | `SUPABASE_URL` is a loopback host, so `db query --local` reads the same database the spec writes.                                                                                                                                                                                      | user (follow-up #2: "hard-fail … unless")                                               | A remote URL, even with `E2E_ALLOW_REMOTE_SUPABASE=1`: the preflight fails without querying. A CLI error or unparseable output also fails, never passes.                                               | 2.1         |
| Cloud spec             | A spec that submits a Cloud job through the create-job route: the six listed above.                                                                                                                                                                                                    | user (follow-up #2 named four; widened to every job-submitting spec, see Key Decisions) | A spec that never submits a job is not a cloud spec and is not changed.                                                                                                                                | 2.4         |
| Changed path row       | A `cloud_paths` row whose current values differ from the snapshot taken before the spec's first write, on any of `enabled`, `is_active`, `daily_cap`, `monthly_cap`, `daily_budget_usd`, `monthly_budget_usd`, `est_cost_usd`. `revision`, `updated_by` and `updated_at` do not count. | user (follow-up #1)                                                                     | No change: no write, and the revision is untouched. A row missing now, or a row added since the snapshot: a reported error, never a silent skip.                                                       | 3.1, 3.5    |
| Originally active path | The snapshot row with `is_active = true`. Its restore runs first and re-activates it, which deactivates whatever the spec activated.                                                                                                                                                   | user (follow-up #1)                                                                     | No row was active in the snapshot but one is now: the RPC cannot deactivate a path, so this is a reported error.                                                                                       | 3.1         |
| Teardown error         | Any throw, and any `{ error }` a Supabase call returns, in any teardown step.                                                                                                                                                                                                          | user (follow-up #1: "reports every teardown error")                                     | Several failures: every step still runs, and one error lists them all, each with its step label.                                                                                                       | 3.1, 3.5    |

## Desired End State

- **Multi-thumb slider.** Every thumb of a multi-thumb `Slider` has its own accessible name. A single-thumb slider keeps exactly the name its caller gives it.
- **Preflight.** Every cloud spec calls one read-only preflight in `beforeAll`. If the local Vault names either dispatch secret, or the stack cannot be verified, the spec fails before its first create-job request, with a message that names what was found and the consequence.
- **Teardown.** The two path-switching specs tear down through one shared runner. Every step runs, every error is reported, and only the `cloud_paths` rows the spec changed are rewritten, the originally active one first.
- **Rules.** `tests/e2e/RULES.md` states both rules, so a new cloud spec inherits them.

### Key Discoveries:

- `update_cloud_path` takes `p_expected_revision`, so each restore write must re-read its row's current revision (`sunburst-generative-edit.spec.ts:104-126` already does this).
- `supabase db query -o json` prints either a bare array or a `{ boundary, rows, warning }` wrapper, depending on whether it detects an agent (`tests/jobs.rls.test.ts:278-287`). The parser must accept both.
- The CLI entry point resolves as `createRequire(import.meta.url).resolve("supabase/dist/supabase.js")`, run with `process.execPath` and `cwd` at the repository root (`tests/env.ts:12-13`).
- `scripts/spikes/waituntil-probe.sql:40` already reads Vault names only: `select 1 from vault.secrets where name in (…)`.

## What We're NOT Doing

- No migration and no new RPC that exposes Vault to PostgREST. Production gets no new surface for a test concern.
- No skip switch for the preflight. A remote or unverifiable stack fails, and that is intended: a hosted project is exactly where both secrets are set.
- `tests/jobs.rls.test.ts`'s `privilegedQuery` is not refactored onto the new CLI helper.
- The job/storage cleanup of north-star, chroma, stall and orientation, which also ignores `{ error }`, is not changed: those specs do not touch `cloud_paths`, and follow-up #1 scopes the runner to sunburst and maxim.
- `fixture-server.ts`'s non-idempotent `close()` is not fixed. The runner reports its error instead.
- `ParameterPanel.tsx` is not changed, and no multi-thumb caller is added.
- `cloud_settings` is not snapshotted. No cloud spec writes it.

## Implementation Approach

1. **Phase 1** fixes the slider. It is a plain component change, pinned by a unit test of a small pure naming function, because there is no DOM test environment.
2. **Phases 2 and 3** are E2E phases, one risk each. Each adds a side-effect-free helper under `tests/e2e/helpers/` with its own unit test, adopts it in the specs, and is proven by a staged break on the local stack.

The helpers take their I/O as parameters (the CLI runner, the Supabase client), so the unit tests need neither a database nor a browser.

## Critical Implementation Details

- **State sequencing (Phase 3).** Restore the originally active row first, with `activate = true`. Restore every other changed row after it, with `activate = false`.
  - The active path cannot be disabled (`active_path_must_stay_enabled`), so the reverse order fails on the path the spec activated.
  - Each write reads its row's current revision immediately before calling the RPC: the first write advances the revisions of the rows it deactivates.
- **Timing (Phase 2).** The preflight runs in `test.beforeAll` and must finish before any `page.goto` that can submit. A `beforeAll` failure fails every test in the file, which is the "hard-fail before the first create-job" the follow-up asks for. Do not move the preflight into `auth.setup.ts`: a run with `--no-deps` would skip it.

## Phase 1: Each slider thumb has its own name

### Overview

A slider with one thumb keeps the caller's name. A slider with several thumbs gives each thumb a distinct name, and never passes an explicit `undefined` that would erase Radix's defaults.

### Changes Required:

#### 1. Slider thumb naming

**Files**:

- `src/components/ui/slider.tsx` — derive each thumb's `aria-label` from a pure function, and pass the prop only when the function returns a name.
- `src/lib/slider-thumb-label.ts` — new, exports that pure function.

**Intent**: Fix F3 without changing the one existing caller's accessible name.

**Contract**: `sliderThumbLabel(label: string | undefined, index: number, count: number): string | undefined`.

| Input                                   | Result                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `count === 1`                           | `label` unchanged                                                                               |
| `count > 1`, `label` set, `count === 2` | `` `${label}, minimum` `` (index 0) and `` `${label}, maximum` `` (index 1)                     |
| `count > 1`, `label` set, `count > 2`   | `` `${label}, value ${index + 1} of ${count}` ``                                                |
| `count > 1`, no `label`                 | `undefined`, and the prop is then omitted, so Radix keeps "Minimum"/"Maximum" or "Value N of M" |

#### 2. Unit test

**File**: `tests/slider-thumb-label.test.ts`

**Intent**: Pin every row of the contract table, including the omitted-prop case.

**Contract**: Imports only `@/lib/slider-thumb-label`. No React render.

### Success Criteria:

#### Automated Verification:

- Thumb-label unit test passes: `npx vitest run tests/slider-thumb-label.test.ts` — not run: needs Phase 1 output
- Unit suite passes: `npm run test:unit` — at planning: exit 0
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Lint passes on the touched files: `npx eslint src/components/ui/slider.tsx src/lib/slider-thumb-label.ts tests/slider-thumb-label.test.ts` — not run: needs Phase 1 output

#### Manual Verification:

- The owner reads the multi-thumb naming ("<name>, minimum" / "<name>, maximum") and agrees it reads well — surface: src/lib/slider-thumb-label.ts

**Implementation Note**: `/rune-implement` drives this phase.

---

## Phase 2: A cloud spec refuses to submit a job while automatic dispatch could be live

### Overview

E2E phase, driven by `/rune-e2e`. The risk is that a cloud spec run on a stack whose Vault is wired for dispatch would enqueue a real `/start`, which can reach a paid provider. Protect it with a read-only preflight that fails closed, adopted by every cloud spec.

### Changes Required:

#### 1. CLI query helper

**File**: `tests/e2e/helpers/supabase-cli.ts`

**Intent**: Give E2E helpers a side-effect-free way to run one SQL statement through the pinned CLI against the local stack.

**Contract**:

- `localQuery(sql, run?)` resolves to the rows. `run` defaults to `execFile(process.execPath, [cli, "db", "query", "--local", "-o", "json", sql], { cwd: repoRoot })`.
- It accepts both output shapes: a bare array, and the `{ rows }` wrapper.
- It throws, with the SQL and stderr, on a CLI failure or on output with no JSON.
- It must not import `tests/env.ts`.

#### 2. Dispatch preflight

**File**: `tests/e2e/helpers/dispatch-preflight.ts`

**Intent**: Prove, before a spec submits anything, that the local Vault names neither dispatch secret.

**Contract**: `assertDispatchInert(caller: string, deps?)` resolves when automatic dispatch is inert, and throws otherwise.

- **Order of checks:**
  1. It refuses a non-loopback `SUPABASE_URL` without querying, even when `E2E_ALLOW_REMOTE_SUPABASE=1`.
  2. It then runs `select name from vault.secrets where name in ('edge_function_url', 'db_webhook_secret')`. It reads names only, never `decrypted_secret`.
- **When a secret is found, the error message includes:**
  - the caller and each name found;
  - the consequence: a job this spec creates would be POSTed to the Edge Function and could reach a paid provider;
  - what to do: run the cloud specs on a stack whose Vault has neither secret.
- **When the check cannot run** (CLI failure or no JSON), it throws the helper's error. It never passes.

#### 3. Preflight unit test

**File**: `tests/dispatch-preflight.test.ts`

**Intent**: Pin the contract with an injected runner and URL, with no database.

**Contract** — the cases:

- No rows passes.
- Each name alone fails, and the message names it.
- Both names fail, and the message names both.
- The `{ rows }` wrapper shape is parsed.
- A runner error fails.
- Output with no JSON fails.
- A remote URL fails, and the runner is never called.

#### 4. Adoption in the six cloud specs

**Files**:

- `tests/e2e/north-star-cloud-result.spec.ts`, `tests/e2e/chroma-postpass-on.spec.ts`, `tests/e2e/sunburst-generative-edit.spec.ts`, `tests/e2e/maxim-denoise-path.spec.ts`, `tests/e2e/cloud-stall-surfaces-timeout.spec.ts`, `tests/e2e/cloud-upload-orientation.spec.ts` — each adds one `test.beforeAll(() => assertDispatchInert(SPEC))` (or the spec's own caller name) before any test can submit.
- `tests/e2e/RULES.md` — a new rule: a spec that submits a Cloud job calls `assertDispatchInert` in `beforeAll`.

**Intent**: Every job-submitting spec fails before its first create-job request on a live-dispatch stack.

**Contract**: Spec behaviour on an inert stack is unchanged.

### Success Criteria:

#### Automated Verification:

- Preflight unit test passes: `npx vitest run tests/dispatch-preflight.test.ts` — not run: needs Phase 2 output
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Lint passes on the helpers and specs: `npx eslint tests/e2e` — not run: needs Phase 2 output
- The E2E suite passes on the local stack with the served `enhance` function: `npm run test:e2e` — not run: writes (local stack)
- Staged break: with a placeholder `edge_function_url` secret added to the local Vault (no `db_webhook_secret`, so the trigger itself stays inert), `npx playwright test tests/e2e/cloud-stall-surfaces-timeout.spec.ts --project=chromium` fails in `beforeAll` with a message naming `edge_function_url`. The run logs no create-job request. The secret is then deleted, and the same command passes. — not run: writes (local Vault)

#### Manual Verification:

- The owner reads the preflight's failure message from the staged break and agrees it says what was found, what it would cost, and what to do — surface: tests/e2e/helpers/dispatch-preflight.ts

**Implementation Note**: `/rune-e2e` drives this phase: the reviewed change, a single-spec run, and the staged break above. `/rune-implement` hands it off.

---

## Phase 3: A path-switching spec restores only the rows it changed, even when an earlier teardown step fails

### Overview

E2E phase, driven by `/rune-e2e`. The risk is that a failed teardown leaves the shared local stack on the wrong active path, or rewrites rows it never changed, and that the error is hidden. Protect it with a shared teardown runner and a shared path-restore step, adopted by the sunburst and maxim specs.

### Changes Required:

#### 1. Cloud path helper

**File**: `tests/e2e/helpers/cloud-paths.ts`

**Intent**: Replace the two copied `readPaths`/`updatePath` implementations with one, and add the restore.

**Contract**:

- `readCloudPaths(caller)` returns the policy columns plus `revision`.
- `updateCloudPath(caller, id, values, activate)` re-reads the row's revision and calls `update_cloud_path` with `p_admin: null`. It throws unless the result is `"updated"`.
- `restoreCloudPaths(caller, snapshot)`:
  - compares the current rows with the snapshot on the seven policy fields (see Definitions);
  - writes only the changed rows, the originally active row first;
  - attempts every write even after one fails;
  - throws one error that lists every failure, a missing row, and the "nothing was active" case.
- The client comes from `helpers/env.ts` (`RULES.md:67-69`).

#### 2. Teardown runner

**File**: `tests/e2e/helpers/teardown.ts`

**Intent**: Run every teardown step whatever happens before it, and never swallow an error.

**Contract**: `runTeardown(caller, steps: Array<{ label: string; run: () => Promise<void> }>)` runs each step in order. If any step failed, it then throws one `Error` whose message lists `label: message` for each failure. A step that calls Supabase turns a returned `{ error }` into a throw.

#### 3. Unit tests

**File**: `tests/cloud-paths-restore.test.ts`

**Intent**: Pin the restore and the runner with an injected client.

**Contract** — the cases:

- Unchanged rows produce no writes.
- An active-path swap restores the originally active row first, then the other row.
- A failing first write still lets the second write run, and both failures are reported.
- No originally active row, while one row is active now, is reported.
- A row missing now is reported.
- `runTeardown` runs every step when the first one throws, and its message lists each failure.

#### 4. Adoption in the two path-switching specs

**Files**:

- `tests/e2e/sunburst-generative-edit.spec.ts`, `tests/e2e/maxim-denoise-path.spec.ts` — each `afterEach` becomes one `runTeardown` with three steps: close the stub or fixture, delete the job and storage objects (checking every `{ error }`), and `restoreCloudPaths(SPEC, originalPaths)`. The copied path helpers are removed.
- `tests/e2e/RULES.md` — a new rule: a spec that writes `cloud_paths` snapshots before its first write and restores through `restoreCloudPaths` inside `runTeardown`.

**Intent**: Close F1 for both specs.

**Contract**: The snapshot is still taken before the first write, as today (`sunburst-generative-edit.spec.ts:197-220`), so a failed activation is restored too.

### Success Criteria:

#### Automated Verification:

- Restore and runner unit test passes: `npx vitest run tests/cloud-paths-restore.test.ts` — not run: needs Phase 3 output
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Lint passes on the helpers and specs: `npx eslint tests/e2e` — not run: needs Phase 3 output
- The E2E suite passes on the local stack with the served `enhance` function: `npm run test:e2e` — not run: writes (local stack)
- Staged break: the maxim spec's fixture-close step is temporarily made to throw. The run then:
  - reports the close error in the teardown failure;
  - leaves the `cloud_paths` rows afterwards equal to the pre-run snapshot on all seven policy fields;
  - leaves Sunburst's `revision` unchanged, because the spec never changed it.

  The break is then reverted, and the spec passes. — not run: writes (local stack)

#### Manual Verification:

- The owner reads the teardown failure from the staged break and agrees it lists every error with its step — surface: tests/e2e/helpers/teardown.ts, tests/e2e/helpers/cloud-paths.ts

**Implementation Note**: `/rune-e2e` drives this phase: the reviewed change, a single-spec run, and the staged break above. `/rune-implement` hands it off.

---

## Testing Strategy

### Unit Tests:

- `sliderThumbLabel`: one thumb, two thumbs, three thumbs, and no label.
- `assertDispatchInert`: no rows, each name, both names, both output shapes, a runner error, no JSON, and a remote URL.
- `restoreCloudPaths` and `runTeardown`: unchanged rows, an active swap, a partial failure, nothing active, a missing row, and aggregated messages.

### Integration Tests:

- None new. `tests/jobs.rls.test.ts` keeps pinning `update_cloud_path`'s rules.

### E2E Tests:

- Phase 2: a staged Vault secret stops a cloud spec before it submits.
- Phase 3: a staged close failure is reported, and the paths still come back exactly.

### Manual Testing Steps:

1. Read the two staged-break messages: they name what was found and what to do.
2. After Phase 3's staged run, read `cloud_paths` on the local stack: Bread is active, and Sunburst's revision is unchanged.

## Performance Considerations

The preflight spawns the CLI once per spec file, about 1–2 s each across six files, and runs in parallel with other projects.

## Migration Notes

None. No schema change.

## References

- Follow-ups: `context/changes/maxim-cloud-path/follow-ups/review-fixes.md`
- Findings: `context/changes/maxim-cloud-path/reviews/impl-review-phase-6-f3eefba.md` F1–F3
- Trigger: `supabase/migrations/20260608120000_jobs_webhook_vault.sql:26-50`
- Path RPC: `supabase/migrations/20261203113101_cloud_policy_revisions.sql:34-96`
- CLI precedent: `tests/jobs.rls.test.ts:262-286`

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Each slider thumb has its own name

#### Automated

- [x] 1.1 Thumb-label unit test passes — dcb1a2e
- [x] 1.2 Unit suite passes — dcb1a2e
- [x] 1.3 Type checking passes — dcb1a2e
- [x] 1.4 Lint passes on the touched files — dcb1a2e

#### Manual

- [x] 1.5 The owner reads the multi-thumb naming and agrees it reads well — accepted at 099a582a364d19e8e6d62827e2a71e997e1566f2

### Phase 2: A cloud spec refuses to submit a job while automatic dispatch could be live

#### Automated

- [x] 2.1 Preflight unit test passes — fa996c1
- [x] 2.2 Type checking passes — fa996c1
- [x] 2.3 Lint passes on the helpers and specs — fa996c1
- [x] 2.4 The E2E suite passes on the local stack with the served enhance function — fa996c1
- [x] 2.5 Staged break: a placeholder edge_function_url secret stops the stall spec in beforeAll, then the secret is deleted and the spec passes — fa996c1

#### Manual

- [x] 2.6 The owner reads the preflight's failure message and agrees it says what was found, what it would cost, and what to do — accepted at 099a582a364d19e8e6d62827e2a71e997e1566f2

### Phase 3: A path-switching spec restores only the rows it changed, even when an earlier teardown step fails

#### Automated

- [x] 3.1 Restore and runner unit test passes — e65bdd4
- [x] 3.2 Type checking passes — e65bdd4
- [x] 3.3 Lint passes on the helpers and specs — e65bdd4
- [x] 3.4 The E2E suite passes on the local stack with the served enhance function — e65bdd4
- [x] 3.5 Staged break: a throwing fixture close is reported, the paths come back exactly, and Sunburst's revision is unchanged — e65bdd4

#### Manual

- [x] 3.6 The owner reads the teardown failure from the staged break and agrees it lists every error with its step — accepted at 099a582a364d19e8e6d62827e2a71e997e1566f2
