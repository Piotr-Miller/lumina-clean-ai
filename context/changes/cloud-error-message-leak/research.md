---
date: 2026-12-11T22:04:15+01:00
researcher: Claude (Opus 5.5)
git_commit: 11bbce199892182488dee6ad6806fc4139c11538
branch: master
repository: lumina-clean-ai
topic: "Raw internal error text reaches the user instead of copy they can act on — state of the code on 2026-12-11"
tags: [research, codebase, cloud-ai, error-display, deriveDisplayError, enhance-edge-function, sunburst, bread]
status: complete
last_updated: 2026-12-11
last_updated_by: Claude (Opus 5.5)
last_updated_note: "Added follow-up research: owner decisions on start_failed copy, row-write policy and RGBA code (2026-12-11)"
---

# Research: Raw internal error text reaches the user (`cloud-error-message-leak`)

**Date**: 2026-12-11T22:04:15+01:00
**Researcher**: Claude (Opus 5.5)
**Git Commit**: `11bbce1`
**Branch**: master
**Repository**: lumina-clean-ai

## Research Question

`change.md` was written on 2026-09-24 against a Bread-only pipeline. Since then the code gained a provider
seam (`cloud-ai-provider-seam`), a second provider (`sunburst` on OpenAI) and four more mapped error codes.
Bread is now disabled and the public Sunburst beta has been open since 2026-12-06. This report asks: what text
can reach the enhance page on a `failed` Cloud AI job **today**, who writes it, and what a fix in the
display layer must preserve.

## Summary

- **The defect is still live, and it now also affects the path production actually uses.** `deriveDisplayError` maps six codes now,
  not two. But its last line is still `return errorMessage ?? GENERIC_FAILED_MESSAGE`
  (`src/components/hooks/cloud-job-decisions.ts:147`). **`start_failed`, the code most failures land on, has no
  copy.**
- **The Sunburst plan's premise that "on Sunburst the row holds only app-written text" is false.** The archived
  plan kept the raw fallback on that basis
  (`context/archive/2026-12-04-gpt-image-26-sunburst-delivery/plan.md:378`). That holds only for what the
  `openai` provider **itself** throws as `ProviderStartError`. Everything else in `runPipeline`'s `try` throws a
  plain `Error`, and the catch writes its message verbatim as `start_failed`
  (`supabase/functions/enhance/start-core.ts:247-257`). That includes `prepare`, the source download, header parsing,
  the claim, response parsing and the result upload. One of those messages carries the storage path, which
  begins with the user's uuid (`supabase/functions/enhance/index.ts:253`).
- **Even the app-written Sunburst text is not user copy.** It reads, for example, `Sunburst: The provider call failed. (HTTP 500,
code server_error)` (`supabase/functions/enhance/openai-images.ts:325-339`). That is an operator line, and it
  is shown as-is for `start_failed`.
- **Bread's two reported leaks are unchanged in the code**, but Bread is disabled in production, so they are
  latent rather than live. `Signal timed out.` still escapes `createPredictionWithBurstRetry`
  (`supabase/functions/enhance/replicate-create.ts:97`). The Replicate 502 body still goes into the thrown message
  (`supabase/functions/enhance/providers.ts:222-227`). It is now scrubbed, and it is still limited only by the
  Sentry-oriented `MAX_ERROR_DETAIL_CHARS`.
- **A fact in `change.md` is out of date.** It says a `start_failed` like `0b8bf6c1` "consumed no cap slot". That is true
  only before the claim. Since `cloud-ai-provider-seam` (2026-12-04), the claim sets `provider_called_at`, and a
  failure after it **counts** (`AGENTS.md` § Cloud AI cost protection; `start-core.ts:254`
  `fromStatus: claimed ? "processing" : "queued"`). Under a 3-jobs-a-day Sunburst cap, any copy that promises a
  free retry would be wrong for half of the `start_failed` cases.
- **Everything else already follows the right pattern**: the create-job route errors
  (`src/lib/services/cloud-upload.client.ts:55-67`, code → `ROUTE_MESSAGES` → generic), upload errors, network
  errors and the result load (`useCloudJob.ts:404`). The job row's `failed` display is the one surface that still
  trusts upstream text.
- **The fix is small and local.** Make `ERROR_CODE_MESSAGES` the default path, and add entries for `timeout`, `start_failed` and the
  callback and Replicate codes. Keep the RGBA message sniff ahead of the generic message, and return
  `GENERIC_FAILED_MESSAGE` instead of `errorMessage`. Two unit tests pin the current fallthrough and must
  change. One E2E freeze, the timeout text, must keep passing through a new `timeout` code entry.

## Detailed Findings

### 1. The display layer (`src/components/hooks/cloud-job-decisions.ts`)

- `ERROR_CODE_MESSAGES` (`:29-34`) maps `provider_rate_limited`, `moderation_blocked`, `provider_timeout`,
  `provider_billing_limit`. The lookup is guarded with `Object.hasOwn` (`:145`), and a test pins that guard
  (`tests/cloud-job-decisions.test.ts:325`).
- The order on a row-level `failed` (`:144-148`) is code map, then RGBA sniff (`isRgbaAlphaError`, `:48-50`), then
  **raw `errorMessage`**, then generic. The doc comment (`:128-140`) records the fallback as intended and justifies
  it with the Sunburst premise disproved below.
- The non-row branches are already safe. A client timeout gives `TIMEOUT_MESSAGE` (`:149`). A load failure gives
  `loadError` (`:150`), and the only `loadError` value set is `RESULT_LOAD_MESSAGE`
  (`src/components/hooks/useCloudJob.ts:404`).
- The consumer is `useCloudJob.ts:429`. The raw `errorMessage` is still read separately for the
  Convert-to-RGB button (`useCloudJob.ts:434`), so that button is independent of the display copy.
- The client reads `status, result_path, error_message, error_code` from the row (`useCloudJob.ts:71,232`). It does
  **not** read `provider_called_at`, so today the display layer cannot tell whether a failure counted toward the cap.

### 2. Who writes `failed` rows, and with what text

| `error_code`                                                       | Writer                                                                                                                                                 | `error_message` content                                                                                                                            | Copy today                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `start_failed`                                                     | `start-core.ts:134` (lookup), `:150` (unknown provider), `:252` (any non-`ProviderStartError` throw), `openai` provider `providers.ts:300,321,351,363` | raw `err.message`, or `Sunburst: … (HTTP n, code x)` for the `openai` provider's own throws, or the Replicate 5xx body                             | **raw**                                              |
| `provider_rate_limited`                                            | Replicate 429 (`providers.ts:224-227` via `classifyStartFailure`), OpenAI 429 (`providers.ts:383`)                                                     | Replicate body / Sunburst sentence                                                                                                                 | mapped                                               |
| `moderation_blocked`, `provider_timeout`, `provider_billing_limit` | `openai` provider (`providers.ts:358,383`)                                                                                                             | fixed Sunburst sentence                                                                                                                            | mapped                                               |
| `replicate_failed`                                                 | `/callback` (`index.ts:434`)                                                                                                                           | Replicate's `payload.error`, stringified and truncated (`src/lib/services/replicate-webhook.ts:154-186`)                                           | raw, except the RGBA signature                       |
| `callback_failed`                                                  | `/callback` catch (`index.ts:497-504`)                                                                                                                 | any thrown message, e.g. `failed to fetch Replicate output (502)`, `refusing to fetch output from a disallowed host: <url>`, storage upload errors | **raw**                                              |
| `timeout`                                                          | `src/lib/services/timeout.handler.ts:88-92`                                                                                                            | `STRINGS.cloudErrors.timeout`                                                                                                                      | correct, but only because the writer chose that text |
| `canceled`                                                         | `src/lib/services/cancel.handler.ts:133-134`                                                                                                           | `STRINGS.cloudErrors.canceled`                                                                                                                     | not surfaced (optimistic reset)                      |
| `abandoned`                                                        | reaper, `src/lib/services/photo-job.service.ts:447-448,548-549`                                                                                        | `Reclaimed: job stalled past the retention window…`                                                                                                | **raw** (rarely seen: the row is past 24 h)          |

### 3. Sunburst (the path live in production): what actually reaches `start_failed`

`runPipeline` catches everything (`start-core.ts:159-261`). Only a `ProviderStartError` carries its own code.
Every other error becomes `start_failed` with `err.message`, cut to 300 characters by `writeFailure` (`start-core.ts:99-105`).
Plain-`Error` sources on the Sunburst path:

- `prepare`: `OPENAI_API_KEY not set` (`providers.ts:276-279`), or the `E2E_OPENAI_BASE_URL` refusal
  (`openai-images.ts:407-410`). These are configuration faults that a user would see verbatim.
- `signSource` / `readSource`: `failed to download source <sourcePath>: <storage message>` (`index.ts:253`).
  **`sourcePath` begins with the owner's uuid**, so the page would render an internal storage path.
- `readImageDimensions`: `JPEG: expected a marker at byte N`, `unsupported image: neither a JPEG nor a PNG`
  (`openai-images.ts:117-154`).
- `claim` / `complete`: `claimJobForProcessing: failed to claim job …: <PostgREST message>`
  (`photo-job.service.ts:275`), `failed to upload result to <key>: …` (`index.ts:262`).
- `parseEditsResponse`: `OpenAI image is 1024×1536, the request asked for …`, `OpenAI image is not a PNG`
  (`openai-images.ts:207-262`). These are app-written, but technical, and they name the vendor.
- The provider's own `start_failed` sentence: `Sunburst: The provider call failed. (HTTP 500, code server_error)` or
  `… (no HTTP answer)` for a transport failure (`openai-images.ts:325-339`, thrown at `providers.ts:363,383`).
  It is safe to show, but it is not written for the user.

The existing unit test for this case uses a sentence that the provider never produces
(`tests/cloud-job-decisions.test.ts:286`, `"Cloud AI could not finish this photo (HTTP 400, moderation_blocked)."`).
It pins the raw fallthrough at `:320-323`.

### 4. Bread (disabled in production; latent)

- `Signal timed out.`: `AbortSignal.timeout(options.timeoutMs)` per attempt (`replicate-create.ts:97`). The
  `DOMException` rejection is neither a `ProviderStartError` nor caught in `start`, so it becomes `start_failed`
  with Deno's text. **It now happens after the claim**, so the job counts.
- The HTML 502: `Replicate predictions.create failed (${res.status}): ${detail}` (`providers.ts:224-227`).
  `boundedErrorDetail` reads the body under a byte cap and scrubs keys and URL queries, then cuts it to
  `MAX_ERROR_DETAIL_CHARS` (`providers.ts:130-139`). It is still an upstream body, and the limit is still a Sentry
  constant imported into a user-facing path.
- The RGBA case is the one place where the raw message is useful to the UI. It arrives as `replicate_failed`
  carrying Bread's torch error, and the client both sniffs it for copy and offers Convert-to-RGB.

### 5. Surfaces already done right (the pattern to copy)

- `src/lib/services/cloud-upload.client.ts:55-67` maps a route error by `code` through `STRINGS.uploadErrors.route`
  and otherwise falls back to `GENERIC_ROUTE_MESSAGE`. It never shows the server's `message`, with one exception: an
  exact match on the stale-page text (`:60`).
- `safeFetch` (`:76-83`) and `prepareUpload` refusals (`:139-148`) map to `STRINGS.uploadErrors.*`.
- So the change is not a new design. It applies a design the app already uses on every other error surface.

### 6. Tests and gates that will move

- `tests/cloud-job-decisions.test.ts:96-117` (`"pipeline boom"` shown verbatim) and `:160-171` (`start_failed`
  shown verbatim). Both are deliberate pins of the current default and must be inverted.
- `tests/cloud-job-decisions.test.ts:316-323` (Sunburst describe: an unknown code falls back to the row's message)
  must be inverted too. `:318` (`timeout` row shows the timeout copy) must keep passing. Today it passes only
  because of the row's text. After the change it should pass by code.
- `tests/e2e/cloud-stall-surfaces-timeout.spec.ts:146-148` freezes `"Cloud processing took too long. Please try
again."`. That is `STRINGS.cloudErrors.timeout`, so mapping `timeout` → `TIMEOUT_MESSAGE` keeps it.
- No E2E spec asserts a raw `error_message` on screen. `north-star-cloud-result.spec.ts:201-203` and
  `sunburst-generative-edit.spec.ts:287-289` read the row from the database, not from the page.

## Code References

- `src/components/hooks/cloud-job-decisions.ts:29-34` — `ERROR_CODE_MESSAGES`, the map to extend
- `src/components/hooks/cloud-job-decisions.ts:141-151` — `deriveDisplayError`; `:147` is the leak
- `src/components/hooks/useCloudJob.ts:429,434` — display copy vs. RGBA button input
- `src/lib/enhance-strings.ts` (`cloudErrors`) — `genericFailed` already exists, unused on this path
- `supabase/functions/enhance/start-core.ts:99-105,128-134,145-151,236-260` — every `start_failed` write
- `supabase/functions/enhance/providers.ts:101-112` — `ProviderStartError` ("anything else … is recorded as `start_failed`")
- `supabase/functions/enhance/providers.ts:130-139,222-227` — Replicate error body into the message
- `supabase/functions/enhance/providers.ts:264-390` — `openai` provider; its own throws vs. the plain-`Error` calls it makes
- `supabase/functions/enhance/openai-images.ts:325-339` — `FAILURE_SENTENCES` / `failureMessage`
- `supabase/functions/enhance/replicate-create.ts:86-107` — per-attempt `AbortSignal.timeout`
- `supabase/functions/enhance/index.ts:253,262` — storage messages with paths
- `supabase/functions/enhance/index.ts:432-435,488-506` — `replicate_failed` / `callback_failed` writes
- `src/lib/services/replicate-webhook.ts:154-205` — `errorText`, `mapPredictionToOutcome`, `classifyStartFailure`
- `src/lib/services/timeout.handler.ts:88-92`, `src/lib/services/cancel.handler.ts:133-134` — writers that use our copy
- `src/lib/services/photo-job.service.ts:447-448,548-549` — `abandoned`
- `src/lib/services/cloud-upload.client.ts:37-67` — the code → copy → generic precedent
- `tests/cloud-job-decisions.test.ts:96-171,284-327` — tests that pin the current fallthrough

## Architecture Insights

- **Who wrote the row decides what the user reads.** That was the core point of `change.md`, and it still holds. The provider seam
  made it worse: the core is shared, and its catch-all deliberately turns _any_ error into a row message. That is
  correct for diagnostics (Sentry already gets the exception at `start-core.ts:251`). It is wrong as user copy.
- **The Sunburst delivery defended the wrong boundary.** It audited the provider's own throws so that no OpenAI text would reach the row,
  which is correct and well tested. It did not audit the core's other throws, so the claim that the row holds only
  app-written text does not hold. Keep the provider's discipline, because the row is also readable by its owner over
  RLS and Realtime (`sunburst-delivery/plan.md:24`). But the decision about what to show belongs in the display layer, as `change.md`
  argued.
- **The row is still a second exposure channel.** Even with a display fix, the owner can read `error_message` through the
  Data API or Realtime (`20260528120000_create_jobs_table.sql:117,137`, cited in the Sunburst plan). The 502 HTML
  body and the uuid storage path would remain readable there by the job's owner only. That is a smaller issue (the
  owner's own data, scrubbed), but it decides whether this change also touches the writers. See Open Questions.
- **Cap semantics now differ by failure point.** A pre-claim `start_failed` (`fromStatus: "queued"`) is free. A
  post-claim one (`"processing"`) counts. A single `start_failed` sentence cannot truthfully say "this didn't count".
  The precedent in `moderationBlocked` says when a failure _does_ count ("it counts toward today's limit").

## Historical Context (from prior changes)

- `context/archive/2026-12-04-gpt-image-26-sunburst-delivery/plan.md:24` — already named this defect ("For an OpenAI failure that would show OpenAI's own text") and the RLS/Realtime exposure.
- `context/archive/2026-12-04-gpt-image-26-sunburst-delivery/plan.md:77,117,285` — the "no OpenAI text in the job row" rule for the provider's own throws.
- `context/archive/2026-12-04-gpt-image-26-sunburst-delivery/plan.md:378` — the decision to keep the raw fallback, resting on the premise disproved in §3. It also says "There is no `allowRawMessage` flag".
- `temp_steps.md:9-11` (2026-12-08) — this change is next in line; the open plan question is whether `start_failed` gets its own sentence.
- `change.md` § A second instance — the Replicate 502 HTML observation from 2026-09-24. Its cap claim is superseded (Summary, bullet 5).

## Related Research

- No other `research.md` covers this surface. This report writes no companion files.

## Open Questions

1. **One sentence or several?** (The question left open in `change.md`.) `start_failed` cannot promise a free retry,
   because a post-claim failure counts. Options: (a) one neutral sentence ("Cloud processing failed. Please try again.",
   which is the existing `genericFailed`); (b) also read `provider_called_at` in `useCloudJob` and choose between a "didn't count"
   and a "counted" sentence. (b) widens the row select and the realtime payload type. This is the owner's decision.
2. **Scope: display only, or writers too?** The display fix alone stops the on-page leak. Should the writers also
   stop putting upstream bodies and storage paths into `error_message`, given the owner can read the row
   over RLS/Realtime? That would add a user-facing length limit separate from `MAX_ERROR_DETAIL_CHARS`, or drop the
   502 body (Sentry already has it).
3. **`callback_failed` / `replicate_failed` / `abandoned`** — map each one to the generic copy, or give `abandoned`
   its own text? None of them is reachable in production today (Bread is disabled, and `abandoned` rows are more than 24 h old). That is
   an argument for the generic copy.
4. **Keep the RGBA sniff ahead of the generic copy?** It must stay, or Bread's one actionable error loses its copy.
   The order should be: code map, then RGBA sniff, then generic.
5. Live reproduction: per the "ablate from the artifact that reproduces" lesson, the strongest evidence is a real
   `failed` Sunburst row with a plain-`Error` `start_failed` message from production, if one exists. This report
   rests on code reading, not on a row observed after 2026-12-06. Checking `jobs` for `error_code = 'start_failed'`
   since the beta opened would settle how often this happens. That is a read-only query against production, and it
   needs the owner's go-ahead.

## Follow-up Research 2026-12-11T22:30+01:00 — owner decisions and what they touch

### Decisions (owner, 2026-12-11)

These answer Open Questions 1–4 above and replace them.

1. **Failure handling and cap counting.** `start_failed` shows the existing `STRINGS.cloudErrors.genericFailed`
   ("Cloud processing failed. Please try again."). `start_failed` covers failures both before and after the claim.
   After the claim, a job can count toward the shared cap even when the provider call never happened. Two messages
   would make sense only if knowing about cap use helped the user decide whether to retry. For now, cap exhaustion
   keeps its own separate message (the create-job `daily_cap_reached` / `monthly_cap_reached` route copy), and no
   failure message says whether it counted. **`provider_called_at` is not added to the client select.**
2. **Read policy.** The UI picks the message by `error_code` and uses the generic text for unknown codes, never
   the row's text. **`jobs.error_message` holds application text only.** Diagnostic detail goes to Sentry, after
   scrubbing. The reason: the job's owner can read their row through the Data API and Realtime, so a UI-only change
   closes just one of the two ways the text gets out.
3. **RGBA handling.** The RGBA rejection gets **its own `error_code`**, so Bread keeps the "Convert to RGB and try
   again" button. Today that button depends on the text of the raw error (`useCloudJob.ts:434`). Once the row holds
   only app text, that text can no longer carry the signal.

Open Question 5 (a read-only production query) was not taken up and stays open.

### What decision 2 touches — every writer, and where its detail goes today

| Writer                                                                 | Detail already reaches Sentry?                              | Change needed                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start-core.ts:128-134` lookup failure                                 | yes, `captureException` at `:129`                           | row text → app sentence                                                                                                                                                                                                                                   |
| `start-core.ts:145-151` unknown provider                               | yes, `captureMessage` at `:149`                             | row text → app sentence                                                                                                                                                                                                                                   |
| `start-core.ts:236-257` pipeline catch (every provider and core throw) | yes, `captureException` at `:251`, before the write         | row text → app sentence chosen from the code. A `ProviderStartError`'s message (the Sunburst sentence with HTTP status and OpenAI `error.code`, or the scrubbed Replicate body) is then diagnostic only and still reaches Sentry through the same capture |
| `index.ts:432-435` `replicate_failed` (Replicate's `payload.error`)    | **no**. Nothing captures it, and the row is its only record | **add** a scrubbed Sentry capture (or log line) before writing app text. Otherwise the diagnosis is lost. This is the one writer where decision 2 removes information unless it is moved first                                                            |
| `index.ts:488-504` `callback_failed`                                   | yes, `captureException` at `:490`                           | row text → app sentence                                                                                                                                                                                                                                   |
| `timeout.handler.ts:88-92`, `cancel.handler.ts:133-134`                | n/a                                                         | already app text (`STRINGS.cloudErrors.*`). No change                                                                                                                                                                                                     |
| `photo-job.service.ts:447-448,548-549` `abandoned`                     | n/a                                                         | already a fixed app sentence ("Reclaimed: …"). It is operator wording, not copy, but it contains no upstream text. The plan can leave it or move it to `STRINGS`                                                                                          |

Sentry scrubbing is already in place: `Sentry.init` runs `scrubSentryEvent` on `beforeSend` and
`beforeSendTransaction` (`supabase/functions/enhance/index.ts:67-72`, `supabase/functions/enhance/sentry-scrub.ts:22-63`).
It redacts signed URLs, tokens and emails, and bounds strings to `MAX_ERROR_DETAIL_CHARS`. So "Sentry after
scrubbing" needs no new scrubber for the paths that already capture. The new `replicate_failed` capture must go
through the same SDK (or `scrubRedactString` for a log line).

Where the app text comes from: the Edge Function cannot import `STRINGS` from `src/lib/enhance-strings.ts`, unless it
reaches across the way it already does for `src/lib/services/sunburst-size.ts` and `replicate-webhook.ts`. The
plan has to choose. Because the UI chooses the message by code anyway, the row's text is a **record**, not the
displayed copy. A neutral, fixed sentence per code (or the matching `STRINGS` value, shared across the boundary)
both satisfy decision 2.

Not user-reachable, left as it is: `/start`'s HTTP response body still carries `message` (`start-core.ts:131,260`).
Its callers are the database trigger (pg_net) and the E2E spec, not a browser.

### What decision 3 touches — the RGBA code

- **Where to classify.** `mapPredictionToOutcome` (`src/lib/services/replicate-webhook.ts:173-189`) already turns a
  `failed` prediction into `{ kind: "failed", errorMessage }`. It can return a code too, by testing the torch
  signature that today lives client-side (`RGBA_ALPHA_SIGNATURE`, `cloud-job-decisions.ts:40`). The signature check
  moves server-side. `index.ts:434` then writes that code in place of the hard-coded `replicate_failed`.
- **No schema change.** `error_code` is plain `text` with no CHECK (`supabase/migrations/20260528120000_create_jobs_table.sql:37`).
- **Client.** `ERROR_CODE_MESSAGES` gains the new code → `RGBA_ALPHA_MESSAGE`. `useCloudJob.ts:434` switches from
  `isRgbaAlphaError(errorMessage)` to a code comparison. The button's Sunburst exclusion
  (`EnhanceWorkspace.tsx:582`, `!isSunburst`) stays. `isRgbaAlphaError` then has no client caller.
- **Old rows.** Rows that already hold `replicate_failed` with the RGBA text lose the button. Bread is disabled,
  and the display applies only to the live job, so no user can reach this. Say so in the plan rather than
  migrating data.

### Tests that move (in addition to §6 above)

- `supabase/functions/enhance/start-core.test.ts`: **12 assertions read diagnostic content from the row's
  `errorMessage`**. They are at `:235-238` (the Replicate body is redacted), `:332`, `:450`, `:465`, `:589`, `:639`,
  `:720`, `:758`, `:771`, `:811`, `:820` and `:838`. Under decision 2 each one has to move to whatever now carries
  the detail: the captured exception, `warn` or the `captureMessage` arguments. The row assertion becomes "app
  sentence for this code". The redaction checks at `:236-237` and the "no `OPENAI-INTERNAL`" checks at `:589`/`:838`
  must stay, now aimed at the Sentry payload, so the scrubbing is still proven.
- `tests/replicate-webhook.test.ts:227` (300-char bound on `errorMessage`) and the RGBA cases: these move to the new
  code-returning outcome.
- `tests/photo-job-helpers.test.ts:197` passes `"bad output"` through `markJobFailed`. That is the service writing
  whatever it is given, so the test is unaffected unless the plan enforces app text in the service itself.
- `tests/jobs.rls.test.ts:2796` (`canceled` row text) — unchanged.
- E2E: no spec asserts the row's text on screen or in the database beyond `status`/`error_code`. The timeout freeze
  (`cloud-stall-surfaces-timeout.spec.ts:148`) needs `timeout` in `ERROR_CODE_MESSAGES`.

### Open Questions (follow-up)

1. **The new RGBA code's name.** It should fit the `provider_*` / plain naming already in use, e.g. `input_has_alpha`.
   This is a naming choice for the plan, not a blocker.
2. **App text in the Edge Function.** Share `STRINGS` across the boundary, or use a fixed per-code sentence inside
   the function? Both meet decision 2. The plan should pick one, and enforce it with a test that every
   `markFailed` call's `errorMessage` comes from a closed set.
3. **Production frequency (former OQ 5).** Still unasked. It is not needed to plan.
