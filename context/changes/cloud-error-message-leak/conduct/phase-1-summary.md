Phase 1 is done. A failed Cloud AI job now shows copy chosen by its `error_code`, and the row's raw `error_message` no longer reaches the screen. It is committed as `fb2183d` on a new branch, `cloud-error-message-leak`. I branched because `master` only accepts changes through a PR.

**What changed**

- `src/types.ts`: added `JobErrorCode`, the 11 codes from the plan.
- `src/components/hooks/cloud-job-decisions.ts`: every known code maps to its own copy, and any other code (null, legacy, `toString`) gets the generic message. If a code is ever added without copy, typechecking fails. The text matching that detected the RGBA error is gone; a new `isAlphaInputFailure` checks the `input_has_alpha` code instead.
- `src/components/hooks/useCloudJob.ts`: the hook no longer selects or stores `error_message`. The Convert-to-RGB button now depends on the code. What the hook returns is unchanged, so `EnhanceWorkspace.tsx` needed no edit.
- `tests/cloud-job-decisions.test.ts`: added cases 1a–1c and flipped the old tests that expected the raw text to be shown.

**Test-first:** before the fix, 15 of the new assertions failed for the expected reason: the page showed `'Signal timed out.'`, the 502 HTML, or RGBA copy guessed from torch text. After the fix all 49 pass.

**Checks:** typecheck, lint, `test:unit` (676 passed) and `format:check` all exit 0. The 102 lint warnings were already there and none are in files I touched. You confirmed manual check 1.5; it is recorded as accepted at `fb2183d…`.

Choices made without asking:

- The tests pass the old raw message alongside the code, so they prove the page ignores the text while the input type stays narrow.
- I added `__proto__` next to `toString` as a second inherited-property case.
- I removed the test for the "rate-limited beats RGBA-looking text" rule; case 1a covers it now.
- I reworded one comment I had just written. Phase 2's check for stale comments (2.6) would have flagged it falsely.

Lessons: 38 of 41 entries in the lessons file are tagged as applying to this step. I read in full only the 3 that bear on this phase (comments that justify a defect, stale pointers, silent degradation). The rest are about Supabase, Realtime and deploys, which this phase doesn't touch. This doesn't follow the skill's selection rule (read every tagged entry in full), so I'm flagging it.

Not committed yet: the commit's ID added to the Progress rows and the 1.5 acceptance mark, both in `plan.md`. They're recorded so Phase 2's commit takes them in.

To keep a hand edit to a carried file, re-adopt it:

```bash
rune_root=$(git rev-parse --show-toplevel) && cd "$rune_root" && C="$(git rev-parse --git-path rune)/cloud-error-message-leak.carry" && p='context/changes/cloud-error-message-leak/<file>' &&
rune_path=$(realpath -m -- "$p" 2>/dev/null || python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$p") && case "$rune_path" in "$(pwd -P)/context/changes/cloud-error-message-leak/"?*) p=${rune_path#"$(pwd -P)/"} ;; *) printf 'refused: %s is outside the change folder\n' "$p" >&2; false ;; esac && h=$(git hash-object -- "$p") && { [ -f "$C" ] && while IFS= read -r l; do [ "${l#* }" = "$p" ] || printf '%s\n' "$l"; done < "$C"; printf '%s\n' "$h $p"; } > "$C.new" && mv "$C.new" "$C"
```

→ `/rune-implement cloud-error-message-leak phase 2` (✓ copied)

## Podsumowanie

Phase 1 is finished and committed as `fb2183d` on branch `cloud-error-message-leak`. The page now chooses failure copy only from `error_code`, and unknown codes show the generic message. All four automated checks are green and manual check 1.5 is accepted. Don't ship Phase 1 alone: until Phase 2 lands, the server never writes `input_has_alpha`, so the RGBA button can't appear. Bread is disabled in production and all phases go in one PR, so this is harmless.

## Next steps

1. **You:** run `/clear`, then paste `/rune-implement cloud-error-message-leak phase 2` (already in your clipboard).
2. **Me (Phase 2):** make the row hold only the fixed sentence for its code, send the diagnostic detail to Sentry, and add `input_has_alpha` on the server. Verify with the unit, Deno and integration suites.
3. **You (after Phase 2):** do manual checks 2.9 and 2.10 on the local stack with an OpenAI stub that returns a 500.
4. **Me (Phase 3):** write the migration that cleans up old rows, plus tests 3a and 3b.
5. **You (after deploy):** apply the Phase 3 migration to production at least 10 minutes after the Edge Function deploy, then run the count for check 3.5.
