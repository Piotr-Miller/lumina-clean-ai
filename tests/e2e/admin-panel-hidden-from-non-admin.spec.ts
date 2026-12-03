/**
 * admin-panel-hidden-from-non-admin.spec.ts
 *
 * risk: context/changes/cloud-ai-paths-admin/plan.md Phase 4 — a signed-in
 *       non-admin (or an anonymous visitor) opens the owner's Cloud AI admin
 *       panel at /admin/cloud and sees live caps, budgets and usage.
 * seed: tests/e2e/seed.spec.ts
 *
 * Provenance: change `cloud-ai-paths-admin`, Phase 4, driven by /rune-e2e.
 *
 * The panel is gated twice: src/middleware.ts answers 404 to anyone off the
 * ADMIN_USER_IDS allowlist, and src/pages/admin/cloud.astro re-checks the same
 * allowlist itself. The e2e server runs WITHOUT ADMIN_USER_IDS, so the
 * storage-state user is a non-admin by construction. This test fails when the
 * page renders for that signed-in user or for an anonymous visitor: the 404
 * becomes a 200, or the panel's "Cloud AI admin" heading appears.
 *
 * The signed-in half first proves the storage-state session is real (the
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
  // The guard's plain-text 404 (adminNotFound in src/lib/admin-access.ts):
  // the panel is indistinguishable from a missing route.
  expect(response?.status()).toBe(404);
  await expect(page.getByText("Not found", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: PANEL_HEADING })).not.toBeVisible();
}

test.describe("A non-admin cannot reach the Cloud AI admin panel", () => {
  test("a signed-in non-admin and an anonymous visitor both get a 404 at /admin/cloud and never see the panel", async ({
    page,
    browser,
    baseURL,
  }) => {
    // ——— Signed-in half (the chromium project's storageState user) ———
    // The session is live: /dashboard is middleware-protected and renders only
    // for a signed-in user.
    await page.goto("/dashboard");
    await expect(page).toHaveURL("/dashboard");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    await expectAdminPanelNotFound(page);

    // ——— Anonymous half: a fresh context with no cookies ———
    const anonContext = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      await expectAdminPanelNotFound(await anonContext.newPage());
    } finally {
      await anonContext.close();
    }
  });
});
