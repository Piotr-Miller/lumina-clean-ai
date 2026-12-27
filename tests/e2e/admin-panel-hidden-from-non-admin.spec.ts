/**
 * admin-panel-hidden-from-non-admin.spec.ts
 *
 * risk: context/archive/2026-11-26-cloud-ai-paths-admin/plan.md Phase 4 — a signed-in
 *       non-admin (or an anonymous visitor) opens the owner's Cloud AI admin
 *       panel at /admin/cloud and sees live caps, budgets and usage.
 * seed: tests/e2e/seed.spec.ts
 *
 * Provenance: change `cloud-ai-paths-admin`, Phase 4, driven by /rune-e2e.
 *
 * The panel is gated twice: src/middleware.ts answers 404 to anyone off the
 * ADMIN_USER_IDS allowlist, and src/pages/admin/cloud.astro re-checks the same
 * allowlist itself. The e2e server runs WITHOUT ADMIN_USER_IDS, so the
 * storage-state user is a non-admin by construction. Both cases require a
 * direct 404 at /admin/cloud and check that the panel heading is absent.
 *
 * The signed-in case first proves the storage-state session is real (the
 * middleware-protected /dashboard renders instead of bouncing to sign-in), so a
 * broken auth setup cannot silently turn it into a second anonymous check.
 *
 * Preconditions: the stack in tests/README.md (local Supabase + the e2e
 * webServer), and ADMIN_USER_IDS unset for the served Worker. Nothing is
 * created, so there is nothing to clean up.
 */
import { test, expect, type Page } from "@playwright/test";

const ADMIN_PATH = "/admin/cloud";
// The panel's H1, read from src/pages/admin/cloud.astro.
const PANEL_HEADING = "Cloud AI admin";

async function expectAdminPanelNotFound(page: Page) {
  const response = await page.goto(ADMIN_PATH);
  expect(response?.status()).toBe(404);
  expect(response?.request().redirectedFrom()).toBeNull();
  await expect(page.getByRole("heading", { name: PANEL_HEADING })).not.toBeVisible();
}

test.describe("A non-admin cannot reach the Cloud AI admin panel", () => {
  test("a signed-in non-admin gets a 404 at /admin/cloud and never sees the panel", async ({ page }) => {
    // The session is live: /dashboard is middleware-protected and renders only
    // for a signed-in user.
    await page.goto("/dashboard");
    await expect(page).toHaveURL("/dashboard");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    await expectAdminPanelNotFound(page);
  });

  test.describe("Anonymous access", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("an anonymous visitor gets a 404 at /admin/cloud and never sees the panel", async ({ page }) => {
      await expectAdminPanelNotFound(page);
    });
  });
});
