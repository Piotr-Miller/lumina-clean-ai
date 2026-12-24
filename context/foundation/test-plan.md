# Test Plan

> Phased test rollout for this project. Strategy is frozen at the top
> (§1–§5); cookbook patterns at the bottom (§6) fill in as phases ship.
> Read before writing any new test.
>
> Refresh: re-run `/10x-test-plan --refresh` when stale (see §8).
>
> Last updated: 2026-09-13 (§4 Stack: reconciled with the repo 2026-09-11, PR #219, and re-verified with no changes by a cloud-sandbox run 2026-09-13; MSW note reworded; MCP `checked:` dates re-observed. §1–§3 and §5–§7 not reviewed in this pass). Prior: 2026-06-15 (§3 Phase 3 → complete: silent-stall + watchdog hardening was delivered across several changes — bookkeeping caught up; full rollout now complete)

## 1. Strategy

Tests follow three non-negotiable principles for this project:

1. **Cost × signal.** The cheapest test that gives a real signal for the
   risk wins. Do not promote to e2e because e2e "feels safer." Do not put a
   vision model on top of a deterministic visual diff that already catches
   the regression.
2. **User concerns are first-class evidence.** Risks anchored in "the team
   is worried about X, and the failure would surface somewhere in <area>"
   carry the same weight as PRD lines or hot-spot data.
3. **Risks are scenarios, not code locations.** This plan documents _what
   could fail_ and _why we believe it's likely_ — drawn from documents,
   interview, and codebase _signal_ (churn, structure, test base). It does
   NOT claim to know which line owns the failure. That knowledge is
   produced by `/10x-research` during each rollout phase. If the plan and
   research disagree about where the failure lives, research is the
   ground truth.

This is a **live, fully-shipped MVP** (luminacleanai.com; Cloud AI ON,
`CLOUD_DAILY_CAP=3` when written; Cloud paused at `0` since 2026-10-28, and since 2026-12-03 the caps
live in the database — §6.6). Every risk below is a _regression_ risk on working
behavior — the rollout locks in guardrails that already passed once, not
greenfield feature coverage. A real but single-directory test base exists
(`tests/`, 11 Vitest files hitting a live local Supabase) and is **now wired
into CI** (Phase 1 complete — the full suite runs on every push/PR via an
ephemeral local Supabase) — the regression floor is locked before any new
test is written.

Hot-spot scope used for likelihood weighting: `src/`, `supabase/`.

## 2. Risk Map

The top failure scenarios this project must protect against, ordered by
risk = impact × likelihood. Risks are failure scenarios in user / business
terms, not test names. The Source column cites the _evidence that surfaced
this risk_ — never a specific file as "where the failure lives" (that is
research's job, see §1 principle #3).

| #   | Risk (failure scenario)                                                                                                                                                                                                                                                            | Impact | Likelihood | Source (evidence — not anchor)                                                                                                                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A cloud job stalls in `processing` with no surfaced error — a bad/replayed webhook signature is silently rejected, or callback config (signing secret / `EDGE_FUNCTION_URL` / source-URL TTL) is wrong — so a cost-incurring prediction runs but the user sees a permanent spinner | High   | High       | 4 lessons.md rules (self-signing harness; hosted `SUPABASE_URL` not public-https; source-URL TTL vs cold boot; async fire-and-forget needs a timeout backstop); hot-spot dir `supabase/functions/enhance/` (11 commits/30d); interview Q1           |
| 2   | An anonymous or otherwise unauthorized request reaches Cloud AI processing because the gate is enforced only in the UI toggle, not in the API                                                                                                                                      | High   | Medium     | PRD Guardrail "no path by which an unauthenticated request reaches cloud processing"; FR-007; hot-spot dir `src/pages/api/` (18 commits/30d); interview Q1; abuse-lens (authorization/access)                                                       |
| 3   | The global daily cap fails to reject the over-cap job (off-by-one, race, or wrong row scope) → unbounded Replicate spend                                                                                                                                                           | High   | Medium     | FR-014; PRD Guardrail "cloud daily cap actually blocks"; `CLOUD_DAILY_CAP=3` live (since 2026-12-03 one of several DB-held levels — §6.6); hot-spot dirs `src/lib/services/` (19), `src/pages/api/` (18); interview Q1; abuse-lens (resource abuse) |
| 4   | IDOR — a user reads or advances another user's job via a client-supplied jobId routed through an id-only service-role helper (which bypasses RLS)                                                                                                                                  | High   | Medium     | lessons.md "client-supplied jobId must route through owner-scoped mutations"; hot-spot dir `src/lib/services/` (19 commits/30d); interview Q1; abuse-lens (authorization/IDOR)                                                                      |
| 5   | A source photo is not deleted on a failed or abandoned job → breach of the 24h-retention / private-source privacy guardrail (the success path deletes inline; the failure/abandon gap was the risk — now backstopped by the scheduled reaper, S-10)                                | High   | Medium     | NFR "source not retained beyond 24h"; roadmap S-08 + S-10; `tests/README.md`; failure/abandon + reaper retention now asserted in `jobs.rls.test.ts` (`sweepAbandonedSourcesGlobally`); interview Q1                                                 |
| 6   | The Realtime watchdog false-fails a healthy cold-boot job, or a result that landed before the channel was SUBSCRIBED never renders → north-star flow appears broken                                                                                                                | High   | Medium     | lessons.md "watchdog must catch up on subscribe and re-read before failing"; hot-spot dir `src/components/hooks/` (9 commits/30d); interview Q1                                                                                                     |

**Impact × Likelihood rubric.** Both axes scored High / Medium / Low.
High impact = user loses access, data, or money, or the failure is publicly
visible; High likelihood = area changes weekly or we have already been
burned here. All six are High-impact regressions on a live product. R1 is
High × High because the callback surface is the single churniest file in the
repo and has already produced multiple silent-stall incidents (lessons.md);
the rest are High × Medium.

**R1 on the sync path (Sunburst, change `gpt-image-26-sunburst-delivery`).** A
synchronous provider has no webhook, so the signature and callback-config half of
R1 does not apply to it. Its stall mode is the `waitUntil` task: `/start` answers
202 and the OpenAI call runs in the background, bounded by a 120 s abort, but the
hosted runtime's 150 s wall clock is per worker and can kill the task first,
leaving the row in `processing`. The backstop is the same as for Bread: the
client watchdog (300 s) and the hourly `/reap` surface a terminal failure, and the
job has already counted at the claim. The browser-level proof is
`tests/e2e/sunburst-generative-edit.spec.ts` (against a stub); the hosted task is
checked by hand in `cloud-live-smoke.md` § "Sunburst (sync path)".

**R1 on the MAXIM path (change `maxim-cloud-path`, provider `replicate-maxim`).**
It is async through Replicate like Bread, so all of R1 applies: the same
`/callback`, signature check and webhook guard. What differs is the cold start:
the client watchdog waits 600 s from the first `processing` event on this
provider only (`MAXIM_PROCESSING_WATCHDOG_MS`, `src/lib/cloud-path-mode.ts`),
against a measured 460 s cold call. The browser-level proof is
`tests/e2e/maxim-denoise-path.spec.ts` (against a stub): the upload leaves as an
EXIF-free PNG of at most 1536 px, and the result renders brightened and re-tunes
without a new job. The hosted path is checked by hand in `cloud-live-smoke.md`
§ "MAXIM (async path)".

Note on out-of-scope failure modes: a Replicate provider outage or a
Cloudflare/Supabase platform outage is High-impact × Low-likelihood and
belongs to observability/alerting and the deploy-smoke checklist, not a
test — they are not given risk rows.

### Risk Response Guidance

| Risk | What would prove protection                                                                                                                                                                     | Must challenge                                                                                             | Context `/10x-research` must ground                                                                                                                                                               | Likely cheapest layer                                                                                                          | Anti-pattern to avoid                                                                                                                                              |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| #1   | A callback whose signature fails verification is rejected, AND a job that never receives a valid terminal callback surfaces a terminal failure within the watchdog budget (never hangs forever) | "401-ignore is safe" — it leaves a cost-incurring prediction unrecorded and the row stalled with no signal | The callback entry point, signature-verification path, the terminal-state transition, and which config values are runtime-only (secret, `EDGE_FUNCTION_URL`, TTL) and therefore not unit-testable | Unit (signature verifier) + integration (stall → terminal-flip). Config-only failures → **deploy-smoke gate, not a unit test** | Self-signing the test webhook with the verifier's own secret and asserting only the happy accept — a green test that structurally cannot catch a wrong prod secret |
| #2   | A request without a valid authenticated session to the cloud create-job API is rejected **before** any storage or model work                                                                    | "logged-in ⇒ authorized for this action"; "UI toggle hidden ⇒ API gated"                                   | The API entry point, where the session/user is resolved, and the order of the auth check relative to storage/model side-effects                                                                   | Integration (API route, server-side)                                                                                           | Testing only the client toggle that hides the Cloud option; asserting on the UI instead of the API boundary                                                        |
| #3   | An over-limit submission receives the appropriate API response. The guarded write applies UTC daily and monthly windows, and concurrent submissions at the last free slot admit exactly one.    | Cap and budget boundaries, counted-job scope, and whether the fan-out detects a build without the lock     | `public.admit_cloud_job` owns all policy checks and the insert under one advisory lock. The route maps the reason to the API response.                                                            | Real Postgres for route outcome and usage accounting. Concurrent RPC fan-outs at the last count and money slots for atomicity. | An application-side count duplicates the policy. A fan-out that waits on storage before reaching the RPC can miss a lock regression.                               |
| #4   | User B cannot read, advance, or fail user A's job by supplying A's jobId to the **route** (not just the helper)                                                                                 | "an id-only service-role helper is safe because RLS protects it" — service-role **bypasses** RLS           | Which routes accept a client-supplied id, which helper each calls, and whether the ownership filter is in the same write                                                                          | Integration (route with a foreign jobId → 403/404 and no mutation)                                                             | Testing the owner-scoped helper in isolation while the route under test actually calls the id-only one                                                             |
| #5   | On a `failed` job and on an abandoned `queued` job, the source object is verifiably **gone** from storage and not retained past 24h                                                             | "success-path deletion ⇒ all paths delete the source"                                                      | The failure/abandon transitions, the timeout/watchdog trigger, and the storage-delete call on each path                                                                                           | Integration (real Supabase storage; extend the `jobs.rls` suite)                                                               | Mocking storage — the real delete against a real bucket is the whole point of the guardrail                                                                        |
| #6   | The watchdog does **not** fail a job that has already advanced (re-read before failing), and a result that committed before SUBSCRIBED is still folded in and rendered (catch-up read)          | "the timer fired ⇒ the job is dead"                                                                        | The watchdog state machine, its budget split across `queued→processing→terminal`, and how late/out-of-order Realtime events are applied                                                           | Unit (watchdog/timing state machine with an injected clock + out-of-order events)                                              | Asserting the timer's numeric value instead of the _decision_ (fail vs re-read vs render) under a late or out-of-order event                                       |

## 3. Phased Rollout

Each row is a discrete rollout phase that will open its own change folder
via `/10x-new`. Status moves left-to-right through the values below; the
orchestrator updates Status as artifacts appear on disk.

| #   | Phase name                                    | Goal (one line)                                                                                                                                                                          | Risks covered                                         | Test types                                                                        | Status   | Change folder                                                                                                                                                                                                                                                   |
| --- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Gate the floor — wire existing suite into CI  | Run the 11 tests that already encode the cloud/privacy guardrails on every push (incl. the RLS integration suite via an ephemeral/hosted Supabase) so they cannot silently regress       | #4, #5, #1, #6 (regression lock on existing coverage) | CI wiring (no new test logic)                                                     | complete | context/archive/2026-06-09-testing-ci-gate/                                                                                                                                                                                                                     |
| 2   | Close top-risk coverage gaps                  | Prove gate-bypass, cost-cap-boundary, IDOR, and failure-path source deletion are caught at the cheapest real-signal layer                                                                | #2, #3, #4, #5                                        | integration (real Supabase)                                                       | complete | #3+#5 done (archived); #2+#4 done (testing-api-authz-gaps)                                                                                                                                                                                                      |
| 3   | Harden silent-stall + watchdog                | Prove a bad/replayed webhook is rejected without over-trust, a stalled job surfaces a terminal failure within budget, and the watchdog re-reads before failing + catches up on subscribe | #1, #6                                                | unit (state machine / verifier) + deploy-smoke checklist for config-only failures | complete | delivered across changes (no single folder): `replicate-webhook.test.ts` (#1 verifier) + `usecloudjob-watchdog-unit` (#6 reducer, archived) + E2E `cloud-stall-surfaces-timeout.spec.ts` (#1 stall→terminal) + `cloud-live-smoke.md` (config-only deploy-smoke) |
| 4   | E2E on the north-star flow + gating guardrail | Prove end-to-end that a signed-in upload → Cloud AI → Realtime result appears without refresh, and that an anonymous visitor cannot reach cloud                                          | #2, #1, #6 (#3 stays integration-only)                | e2e (Playwright, new tooling)                                                     | complete | context/changes/testing-e2e-north-star/                                                                                                                                                                                                                         |

**Status vocabulary** (fixed — parser literals): `not started` →
`change opened` → `researched` → `planned` → `implementing` → `complete`.

Ordering rationale: Phase 1 is the cheapest signal — the tests exist and
just don't run, so locking them into CI (your chosen full-suite gate)
protects the most behavior for the least work before any new test is
written. Phases 2–3 close the gaps the existing suite misses, cheapest
layer first (integration against real Supabase, then pure unit state
machines). Phase 4 (E2E) is last because it is the most expensive and
flakiest layer: the cloud path's cold boot runs ~2 min and depends on
external Replicate, so the PR-gating E2E should target the warm or stubbed
pipeline, with the live cold-boot path left to a scheduled/manual smoke.

There is **no AI-native rollout phase**: the one obvious candidate (a vision
model judging "is the result actually better") was explicitly excluded by
the team as an unstable oracle whose cost exceeds its signal (see §7).

## 4. Stack

The classic test base for this project. Versions are the resolved ones from
`package-lock.json`, not the `package.json` ranges. AI-native tools carry a
`checked:` date so future readers can see which lines need re-verification.

| Layer                       | Tool                                                | Version          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | --------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit + integration          | Vitest                                              | 3.2.7            | Configured (`vitest.config.ts`, Node env, `include: tests/**/*.test.ts`). `tests/*.test.ts` (root graph; `packages/code-reviewer` runs its own Vitest 4.x under the `code-reviewer` CI job). `npm run test:unit` excludes `jobs.rls.test.ts`; `npm test` runs it too — that one hits a **real local Supabase** (Docker), not mocks — deliberate, to lock RLS/storage/retention against a real runtime                                                     |
| integration backend         | local Supabase (CLI)                                | 2.111.0 (pinned) | `npx supabase start` + `db reset`; three env vars (`SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`). CI: the `integration` job stands up an ephemeral stack (Docker image cache + one retry) and runs `npm test`; no GitHub secrets, so it also runs on fork PRs                                                                                                                                                                              |
| API / network mocking       | signed Replicate-callback stub (no MSW)             | —                | `tests/e2e/helpers/replicate-stub.ts` builds a svix-signed `/callback` so the north-star E2E completes a job with no Replicate account; `tests/replicate-stub.helpers.test.ts` proves the production verifier accepts it. Unit/integration tests still use the real Supabase edge; MSW is not installed — it appears in the lockfile only as an optional peer of `@vitest/mocker`                                                                         |
| e2e                         | Playwright (`@playwright/test`)                     | 1.62.1           | `playwright.config.ts`: ten specs and `auth.setup.ts` under `tests/e2e/`, chromium only, storageState auth, webServer = production build on `wrangler dev` (never `astro dev`). CI `e2e` job (PR gate, in `deploy.needs`): ephemeral Supabase + served `enhance` function with the `E2E_ALLOWED_OUTPUT_ORIGIN` and `E2E_OPENAI_BASE_URL` seams (pipeline on, trigger inert without Vault secrets), chromium cached on the lockfile hash. Run recipe: §6.3 |
| Edge Function static + unit | `deno check` + `deno test`                          | Deno v2.x (CI)   | `supabase/functions/**` is outside the Astro tsc/eslint/Vitest graphs, so these two commands over `supabase/functions/enhance/` are its only static and behavioural coverage; both run in the PR-gating `ci` job. The `supabase/functions/enhance/*.test.ts` files sit next to the side-effect-free modules they cover (`index.ts` itself is not importable)                                                                                              |
| mutation (on demand)        | Stryker (`@stryker-mutator/core` + `vitest-runner`) | 9.6.1            | `stryker.config.json` → `vitest.config.stryker.ts` (excludes `jobs.rls.test.ts`); `npm run test:mutation` or a narrowed `--mutate`; a selective quality gate, never in CI — see AGENTS.md "Mutation testing"                                                                                                                                                                                                                                              |
| (optional) AI-native        | none — deliberately omitted                         | n/a              | When NOT to use: judging output _quality_ (before/after improvement) has no stable oracle and was excluded by the team (§7). No AI-native layer in v1                                                                                                                                                                                                                                                                                                     |

**Stack grounding tools:**

The 2026-09-11 refresh was a file-only pass (sources: `package.json`,
`package-lock.json`, `.github/workflows/ci.yml`, `playwright.config.ts`,
`stryker.config.json`, the `tests/` listing, AGENTS.md). The repo ships no
`.mcp.json`, so MCP availability is not observable from files; the MCP
`checked:` dates were left as they were. On 2026-09-13 the MCP lines were
re-checked by observation instead: each tool was called, or looked for, in a
Claude Code session on that date. What such a session exposes comes from the
account's connectors, not from this repo, so a different setup may see
different tools.

- Docs: **Context7** — available in the 2026-09-13 session (`resolve-library-id` answered for Vitest); versions in the table still come from `package-lock.json`, not from Context7; checked: 2026-09-13
- Search: **Exa.ai** — available in the 2026-09-13 session (a web search answered); checked: 2026-09-13
- Runtime/browser: **no Playwright MCP exposed** in the 2026-09-13 session; Playwright is an installed test dependency (`@playwright/test` 1.62.1, row above), not an MCP; checked: 2026-09-13
- Provider/platform: **no Supabase MCP exposed** in the 2026-09-13 session (on 2026-06-09 it was present but required interactive auth); the suite exercises Supabase via the pinned CLI (2.111.0); checked: 2026-09-13

## 5. Quality Gates

The full set of gates that must pass before a change reaches production.
"Required after §3 Phase <N>" means the gate is enforced once that rollout
phase lands; before that it is `planned`.

| Gate                       | Where                        | Required?                                                                   | Catches                                                                                                                                                                                                                                                         |
| -------------------------- | ---------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| lint                       | local (pre-commit) + CI      | required (wired in `ci.yml`)                                                | syntactic / type-aware lint drift                                                                                                                                                                                                                               |
| build (SSR)                | CI                           | required (wired in `ci.yml`)                                                | build / module-resolution breakage                                                                                                                                                                                                                              |
| unit + integration         | local + CI                   | required — **wired** (`ci.yml` `integration` job, ephemeral local Supabase) | logic regressions in services, schemas, RLS, retention, watchdog                                                                                                                                                                                                |
| Edge Function `deno check` | CI                           | recommended — **wired** (PR-gating `ci` job)                                | static breakage in `supabase/functions/` (excluded from the Astro graph)                                                                                                                                                                                        |
| e2e on the north-star flow | CI on PR (warm/stubbed path) | required — **wired** (`ci.yml` `e2e` job; `deploy` gates on it)             | broken upload → Cloud AI → Realtime path; anon-cloud gating                                                                                                                                                                                                     |
| post-edit hook             | local (agent loop)           | recommended after §3 Phase 3                                                | regressions at edit time (configured in a later module)                                                                                                                                                                                                         |
| pre-prod / flip-ON smoke   | between merge + prod         | recommended                                                                 | config-only failures no test can catch: wrong provider secret, missing `EDGE_FUNCTION_URL`, source-URL TTL (lessons.md); on the sync path, a missing `OPENAI_API_KEY`, a hosted `waitUntil` cut short, an OpenAI spend limit (`cloud-live-smoke.md` § Sunburst) |
| multimodal visual review   | —                            | not used                                                                    | excluded by the team (§7)                                                                                                                                                                                                                                       |

## 6. Cookbook Patterns

How to add new tests in this project. Each sub-section is filled in once the
relevant rollout phase ships; before that it reads "TBD — see §3 Phase <N>."

### 6.1 Adding a unit test

- **Location**: `tests/<subject>.test.ts` (flat `tests/` dir; `vitest.config.ts` `include: ["tests/**/*.test.ts"]`).
- **Naming**: `<subject>.test.ts`; client-only logic uses `.client.test.ts` (e.g. `cloud-upload.client.test.ts`).
- **Reference test**: TBD — see §3 Phase 3 (watchdog/verifier state-machine pattern). Existing examples: `cloud-timings.test.ts`, `cloud-job-render.test.ts`, `photo-job-helpers.test.ts`.
- **Run locally**: `npm run test:unit` (excludes the Docker-bound RLS suite).

### 6.2 Adding an integration test (real Supabase)

- **Location**: `tests/<subject>.test.ts`; reuse helpers in `tests/helpers/` and env in `tests/env.ts`.
- **Mocking policy**: do **not** mock the Supabase client — hit the real local instance so RLS, storage, and retention are exercised for real. Mock only a true external edge (e.g. Replicate) if unavoidable.
- **Reference test**: `tests/jobs.rls.test.ts` (cross-user isolation, anon denial, one-shot signed URL, retention contract).
- **Run locally**: `npx supabase start` → `npx supabase db reset` → export the three env vars (see `tests/README.md`) → `npm test`.
- **Runs in CI too**: the same flow runs on every push/PR in the `ci.yml` `integration` job against an ephemeral local Supabase (no GitHub secrets — local keys are generated). `deploy` gates on it.
- TBD additions — see §3 Phase 2 (gate-bypass, cap-boundary, IDOR, failure-path deletion patterns).

### 6.3 Adding an e2e test

- **Tooling**: Playwright (`@playwright/test`); config `playwright.config.ts`
  (`testDir: tests/e2e`, `fullyParallel`, `retries: 1` under CI). Specs are
  `tests/e2e/*.spec.ts` (Vitest owns `tests/*.test.ts` — disjoint globs).
- **Generation levers** (read both before writing a spec): `tests/e2e/RULES.md`
  (the anti-pattern rules + the **port-8787 single-fixture-server** rule) and
  `tests/e2e/seed.spec.ts` (the canonical shape). Drive new specs through the
  `/rune-e2e` loop (PLAN → GENERATE → REVIEW → VERIFY).
- **Locators** (hard rule, CLAUDE.md): `getByRole` / `getByLabel` / `getByText`
  first; `getByTestId` only when a11y attrs are ambiguous; never CSS/XPath.
  **Never `page.waitForTimeout()`** — wait on state (`toBeVisible`,
  `waitForResponse`, `waitForURL`).
- **Auth**: the `setup` project (`tests/e2e/auth.setup.ts`) admin-creates a
  dedicated e2e account and signs in via the real form endpoint (no UI), saving
  `playwright/.auth/user.json`; the `chromium` project starts authenticated.
  Specs that must START anonymous opt out per file:
  `test.use({ storageState: { cookies: [], origins: [] } })`.
- **Service-role setup/cleanup**: build the admin client only via
  `tests/e2e/helpers/env.ts` (`adminClient` / `supabaseEnv`) — it hard-fails
  unless `SUPABASE_URL` is loopback (escape hatch `E2E_ALLOW_REMOTE_SUPABASE=1`).
  The admin client is **setup/cleanup only — never an assertion** (assert on the
  rendered UI). Correlate rows by the **captured `jobId`** (from the create-job
  `waitForResponse`), never "all rows for the user" — the account is shared
  across specs running in parallel; clean up exactly that job + its storage
  prefix.
- **Stub seam (the Cloud-AI pipeline)**: Replicate is replaced at the network
  layer by a **self-signed `/callback` POST** (`tests/e2e/helpers/replicate-stub.ts`:
  `signCallback` reproduces the svix scheme the Edge Function verifies) whose
  `output` points at a local one-shot fixture server
  (`tests/e2e/helpers/fixture-server.ts`, binds `0.0.0.0`, advertises
  `host.docker.internal:8787`). Flip the row `queued → processing` first
  (`flipToProcessing`) so the success path's guards pass. The function's SSRF
  gate lets the fixture URL through only when
  `E2E_ALLOWED_OUTPUT_ORIGIN=http://host.docker.internal:8787` is in the serve
  env (read at **serve startup** — restart after edits; **never set in prod**).
  Warm Realtime before subscribing (`tests/e2e/helpers/realtime-ready.ts`) — a
  cold local/CI tenant drops `postgres_changes` events committed during its
  warmup.
- **Budgets** (the app's real client watchdogs — not test-only knobs):
  `QUEUED_WATCHDOG_MS = 30 s`, `PROCESSING_WATCHDOG_MS = 300 s`
  (`src/components/hooks/useCloudJob.ts`). The flip + callback must land well
  inside 30 s. The stall spec pays the real 30 s and raises only its own file
  timeout (`test.setTimeout(75_000)`); the rest of the gate stays seconds.
- **Reference specs**: `tests/e2e/north-star-cloud-result.spec.ts` (happy path,
  risks #1+#6, stubbed completion) and `tests/e2e/cloud-stall-surfaces-timeout.spec.ts`
  (stall half of #1 — the pipeline stays unwired, the watchdog surfaces a
  terminal failure). Anon gate: `tests/e2e/seed.spec.ts` +
  `tests/e2e/anon-dashboard-redirects-to-signin.spec.ts` (risk #2).
- **Run locally**: `npx supabase start` → `npx supabase db reset` → export
  `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (and put them in `.dev.vars` — read
  at runtime by `wrangler dev`) → populate `supabase/functions/.env` with
  `REPLICATE_WEBHOOK_SIGNING_SECRET` + `E2E_ALLOWED_OUTPUT_ORIGIN=http://host.docker.internal:8787`
  and, for the Sunburst spec, `CLOUD_PIPELINE_ENABLED=true` + a `DB_WEBHOOK_SECRET`
  (the spec reads it back from this file as its `/start` bearer) +
  `OPENAI_API_KEY=sk-e2e-not-a-real-key` +
  `E2E_OPENAI_BASE_URL=http://host.docker.internal:8787` (the same lines `ci.yml`
  generates; without them `npm run test:e2e` fails on that spec) → `npx supabase functions serve enhance --env-file supabase/functions/.env` (separate
  terminal) → `npm run test:e2e`. Playwright's webServer is `npm run test:e2e:serve`
  (`npm run build && wrangler dev --port 4321`) — it serves a **production build on
  workerd**, NOT `astro dev`, to avoid the dev-only Vite-SSR React-dup crash
  (issue #15); it starts its own server every run (`reuseExistingServer: false`),
  so do not pre-run a server on :4321. (The stall spec needs only the stack + app
  server; the north-star, Sunburst and MAXIM specs also need the served function.)
- **Deliberate-break gotcha**: when validating a spec by deliberately breaking the
  protected behavior (confirm it goes RED), a cold workerd dev server can false-RED
  at the UPLOAD step instead of the risk assertion — the React island isn't
  hydrated on the first browser hit, and `curl`-warming only warms SSR. Warm with a
  browser first (run one spec, e.g. `seed`), THEN run the target spec so it reaches
  the protected assertion.
- **Runs in CI too**: the `ci.yml` `e2e` job reproduces exactly this on every
  push/PR (ephemeral Supabase, generated serve env, chromium); `deploy` gates on
  it. No GitHub secrets — fork-PR-safe. The **live** cold-boot path is the
  separate manual smoke: `context/foundation/cloud-live-smoke.md`.

### 6.4 Adding a test for a new API endpoint

- **Choose the layer by what the rule actually depends on** (cost × signal, §1):
  - **Hermetic (stub admin client)** when the new signal is _route wiring_ — the boundary decision, branch order, and side-effect sequencing — not a real DB constraint. Cheapest test that still proves the endpoint rejects/accepts at its boundary.
  - **Integration (real Supabase edge)** when the rule depends on actual DB state — RLS scoping, constraints, cascades, retention — where a stub would lie. Don't re-run real SQL through the route when the predicate is already integration-covered elsewhere.
- **Env-free-core pattern (load-bearing for hermetic)**: a route that imports `astro:env/server` can't load under Vitest (Lesson #4). Extract the request→response logic into an env-free core in `src/lib/services/<route>.handler.ts` that receives `{ user, request, admin, cap, … }` and returns a `Response`; leave the route a thin wrapper that reads env, builds the admin client, and delegates. The test drives the core directly with a stub admin (same isolation rationale as the "server-only service-role clients live in their own module" lesson).
- **Assert side-effects, not just status** (§2 R2/R4): make the mutating calls (`insert`, `createSignedUploadUrl`) `vi.fn()` spies and assert they were **not** called on a reject path — a status-only assertion misses a check-after-mutate reordering that returns the right code but still leaks a row / signed URL. Prove the guard has teeth with a one-off reorder (red) before trusting it.
- **Reference test**: `tests/cloud-create-job.handler.test.ts` (over-cap 429 + reject-before-insert, hermetic). Env-free core it drives: `src/lib/services/cloud-create-job.handler.ts`. Schema-level example: `cloud-create-job-schema.test.ts`.
- **Gate-bypass (Risk #2, hermetic)**: `tests/cloud-create-job.handler.test.ts` — the anon case asserts `user: null` → 401 `unauthorized` with `insert`/`createSignedUploadUrl` not called (reject-before-side-effects). Same env-free core (`cloud-create-job.handler.ts`) as the cap test; no new route needed.
- **IDOR (Risk #4, integration)**: `tests/jobs.rls.test.ts` — the "cross-user IDOR (route boundary)" describe drives the env-free `timeout.handler.ts` core with two real users; user B sending user A's `jobId` returns 200 `{ flipped: false }` and leaves A's row unmutated (positive control: the owner's own call flips). The owner filter lives in the service-role write, so a real row is required to prove it has teeth — proven by a one-off `.eq("user_id")` removal (negative case went red). Landed via change `testing-api-authz-gaps`.
- (Failure-path / abandon source deletion — Risk #5 — landed via change `retention-reaper`: see `tests/jobs.rls.test.ts` `sweepAbandonedSourcesGlobally` cases.)
- **Run locally**: `npm run test:unit` (hermetic; no Docker), or the integration flow in §6.2.

### 6.5 Adding a test for the cloud callback / pipeline

- **Test the env-free shared core, never the Deno Edge Function directly.** The
  callback logic lives in pure, `astro:env`-free modules shared across the Deno
  boundary (`src/lib/services/replicate-webhook.ts`, `src/lib/services/bread.ts`);
  the Edge Function (`supabase/functions/enhance/index.ts`) only wires runtime env
  - the admin client around them. Unit-test the shared core under Vitest; the
    function wiring is covered end-to-end by the E2E stub seam (§6.3), and the
    config-only failures it depends on are covered by the deploy-smoke (below).
- **Location**: `tests/<subject>.test.ts` (flat dir). Pure verifier/mapping →
  plain unit (no Docker).
- **Anchor (§2 R1 anti-pattern)**: never sign the test callback with the
  verifier's **own** secret and assert only the happy accept — a green test that
  structurally cannot catch a wrong prod secret. Assert the **rejections**:
  tampered body, wrong signing secret, tampered/stale/future/missing timestamp
  (replay guard), and the SSRF allowlist (non-https, disallowed/look-alike/
  userinfo-spoofed host, default-off extra-origin seam).
- **Reference test**: `tests/replicate-webhook.test.ts` (signature verification +
  freshness/replay guard + `isAllowedOutputUrl` SSRF gate + `mapPredictionToOutcome`
  payload→outcome mapping). The stub-signing helper it shares with E2E is itself
  tested in `tests/replicate-stub.helpers.test.ts`.
- **Stall → terminal (the other half of #1)**: the "a stalled job surfaces a
  terminal failure within budget" guarantee is **not** a callback unit — it is the
  watchdog. Unit side: `usecloudjob-watchdog-unit` (archived) reducer cases; E2E
  side: `tests/e2e/cloud-stall-surfaces-timeout.spec.ts` (§6.3). See §6.1 for the
  watchdog/timing pattern.
- **Config-only failures are NOT a unit test**: a wrong provider signing secret, a
  missing `EDGE_FUNCTION_URL`, or a too-short source-URL TTL cannot be caught by any
  self-contained test (a self-signing harness passes with any secret — §2 R1). These
  are the **deploy-smoke** gate: `context/foundation/cloud-live-smoke.md` (F1/F2),
  run before/after any pipeline-config change.
- **Run locally**: `npm run test:unit` (the verifier/mapping tests are hermetic — no Docker).

### 6.6 Per-rollout-phase notes

(Optional. After each phase lands, `/10x-implement` appends a 2–3 line note
here capturing anything surprising the phase taught.)

- **2026-06-10 — Phase 2 / Risk #3 (cloud daily-cap route rejection)**: shipped
  `tests/cloud-create-job.handler.test.ts` via the env-free-core + hermetic-stub-admin
  recipe now in §6.4. Surprise worth recording: the cap is _app-level_, not DB-enforced
  (no trigger/RPC/CHECK in `supabase/migrations/`), so a stub admin can't "lie" about it —
  hermetic was the right layer, and the only new signal is the route wiring (the count
  predicate is already integration-covered in `jobs.rls.test.ts`). The load-bearing
  assertion is _insert-not-called_ on the over-cap path (reject-before-insert), proven to
  have teeth by a one-off reorder mutation (status stayed 429; only the not-called
  assertions went red).
  **Appended 2026-08-29 (change `atomic-cloud-daily-cap`, S-16, #191):** the note's
  account was accurate on 2026-06-10 and is left standing as the record of what was
  true then — but its central observation has since been **inverted**. There IS now a
  DB-level guard: `public.admit_cloud_job`
  (`supabase/migrations/20260828120000_atomic_cloud_daily_cap.sql`) holds a
  transaction-scoped advisory lock across count-and-insert, and it — not the route's
  count — is the FR-014 enforcement point. Two consequences for this note's reasoning.
  (1) "A stub admin can't lie about it" no longer holds: a hermetic stub now decides
  the outcome, which is why the handler suite gained an explicit `rpc → { data: false }`
  case. (2) Hermetic is still the right layer for the **route wiring**, but it is
  structurally incapable of proving the invariant — that needs a concurrent fan-out
  against a real Postgres. See the 2026-08-29 entry at the end of this section.

- **2026-06-13 — Phase 4 / E2E (risks #1+#6, #2) + `e2e` CI gate**: shipped the
  Playwright gate (`tests/e2e/*`) and the `ci.yml` `e2e` job; `deploy` now needs
  `[ci, integration, e2e]`. Cookbook recipe now in §6.3; live path is the manual
  `cloud-live-smoke.md`. Two surprises worth recording: (1) the stub's success
  path needs an **env-gated SSRF allowlist origin** (`E2E_ALLOWED_OUTPUT_ORIGIN`)
  because the Edge Function really fetches the model output to materialize the
  result — default-off, **never set in prod**. (2) A cold local/CI Realtime
  tenant **drops `postgres_changes` events committed during its warmup**, so the
  north-star spec must warm Realtime before subscribing
  (`realtime-ready.ts`) — without it the very first CI run would flake. The
  fixture host is `host.docker.internal` (not spec-overridable); the Supabase CLI
  maps it to the host gateway on Linux runners, so the plan's `172.17.0.1`
  fallback was unneeded.

- **2026-06-14 — Phase 2 / Risk #5 (failure-path + abandon source deletion)**: closed
  via change `retention-reaper` — a scheduled hourly reaper backstopping the inline
  on-failure delete. Integration coverage in `tests/jobs.rls.test.ts`
  (`sweepAbandonedSourcesGlobally`, real storage): an old `source.*` is removed, a
  fresh one survives the boundary, and a stale non-terminal job flips to
  `failed('abandoned')` while a FRESH in-flight job is SPARED (the don't-reap-live-jobs
  invariant — added after a survived flip-threshold mutant). Surprises worth recording:
  (1) storage staleness is driven by the fn's `retentionMs` option, NOT by mutating
  `storage.objects.created_at` (the suite has no raw SQL client and the Storage API
  can't backdate it); (2) the reaper reads `storage.objects` through a `security definer`
  RPC because PostgREST doesn't expose the `storage` schema and SQL can't delete the
  object (orphans it + is trigger-rejected). This reverses `idea-notes.md`'s "no pg_cron
  cleanup" non-goal, prompted by a live prod breach (two sources lingered ~7.7 days).

- **2026-06-15 — Phase 2 / Risks #2 + #4 (gate-bypass + IDOR)**: closed via change
  `testing-api-authz-gaps`, completing rollout Phase 2. Risk #2 (hermetic) was a
  one-case extension of `tests/cloud-create-job.handler.test.ts` (`user: null` → 401
  before side-effects) — no production change, since the gate already lived in the
  env-free core. Risk #4 (integration) required extracting `src/lib/services/timeout.handler.ts`
  from the `timeout` route (mirroring the create-job split) so a test could drive the
  route's request→response logic under Node; the cross-user cases live in
  `jobs.rls.test.ts`. Surprises worth recording: (1) **research overrode the §2
  "integration" layer guess for #2** — the env-free core already isolates the gate, so
  hermetic is the cheaper real-signal layer (the full-stack 401 is already E2E-covered).
  (2) The live `timeout` reject contract is a **silent 200 `{ flipped: false }`**, not
  403/404 — the test asserts no-mutation + that shape, not an HTTP rejection. (3) This
  file holds **three sibling top-level describes each owning its own makeUser/afterEach**
  (not one parent with nested children), so the IDOR cases landed as a fourth
  self-contained sibling. Teeth proven per guard by a one-off mutation (auth-guard
  deletion → #2 red 500; `.eq("user_id")` removal → #4 negative red).

- **2026-06-15 — Phase 3 / Risks #1 + #6 (silent-stall + watchdog) — bookkeeping
  catch-up**: Phase 3 was never executed as a single change folder; its full scope
  had already landed piecemeal and the §3 row simply lagged. Mapping to artifacts:
  #1 verifier-without-over-trust → `tests/replicate-webhook.test.ts` (the §2 R1
  anti-pattern is actively guarded — rejections for tampered body / wrong secret /
  stale-future-missing timestamp / SSRF host); #1 stall→terminal-in-budget → E2E
  `tests/e2e/cloud-stall-surfaces-timeout.spec.ts` (Phase 4); #6 re-read +
  catch-up-on-subscribe → archived change `usecloudjob-watchdog-unit` (deterministic
  reducer, out-of-order apply); config-only failures (wrong secret, missing
  `EDGE_FUNCTION_URL`, TTL) → the `cloud-live-smoke.md` deploy-smoke, deliberately
  NOT a unit (a self-signing harness can't catch them). Lesson worth recording: a
  stateful rollout's Status can drift when a phase is satisfied by work done under
  _other_ changes — the orchestrator only advances Status when a phase's own folder
  appears, so cross-change delivery needs a manual reconciliation pass like this one.
  §6.5 (previously "TBD — see Phase 3") is now filled in. Rollout is complete.

- **2026-08-29 — Risk #3 re-opened and closed atomically (change `atomic-cloud-daily-cap`,
  S-16, #191)**: admission moved into one guarded database write,
  `public.admit_cloud_job` (`supabase/migrations/20260828120000_atomic_cloud_daily_cap.sql`) —
  a `SECURITY INVOKER` plpgsql function taking `pg_advisory_xact_lock` across
  count-and-insert. The handler's `countCloudJobsToday` pre-check stays, demoted to a
  non-authoritative fast path. **Which test proves what, kept deliberately distinct** —
  the whole point of the entry:
  - **RPC-layer fan-out (`tests/jobs.rls.test.ts`) — THE atomicity oracle.** 8 concurrent
    `supabaseAdmin.rpc("admit_cloud_job", …)` calls at `cap = baseline + 1` → exactly one
    `true`, exactly one row. No storage hop, so all eight land inside the same window.
  - **Service-layer fan-out — composition, not the oracle.** 8 concurrent `createPhotoJob`
    calls prove admission routes through the guarded write and that every loser gets `null`
    (not a job with no row). It does **not** prove the eight contended: each call awaits
    `createSignedUploadUrl` first, and that round-trip staggers them.
  - **Route-layer fan-out — outcome composition.** 8 concurrent `createCloudJobResponse`
    → one 200, seven 429s. A later request can observe the winner's committed row and 429
    from the fast path without ever reaching the RPC.
  - **Hermetic `{ data: false }` case (`tests/cloud-create-job.handler.test.ts`) — the
    route-mapping proof.** A declined admission renders the byte-identical 429.
  - Predicate fidelity + **denial** (anon / authenticated cannot execute) are sequential
    integration cases; the denial probe calls with `p_cap = -1` so the bad-cap guard returns
    before touching any table and the EXECUTE grant is the only thing that can raise.
    Two surprises worth recording. (1) **The plan's designated oracle did not work.** The
    service-layer fan-out was specified as the atomicity oracle and **passed against a
    lock-less build on its first run**; measured against that negative control it detected
    7/10 (probe) and 1/3 (shipped test), versus 10/10 and 3/3 for the RPC-layer shape. A
    concurrency test's passing run proves nothing about the test — calibrate it against a
    build with the mechanism removed, and record the detection rate next to the assertion.
    (2) **The pool warm-up is load-bearing, not hygiene.** On a cold PostgREST pool the first
    requests open connections one at a time, which staggers the fan-out; round 1 of the probe
    returned 1 winner against the lock-less function while rounds 2–10 returned 8. The oracle
    fires a throwaway `p_cap = 0` burst first (always declines, inserts nothing) and asserts
    its responses, so a silently failing warm-up cannot leave a cold pool behind a green test.

- **2026-12-03 — Risk #3 widened to every DB-held level (change `cloud-ai-paths-admin`)**:
  the cap value moved from env into `public.cloud_settings` / `public.cloud_paths`, and
  `admit_cloud_job` (`supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql`) now checks
  global and per-path job counts and estimated-USD budgets per UTC day and month under the same
  advisory lock, returning a text reason. The JS `countCloudJobsToday` fast path is **gone**, so
  the function is the only gate. `tests/jobs.rls.test.ts` covers every level and its degenerate
  data (day and month boundaries, a budget hit exactly, null vs `0` caps, the cost snapshot, a
  failure before the provider claim (since `cloud-ai-provider-seam`, a claimed job with
  `provider_called_at` set keeps counting), no active path), and runs the 8-way fan-out at the last count slot and the
  last money slot, re-calibrated against a lock-less build. The route maps the reasons in
  `tests/cloud-create-job.handler.test.ts`. A new owner panel (`/admin/cloud`, `ADMIN_USER_IDS`)
  is protected by `tests/admin-access.test.ts`, `tests/cloud-admin.handler.test.ts` and the
  browser spec `tests/e2e/admin-panel-hidden-from-non-admin.spec.ts` (a non-admin and an
  anonymous visitor both get a direct 404).

## 7. What We Deliberately Don't Test

Exclusions agreed during the rollout (Phase 2 interview, Q5). Future
contributors should respect these unless the underlying assumption changes.

- **Naive Local engine output quality** — the gamma + Gaussian-blur engine is _intentionally_ rough; "how good does it look" has no stable oracle and the quality gap to Cloud is a deliberate product choice. Re-evaluate if the Local engine is ever promoted beyond a free fallback. (Source: interview Q5.)
- **AI "is it actually better" visual evaluation** — a vision model judging before/after improvement is an unstable, expensive oracle; cost exceeds signal. This is why §3 has no AI-native phase. Re-evaluate only if a cheap deterministic image metric proves trustworthy. (Source: interview Q5.)
- **Auth-provider internals** — Supabase/GoTrue password hashing, session/refresh-token rotation, and email delivery are the provider's contract, not ours. We test _our_ gating and validation around them, not them. Re-evaluate if we move off Supabase Auth. (Source: interview Q5.)
- **Static / marketing / auth-page markup** — snapshot tests of static content are brittle and low-blast-radius. Re-evaluate if a page gains real interactive logic. (Source: interview Q5.)

## 8. Freshness Ledger

- Strategy (§1–§5) last reviewed: 2026-06-09
- Stack versions last verified: 2026-09-13 — every §4 row checked against `package-lock.json`, `ci.yml`, the configs and the `tests/` listing; no drift since the 2026-09-11 reconcile (PR #219). Record: `context/archive/2026-09-11-test-plan-stack-refresh-sandbox/`
- AI-native tool references last verified: 2026-09-13 — by observing the tools in a Claude Code session (see §4 "Stack grounding tools"); the §4 "(optional) AI-native" row, none by design, is unchanged
- Rollout state (§3) last advanced: 2026-06-15 — Phase 3 `complete` (silent-stall + watchdog; delivered across `replicate-webhook.test.ts` + `usecloudjob-watchdog-unit` + E2E stall spec + `cloud-live-smoke.md`, reconciled in a bookkeeping pass). **All four phases complete — rollout finished.** Prior: 2026-06-13 Phase 4 `complete` (Playwright E2E gate + `e2e` CI job; `deploy` needs [ci, integration, e2e]).

Refresh (`/10x-test-plan --refresh`) when:

- a new top-3 risk surfaces from the roadmap or archive,
- a recommended tool's `checked:` date is older than three months,
- the project's tech stack changes (new framework, new test runner),
- §7 negative-space no longer matches what the team believes.
