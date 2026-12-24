# Phase 4 — staged deliberate breaks

Spec: `tests/e2e/admin-test-path-hidden-from-public.spec.ts`, run alone with
`npx playwright test tests/e2e/admin-test-path-hidden-from-public.spec.ts --project=cloud-admin-test-path --no-deps`
on the local stack (unpaused with the CI fixture from `tests/README.md`; `admin_test_path_id` null and the seeded
path baseline before each run). Recorded 2026-12-24 by the Lead's unattended `/rune-e2e` run. Each break was made with
the phase's changes staged, in a file holding no other edits, and restored with `git checkout -- <file>`;
`git diff -- src/` was empty afterwards. No mutation was committed.

## Break 1 — the page resolution treats a non-admin as an admin

`src/lib/services/cloud-path.service.ts`, `readCloudPathForPage`:

```diff
-  if (!isAdmin) {
+  if (isAdmin) {
```

Result: **red** (exit 1) on the mode assertion.

```
Error: expect(locator).toBeVisible() failed
Locator: getByRole('slider', { name: 'Denoise strength' })
Expected: visible
Error: element(s) not found
```

The failure's page snapshot shows what the non-admin got: `status: "Admin test path: maxim. Only admins see this; jobs
count toward every cap."` and only the `Brightness (gamma)` slider, which is MAXIM's mode. So both the mode check and
the notice check guard this break; the mode check fails first. Teardown put `admin_test_path_id` back to null.
Restored, then the spec ran green again (exit 0, 1 passed).

## Break 2 — the create-job handler sends `allowTestPath: true` for everyone

`src/lib/services/cloud-create-job.handler.ts`, `createCloudJobResponse`:

```diff
-      allowTestPath: isAdmin,
+      allowTestPath: true,
```

Result: **red** (exit 1) on the refusal assertion. The forged request naming `maxim` was admitted:

```
Error: a create-job naming the admin test path "maxim" is refused for a non-admin
-   "code": "cloud_paused",
-   "status": 503,
+   "code": undefined,
+   "status": 200,
```

Teardown deleted the admitted `maxim` job (a later count of `maxim` jobs from the last 15 minutes returned 0) and put
`admin_test_path_id` back to null. Restored, then the spec ran green again (exit 0, 1 passed).
