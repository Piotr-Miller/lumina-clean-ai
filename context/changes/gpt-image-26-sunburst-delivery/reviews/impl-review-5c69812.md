<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: GPT-Image-2.6 Sunburst Delivery

- **Plan**: context/changes/gpt-image-26-sunburst-delivery/plan.md
- **Scope**: full
- **Session**: fresh
- **Base**: 005abf1ad8412a56e12b3fe09ba0898874d1ce8a (explicit: the parent of `143a9de`, the first Phase 1 commit)
- **Head**: 5c69812f9bd9a74f1e188c8701e2eda84005b9e8
- **Worktree**: excluded (clean at review start)
- **Checks ran at**: 5c69812f9bd9a74f1e188c8701e2eda84005b9e8 (current HEAD)
- **Manual acceptance**: 13 of 13 confirmed
- **Date**: 2026-12-05
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 3 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | WARNING |
| Pattern Consistency | PASS    |
| Success Criteria    | WARNING |

The code for Phases 1–6 matches the plan. The drifts are all safer or neutral, and each is a triaged review fix or is recorded in a phase review: `p_bypass_pause is not true` instead of `not p_bypass_pause`; the allowlist check moved from the route into the handler; a stricter `b64_json` cap of 33,333,336 characters; the provider-neutral cancel line; and the usage line written in a `finally` block. No planned item is missing, and every extra file traces to a review decision. Three cross-phase points were checked and are sound: the admission bypass, the absence of OpenAI text in the job row, and the browser–Edge size-rule parity. The findings below are about the record after Phase 7 and two latent weaknesses in the browser and the pilot procedure.

## Findings

### F1 — production-config.md still says the Sunburst rollout has not happened

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/foundation/production-config.md:59, :304-306, :389, :393
- **Detail**: `production-config.md` is the state record for production. Phase 6 wrote four claims into it. Line 59 says `OPENAI_API_KEY` is "NOT SET YET". Line 304 says "Not applied yet … move the outcome here once it is done". Line 389 says the key is "not set yet". Line 393 says the migration is "not applied yet". Phase 7 then did all of it, and `evaluations/pilot.md:90-99` records it:
  - the migration was pushed at 18:41:42 UTC on 2026-12-05;
  - the key was set;
  - `sunburst` was enabled and made active at ≈19:03 UTC, so `bread` is now **inactive** in production;
  - the daily caps were raised to 11 and then restored to 3.

  The epilogue did not carry any of this back, and no live document says that `sunburst` is the active production path. This is the pattern in the lesson "Writing a fact into its canonical home leaves every pointer to it stale".

  **Failure scenario:** before opening a beta, the owner or an agent reads `production-config.md`. It says the migration and key are pending and implies Bread is the path. The reader unpauses Cloud expecting Bread, and every public user is routed to Sunburst and OpenAI. Alternatively, they re-run the rollout from §7.

- **Fix**: Update §7's lead-in and lines 59, 389 and 393 with the dated facts from `pilot.md` (migration applied, key set, `sunburst` active since 2026-12-05 with `bread` inactive, caps back at 3), and point to `pilot.md` for the details.
- **Decision**: FIXED 2026-12-06 — `production-config.md` records the migration applied, `OPENAI_API_KEY` set, `sunburst` active and `bread` inactive, with a warning that lifting the pauses opens Cloud AI on OpenAI.

### F2 — The pilot record does not show the pre-registered review method for P03–P10

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Success Criteria
- **Location**: context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md:141-148 (against :26-30 and :168)
- **Detail**: The review method was registered before any output. It requires each output to be reviewed **at full size, against the original … at 100 %**, with attention to faces, lettering and night skies (`pilot.md:26`). It also requires the **kinds** of change to be recorded against the warning (`:30`), because pause trigger 2 ("a change of a kind the warning does not cover") can only be checked that way.
  - P01 and P02 say "at full size against the original" (`:139-140`). P01's lettering change was "seen only when zoomed".
  - P03–P10 say only "in the local side-by-side viewer: 'all looks good', recorded as `minor` with every change of a covered kind".
  - P03's note judges face presence "at Fit".
  - P09's colour shift was noticed by the agent and attributed to the owner's rating.

  So for 8 of the 10 outputs the record does not show a 100 % review. Their `minor` rating and "covered: yes" were derived from one blanket remark. The "Limits of this verdict" paragraph (`:168`) discloses that the kinds were not itemised, but not the viewing scale.

  **Failure scenario:** a significant change to a face, sign or sky, or a change of an uncovered kind, that is visible only at 100 % goes unrecorded. The "continue" verdict, and the beta decision that will rest on it, then cite eight ratings the pre-registration would not accept.

- **Fix A ⭐ Recommended**: The owner re-reviews P03–P10 at 100 % against the originals and appends dated ratings with itemised kinds below the table. The original rows stay, as with an amendment.
  - Strength: brings the record up to the bar it set for itself, before any beta decision relies on it. The inputs are kept locally in `test-photos/private/sunburst-pilot/`.
  - Tradeoff: about 8 side-by-side reviews of owner time. The result objects may have to be re-downloaded if they were not kept.
  - Confidence: HIGH — the method is already written down.
  - Blind spot: whether the outputs are still retrievable was not checked.
- **Fix B**: Append a dated note that states the viewing scale actually used for P03–P10, and extend "Limits of this verdict" to say so.
  - Strength: cheap, and honest about what the verdict rests on.
  - Tradeoff: leaves pause trigger 2 unverifiable for 8 outputs.
  - Confidence: MEDIUM — whether that is enough is an owner call.
  - Blind spot: the owner may in fact have zoomed in, in which case only the record needs fixing.
- **Decision**: FIXED 2026-12-06 (Fix A) — the owner re-rated P03–P10 with itemised kinds; appended to `pilot.md` as "Re-review 2026-12-06", original rows kept. Pause rule not triggered; verdict unchanged. No per-photo notes were given (recorded as a limit).

### F3 — Amendment A1's "before any job" claim is not provable from master history

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md:62-82 (commit `3a3b8e8`)
- **Detail**: The plan proves that the pre-registration precedes the pilot through master history alone (`plan.md:513`, `pilot.md:9`). That holds for the original section: `5ed76a0` was merged at 18:47:23 UTC, and the first job ran at 19:08:25 UTC. Amendment A1 is different. It replaced the sample ("owner's private photos" became 10 named Commons photos) and the P01 candidate, and it landed through the follow-up PR.
  - On master, `3a3b8e8` has committer date 2026-12-05 22:31:51 +0100, after every job.
  - Its pre-rebase twin `69107ec`, on `origin/chore/gpt-image-26-sunburst-pilot` (`830908d`), was committed at 19:07:46 UTC. That is 39 s before job 1, and it is a local timestamp.
  - No evidence tag exists; only `gpt26-screen-evidence` and `gpt26-wider-evidence` do.

  This is the lesson "Never bind sealed or frozen evidence to a branch commit SHA".

  **Failure scenario:** the pilot branch is deleted after merge, as branches routinely are. Nothing then shows that the change of sample was fixed before any output was seen, and a reader cannot tell it from post-hoc selection.

- **Fix**: The owner pushes an evidence tag (e.g. `sunburst-pilot-evidence`) at `830908d` before the branch is deleted, and A1 cites the tag and `69107ec`.
- **Decision**: FIXED 2026-12-06 — tag `sunburst-pilot-evidence` pushed, pointing at `830908d`, which contains A1 (`69107ec`, committed before job 1); A1 cites it.

### F4 — Browser-side Sunburst safeguards key on the literal id `sunburst` and fail open

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Architecture
- **Location**: src/components/enhance/EnhanceWorkspace.tsx:128, :203-209; src/lib/enhance-strings.ts:350
- **Detail**: Several Sunburst safeguards depend on `isSunburst = activeCloudPath?.id === "sunburst"`: consent, the EXIF-free redraw (`prepareSunburstUpload`), the 12 MP bound and the browser's 3:1 refusal. The plan specified this test (`plan.md:384`). The Edge, however, chooses the backend from `cloud_paths.provider` (`start-core.ts:146`), and `ActiveCloudPath` already carries `provider`. Any path id other than `sunburst` therefore gets Bread's behaviour.

  The Convert-to-RGB re-submit effect (`:203-209`) also sends `{ pathId, params }` with the default Bread `prepare` and no consent check. It is reachable only through Bread's torch-error text, so it cannot fire on Sunburst today. The plan allowed a comment in place of an assertion there.

  **Failure scenario:** a later migration seeds a second `openai` path, for example another complexity, under a new id. The page shows no consent and uploads the original bytes, EXIF and GPS included. The Edge forwards them to OpenAI, because it checks neither consent nor EXIF. The admin panel cannot do this today: it has no INSERT grant and the provider field is read-only.

- **Fix**: Derive the generative-edit mode from `activeCloudPath.provider === "openai"`, or fail closed so that any id other than `bread` needs consent and the redraw. Add `!isSunburst` to the re-submit effect, with one unit test.
- **Decision**: FIXED 2026-12-06 — `src/lib/cloud-path-mode.ts` keys the generative mode on the provider (`openai`); the Convert-to-RGB re-submit is refused on such a path; the landing copy uses the same test; tests in `tests/cloud-path-mode.test.ts` and `tests/landing-copy.test.ts`.

### F5 — The planned hosted CPU-time reading was never taken

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: plan.md:596; context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md:107; context/foundation/cloud-live-smoke.md:137-139
- **Detail**: Performance Considerations says: "Hosted check (a) reads the CPU time from the function log. If it is close to the limit, the pilot records it as a risk."
  - Check (a) records wall time only (26,026 ms) and no CPU figure.
  - The smoke procedure in `cloud-live-smoke.md` does not ask for one.
  - The plan's premise that "base64 decode … [is] native" is only half true. `atob` is native, but `decodeBase64` then copies byte by byte in a JS loop (`openai-images.ts:265-270`), over a b64 string of 5–9 MB per job.

  **Failure scenario:** a larger output pushes CPU towards the 2 s per-worker limit. The worker is killed after OpenAI has billed, the job sits in `processing` until the 300 s watchdog or `/reap`, and nothing on record says how much headroom there was.

- **Fix**: Read the CPU time for one pilot job, preferably P09 (largest output), from the Supabase function log. Add it to check (a), and add the step to `cloud-live-smoke.md` (a).
- **Decision**: FIXED 2026-12-06 (recorded, not measured) — the dashboard exposes no CPU figure; `pilot.md` records CPU headroom as an open risk, and `cloud-live-smoke.md` (a) asks for the reading where the platform exposes it.

## Success criteria

| Row                | Command / evidence                                                                                                     | Result                                                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1.1                | `npx supabase db reset`                                                                                                | not run (writes). The local DB already lists `20261205120000` in `schema_migrations`, and `pg_proc` holds the single 8-argument `admit_cloud_job`                                                            |
| 1.2                | `npx vitest run tests/jobs.rls.test.ts` (local stack env exported from `supabase status`)                              | pass, exit 0: 84 tests. The local `cloud_paths` state was restored afterwards (bread active, sunburst disabled)                                                                                              |
| 1.3, 2.2, 3.4, 4.2 | `npm run typecheck`                                                                                                    | pass, exit 0                                                                                                                                                                                                 |
| 2.1, 3.3, 4.1      | `npm run test:unit`                                                                                                    | pass, exit 0: 38 files, 643 tests                                                                                                                                                                            |
| 2.3, 4.3           | `npm run lint`                                                                                                         | pass, exit 0 (0 errors, 102 warnings)                                                                                                                                                                        |
| 3.1                | `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/`                                 | pass, exit 0                                                                                                                                                                                                 |
| 3.2                | `deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/`                                  | pass, exit 0: 108 passed (14 steps)                                                                                                                                                                          |
| 4.4                | `npm run build && grep -rl "Generative edit" dist/`                                                                    | not run (writes `dist/`)                                                                                                                                                                                     |
| 5.1, 5.2           | Sunburst spec and full `npm run test:e2e`                                                                              | not run: they need the served `enhance` function with the seam env                                                                                                                                           |
| 5.3                | `npx playwright test --list`                                                                                           | pass, exit 0: `[cloud-sunburst]` is listed, 11 tests in 9 files                                                                                                                                              |
| 6.1                | `npm run format:check`                                                                                                 | pass, exit 0                                                                                                                                                                                                 |
| 6.2                | `grep -n -i -e "today only \`replicate\`" -e "today only \`bread\`" AGENTS.md supabase/functions/enhance/providers.ts` | pass: exit 1, no match, as expected                                                                                                                                                                          |
| 7.1                | `npx supabase db push` (external)                                                                                      | not run. Its artifact, `pilot.md` rollout steps 1–2, records the dry run and the push at 18:41:42 UTC                                                                                                        |
| 7.2                | (paid) hosted pilot                                                                                                    | not run (paid) — artifact `context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md` checked: 11 admitted jobs, 10 delivered, 1 forced check-(d) failure, failure hold 0 of 3, total estUsd $0.81 |
| 1.4–7.8 (Manual)   | `acceptance-state.sh`                                                                                                  | all 13 `current` at `ea9dee4`                                                                                                                                                                                |

**Mutation check.** Risk #3 in `test-plan.md` §2 is unbounded spend because a cap fails to reject; Risk #2 is unauthorized access. The maintainer bypass of the env kill-switch (plan Phase 2) maps onto both. Stryker was run scoped on `src/lib/services/cloud-create-job.handler.ts:131-216`.

- Four mutants survived in scope, none of them a finding: emptying the sweep `try` body (pre-existing S-08 code, non-fatal by design) and three log or 500-message string literals.
- Every mutant of the bypass logic was killed: `envCap === 0 && !isAdmin`, `effectiveEnvCap` and `bypassPause: isAdmin`.
- The incremental cache also reported one equivalent mutant at `cloud-job-decisions.ts:145` (`errorCode !== null` → `true`), which is ignored.

## Review Notes

- **Bookkeeping in diff**: context/changes/gpt-image-26-sunburst-delivery/change.md, context/changes/gpt-image-26-sunburst-delivery/plan.md, context/changes/gpt-image-26-sunburst-delivery/plan-brief.md, context/changes/gpt-image-26-sunburst-delivery/research.md, context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md, context/changes/gpt-image-26-sunburst-delivery/follow-ups/review-fixes.md, context/changes/gpt-image-26-sunburst-delivery/reviews/ (seven reports), context/foundation/roadmap.md
- **Lessons**: 37 of 41 ledger entries apply to impl-review and were used as priors. The ones that produced findings are "Writing a fact into its canonical home…" (F1) and "Never bind sealed or frozen evidence to a branch commit SHA" (F3).
- **Caller limits**: this review ran read-only, under the caller's limit to write only this report.
  - `change.md` was **not** stamped. The skill would set `status: impl_reviewed` and `updated: 2026-12-05`.
  - No carry record was written under `.git/rune/`.
  - The triage question was not asked, because nobody could answer it.
  - Decision needed: triage F1–F5 now, later (`/rune-impl-review context/changes/gpt-image-26-sunburst-delivery/reviews/impl-review-5c69812.md`), or leave them to the owner.
- **Delegation**: two read-only agents ran the plan-drift and safety/pattern passes. Their conclusions were re-verified in this session before use.
- **Re-pointed acceptance revisions**: the epilogue moved rows 1.4–6.3 from branch SHAs `9634dcb`, `c07e7d2` and `070bf00` to `ea9dee4`. Each branch SHA's tree is identical to its master equivalent (`9ad20f9`, `3d9a4e9`, `b16af24`), and no surface file changed between those and `ea9dee4`. The repoint is therefore content-sound. Whether a human re-confirmed is recorded only in `change.md` Notes.
- **pilot.md integrity**: the damage done by `5d0ea42` was fully repaired by `ea9dee4`. Diffing `d0be44c` against HEAD changes only the Ratings and Verdict sections. The pre-registration and A1 have been byte-unchanged since `3a3b8e8`.
- **Cross-phase checks with no finding**:
  - **Bypass reach.** `isAdmin` is computed from the session uuid only, and zod strips a body `bypassPause`.
  - **Migration.** One overload remains, `is not true` is used, the lock key is kept, grants are restated, and a 7-key call resolves to `false`.
  - **No OpenAI text in `jobs.error_message`.** Only fixed sentences are written, and `error.code` must match `^[a-z0-9_.-]{1,64}$`.
  - **Stub origin guard.** Userinfo, `localhost.evil.com`, `https:` and `0.0.0.0` are refused. A refused value fails pre-claim, and `redirect: "error"` is set.
  - **Timeout.** The 120 s abort starts at the fetch and also bounds the body read.
  - **Billing codes.** They are an exact set, plus `type` `insufficient_quota`, checked before the 429 mapping, with the Sentry alert.
  - **Size rule.** The browser and the Edge share one module, `src/lib/services/sunburst-size.ts`.
  - **Docs.** `AGENTS.md` and `cloud-live-smoke.md` match the code.
- **Lower-priority notes**, not findings:
  - `downloadSource` and the result upload have no timeout of their own inside the 150 s worker, which the plan accepted.
  - Every render of `/` now waits up to 1.5 s on a service-role `cloud_paths` read (Phase 4 review F1).
  - No test pins `markJobSucceeded` actually writing `model_version`; only the hand-off in `complete.test.ts` is covered.
  - No test covers a timeout that fires midway through the body read.
- **Product state to note**: `sunburst` is the active production path. Every visitor who picks Cloud AI therefore sees the Generative-edit label, the OpenAI consent and the OpenAI FAQ, and non-admins get 503 on submit (check (c)).
