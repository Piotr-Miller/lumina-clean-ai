<!-- PLAN-REVIEW-REPORT -->

# Plan Review: Cloud E2E specs restore only what they changed, and refuse a live dispatch

- **Plan**: `context/changes/cloud-e2e-teardown-guards/plan.md`
- **Mode**: Deep
- **Date**: 2026-12-23
- **Plan sha256**: 26fb42d73af0bfddd810800e91a61b5cc099e519032fa363d144bf0cc477e4bc
- **Verdict**: RETHINK
- **Findings**: 1 critical, 3 warnings, 0 observations

## Verdicts

| Dimension              | Verdict |
| ---------------------- | ------- |
| Requirement Definition | FAIL    |
| End-State Alignment    | WARNING |
| Lean Execution         | PASS    |
| Architectural Fitness  | PASS    |
| Blind Spots            | WARNING |
| Plan Completeness      | PASS    |

## Grounding

Checked 31 referenced paths and all 17 verification rows. The brief matches the three phases. The lesson filter selected 31 of 41 entries. Both distinct planning commands matched their recorded exit status. The unit suite passed 827 tests and type checking passed. This review used the landed implementation to verify the plan's contracts. Browser and Vault staged breaks were outside the read-only review.

## Findings

### F1 — The preflight can verify the wrong database

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Requirement Definition
- **Location**: Phase 2, “Verifiable stack”
- **Detail**: The preflight checks the hostname in Playwright’s `SUPABASE_URL`, then queries the database selected by `supabase db query --local`. A second stack on a different loopback port passes the hostname check. The create-job route reads the Worker’s runtime configuration separately. The staged break covers a secret in the CLI-selected database, leaving both mismatch cases uncovered. See `tests/e2e/helpers/dispatch-preflight.ts:38`, `src/pages/api/enhance/cloud/create-job.ts:20`, and `.github/workflows/ci.yml:338`.
- **Fix**: Bind the CLI check, Playwright clients, and spawned Worker to one CLI-reported local stack. Reject a mismatched runtime target before submission.
  - Strength: Keeps the check read-only.
  - Tradeoff: Requires a shared launch contract.
  - Confidence: HIGH — the test and Worker configuration paths are separate.
  - Blind spot: A live mismatch was not exercised.
- **Decision**: FIXED — the preflight now requires `supabase status -o env`'s API_URL, `SUPABASE_URL` and `.dev.vars`' SUPABASE_URL to share one origin, failing closed on a missing `.dev.vars`, value or status, with unit tests for each mismatch. Was: ACCEPTED — Lead decision 2026-12-23 (the owner asked the Lead to run this change; the owner may overturn): fix. Bind the preflight to one stack: before the Vault query, read the CLI-selected stack's API URL with `supabase status -o env` (parse `API_URL` only, never print the other values) and require its origin (host and port) to equal `SUPABASE_URL`'s; and require `.dev.vars`' `SUPABASE_URL` (the Worker's database, `ci.yml:363`) to have the same origin, failing closed when `.dev.vars` is missing or has none. Unit-test each mismatch. Applied in the review-fix commit.

### F2 — Snapshot differences can include edits made outside the spec

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Requirement Definition
- **Location**: Phase 3, “Changed path row”
- **Detail**: If the spec switches Bread to MAXIM while a second process changes Sunburst’s cap, teardown sees three differences and restores Sunburst’s cap too. Fetching the latest revision immediately before writing lets that overwrite succeed. The Playwright project chain serializes one invocation. A second invocation or an admin edit can still touch the stack. See `tests/e2e/helpers/cloud-paths.ts:98`, `tests/e2e/helpers/cloud-paths.ts:185`, and `playwright.config.ts:82`.
- **Fix A ⭐ Recommended**: Require exclusive use of the stack while a path-switching spec runs.
  - Strength: Preserves the snapshot-based restore.
  - Tradeoff: Depends on an enforceable exclusive runner or a dedicated stack.
  - Confidence: HIGH — isolation removes intervening writers.
  - Blind spot: The plan leaves exclusivity unspecified.
- **Fix B**: Track the spec’s writes, including the path it implicitly deactivated, and reject conflicting revisions.
  - Strength: Preserves unrelated edits on a shared stack.
  - Tradeoff: Requires recording activation side effects and reporting conflicts.
  - Confidence: HIGH — the restore loop and RPC already expose revision handling.
  - Blind spot: The implementation would need a way to identify revisions attributable to the spec.
- **Decision**: FIXED — exclusive use of the local stack is documented in `tests/e2e/RULES.md` and the `cloud-paths.ts` header, with no code change. Was: ACCEPTED — Lead decision 2026-12-23: Fix A. Document that a path-switching spec needs exclusive use of the local stack (the Playwright project chain already serializes one invocation; a second invocation or a hand edit in the local panel during the run is unsupported), in `tests/e2e/RULES.md` and the `cloud-paths.ts` header. No code change.

### F3 — A stalled cleanup step can prevent path restoration

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: End-State Alignment
- **Location**: Phase 3, teardown runner and staged break
- **Detail**: The runner awaits each step. A rejected promise lets it continue. A fixture close or storage operation that stays pending can consume the hook’s time before path restoration starts. See `tests/e2e/helpers/teardown.ts:18`, `tests/e2e/helpers/fixture-server.ts:69`, and Phase 3’s staged-break criterion.
- **Fix**: Give path restoration the first cleanup slot and bound the I/O in each step. Verify a stalled step alongside the existing throw case.
  - Strength: Protects shared policy early.
  - Tradeoff: Adds timeout handling.
  - Confidence: HIGH — the steps are awaited in sequence.
  - Blind spot: The appropriate timeout budget remains unverified.
- **Decision**: FIXED — the `cloud_paths` restore is now the first teardown step in both specs, and `runTeardown` bounds every step at 10 s, unit-tested with a never-settling step. Was: ACCEPTED — Lead decision 2026-12-23: fix. In both specs the `cloud_paths` restore becomes the FIRST teardown step, and `runTeardown` bounds every step with a timeout (reported as `<label>: timed out after <n> s`, and the runner moves on). Unit-test a never-settling step. Applied in the review-fix commit.

### F4 — The preflight can accept unreadable rows as an empty result

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Blind Spots
- **Location**: Phase 2, CLI output contract
- **Detail**: The parser checks the array shape and casts its contents. A response such as `[{}]` passes the parser. The preflight finds no matching name and treats the result as evidence that Vault is clear. See `tests/e2e/helpers/supabase-cli.ts:57` and `tests/e2e/helpers/dispatch-preflight.ts:55`.
- **Fix**: Validate every projected `name` before deciding that dispatch is inert. Add a malformed-row case alongside the empty-array case.
- **Decision**: FIXED — the preflight now fails closed on any returned row and on a row whose name is not a string, unit-tested with `[{}]` and a numeric name. Was: ACCEPTED — Lead decision 2026-12-23: fix. The preflight fails closed on any returned row whose `name` is not a string, and on any row at all (the SQL already filters to the two names). Unit-test `[{}]`. Applied in the review-fix commit.
