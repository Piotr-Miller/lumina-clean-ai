<!-- PLAN-REVIEW-REPORT -->

# Plan Review: GPT-Image-2.6 Sunburst Delivery Implementation Plan

- **Plan**: context/changes/gpt-image-26-sunburst-delivery/plan.md
- **Mode**: Deep
- **Date**: 2026-12-04
- **Plan sha256**: a82c6eef64806421170a47086c6b47fafb3cc17faab7e48e45717998b6d89eb7
- **Plan sha256 after triage**: e8a2dd642c0e296e7b2de2868501ebbc409355874577541284eed5c29ccc8cae
- **Verdict**: REVISE
- **Findings**: 0 critical, 9 warnings, 1 observation

## Verdicts

| Dimension              | Verdict |
| ---------------------- | ------- |
| Requirement Definition | WARNING |
| End-State Alignment    | PASS    |
| Lean Execution         | PASS    |
| Architectural Fitness  | WARNING |
| Blind Spots            | WARNING |
| Plan Completeness      | WARNING |

## Grounding

- **Paths**: 58/58 ✓. The 49 paths to modify exist. The 9 to create are absent, and their parents exist. Every Manual `— surface:` path exists or is created by the plan.
- **Symbols**: 15/16 ✓. `markJobSucceeded` writes no `model_version` today (F9).
- **Brief↔plan**: one mismatch. The consent-across-retry origin is "Plan" in the brief and "user" in Definitions (F10).
- **Commands**: 9/9 match the recorded status, all exit 0:
  - `npm run typecheck`
  - `npm run lint`
  - `npm run test:unit`
  - `deno check`
  - `deno test` (59 passed)
  - `npx playwright test --list`
  - `npm run format:check`
  - the stale-claim grep (2 matches)

  Rows marked not run carry reasons. Row 7.1 is mislabelled `(paid)` (F9).

- **Definitions**: 6/8 have a user or product origin. Two are flagged:
  - "Consent per photo": the owner origin is not recorded (F10).
  - The small-photo refusal under "Request size": a code artifact, since that branch never fires (F2).
- **Progress↔Phase**: all 7 phases and 33 rows match. No checkboxes appear outside Progress.
- **Contract surfaces**: `docs/reference/contract-surfaces.md` is absent, so this check was skipped.
- **Lessons**: 31 of 41 entries apply to plan-review.
- **Degenerate walkthrough**, on a dataset built for this review:
  - A 320×240 web photo gets a 2192×1648 request and is not refused (F2).
  - 3000×1000 is admitted and 3001×1000 is refused (decided).
  - No active path row leaves the UI undecided (F4).
  - A stale page without `pathId` gets a 400 with the `fileExtension` text (F4).
  - A watchdog timeout on Sunburst shows the generic copy (F1).
  - A 429 from the project spend limit risks the rate-limit copy (F3).
  - A moderation block followed by Try again keeps the consent (decided, origin unrecorded, F10).
- **Blast radius**: `tests/jobs.rls.test.ts:284`, `:815` and `:1525` pin the 7-argument admission (F6). `src/lib/services/cloud-admin.handler.ts:107` mirrors the env cap for display only.

## Findings

### F1 — The no-raw-text rule is enforced only in the UI

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Requirement Definition
- **Location**: Definitions "Sunburst failure codes"; Phase 3 §2 step 4; Phase 4 §2
- **Detail**: The owner decided that no raw OpenAI error text reaches the user for any Sunburst failure (change.md, round 2). The plan narrows this to "the UI".
  - Phase 3 keeps "a bounded detail" of OpenAI's error in the thrown message, and `runPipeline` writes that message to `jobs.error_message` (`supabase/functions/enhance/start-core.ts:226-232`).
  - Signed-in users can SELECT every column of their own rows (`supabase/migrations/20260528120000_create_jobs_table.sql:117`), and Realtime broadcasts the row (`:137`). Text such as `safety_violations=[sexual]` therefore reaches the user's browser. Only `allowRawMessage:false` keeps it off the screen.
  - That flag also hides the app's own copy. The watchdog timeout route writes `error_code: "timeout"` with the "took too long" text (`src/lib/services/timeout.handler.ts:88-92`). Under the plan, `timeout` is an unmapped code, so a Sunburst user gets the generic failure. That is the expected outcome when the 150 s worker is killed, which the plan relies on as its backstop.
- **Fix**: Sanitize where the row is written.
  - The `openai` provider throws a fixed, user-safe sentence per code, plus the HTTP status and OpenAI's `error.code`.
  - The bounded OpenAI detail goes only to `deps.warn` and Sentry.
  - Drop `allowRawMessage`, so the existing fallback keeps showing app-written messages such as `timeout`.
  - Add Deno cases asserting that OpenAI's `message` never appears in the written `errorMessage`.
  - Strength: The owner's rule is enforced where the data is created. A UI flag and a regression both go away.
  - Tradeoff: The job row no longer carries OpenAI's wording, so diagnosis needs the Edge log or Sentry.
  - Confidence: HIGH — the grant, the Realtime publication and the timeout write were all read directly.
  - Blind spot: Non-OpenAI texts on this path, such as storage signing errors, stay raw. They carry no provider wording.
- **Decision**: FIXED — Fix in plan; edited: Current State Analysis, Key Discoveries, Critical Implementation Details, Definitions (Sunburst failure codes), Desired End State, Phase 3 §1, §2, §4, Phase 4 §2, §4, Testing Strategy; plan-brief Key Decisions; reopened: none

### F2 — Small photos are never refused and come back as a ~3.6 MP generative upscale

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Requirement Definition
- **Location**: Definitions "Request size"; Phase 3 §1 `requestSize`; Phase 4 §3 redraw
- **Detail**: The plan says a photo that is too small is refused in the browser before admission. The study's rule never refuses one.
  - The input dimensions enter `request_size` only as an aspect ratio (`scripts/s19/run-candidate.py:117-132`). The `min_pixels` check compares the candidate output area, which is near the 3,686,400 cap for any aspect up to 3.0.
  - Running the study's code: 320×240 → 2192×1648, 100×100 → 1920×1920, and 1×1 → 1920×1920. So `too_small` is unreachable, and its browser copy would never show.
  - A small web photo therefore goes to OpenAI and comes back with roughly ten times the pixels, all of the added detail invented. Nobody decided that.
  - The study never varied input size: all seven frozen vectors have a long edge of 3840 px or more (research.md §2). The pilot sample does not vary it either.
- **Fix A**: The owner sets a minimum input size, for example a short edge of at least 1080 px or at least 2 MP. The browser refuses anything smaller before admission, with copy pointing to Local.
  - Strength: No untested upscale reaches a user, and none costs a cap slot or money.
  - Tradeoff: The number is chosen without data, and some legitimate small photos are turned away.
  - Confidence: MED — the threshold is a guess.
  - Blind spot: How often users upload small photos is unknown.
- **Fix B ⭐ Recommended**: Accept small inputs, as the study's rule does.
  - Rewrite the Definitions row to say there is no size refusal. Keep `too_small` only as a defensive Edge branch with no browser copy.
  - Add one photo of 1 MP or less to the pilot pre-registration, so the case gets a full-size review under the pause rule.
  - Strength: No new product rule; evidence comes before policy, and the UI is smaller.
  - Tradeoff: Until the pilot, small-photo behaviour has had no review.
  - Confidence: MED — one sample is thin evidence.
  - Blind spot: Whether one sample is representative.
- **Decision**: FIXED — Fix B; edited: Definitions (Request size), Critical Implementation Details, Phase 3 §1, §4, Phase 4 §3, §4, Phase 7 pilot.md contract; change.md Notes; reopened: none

### F3 — The project spend limit's documented error code would read as "Cloud AI is busy"

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Requirement Definition
- **Location**: Definitions "Sunburst failure codes"; Phase 3 §1 `classifyOpenAiFailure`, §4 tests
- **Detail**: change.md says the docs give no error code for the project hard limit. OpenAI's docs now do (spend-limits, rate-limits and error-codes guides, read through Context7 on 2026-12-04):
  - When an enforced limit is hit, requests return 429 with `project_spend_limit_exceeded` or `organization_spend_limit_exceeded`.
  - `insufficient_quota` and `billing_hard_limit_reached` are treated as permanent errors.
  - The broader `error.type` can be `insufficient_quota`.

  The plan's rule ("names a quota or billing limit") does not obviously match `project_spend_limit_exceeded`, which is the code for the owner's actual $10 ceiling. The tests cover only `credit_balance_exhausted` and `api_key_spend_limit_exceeded`.

  A miss would surface the hard stop as `provider_rate_limited`, which the owner ruled out, and every claimed retry would use up a cap slot. "Alerts the owner" currently rests only on the generic `captureException` that every failure gets.

- **Fix**:
  - Replace the fuzzy rule with an explicit list that maps to `provider_billing_limit`: `project_spend_limit_exceeded`, `organization_spend_limit_exceeded`, `api_key_spend_limit_exceeded`, `credit_balance_exhausted`, `insufficient_quota`, `billing_hard_limit_reached`, and `error.type === "insufficient_quota"`. Any other 429 maps to `provider_rate_limited`.
  - Test each code, plus `rate_limit_exceeded` and `slow_down`, which map to the rate limit.
  - On `provider_billing_limit`, send a dedicated Sentry message that states the consequence: every Sunburst job fails until the limit is raised.
  - Correct the claim in change.md.
- **Decision**: FIXED — Fix in plan; edited: Definitions (Sunburst failure codes), Desired End State, Phase 3 §1, §2, §4, Testing Strategy; change.md Notes (round-2 claim corrected); reopened: none

### F4 — With no active path, the page's behaviour is undecided and submit becomes a misleading 400

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Requirement Definition
- **Location**: Definitions "Active path"; Phase 4 §1, §3
- **Detail**: Definitions say that when no row is active, the page prop is null and Cloud shows as unavailable. Phase 4 §1 says instead that the page renders and the Cloud submit gets the 503. Nothing in Phase 4 builds an "unavailable" state.
  - The workspace shows Process whenever `engine === "cloud" && isAuthenticated` (`src/components/enhance/EnhanceWorkspace.tsx:433`).
  - Zod requires `pathId`, so a null prop cannot form a valid body. The user gets a 400 that reads "Expected fileExtension (jpg|png) and matching mimeType." (`src/lib/services/cloud-create-job.handler.ts:131`).
  - A stale cached page without `pathId` gets the same text.
- **Fix**:
  - When `activeCloudPath` is null, show the existing `cloud_paused` maintenance copy in place of Cloud's Process button, and never call create-job.
  - Render the non-Sunburst label and FAQ.
  - Make the 400 for a missing `pathId` tell the user to reload the page.
  - Add one unit case for each.
- **Decision**: FIXED — Fix in plan; edited: Definitions (Active path, The path the user saw), Phase 2 §2, §3, Phase 4 §1, §2, §3, §4, Testing Strategy; reopened: none

### F5 — The pilot verdict cannot see failed attempts

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Blind Spots
- **Location**: Definitions "Pilot output"; Phase 7, `evaluations/pilot.md` contract
- **Detail**: The verdict reads only delivered outputs.
  - Blocked or timed-out jobs are logged but do not count toward the 10, and the pause rule rates content only.
  - No condition on failures is pre-registered. Moderation blocks, timeouts and worker kills can make up any share of attempts and the verdict can still say "continue". Each such attempt costs a user a cap slot.
  - In the study, about 1 first attempt in 17 was blocked.

  This is the lesson _A guard metric that only exists on success cannot detect failure_: count attempts, not successful rows.

- **Fix**: Pre-register two things in pilot.md:
  - An attempt ledger covering every admitted Sunburst job: outcome, code, duration and the cost line.
  - A hold threshold for failed attempts that the owner sets before the first output. For example: hold and review at 3 or more failed attempts before the 10th delivered output, about three times the study's block rate. Alternatively, record "no failure threshold" as an explicit owner decision.
  - Strength: A failure-heavy hosted path cannot pass the pilot silently, and the cost is one table.
  - Tradeoff: One more owner decision, and any threshold on a sample this small is noisy.
  - Confidence: HIGH that the gap exists; MED on the example number.
  - Blind spot: Whether moderation blocks on the owner's photos resemble the study's.
- **Decision**: FIXED — Fix in plan (owner-set threshold: 3 failed attempts before the 10th delivered output, per the owner's 2026-12-05 instruction to apply every recommended fix); edited: Definitions (Pilot output, new row Failure hold), Desired End State, Phase 7 pilot.md contract and Manual Verification, Progress (new row 7.8); change.md Notes; reopened: none

### F6 — A required 8th admission argument breaks the old Worker and three existing test call sites; a default avoids both

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Architectural Fitness
- **Location**: Phase 1 §1–2; Migration Notes
- **Detail**: Dropping the 7-argument `admit_cloud_job` and adding a required `p_bypass_pause` has three consequences:
  - The deployed Worker's admission fails until the merge deploys.
  - A code revert needs a restoring migration (Migration Notes).
  - The existing integration suite breaks. The `admit` helper (`tests/jobs.rls.test.ts:284`) and `admitRpc` (`:1525`) post 7 keys, and the predicate-parity test casts the 7-argument signature with `::regprocedure` (`:815`). Phase 1 lists only the new cases (a)–(h).

  PostgREST does not need the extra argument from old callers. It matches a function once every parameter without a default is supplied, and an omitted defaulted parameter takes its SQL default (PostgREST docs and `Plan.hs` `matchesParams`, read through Context7 on 2026-12-04).

- **Fix**:
  - Declare `p_bypass_pause boolean default false`, and still drop the 7-argument version. One overload remains, so test (h) still holds, and old callers resolve to the new function without a bypass.
  - Remove the deploy-order and rollback-migration notes.
  - Update the `regprocedure` string at `:815`.
  - Add a case: an existing 7-key caller still admits, without a bypass.
- **Decision**: FIXED — Fix in plan; edited: Critical Implementation Details, Phase 1 §1, §2, Testing Strategy, Migration Notes; plan-brief Open Risks; reopened: none

### F7 — Phase 5's spec plan has four gaps

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 5
- **Detail**:
  - **(a)** The spec cannot read the uploaded source back from storage to check for EXIF. On success, `markJobSucceeded` deletes the source (`src/lib/services/photo-job.service.ts:198-200`).
  - **(b)** No fixture has EXIF GPS. `orient-2/6.jpg` carry only an Orientation tag, and `night-rgb*.jpg` have no EXIF block.
  - **(c)** The `chromium` project runs every spec not in its `testIgnore` (`playwright.config.ts:58`). The new spec would also run there, in parallel with the cloud chain. It would race for fixture port 8787 and switch the active path under the Bread specs.
  - **(d)** "The spec asserts that Bread specs still leave rows `queued`" makes one spec depend on other specs' rows, which breaks the E2E test-independence rule.
- **Fix**:
  - Assert no EXIF or GPS on the image part the OpenAI stub recorded.
  - Generate a synthetic GPS fixture the same way `orient-*.jpg` were made, and add a README entry.
  - Add the spec to `chromium`'s `testIgnore`.
  - Move the "no `provider_called_at` with the pipeline on" check into `cloud-stall-surfaces-timeout.spec.ts`, asserted on that spec's own job.
- **Decision**: FIXED — Fix in plan; edited: Phase 5 Changes Required and Manual Verification surface, Testing Strategy; reopened: none

### F8 — Phase 7 straddles the merge with no plan for where its records land

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Plan Completeness
- **Location**: Phase 7
- **Detail**: Rollout step 4 merges the change branch, but everything after it still has to be recorded: pilot.md's ratings, the hosted checks, the verdict, and rows 7.2 and 7.4–7.7.
  - `master` is PR-only, and the plan does not say which PR carries these records.
  - It also does not say how row 7.6 (pre-registration committed before the first pilot output) gets proved. Rebase-merge rewrites branch SHAs (lesson _Never bind sealed or frozen evidence to a branch commit SHA_).
  - At 3 jobs a day, 10 delivered outputs plus check (d) and any blocks take at least four UTC days, unless the owner raises `sunburst`'s daily cap for the pilot. The plan states neither option.
- **Fix**:
  - Land the pre-registration section of pilot.md in the implementation PR. Sunburst can be activated only after that PR deploys (step 5 follows step 4), so master history alone proves the order.
  - Record the hosted checks, ratings, verdict and remaining Phase 7 rows in a follow-up PR from master, citing only master SHAs.
  - State the pilot's cap plan: either at least four days at 3 a day, or a temporary raise in `/admin/cloud`, restored afterwards.
  - Strength: The ordering proof is structural and survives rebase-merge; no SHA goes dead.
  - Tradeoff: Two PRs for one change. The follow-up only touches `context/`, so CI's docs-only path skips the heavy jobs and it runs fast.
  - Confidence: HIGH — this matches the PR-only master and the earlier SHA-rewrite failures.
  - Blind spot: Whether `/rune-archive` expects every Progress row to close on one branch.
- **Decision**: FIXED — Fix in plan (cap plan: seeded 3/day, any raise recorded with its restore); edited: Phase 7 Overview and pilot.md contract; change.md Notes; reopened: none

### F9 — The pointer checklist misses five stale claims, and two of the plan's own statements are wrong

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 6; Key Discoveries; Phase 7 row 7.1
- **Detail**: Five claims become stale after this change but are not in Phase 6, or in Phase 4 for in-app copy:
  1. `AGENTS.md:20`: "per Cloud AI path (today only `bread`)". Check 6.2 greps only for "today only `replicate`".
  2. `context/foundation/test-plan.md:235-237`: the local E2E recipe's Edge serve env lacks `CLOUD_PIPELINE_ENABLED=true`, `OPENAI_API_KEY`, `E2E_OPENAI_BASE_URL` and a shared `DB_WEBHOOK_SECRET`, so a local `npm run test:e2e` fails on the new spec. Line `:124` still says "five specs".
  3. The comment at `.github/workflows/ci.yml:324`: "The provider call stays disabled (CLOUD_PIPELINE_ENABLED=false below)".
  4. `supabase/functions/enhance/providers.ts:14-16`: "Today only `replicate` (Bread) is registered".
  5. `src/lib/enhance-strings.ts:44`: the How-it-works card says Cloud AI "sends the photo to a night-photo model". change.md round 2 names "night-photo model" for replacement, but Phase 4 lists only FAQ answers and the slow hint.

  Two of the plan's own statements are also wrong:
  - Key Discoveries says `markJobSucceeded` writes `model_version` when given (`photo-job.service.ts:193`). That line writes `replicate_prediction_id`, and `MarkJobSucceededCommand` has no `model_version` (`src/types.ts:107-112`). No listed test checks that the column is written.
  - Row 7.1 is tagged `(paid)` and "not run: paid". `supabase db push` costs nothing; it is an external production write.

- **Fix**:
  - Add items 1–4 to Phase 6 and item 5 to Phase 4 §1.
  - Extend check 6.2's grep to "today only `bread`".
  - Correct the Key Discovery, and add a case asserting that `markSucceeded` receives `modelVersion` for a Sunburst success.
  - Relabel 7.1 as `not run: external`.
- **Decision**: FIXED — Fix in plan; edited: Key Discoveries, Phase 3 §2 (providers.ts header), Phase 4 §1 (How-it-works card), Phase 5 (ci.yml:324 comment), Phase 6 items 1 and 5 and check 6.2 (re-run: exit 0, 2 matches), Phase 7 row 7.1 label, Progress 7.1; reopened: none

### F10 — Two decisions the plan made itself lack an owner record

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Requirement Definition
- **Location**: Definitions "Consent per photo"; Phase 2 §2; plan-brief Key Decisions
- **Detail**: Both decisions are reasonable, but neither has an owner record:
  - **(a)** Admins now pass the env `CLOUD_DAILY_CAP=0` kill-switch. AGENTS.md documents that switch as answering before any database work. After Phase 2 it stops everyone except admins. The brief gives the source as "Plan".
  - **(b)** Consent holding across Try again is labelled "user (2026-12-04, plan round)" in Definitions and "Plan" in the brief. change.md records no plan-round decision.
- **Fix**: Ask the owner to confirm both, record them in the change.md Notes, and make the Definitions origin match.
- **Decision**: FIXED — Fix in plan (both decisions confirmed by the owner's 2026-12-05 instruction to apply every recommended fix); edited: Definitions (Consent per photo); plan-brief Key Decisions; change.md Notes; reopened: none
