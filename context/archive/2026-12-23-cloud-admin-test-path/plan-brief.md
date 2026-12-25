# Admins can test a Cloud AI path the public does not use — Plan Brief

> Full plan: `context/changes/cloud-admin-test-path/plan.md`

## What & Why

The owner wants to test MAXIM on production without pausing Cloud AI for everyone, and without activating it for users. MAXIM must not be activated for users before Replicate signs a DPA. Today a maintainer has only one way to test it: pause, activate `maxim`, test, and restore. Public Cloud is off for the whole test.

## Starting Point

- One `cloud_paths` row is active for everyone.
- `admit_cloud_job` admits only on that row.
- A maintainer (`ADMIN_USER_IDS`) bypasses only the pause.
- The Edge Function already runs the provider of the job's own path, so a job admitted on `maxim` would run on MAXIM with no Edge change.

## Desired End State

- The owner picks an **admin test path** in `/admin/cloud`, or none.
- With one set, a maintainer:
  - sees the enhance page in that path's mode, with a clear notice;
  - is admitted on that path, even while it stays disabled for the public.
- Everyone else sees and reaches only the active path. A forged request for the test path gets `cloud_paused`.

## Key Decisions Made

| Decision                            | Choice                                                                                                   | Why (1 sentence)                                                                                                  | Source            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------- |
| Mechanism                           | One "admin test path" setting in `/admin/cloud`                                                          | One switch, no change for the public, no pause needed.                                                            | Owner, 2026-12-23 |
| Disabled test path                  | Allowed; `enabled` keeps meaning "may be activated for the public"                                       | `maxim` stays one deliberate step away from users, not one tick.                                                  | Owner, 2026-12-23 |
| Caps                                | Test jobs count toward global and path caps like any job                                                 | Simplest, with cost protection that has no exceptions.                                                            | Owner, 2026-12-23 |
| Where it is enforced                | Inside `admit_cloud_job`, under its lock, via a new `p_allow_test_path boolean default false`            | Admission stays one guarded write, and the default keeps the deployed Worker locked out until the new code ships. | Plan (lessons)    |
| Separate flag from `p_bypass_pause` | Yes                                                                                                      | "Skip the pause" keeps its pinned, narrow meaning.                                                                | Plan              |
| What the admin page shows           | The island and the chroma gate follow the test path, plus a notice; landing copy follows the public path | The admin tests the real mode, while the public text stays the public promise.                                    | Plan (assumption) |
| Privacy                             | `/privacy` unchanged; test path for maintainers' own or licensed photos, recorded as an operating rule   | No user photo reaches the test path's provider.                                                                   | Plan (assumption) |

## Scope

**In scope:**

- The column and the admission change, with integration tests.
- The create-job flag.
- The page's path resolution and the notice.
- The panel field.
- A public-side E2E spec.
- Docs.
- The hosted rollout and a smoke of about $0.02.

**Out of scope:**

- A path picker or role system.
- Excluding test jobs from caps.
- Edge Function changes.
- A `/privacy` change.
- An admin-side E2E spec: the E2E server has no `ADMIN_USER_IDS`.

## Architecture / Approach

1. **Database first.** The new defaulted argument is inert until the Worker sends it.
2. **The session decides who is a maintainer.** The create-job core sends `p_allow_test_path = isAdmin`, and the page shows the test path only to the same maintainers.
3. **The panel writes the setting.** It uses the same revision-checked update and audit as every other global setting.

## Phases at a Glance

| Phase                  | What it delivers                                                         | Key risk                                                        |
| ---------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| 1. Database            | Column; `admit_cloud_job` honours the test path for maintainers only     | Drifting from the byte-identical checks of the current function |
| 2. Create-job and page | Maintainer flag; the page shows the test path to admins, with a notice   | Leaking the test path to a non-admin through the page           |
| 3. Panel               | Set or clear the test path; FK errors become 400                         | A disabled path not selectable, or the help text unclear        |
| 4. E2E (public side)   | A non-admin never sees or reaches the test path                          | Ordering against specs that read `cloud_settings`               |
| 5. Docs and rollout    | AGENTS.md and the foundation docs updated; `db push`, merge, $0.02 smoke | Stale pointers to the 8-argument contract                       |

**Prerequisites:**

- PR #419 merges first, because it edits the same AGENTS.md paragraph.
- Owner approval for `db push`, the merge and the paid smoke.

**Estimated effort:** about 3 to 4 sessions across 5 phases.

## Open Risks & Assumptions

- **Only one maintainer today.** If `ADMIN_USER_IDS` ever lists someone other than the owner, their test photos would reach Replicate without a DPA. The operating rule covers this, and the code does not.
- **Shared daily cap.** The global daily cap of 3 is shared, so a test day can exhaust the public's day. The owner accepted this and can raise the cap for a test.

## Success Criteria (Summary)

- The owner tests MAXIM on production from their own session while the public keeps Sunburst, with no pause.
- No non-admin can see or submit to the test path.
- Every test job shows up in the panel's usage and counts toward the caps.
