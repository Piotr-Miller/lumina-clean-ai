<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: GPT-Image-2.6 Sunburst Delivery

- **Plan**: `context/changes/gpt-image-26-sunburst-delivery/plan.md`
- **Scope**: Phase 3 (phases 1–7)
- **Session**: fresh
- **Base**: `53efb97f10939280e5192fb1ce7d6c883bbebd03` (Progress, including the Phase 2 review fixes immediately before Phase 3)
- **Head**: `9ca90a2a76007e64c6acd57e0d4037ab2f2c03ba`
- **Worktree**: excluded
- **Checks ran at**: `9ca90a2a76007e64c6acd57e0d4037ab2f2c03ba`
- **Manual acceptance**: 0 of 1 confirmed — pending: `3.5`
- **Date**: 2026-12-05
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 5 warnings, 3 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | WARNING |
| Success Criteria    | PASS    |

## Findings

### F1 — The photo upload can follow redirects outside the approved origin

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: `supabase/functions/enhance/providers.ts:274`
- **Detail**: Preparation restricts the initial destination. The multipart POST still uses Fetch's default redirect behavior, so a method-preserving upstream redirect can resend the private photo to a second destination. This weakens both the origin restriction and the one-request contract. It requires a redirect from the configured upstream. [Fetch Standard — HTTP redirects](https://fetch.spec.whatwg.org/#http-redirect-fetch)
- **Fix**: Set `redirect: "error"` on the OpenAI request and assert the policy in the injected fetch test.
- **Decision**: FIXED — `redirect: "error"` on the OpenAI POST; the success test asserts the request's redirect mode. Break (option removed) turned it red. Siblings: Replicate create/cancel n/a (fixed host, no photo in the body); the `/callback` output GET (`index.ts`) n/a for this class (no photo or credential is sent), but a redirect can leave its host allowlist — tracked in `follow-ups/review-fixes.md` (deferred, needs a check of Replicate's delivery redirects). reopened: none

### F2 — The response cap runs after the Edge buffers the body

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/providers.ts:282`
- **Detail**: `res.text()` reads the entire upstream body before the length check at line 293. The timeout limits the read's duration. A large response can exhaust the 256 MB worker before the job records a terminal failure, leaving the watchdog to end a counted job. The Replicate output path already limits bytes during the read in `supabase/functions/enhance/index.ts:344`. [Supabase Edge Function runtime limits](https://supabase.com/docs/guides/functions/limits#runtime-limits)
- **Fix**: Share a streaming byte cap between the provider paths and keep OpenAI's timeout and status-only classification for empty error bodies.
  - Strength: Limits the data retained before decoding and preserves the existing failure codes.
  - Tradeoff: The caller must handle empty responses according to each provider's contract.
  - Confidence: HIGH — the current length check follows body materialization and the sibling reader already demonstrates a cap during the read.
  - Blind spot: Hosted worker memory and latency at the maximum legitimate response size remain unmeasured.
- **Decision**: FIXED — new `body-cap.ts` (`readBodyCapped`, `BodyCapExceededError`) shared with `/callback`; the OpenAI answer is read under `MAX_RESPONSE_BYTES` while streaming, a body-less error answer reads as empty and is classified by status. Tests: an endless stream without Content-Length, an over-cap Content-Length, a body-less 429. Break (`res.text()`) turned two red, under a 3 GB memory cap (the first, uncapped break run OOM-killed the host session because that test's stream was endless; the stream now ends a few chunks past the cap). Siblings: Replicate create's error body and prediction JSON now read under `REPLICATE_MAX_RESPONSE_BYTES` (fixed); `/callback` output already capped (n/a); `/callback` webhook body `req.text()` before signature check tracked in `follow-ups/review-fixes.md` (pre-existing, gateway-bounded). reopened: none

### F3 — A canceled job can send its photo after the source download completes

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/providers.ts:255`
- **Detail**: The guarded claim exposes `processing` before the provider downloads the source (`start-core.ts:176–188`). If Storage has started serving the photo, the owner can cancel and delete the stored object while the download is still in flight. Once the download resolves, the task can start the first billable POST without checking whether the job is still processing. The guarded completion prevents the result from replacing the canceled row. The plan's claim-before-download sequence leaves this window open.
- **Fix**: Recheck the claimed job's state after download and immediately before dispatch, and cover a cancel while the source read is pending.
  - Strength: Avoids sending photos for cancellations already committed during the download while preserving the claim-based accounting policy.
  - Tradeoff: Adds one bounded database read for Sunburst and requires an explicit path for a failed read.
  - Confidence: HIGH — the current path awaits the download and proceeds directly to sending after size validation.
  - Blind spot: A state recheck leaves a smaller race between the check and the network dispatch.
- **Decision**: FIXED — `ProviderStartDeps.stillClaimed()` (core: `isProcessing`, index: `getJobById(...).status === "processing"`) is read after the download, immediately before the POST. Not processing → `JobReleasedError`: nothing sent, no failure write, no Sentry event, a warning and usage outcome `not_sent`, `/start` task ends 200 `skipped`. A failed re-read sends nothing and fails `start_failed` (counted). Tests: cancel during a pending source read; failed re-read. Break turned it red. Siblings: `replicateProvider` n/a (no download between the claim and its call; source is signed before the claim). reopened: none

### F4 — Rejected outputs lose the usage OpenAI reported

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: `supabase/functions/enhance/providers.ts:318`
- **Detail**: The provider assigns usage only after `parseEditsResponse` accepts the image. A billable HTTP 200 response with a wrong-size or malformed image logs `usage: null` and `estUsd: null` even if it carried usable token counts. The existing wrong-size response fixture carries usage (`start-core.test.ts:524–535`) and its test checks only the outcome (`start-core.test.ts:694–700`). The pilot attempt ledger depends on this line to reconcile counted failures with spend.
- **Fix**: Extract numeric usage when the JSON envelope is read, and extend the wrong-size test to check the retained usage and estimate.
- **Decision**: FIXED — usage is picked from the parsed JSON before the status and image checks; the wrong-size test now asserts `usage.output_tokens` and `estUsd`. Break (usage only after parse) turned it red. Siblings: none (the Sunburst usage line is the only usage log). reopened: none

### F5 — Output validation accepts incomplete PNGs and exceeds the bucket limit

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/openai-images.ts:196`
- **Detail**: Signature and matching header dimensions suffice to mark a result as succeeded. The success fixture in `openai-test-images.ts:33–61` has no image data or end chunk, so that test can pass with an output the browser cannot open. Also, 34,000,000 base64 characters can decode to 25,500,000 bytes, while the `photos` bucket caps objects at 25,000,000 bytes (`supabase/migrations/20260528120100_create_photos_storage.sql:22–28`). Such an output passes the provider size check and can fail later at upload. [PNG specification — critical chunks](https://www.w3.org/TR/png-3/#11critical-chunks)
- **Fix**: Enforce the decoded byte limit and validate PNG chunk structure before upload. Use a decodable synthetic PNG for the success test and cover truncated output and the byte limit separately.
  - Strength: Rejects obviously incomplete images and aligns the provider check with Storage.
  - Tradeoff: Adds a bounded pass over the chunk headers and a valid generated test fixture.
  - Confidence: HIGH — the test fixture has only a header and the configured limits differ by 500,000 bytes.
  - Blind spot: Structural validation cannot establish that the compressed pixels will decode in every browser.
- **Decision**: FIXED — `MAX_RESULT_BYTES = 25_000_000` (bucket `file_size_limit`), `MAX_B64_JSON_CHARS` derived from it, a decoded-size check, and `checkPngStructure` (IHDR first, ≥1 IDAT, empty IEND last, lengths in bounds, nothing after IEND). The success fixture is now a complete PNG with real CRCs and a stored-deflate IDAT; PIL opens and loads it at 2192×1648, and a test inflates its IDAT. Tests: decoded size at the char cap, header-only, cut mid-chunk, trailing bytes, no IDAT. Break (structure check removed) turned it red. Siblings: `/callback` Bread output cap was 25 MiB (26,214,400) above the bucket — now `MAX_RESULT_BYTES` (fixed); Bread output PNG structure not checked — n/a here (Bread returns the image Replicate encoded; tracked in `follow-ups/review-fixes.md`). reopened: none

### F6 — Provider error metadata bypasses the Edge log limit

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: `supabase/functions/enhance/openai-images.ts:293`
- **Detail**: `openAiDetail` truncates the message field and interpolates raw `error.code` and `error.type`. Long or multiline metadata can make the complete warning exceed its intended bound or break it across log lines. The warning goes directly to the Edge console (`index.ts:229`).
- **Fix**: Normalize and bound the whole log detail, and apply the existing key redaction before writing it to the console.
- **Decision**: FIXED — `openAiDetail` collapses every field to one line, bounds code and type to 64 chars and the message to 200, then runs the shared `scrubRedactString` (keys, tokens, URL queries; whole line ≤ 300 + marker). Test: multi-line and oversized code/type plus an `sk-` key. Break (scrub removed) turned it red. Siblings: Replicate create's error detail went to `jobs.error_message` unscrubbed although the comment said it may echo the signed URL — now scrubbed and capped (fixed, test + break red). reopened: none

### F7 — Billing tests derive their expected codes from production

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: `supabase/functions/enhance/start-core.test.ts:658`
- **Detail**: The provider-level and classifier tests both enumerate production `BILLING_LIMIT_CODES` (`openai-images.test.ts:234`). Removing or misspelling a plan-listed value such as `project_spend_limit_exceeded` also removes the test case that would show a real project limit falling back to rate-limit copy without an owner alert. The current production set contains all six required values.
- **Fix**: Use an independent test fixture with the six plan-listed codes and assert that each produces the billing failure and its alert.
- **Decision**: FIXED — `PLAN_BILLING_LIMIT_CODES` in `openai-test-images.ts` lists the plan's six codes literally; both the classifier test and the provider test iterate it. Siblings: none (grep for production constants iterated in the Sunburst tests).

### F8 — The cleanup alert can outlive the background task

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: `supabase/functions/enhance/start-core.ts:204`
- **Detail**: Indeterminate result writes preserve the result object and queue a warning with the key for manual cleanup (`complete.ts:118–140`, `index.ts:263–266`). The task explicitly flushes Sentry only for a confirmed terminal race. If the worker ends before the queued send completes, the Sentry alert can be dropped. The Edge console still records the warning. This behavior predates Phase 3 and is now reachable from the first registered sync provider. The Replicate callback has the same gap at `index.ts:515`.
- **Fix**: Await the existing bounded Sentry flush for reported indeterminate results in both callers before their work ends.
- **Decision**: SKIPPED — predates Phase 3 and also affects the Replicate callback; noted in `follow-ups/review-fixes.md`.

## Review Notes

- **Bookkeeping in diff**: `context/changes/gpt-image-26-sunburst-delivery/plan.md`.
- The base includes the Phase 2 review follow-up at `53efb97`. The only local edit at review start adds the four Phase 3 verification SHAs to `plan.md`. It identified the committed head and was excluded from the implementation diff.
- The diff includes every Phase 3 file named in Changes Required. The three additional source and test paths support planned work. `src/lib/services/sunburst-size.ts` implements the shared size rule permitted by the plan. `supabase/functions/enhance/openai-test-images.ts` provides synthetic fixtures. `tests/cancel.handler.test.ts` pins the provider-neutral warning.
- The sync path keeps pre-claim config validation and upload-race signing, uses the guarded claim once, and records the model version on completion. Bread still records its model version with the prediction id and the shared success write preserves it. A canceled or otherwise terminal job cannot be overwritten by a late completion. The Edge logs the sync cancel outcome and the Worker's missing-seam warning is provider-neutral. The Worker already ignored all successful Edge response bodies.
- Reviewed 37 of 41 lesson entries selected by the `impl-review` stage tag. The Deno suite checks the study's recipe, size vectors, usage rates, and the behavior and parity of both key scrubbers.
- The configured Stryker/Vitest runner excludes the Deno tests. The response and background-task changes here concern the stalled-job risk in `context/foundation/test-plan.md` §2. The in-scope Worker edits touch cancel diagnostics and model metadata. They leave the owner-scoped mutation, retention logic and admission RPC outside this phase's changed behavior. Mutation testing was skipped because the configured runner cannot exercise the changed Edge behavior.
- The acceptance script exited 0 and returned `3.5 pending` for the owner's recipe comparison. The automated comparison passed. Hosted `waitUntil`, cost and result delivery are covered by the later pilot and were outside this phase's checks.

### Automated verification

| Criterion | Command                                                                                | Result and output                                                  |
| --------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 3.1       | `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` | Exit 0. No diagnostics.                                            |
| 3.2       | `deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/`  | Exit 0. `97 passed (14 steps)`, `0 failed`, scrub parity included. |
| 3.3       | `npm run test:unit`                                                                    | Exit 0. `35 passed` test files, `607 passed` tests.                |
| 3.4       | `npm run typecheck`                                                                    | Exit 0. `tsc --noEmit` completed without diagnostics.              |

Deno 2.9.8 ran from the existing `~/.deno/bin` installation. Additional checks passed. `npm run lint` reported `0 errors, 102 warnings`. Prettier reported `All matched files use Prettier code style!` for the TypeScript files in the phase diff.

## Triage (2026-12-05)

Triaged in the implementing session (Codex ran the review and hit its usage limit before triage). Decisions per finding above.

```
═══════════════════════════════════════════════════════════
  TRIAGE COMPLETE
═══════════════════════════════════════════════════════════

  Fixed:     F1, F2, F3, F4, F5, F6, F7   (7)
  Skipped:   F8                           (1)

═══════════════════════════════════════════════════════════
```

Gates after the fixes, all exit 0: `deno check`; `deno test` 108 passed; `npm run test:unit` 607 passed; `npm run typecheck`; `npm run lint` 0 errors. Each fix was broken deliberately and turned its test red, then restored (`cmp` identical). Deliberate breaks now run under `systemd-run --user --scope -p MemoryMax=3G -p MemorySwapMax=0`.
