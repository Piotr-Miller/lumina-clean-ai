<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: MAXIM as the Replicate Cloud AI path

- **Plan**: `context/changes/maxim-cloud-path/plan.md`
- **Scope**: Phase 3 (phases 1–9)
- **Session**: fresh
- **Base**: `3723c8a1043ad2b67aff28541200b3707ddcdcc9` (Phase 2 commit)
- **Head**: `c6ea164a9ef27fd19da8c9898858d76f83e48b15`
- **Worktree**: excluded
- **Checks ran at**: `c6ea164a9ef27fd19da8c9898858d76f83e48b15`
- **Manual acceptance**: 0 of 1 confirmed — pending: 3.5
- **Date**: 2026-12-22
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 0 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

None.

## Review Notes

- **Bookkeeping in diff**: `context/changes/maxim-cloud-path/plan.md`, `context/changes/maxim-cloud-path/change.md`, and `context/changes/maxim-cloud-path/reviews/impl-review-phase-2-3723c8a.md`. The Lead's local SHA write-back for rows 3.1–3.4 was excluded from the implementation boundary.
- The implementation-review filter selected 37 of 41 lessons. The shared input module has no imports and matches the pinned recipe in `scripts/spikes/maxim-denoise.py:42` and Phase 3. The factory registers the async `replicate-maxim` provider, records its version, and retains the pre-claim token and HTTPS checks. The existing callback and cancel wiring use the stored prediction and provider registry.
- **3.1** — `~/.deno/bin/deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0.
- **3.2** — `~/.deno/bin/deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0 with 128 passed and 14 steps, including the MAXIM registry, exact start body and recorded version, cancel, and pre-claim token cases.
- **3.3** — `npm run typecheck` exited 0.
- **3.4** — `npm run test:unit` exited 0 with 721 tests across 40 files.
- **3.5 — Reviewer confirmation**: Bread's create body and error mapping did not change. At the base, `providers.ts:210–251` uses `BREAD_VERSION`, the signed source URL, and `buildBreadInput` with the persisted gamma and strength, falling back through `undefined` for null values. At the head, `providers.ts:229–269` and `:289–295` supply the same values through the factory and preserve the HTTPS webhook and `["completed"]` filter. They also retain the retry call, bounded diagnostic and `ProviderStartError(classifyStartFailure(res.status))` path. The unchanged classifier maps 429 to `provider_rate_limited` and other HTTP errors to `start_failed` (`src/lib/services/replicate-webhook.ts:235`). The acceptance-state script reports 3.5 pending in the plan.
- **3.5 — Independent parity evidence**: A Deno probe imported Bread from both committed revisions and compared the raw JSON request strings, request URLs and methods, retry delays, warnings and returned or thrown outcomes with fake dependencies. All nine cases matched: explicit parameters, defaults, webhookless opt-in, non-HTTPS rejection, missing token, retry-exhausted 429, 502, transport timeout and missing prediction ID. The Deno suite also passed Bread's exact-body tests and the job-level real-provider cases for 429 and 502.
- **Mutation** — The HTTPS guard and callback registration map to risk #1 (a paid job stalls without a terminal callback). The configured Stryker/Vitest runner does not run the Deno provider suite. The targeted Deno tests and the parity probe exercised this path.
