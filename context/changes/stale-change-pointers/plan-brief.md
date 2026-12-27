# Repoint live references to archived changes — Plan Brief

> Full plan: `context/changes/stale-change-pointers/plan.md`

## What & Why

Archiving a change moves its folder from `context/changes/<id>/` to `context/archive/<date>-<id>/`, so every live reference to the old path leads nowhere. Today 34 such references sit in docs, source comments, a skill reference and two active changes. Nothing catches new ones: #428 and #429 each fixed a spec header that an archive had just broken. This change repoints the 34 and adds a guard, so the next archive cannot leave dead pointers behind.

## Starting Point

At master `2a472fd` there are 233 old-style references outside the archive. 61 point at active changes, and 59 use made-up fixture ids (`x`, `old`, `gpt26-*`, `probe-impl-review`). The remaining 113 point at 31 archived changes. About 75 of those are run-time paths or pre-registered configs in the tooling of closed studies. The rest are applied migrations, a hash-pinned file and two exceptions (an export command, a permission string). That leaves the 34. Every one of the 34 targets exists in the archive.

## Desired End State

Every pointer in a live file leads to a file that exists. `npm run check:pointers` lists any new stale pointer with the archive folder to use instead. The unit suite fails on one, so pre-push and the `ci` job catch it in the archive PR itself. Tooling, migrations, hash-pinned files and fixtures are unchanged byte for byte.

## Key Decisions Made

| Decision                                                                                | Choice                                                  | Why (1 sentence)                                                                            | Source                        |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------- |
| Dated history entries (`github-issues.md` notes, `## Status updates`, `roadmap.md:439`) | Repoint the path only; keep the words and the date      | A reader reaches the file, and the entry still says what happened and when.                 | Plan (owner, 2026-12-28)      |
| Tooling of closed studies (`scripts/**`, `packages/code-reviewer/scripts/**`)           | Leave all of it, comments included                      | Run-time paths would make the tools write into the archive, and configs are pre-registered. | Plan (owner, 2026-12-28)      |
| A permanent guard                                                                       | A test in the unit suite, plus `npm run check:pointers` | A check nobody has to remember is what the "stale pointers" lesson asks for.                | Plan (owner, 2026-12-28)      |
| Made-up fixture ids                                                                     | Leave them; the guard flags archived ids only           | They are not changes (owner note in `change.md`).                                           | change.md                     |
| Applied migrations' comments                                                            | Leave them                                              | Applied migrations stay byte-identical.                                                     | Plan (assumption, reversible) |
| `test-photos/s17-benchmark-v2.json`                                                     | Leave it                                                | `test-photos/s17-benchmark-v2.sha256` pins its bytes.                                       | Plan                          |
| How the guard knows an id is archived                                                   | From archive folder names `YYYY-MM-DD-<id>`             | Seven old `change.md` files have no `change_id` field.                                      | Plan (checked: 109 folders)   |

## Scope

**In scope:**

- 34 pointers in 21 live files: foundation docs, `idea-notes.md`, `test-photos/README.md`, comments in `src/`, `astro.config.mjs`, the Edge Function and the code-reviewer `src/`, one e2e spec header, the gauntlet-loop skill in both trees, and two active changes' Notes.
- `scripts/lib/change-pointers.ts`, `scripts/check-change-pointers.ts`, `npm run check:pointers`.
- Two tests and a Stryker exclusion.
- One `AGENTS.md` bullet under the archive workflow extensions.

**Out of scope:**

- `scripts/**`, `packages/code-reviewer/scripts/**`, `supabase/migrations/**`, `context/archive/**`.
- The hash-pinned benchmark file and `.claude/settings.local.json`.
- Rewording stale text around a pointer.
- Whether `.claude/settings.local.json` should be tracked at all (a separate owner question).
- Changes to the managed `/rune-archive` skill.

## Architecture / Approach

A pure core takes grep hits and the sets of active and archived ids, and returns the stale pointers. Exemptions are reviewed constants, each with its reason. A thin `scanRepo` feeds the core from `git grep`. The CLI and a repo-wide Vitest test both call `scanRepo`, following the `scripts/lib/docs-only.ts` + `tests/docs-only.test.ts` pattern. The guard is built first, and must reproduce the planning inventory of exactly 34 pointers before any of them is edited.

## Phases at a Glance

| Phase                             | What it delivers                                                                | Key risk                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1. The guard finds stale pointers | The core, the CLI and fixture tests; the check lists exactly the 34 pointers    | The pointer regex or the exemptions disagree with the inventory           |
| 2. Repoint and enforce            | The 34 edits, the repo-wide test, the `AGENTS.md` note and a staged-break proof | A fixture or the plan itself names a real archived id and trips the guard |

**Prerequisites:** master at or after `2a472fd`; no other change archived in between, or else re-run the inventory.
**Estimated effort:** one session, two phases.

## Open Risks & Assumptions

- Each future archive must repoint pointers in the same PR. That is the intended friction, and the `AGENTS.md` bullet says how.
- `deno` is not installed on this host. The Edge Function comment edit is checked by the `ci` job only.
- An exemption list can grow into a hiding place. Every entry carries its reason in code, so a reviewer sees it.

## Success Criteria (Summary)

- Every repointed link opens an existing file in `context/archive/`.
- `npm run check:pointers` exits 0, and turns red with a precise message when a pointer to an archived change is put back.
- Nothing changes outside the 21 files, the new guard files, `package.json`, `vitest.config.stryker.ts` and `AGENTS.md`.
