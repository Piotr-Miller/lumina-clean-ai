# Cloud E2E specs restore only what they changed, and refuse a live dispatch — Plan Brief

> Full plan: `context/changes/cloud-e2e-teardown-guards/plan.md`
> Follow-ups closed: `context/changes/maxim-cloud-path/follow-ups/review-fixes.md` #1–#3

## What & Why

The Phase 6 review of `maxim-cloud-path` found three test-side defects, and the owner accepted them as follow-ups on 2026-12-23:

- The cloud E2E specs assume automatic dispatch is inert, but nothing checks it. A local stack wired for a live smoke could therefore send a test job to a paid provider.
- The two specs that switch the active Cloud path rewrite every path row on teardown, and the restore is skipped when an earlier teardown step throws.
- The shared slider gives every thumb the same name.

## Starting Point

- **Dispatch check.** The DB trigger dispatches only when Vault holds both `edge_function_url` and `db_webhook_secret`. No spec checks this, and a service-role client cannot read Vault.
- **Path teardown.** `sunburst-generative-edit` and `maxim-denoise-path` each keep a copy of the path helpers. Their teardown runs three steps in sequence, and a throw in one skips the steps after it.
- **Slider.** `slider.tsx` passes one `aria-label` to every thumb. Its only caller renders one thumb.

## Desired End State

- **Dispatch check.** Every spec that submits a Cloud job runs a read-only preflight first. If the local Vault names either dispatch secret, or the stack cannot be verified, the spec fails before it submits, and the message says what was found and what to do.
- **Path teardown.** The path-switching specs tear down through one runner. Every step runs, every error is reported, and only the rows the spec changed are rewritten, the originally active row first.
- **Slider.** Each thumb of a multi-thumb slider has its own name.

## Key Decisions Made

| Decision                       | Choice                                                                                                       | Why (1 sentence)                                                                                                                          | Source                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Which specs get the preflight  | All six that submit a job: the follow-up's four, plus stall and orientation                                  | Stall and orientation submit through the same route, so they carry the same risk.                                                         | Plan (assumption; the owner may narrow it) |
| What counts as live dispatch   | Either secret **name** present, whatever its value                                                           | This is stricter than the trigger's both-non-empty test, so a stack where only one secret is set fails too. Secret values are never read. | Follow-up #2 wording                       |
| How Vault is read              | The pinned CLI, `supabase db query --local`, reading names only                                              | It has repository precedent (`jobs.rls.test.ts`) and adds no production RPC or exposed schema for a test concern.                         | Plan                                       |
| A remote or unverifiable stack | Fail closed, with no skip switch                                                                             | A hosted project is exactly where both secrets are set.                                                                                   | Follow-up #2 ("hard-fail … unless")        |
| Where the preflight runs       | `beforeAll` of each spec, not `auth.setup.ts`                                                                | A run with `--no-deps` would skip a setup-project check.                                                                                  | Plan                                       |
| What a "changed row" is        | Differs from the snapshot on the 7 policy fields; `revision` and `updated_by` excluded                       | An unchanged row then gets no write and keeps its revision.                                                                               | Follow-up #1                               |
| Restore order                  | Originally active row first, with activate; then the rest                                                    | The RPC cannot disable or deactivate the active path any other way.                                                                       | Plan (from the RPC)                        |
| Multi-thumb names              | "<name>, minimum" / "<name>, maximum"; "value N of M" for three or more; omit the prop when there is no name | Keeps the group's name, and keeps Radix's defaults when no name is given.                                                                 | Plan (assumption)                          |

## Scope

**In scope:**

- A pure slider-label function and its unit test.
- Two new E2E helpers, a CLI runner and the preflight, adopted in six specs.
- A teardown runner and path restore, adopted in two specs.
- Two rules in `tests/e2e/RULES.md`.

**Out of scope:**

- A migration or RPC exposing Vault.
- A preflight skip switch.
- Refactoring `jobs.rls.test.ts`.
- The job-cleanup error handling of the four specs that never touch paths.
- `fixture-server.ts`'s non-idempotent `close()`.
- `cloud_settings`.

## Architecture / Approach

The helpers sit under `tests/e2e/helpers/` and take their I/O as parameters: the CLI runner, the Supabase client and the URL. Unit tests under `tests/*.test.ts` therefore pin them without a database or a browser, as three existing helper tests already do. Each E2E phase proves its helper on the real local stack with a staged break:

- Phase 2: a placeholder Vault secret.
- Phase 3: a fixture close that throws.

## Phases at a Glance

| Phase                                     | What it delivers                                                                   | Key risk                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1. Slider thumb names (`/rune-implement`) | A distinct name per thumb; the one-thumb caller is unchanged                       | Breaking the "Brightness (gamma)" name a spec locates      |
| 2. Dispatch preflight (`/rune-e2e`)       | Six cloud specs fail before submitting on a live-dispatch stack                    | Parsing the CLI's two JSON shapes; a CLI unavailable in CI |
| 3. Path teardown (`/rune-e2e`)            | Every teardown step runs, every error is reported, only changed rows are rewritten | The revision race between consecutive restore writes       |

**Prerequisites:**

- The local Supabase stack, with `functions serve enhance` and the seam env (`context/foundation/test-plan.md` §6.3).
- The E2E runs are free, because the pipeline is stubbed.

**Estimated effort:** about 1 session per phase.

## Open Risks & Assumptions

- Widening the preflight to stall and orientation goes beyond the follow-up's list. The owner can narrow it.
- The CLI's JSON shape is detected per environment. The parser accepts both shapes, but a third shape would fail closed, which is a false alarm and not a silent pass.

## Success Criteria (Summary)

- A cloud spec cannot submit a job on a stack whose Vault could dispatch it.
- After any teardown failure, the local stack is back on its original active path, unchanged rows keep their revision, and every error is visible.
- A multi-thumb slider is fully named for assistive technology.
