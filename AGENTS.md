# AGENTS.md

This file is the **single source of truth** for AI coding agents working with code in this repository — Codex CLI and friends read it natively; Claude Code pulls it in via the `@AGENTS.md` import in [`CLAUDE.md`](CLAUDE.md). Edit THIS file; `CLAUDE.md` is only a pointer. All paths below (e.g. `.claude/skills/`) are real on-disk locations and apply to every agent, regardless of its vendor.

## Hard rules

### Security, publication and immutable archives

- **RLS** — always enable Row Level Security on new Supabase tables with granular per-operation, per-role policies.
- **Test photographs** — a photo may be committed **only** to `test-photos/licensed/`, and only when its licence and author are recorded in the `FETCH` array of `test-photos/fetch.sh`. Everything else — the maintainer's own photos, and anything whose provenance cannot be stated — goes in `test-photos/private/`, which is gitignored. **This repository is public**, so committing a third-party photo without a licence publishes it. The rule exists because the entire Cloud AI test corpus turned out to come from an `ALL RIGHTS RESERVED` article and nobody noticed for months ([S-17 census, § Provenance of the test corpus](context/archive/2026-08-31-cloud-quality-below-local/result-dimensions-census.md#provenance-of-the-test-corpus-established-2026-09-22)). Never move a file from `private/` to `licensed/` to make a commit work.
- **Evidence images** — model outputs and app screenshots kept as evidence may be committed under `context/changes/<change-id>/references/` **only** when that folder's README records, **per file**, both its provenance **and** the basis for the right to publish it. For material derived from a CC-licensed or public-domain source that means author, licence (with link) and the changes made; the file then carries the source's terms (a CC BY-SA adaptation is itself CC BY-SA). **Provenance alone is not a basis.** Derivatives of `ALL RIGHTS RESERVED` material are not admitted by this rule, and calling a file "technical evidence" does not make them so — any legal exception such as fair use needs its own assessment of the specific use, not a category. The rule is **not retroactive**: `context/archive/2026-08-31-cloud-quality-below-local/references/01`–`07` derive from `ALL RIGHTS RESERVED` material and await a separate review; nothing here approves them. Model **inputs** still follow the test-photograph rule above.
- **Skills must not write to `context/archive/`**. Archived changes are immutable; if a resolved target path starts with `context/archive/`, abort with: "This change is archived. Open a new change with `/10x-new` instead."

- **Public-repo allowlist (course rule, lesson m5l3):** 10x-Workflow course skills are NOT published. In this public repo they are gitignored local artifacts (both skill trees, `.claude/prompts/`, `.claude/config-templates/`, the CLI manifest) — restore them on a fresh clone with **`npm exec --yes --package=@piotr-miller/ai-toolkit@1.23.0 -- ai-toolkit setup`**, which needs Node 24 and a user-level npm credential for GitHub Packages (`read:packages`); the pin is recorded in [`.ai-toolkit/config.json`](.ai-toolkit/config.json) and the full procedure in [`context/foundation/agent-env-setup.md`](context/foundation/agent-env-setup.md). The package installs three channels — **managed** (the five vendored non-course skills it owns), **recovery** (course-licensed material, restored for the licence holder only) and **rune** (Millrune, the owner's own `rune-*` workflow skills, derived from the course skills and held under the same owner-only terms; gitignored here like every other skill directory) — and refuses to overwrite a file you have edited; there is no `--force`. The permitted public exceptions are **three**, all consumer-owned and tracked in both trees: **`10x-impl-review-ci`** (the `packages/code-reviewer` prompt is a hand-maintained **transcription** of this skill — CI never reads the skill tree at runtime, so the two can drift and `prompts.test.ts` is what pins them), the repo-owned **`gauntlet-loop`** (authored here, not fetched from any registry — an on-demand quality loop, never a CI gate; see `.claude/skills/gauntlet-loop/SKILL.md`) and **`run-local-stack`** (host-specific recipe for running the app locally; see `.claude/skills/run-local-stack/SKILL.md`). The registry-sourced non-course skills (`code-review`, `documentation`, `learning`, `skill-optimizer`, `typescript-magician`) were untracked at the cutover and now arrive from the package. **Publication is deny-by-default in two places that state one set:** `.gitignore` ignores every skill directory and re-includes only the three tracked ones; `PUBLIC_SKILLS` in `scripts/check-skills-sync.ts` lists the same three (a tracked skill missing there lets its two copies drift unchecked). A third place — `PUBLIC_SKILLS` in the mirror's `sync.mjs` — was live until the cutover; **the mirror is cold**, so that copy is frozen history, not a list to keep in step. **Adding a skill to those lists publishes it — be deliberate; adding one nowhere is the safe default.** This replaced a `10x-*` prefix pattern that silently missed m5l4's `pack-init` / `setup-cicd` / `tf-registry`, which carry no such prefix and so sat untracked in a public repo, one `git add -A` from publication. A prefix cannot express "course content"; only an allowlist of what is deliberately public can. Git history from before 2026-08-07 still contains the course skills; that exposure predates this rule.

⚠️ The stub seam `E2E_ALLOWED_OUTPUT_ORIGIN` is local/CI-only — **never set it in production** (it widens the Edge Function's SSRF output-fetch allowlist; see `context/foundation/cloud-live-smoke.md`). The same rule covers `ALLOW_WEBHOOKLESS_PREDICTION`: it lets `/start` create a Replicate prediction with no webhook (local dev without a public tunnel), and in production it would restore the silent-stall failure the HTTPS-callback guard exists to prevent. The same rule covers `E2E_OPENAI_BASE_URL`: it sends the Sunburst provider's OpenAI call, with the real `OPENAI_API_KEY`, to a local stub instead of `api.openai.com` (the provider accepts only an `http:` origin on `localhost`, `127.0.0.1`, `::1` or `host.docker.internal`, and refuses pre-claim otherwise; change `gpt-image-26-sunburst-delivery`).

### Cloud AI cost protection

Cloud is auth-gated, and **admission policy lives in the database**, edited by the owner at `/admin/cloud` (change `cloud-ai-paths-admin`). `public.cloud_settings` (one row) holds the required global daily and monthly job caps, the optional global daily and monthly budgets in estimated USD, and a DB `paused` flag; `public.cloud_paths` holds, per Cloud AI path (`bread`, `sunburst` and `maxim`), optional daily/monthly job caps and budgets, the USD estimate snapshotted onto `jobs.est_cost_usd` at admission, and which enabled path is active. Create-job sends the path the page showed as a required `pathId`, passed as `p_path_id`; a path that is not the enabled active one returns `no_path` (503 `cloud_paused`), so an admin switch between page load and submit never reaches a provider the user did not consent to. Days and months are UTC calendar windows on the database clock. **Every level is enforced by one guarded database write** — `public.admit_cloud_job` (`supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql`), a `SECURITY INVOKER` / `search_path = ''` plpgsql function granted to `service_role` only, which takes a **transaction-scoped advisory lock** (`pg_advisory_xact_lock`), checks daily counts → monthly counts → daily budgets → monthly budgets (global, then path), inserts only when every level admits, and returns a text reason (`admitted`, `paused`, `no_path`, `daily_cap`, `monthly_cap`, `daily_budget`, `monthly_budget`). Its last argument, `p_bypass_pause boolean default false` (`20261205120000_sunburst_path_and_pilot_bypass.sql`, which dropped the 7-argument overload), skips the DB `paused` check and nothing else: every cap and budget still applies, and a missing settings row or a non-positive `p_env_cap` still returns `paused`. `cloud-create-job.handler.ts` maps them to 503 `cloud_paused`, 429 `daily_cap_reached` or 429 `monthly_cap_reached`; there is **no JS pre-check** any more — the function is the only gate. A counted job is a row with `status <> 'failed'` **or** `provider_called_at` set **or** a `replicate_prediction_id` (change `cloud-ai-provider-seam`, `20261204120000_provider_seam_marker.sql`); the same three-clause predicate sits in `admit_cloud_job`, `read_cloud_usage` and the partial index `jobs_billable_created_at_idx`, and a job counts in the UTC day and month of its `created_at` (admission time). `provider_called_at` is the provider-neutral "reached the provider" marker: the Edge Function sets it in the same UPDATE that claims the job (`queued → processing`), immediately before the first billable provider call, so a claimed job that then fails — a timeout, a 5xx, a Replicate 429 — still counts, while a failure before the claim (upload race, missing source, missing token) frees its slot and estimate. The prediction-id clause only keeps legacy rows, and any id an old Edge invocation writes, counting; it is no longer the marker. Each path names its backend in `cloud_paths.provider` (`replicate` for `bread`, `openai` for `sunburst`, `replicate-maxim` for `maxim`, enforced by a three-value CHECK since `20261222120000_maxim_path.sql`; the panel shows it read-only), which `/start` resolves through the provider registry in `supabase/functions/enhance/providers.ts`. Env `CLOUD_DAILY_CAP` survives only as an emergency override: **unset** → the DB caps rule; **`0`** → kill-switch, HTTP 503 `cloud_paused` before any database work (change `cloud-pause-message`); **positive** → a ceiling on the global daily job cap (`least(DB cap, env)`). **Production is open since 2026-12-06** (owner decision, the public Sunburst beta after change `sunburst-beta-privacy`): env `CLOUD_DAILY_CAP` is **unset** and the DB `paused` is **false**, so the DB caps rule — global 3/day and 30/month (the migration seeds 90; `/admin/cloud` has held 30 since 2026-12-06 at the latest), `sunburst` 3/day and 30/month at an estimated $0.21 per job, `bread` disabled. `maxim` (MAXIM denoise on Replicate, change `maxim-cloud-path`) is seeded **disabled and inactive** (estimate $0.0200, 3/day and 30/month) and stays so until Replicate signs a DPA with SCCs and `/privacy` names it (owner decision 2026-12-22; the change's `plan.md` Phase 9). Read the live values from `/admin/cloud` or `cloud_settings`/`cloud_paths` before relying on these. Emergency stop for everyone: set `CLOUD_DAILY_CAP=0` (`wrangler secret put`), or tick the DB pause in the panel. **Maintainer bypass:** a user whose uuid is in `ADMIN_USER_IDS` passes both pauses — `cloud-create-job.handler.ts` skips the env-`0` early 503 for them (sending no env ceiling, while a positive env value still caps them) and sends `p_bypass_pause: true`; everyone else is unchanged. It existed for the owner's hosted Sunburst pilot while public Cloud was paused, and still lets the owner through when either pause is on again. Who may open the panel is the server secret `ADMIN_USER_IDS` (comma-separated auth uuids; unset → every `/admin` and `/api/admin` route answers 404 to everyone). Do not "simplify" admission into a conditional `INSERT … WHERE (SELECT count(*) …) < cap`: that does **not** close the race under READ COMMITTED (`20260828120000_atomic_cloud_daily_cap.sql` header says why). **Verify this paragraph against `supabase/migrations/` before relying on it.** It has drifted from the code before: it claimed SQL enforcement that did not exist **twice** (`context/archive/2026-06-10-cap-doc-drift/`), described the atomic one-integer cap from 2026-08-29 (S-16, #191), was rewritten for the DB-held multi-level policy on 2026-12-03, its counted-job rule was widened to the provider-neutral marker on 2026-12-04, it gained the `sunburst` path, `p_path_id` and the maintainer bypass on 2026-12-05, and its production state changed from paused to open on 2026-12-06, and it gained the dark `maxim` path and the third provider value on 2026-12-23, when its production global monthly cap was also corrected from 90 to the live 30.

### Git and external operations

Git hooks (husky): **pre-commit** — lint-staged runs `eslint --fix` on `*.{ts,tsx,astro}` and `prettier --write` on `*.{json,css,md}` (kept fast — no tests here); **pre-push** — `set -e`, blocks any push to `refs/heads/master` (**master is PR-only**: branch → PR → merge; emergency bypass `git push --no-verify`), then `npm run typecheck` (`tsc --noEmit`) + `npm run test:unit` for branch pushes. (Tests moved commit→push so commits stay fast; CI still runs the full suite.)

**Server-side branch protection is ON for `master`** (enabled 2026-08-19). Required checks: `ci`, `integration`, `e2e`, `code-reviewer` — the four repo-owned gates, matching `deploy.needs` plus the code-reviewer package's only CI coverage. `strict: true` (branch must be up to date), linear history required, force-pushes and deletions blocked, and **`enforce_admins: true`** so the owner is bound too. `ai-review` is deliberately NOT required: it is advisory, secret-bearing, and skipped on fork PRs, so requiring it would both contradict "a red review blocks nothing" and block fork contributions. The pre-push hook is now defence in depth rather than the sole enforcement — keep it, since it fails locally in seconds instead of after a push. An earlier note here claimed rulesets were "unavailable on private+Free"; that was true before the repo went public (PR #112) and is why this gap stayed open for months. Emergency override: temporarily disable protection in Settings → Branches, which is a deliberate, visible act.

- **Sync the matching GitHub issue** (outward-facing → confirm first): resolve the issue number from `github-issues.md` (or `gh issue list`), then **ask once** before mutating; on approval `gh issue close <n> --comment "Archived <date> → <archive-path> (commit <sha>)."`. `gh` failures are non-fatal; never close/comment without explicit consent. Pattern precedent: issues #1–#4 were closed on archive.

## Agent workflow

- **AI dev practices:** before changing skills, `AGENTS.md` / `CLAUDE.md`, hooks, MCP config or agent prompts, also read the user-level `ai-dev-practices` skill if it is installed (it may be newer than your training). Rules in this file take precedence over it.
- The rules live in this `AGENTS.md`; `CLAUDE.md` (the Claude Code profile's canonical rules file) imports it via `@AGENTS.md`. If a `10x get` ever appends content to the `CLAUDE.md` shim, move it here.
- **Two synced skill trees exist in-repo — use the one for YOUR tool:** Claude Code reads `.claude/skills/<name>/SKILL.md`; Codex reads the adapted copies at `.agents/skills/<name>/SKILL.md` (same skills; per-tool path/filename references swapped). Codex runtime config/hooks live under `.codex/`. Every `.claude/skills/<name>` path mentioned elsewhere in this file has its Codex equivalent at `.agents/skills/<name>`.

### Coding conventions

- **API routes** — must export `const prerender = false`. Use uppercase `GET`, `POST` exports. Validate input with zod.
- **API errors** — return `{ error: { code: string, message: string } }`. `code` is snake_case (e.g. `invalid_body`, `internal_error`). HTTP 400 for validation, 500 for unexpected. Do NOT include `status` in the body.
- **Path alias** — `@/*` maps to `./src/*` (tsconfig paths).
- **Tailwind class merging** — use the `cn()` helper from `@/lib/utils` (clsx + tailwind-merge) for conditional/merged class names. Do not concatenate class strings manually.
- **Supabase migrations** — naming format `YYYYMMDDHHmmss_short_description.sql` under `supabase/migrations/`.
- **Shared types** — entities, DTOs go in `src/types.ts`.
- **React** — no Next.js directives ("use client" etc.). Extract hooks to `src/components/hooks/`.

## Verification

### Mutation testing

Repo uses Stryker (`@stryker-mutator/core` + `@stryker-mutator/vitest-runner`) for **selective** mutation testing on risk-critical modules — a quality gate run on demand, never in CI.

- **Run it only** for code covered by the current change or a risk from `context/foundation/test-plan.md` §4. Prefer narrowed scope: `npx stryker run --mutate "src/lib/services/photo-job.service.ts"` or a line range `--mutate "path/to/file.ts:12-48"`. `npm run test:mutation` runs the default scope (`src/lib/**`).
- **Config:** `stryker.config.json`. Mutation runs use `vitest.config.stryker.ts`, which excludes `jobs.rls.test.ts` (needs live local Supabase — too slow per mutant). HTML report: `reports/mutation/mutation.html`.
- **Do not chase 100%.** Review survived mutants one by one: add an assertion only when the mutant represents a user-visible or business-relevant bug. Ignore equivalent/cosmetic mutants consciously — pinning implementation detail to kill a cosmetic mutant is itself a vibe test.
- **When it runs:** on demand, plus a conditional step in `/rune-impl-review` (its "Mutation check" step) that fires a scoped `stryker run --mutate <file>` **only** when the reviewed change touches a §4 risk module, and surfaces qualifying survived mutants as Safety & Quality findings. Since `@piotr-miller/ai-toolkit@1.11.0` the package installs `rune-impl-review` in place of `10x-impl-review`, which carried this step before. The trigger stays recorded here because a `10x get` can still bring back `.claude/skills/10x-impl-review/SKILL.md` without it; if that happens, re-add the step from this note.

## Project: Astro + Supabase + Cloudflare

Scaffolded from `10x-astro-starter`. The sections below describe the application that lives in `src/`, `public/`, `supabase/`, etc.

### Product

LuminaClean AI — night/low-light photo denoise + exposure-correction MVP. Two engines behind a Strategy toggle: cloud AI on the path the owner activates in `/admin/cloud` — `bread` (Bread on Replicate, async: signed upload → DB webhook → Edge Function → Replicate prediction → webhook callback → Supabase Realtime push), `maxim` (MAXIM denoise on Replicate, the same async pipeline on an EXIF-free PNG of at most 1536 px that the browser redraws, with Local Auto's gamma applied in the browser and re-tunable for free; built dark, disabled until a Replicate DPA — change `maxim-cloud-path`) or `sunburst` (GPT-Image-2.6 Sunburst on OpenAI, synchronous: the same upload and webhook, then one `/v1/images/edits` call inside the Edge Function's `waitUntil` → stored result → Realtime push; see "Cloud AI cost protection") and a local Canvas fallback (gamma + Gaussian blur). See @idea-notes.md for full MVP scope and explicit non-goals.

### Commands

- `npm run test:e2e` — Playwright E2E gate (`tests/e2e/*.spec.ts`). Playwright's webServer is `npm run test:e2e:serve` (`npm run build && wrangler dev --port 4321`) — it serves a **production build on workerd**, NOT `astro dev` (whose Vite SSR dep-optimizer hits dev-only issue #15 → "more than one copy of React" on the enhance page). Needs the local stack + a served `enhance` function with the seam env — see `context/foundation/test-plan.md` §6.3 for the run recipe.

- `npm run dev` — start Astro dev server (Node/Vite — **not** the Cloudflare workerd runtime; use `npm run build && npx wrangler dev` for workerd fidelity)
- `npm run build` — production build (SSR via `@astrojs/cloudflare`). ⚠️ **It can exit 0 without building.** If a `workerd` process tree left over from an earlier `wrangler dev` still holds `dist/`, Astro's `emptyDir` throws (`rmdirSync` appears in the log) and the command **still reports success**, leaving the previous build in place — so you serve a stale bundle and debug a change that never shipped. Killing the `wrangler` process alone does not clear it: the `workerd` children outlive their parent on Windows, so stop those too before rebuilding. **Verify by content, never by exit code** — grep `dist/client/_astro/` for a string your change introduced. Observed 2026-08-25; the failure and its consequence are written up in `context/archive/2026-08-25-gauntlet-enhance-ui/gauntlet/workbench.md`.
- `npm run preview` — preview production build
- `npm run lint` — ESLint with type-checked rules
- `npm run lint:fix` — auto-fix lint issues
- `npm run format` — Prettier (includes prettier-plugin-astro + prettier-plugin-tailwindcss). **Repo-wide by design**, and gated: `npm run format:check` (`prettier --check .`) runs in the `ci` job. Formatting is deliberately NOT scoped to the root ESLint project — `packages/code-reviewer` and `supabase/functions` sit outside that graph (own configs, own CI jobs), and for months nothing kept them formatted, so a plain `npm run format` rewrote 28 files of unrelated churn. Prettier does not need the ESLint/tsc project graph, so a graph exclusion is not a reason to leave maintained source ungoverned. `.prettierignore` therefore stays **narrow — only immutable or byte-stable artifacts**: `.claude/` + `.agents/` (manifest-hashed skill trees) and `context/archive/` (immutable, and several archives pin sha256 hashes of their own ground truth — a prettier pass landing after a hash is taken is the freeze violation `assertGroundTruthFrozen` guards). Do not add a subtree there to silence drift; format it instead.
- **Edge Function (Deno) tests** — `deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/` (and the matching `deno check` over the same directory). `supabase/functions/**` is outside the Astro tsc/eslint/Vitest graphs, so this is its ONLY behavioural coverage; both run in the `ci` job. **`index.ts` is not importable by a test** — it runs `Sentry.init()` + `Deno.serve()` at module top level and exports nothing, so testable logic must be extracted into a side-effect-free sibling module (see `replicate-create.ts`) that both `index.ts` and the test import — the same env-free-core split the app uses for `reset-password.handler.ts`. Inject `fetch`/`sleep` rather than hitting the network or really waiting out a backoff.
- `npm run check:skills` — read-only byte-parity check of the PUBLIC (git-tracked) skills across `.claude/skills` ↔ `.agents/skills`. Since the 2026-09-08 cutover it covers **three** skills, not eight: the other five are owned by `@piotr-miller/ai-toolkit` and no longer tracked here. The full course-workflow checker that used to be installed into `scripts/local/` is **retired** ([#213](https://github.com/Piotr-Miller/lumina-clean-ai/issues/213), 2026-09-09): `@piotr-miller/ai-toolkit@1.0.1`'s canary ran its signals — an unauthorized edit, a missing file of a pair, a manifest entry without a hash — against the published CLI on both Ubuntu and Windows, and `1.0.2` dropped the copy from the payload. What replaces it is `ai-toolkit status` after every `10x get` / `10x sync` and after every `setup`: it names an edited or missing file and exits `1`, and exits `2` rather than `0` when it could not see everything. A `scripts/local/` left over from an older pin is removed by the next `setup` as "dropped from the payload, unmodified"; it is still gitignored so a stale copy can never be committed.

### Architecture

**Astro 6 SSR app** with React 19 islands, Tailwind 4, Supabase auth, and shadcn/ui components. Deployed to Cloudflare Workers.

#### Rendering mode

Full server-side rendering (`output: "server"` in astro.config.mjs). All pages are server-rendered by default. (See Hard rules for the `const prerender = false` requirement on API routes.)

#### Auth flow

- `src/lib/supabase.ts` — creates a Supabase SSR client using `@supabase/ssr` with cookie-based sessions. Uses `astro:env/server` for `SUPABASE_URL` and `SUPABASE_KEY` (server-only secrets declared in astro.config.mjs `env.schema`).
- `src/middleware.ts` — runs on every request, resolves the current user, attaches to `context.locals.user`. Redirects unauthenticated users away from routes listed in `PROTECTED_ROUTES`.
- API endpoints: `src/pages/api/auth/{signin,signup,signout}.ts`
- Auth pages: `src/pages/auth/{signin,signup,confirm-email}.astro`
- Protected page example: `src/pages/dashboard.astro`

#### Key conventions

- **Astro components** for static content/layout; **React components** only when interactivity is needed.
- **shadcn/ui**: components live in `src/components/ui/`, "new-york" style variant. Install new ones with `npx shadcn@latest add [name]`.
- **Services/helpers** go in `src/lib/` (or `src/lib/services/<feature>.service.ts` for extracted business logic, e.g. `src/lib/services/photo-upload.service.ts`).

(See Hard rules above for `cn()` usage, the `@/*` path alias, API route conventions, Supabase migration naming, `types.ts`, and React directives.)

### Environment

- Node.js v24.19.0 (see `.nvmrc`)
- Env vars: `SUPABASE_URL`, `SUPABASE_KEY` (copy `.env.example` to `.env` for Node, or `.dev.vars` for Cloudflare local dev)
- Local Supabase: `npx supabase start` (requires Docker)
- Cloudflare local dev: secrets go in `.dev.vars` (gitignored)
- Deploy: `npx wrangler deploy` (requires Cloudflare account + `wrangler` auth)
- **Production manual config** (custom domain + DNS, Supabase auth URLs + custom SMTP, Resend, GitHub secrets) is a **runtime prerequisite for the MVP, not in the repo** — the deployed Worker serves, but the MVP (accounts, auth email, branded domain) does not function without it. Full required setup: `context/foundation/production-config.md`.

### CI

GitHub Actions workflow (`.github/workflows/ci.yml`) — six jobs:

- `ci` (push + PR) — lint, unit tests (`npm run test:unit`), `deno check` **and `deno test`** over `supabase/functions/enhance/`, SSR build. Requires `SUPABASE_URL`/`SUPABASE_KEY` repo secrets for the build step.
- `code-reviewer` (push + PR) — the `packages/code-reviewer` gate (own lockfile: `npm ci` + lint + typecheck + hermetic unit tests). The package is excluded from the root tsc/eslint graphs, so this job is its only coverage **for lint/types/tests**. Its **formatting** is gated elsewhere — by `npm run format:check` in the `ci` job, which is repo-wide and reaches every path `.prettierignore` does not protect. No secrets (fork-PR-safe); not in `deploy.needs`.
- `integration` (push + PR) — full Vitest suite incl. `tests/jobs.rls.test.ts` against an ephemeral local Supabase (Docker). Uses no GitHub secrets (local keys are generated), so it also runs on fork PRs. Supabase Docker images are cached across runs (`actions/cache`) and `supabase start`/`db reset` retry once — anonymous pulls from `public.ecr.aws` get rate-limited on shared runners (see lessons.md).
- `e2e` (push + PR) — Playwright browser gate (`npm run test:e2e`) on the north-star flow (risks #1+#6) and the stall→terminal spec. Boots the same ephemeral local Supabase (image cache + retry hardening shared with `integration`), backgrounds `supabase functions serve enhance` with a **generated** signing secret + the `E2E_ALLOWED_OUTPUT_ORIGIN` stub seam, and runs chromium (cached). The Cloud-AI pipeline is **stubbed** — a self-signed Replicate `/callback`, no token, no cold boot. For the Sunburst spec the serve env also sets `CLOUD_PIPELINE_ENABLED=true`, a generated `DB_WEBHOOK_SECRET` (the spec's bearer when it calls `/start` itself), a fake `OPENAI_API_KEY` and `E2E_OPENAI_BASE_URL` pointing at the fixture server's OpenAI stub; that is safe only because the DB trigger is a no-op without Vault secrets, so no Bread job ever reaches Replicate. No GitHub secrets (fork-PR-safe). The live cold-boot path is a manual smoke (`context/foundation/cloud-live-smoke.md`), never a PR gate.
- **Docs-only PRs skip the heavy steps of `integration` and `e2e`, not the jobs.** When every path a PR changes is under `context/` or is the root `temp_steps.md` (allowlist: `scripts/lib/docs-only.ts`; single files match exactly), both jobs still run and report green — they are required checks — but their first step (`.github/actions/docs-only-scope`) gates off Docker, Supabase and Playwright. A green `e2e` on such a PR therefore ran no tests; the step summary says so. Master pushes and dispatches always run in full, so `deploy` is gated exactly as before. Do not replace this with `paths-ignore` (a required check that never reports blocks the merge forever) or with a separate classifier job (it would enter `deploy`'s `needs` graph). `ci` and `code-reviewer` are not skipped; `ai-review` has had its own docs-only skip since #237 (it excludes all `**/*.md` from the reviewed diff).
- `deploy` (push to master only, gated by `needs: [ci, integration, e2e]`) — Worker via `wrangler-action` + `enhance` Edge Function via the pinned supabase CLI.
- `deploy-skipped-alarm` (master push only, `always()`) — fires when a gate fails and `deploy` is therefore SKIPPED, emitting a `::error::` plus a job summary that names the consequence: **the commit is on master but production still serves the previous one**. Added after run 32298488149, where a flaky `e2e` silently withheld a deploy and a session's merged work sat undeployed until spotted by chance — `deploy: skipping` is indistinguishable from the PR case where skipping is correct. It is an ALARM, not a gate change: it never deploys and never overrides `deploy.needs`. Not a required check.

All jobs run under a workflow-level `concurrency` block (`group` = workflow + ref, `cancel-in-progress` for any ref ≠ `refs/heads/master`): a new push to a PR branch cancels its in-flight runs to save Actions minutes, while runs on `master` are never cancelled (PR #72).

**AI review (advisory, PR-only).** `.github/workflows/review.yml` runs the `packages/code-reviewer` finder + judge via OpenRouter, plus a plan-aware implementation review when a plan resolves and the code review passed. It is **never in `deploy.needs`** and never a required check; it runs on same-repo, non-draft, human-authored PRs only (secret-bearing). Trusted rules come from the BASE branch's `.github/ai-review-rules.md`; the plan on the PR head is untrusted data. Markdown is excluded from the reviewed diff. The weekly report (`.github/workflows/ai-review-weekly-report.yml`) reads the `ai-review-output` artifact, so its `retention-days` must stay ≥ 8. **Details, gotchas and costs: [`context/foundation/ai-review-pipeline.md`](context/foundation/ai-review-pipeline.md) — read it before changing the review workflows, the action or `packages/code-reviewer`.**

## 10x-cli profile & workflow

- The 10x-cli's active profile is **Claude Code** (verify with `10x doctor` — it validates the `.claude/` tool dir), so `10x get` refreshes `.claude/skills/`; after a re-fetch, re-sync the `.agents/skills/` copies and run `npm run check:skills`. Run the same check after every manual re-sync. **Fresh machine, or the full setup/recovery procedure: [`context/foundation/agent-env-setup.md`](context/foundation/agent-env-setup.md).** To switch the managed profile, re-run `10x get <ref> --tool <name>`; the CLI will prompt to migrate existing artifacts.
- Lesson artifacts (skills, prompts, rules, config templates) are managed via the CLI, not edited by hand. `10x list` browses; `10x get <ref>` (e.g. `10x get m1l1`) fetches and applies a bundle; `10x get <ref> --dry-run` previews; `10x doctor` diagnoses auth, API, config, and tool-directory issues. For a bulk refresh of _new_ content use `10x sync --all` rather than a loop of `10x get` — it pulls every unlocked lesson in one shot and avoids the clobber described in the next bullet. (To restore an existing workspace, run `ai-toolkit setup` instead — see the allowlist bullet above.)
- Re-fetching a different lesson cleans up artifacts from the previous lesson that aren't in the new one. Hand-editing files under `.claude/skills/` will be overwritten on the next `10x get` for the same lesson.
- **Upstream README is authoritative** for install/usage: `https://raw.githubusercontent.com/przeprogramowani/10x-cli/refs/heads/master/README.md`. If memory and the README disagree, follow the README.
- **Run `10x doctor` before guessing** at CLI failures — it covers auth, API reachability, config, version, and tool-directory presence.
- **Auth is interactive (magic link).** If a shell can't accept input, ask the user to run `10x auth` themselves via the `!` prefix.
- Deeper guidance: `.claude/skills/10x-cli-setup/SKILL.md` (first-time install / re-auth / tool reconfiguration) and `.claude/skills/10x-cli-guide/SKILL.md` (daily-usage reference, troubleshooting matrix, platform tips).

### Archive workflow extensions (durable fallback)

These behaviors were added to `.claude/skills/10x-archive/SKILL.md` (step 6) but live here too because a `10x get` re-fetch can overwrite the managed skill. **When archiving a change** (via `/10x-archive` or equivalent), after the base move + stamp + roadmap-item close, also:

- **Refresh status across the other tracking md files** (best-effort, never blocks): in `context/foundation/roadmap.md` flip the matching **Backlog Handoff** table row to `done` with an `Archived <date> → <archive-path>. Issue #<n>.` note; in `context/foundation/github-issues.md` set the final-mapping **Status** cell for the change to `done` and append a row to its `## Status updates` log (`| date | roadmap-id | #issue | action |`). These follow `github-issues.md`'s own note that issue state should stay in sync with the roadmap `Status` on archive.

## Repository status

This repository is a **10xDevs course workspace** that has been bootstrapped with an Astro 6 application (Supabase + Cloudflare Workers). Two layers of artifacts coexist:

- **Course artifacts** managed by `@przeprogramowani/10x-cli`:
  - `skills-lock.json` — bootstrap artifact from `10x-astro-starter` in the vercel-labs `skills` CLI format; tracks 2 starter skills with CRLF-sensitive folder hashes and is not the `10x get` inventory.
  - `.claude/.10x-cli-manifest.json` — authoritative inventory and raw-byte sha256 baseline produced by `10x get` for managed skills and prompts.
  - `.claude/skills/<name>/SKILL.md` — skill bundles pulled in by `10x get`.
- **Application code** scaffolded from `10x-astro-starter` — see "Project: Astro + Supabase + Cloudflare" above for commands, architecture, and conventions. Bootstrap audit trail lives at `context/changes/bootstrap-verification/verification.md`.

<!-- BEGIN @przeprogramowani/10x-cli -->

## 10xDevs AI Toolkit - Module 3, Lesson 4 (E2E Tests)

**For E2E tests, use the `/rune-e2e` skill.** It is the single source of truth
for the workflow — risk → seed test + rules → generate → review against the five
anti-patterns → re-prompt → verify. The skill's `references/` carry the full
rules, anti-patterns, seed pattern, and prompt-template.

A few hard rules that hold even before you invoke the skill:

- **Locators:** `getByRole` / `getByLabel` / `getByText` first; `getByTestId`
  only when accessibility attributes are ambiguous. Never CSS selectors, XPath,
  or DOM structure.
- **Never `page.waitForTimeout()`.** Wait for state: `toBeVisible()`,
  `waitForURL()`, `waitForResponse()`.
- **Test independence + cleanup.** Each test runs standalone — its own setup,
  action, assertion, and cleanup; unique ids (timestamp suffix) so parallel runs
  and re-runs don't collide.

Two boundaries to keep straight:

- **DOM (snapshot) is the default.** Vision (`--caps=vision`) is a supplement for
  visual-only risks (layout, z-index, animation); for pixel regression prefer
  deterministic tools (`toMatchSnapshot`, Argos, Lost Pixel). VLM model
  selection/cost is a debugging topic (Lesson 5), not testing.
- **Healer helps on selectors, harms on logic.** A changed selector → healer
  re-finds it (route through PR review). A changed business behavior → healer
  masks the bug; that failing-test-to-fix case is Lesson 5.

<!-- END @przeprogramowani/10x-cli -->
