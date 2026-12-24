import { defineConfig, devices } from "@playwright/test";

/**
 * E2E config (tests/e2e/*.spec.ts — Vitest owns tests/*.test.ts).
 *
 * Auth follows the storageState pattern (tests/e2e/RULES.md): the `setup`
 * project signs in once (tests/e2e/auth.setup.ts — admin-create + the app's
 * real form endpoint, no UI) and saves playwright/.auth/user.json; the
 * browser project starts every test already authenticated. Tests that must
 * START anonymous (the Risk #2 gate specs) opt out per file with
 * `test.use({ storageState: { cookies: [], origins: [] } })`.
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Explicit reporter so `playwright-report/` actually exists: the CI failure
  // artifact has listed that path since it was written, but with no `reporter`
  // key nothing ever produced it (change `e2e-webserver-boot-flake`, sig 3).
  // The console halves are Playwright's own defaults made explicit — `dot` on
  // CI, `list` locally — so console output is unchanged; the html reporter
  // rides along, never auto-opening.
  reporter: [[process.env.CI ? "dot" : "list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:4321",
    // NOT `on-first-retry`: with `retries: 1` that records only the RETRY, so
    // the first failing attempt — the one that carries the flake's evidence —
    // has no trace, and a fail→pass run uploads nothing at all (sig 3 lost its
    // trace exactly this way). `retain-on-failure` records every attempt and
    // keeps only failed ones: a flaky first attempt's trace survives its
    // passing retry, at zero artifact cost on clean green runs.
    trace: "retain-on-failure",
  },
  // Serve a PRODUCTION BUILD via workerd (`wrangler dev`), NOT `astro dev`.
  // `astro dev`'s Vite SSR dep-optimizer intermittently re-optimizes mid-request
  // and re-emits react-dom/server under a fresh `?v=` hash that desyncs from the
  // already-loaded React → "more than one copy of React" → null hooks on the
  // enhance page (dev-only issue #15). The built worker has no `.vite/deps_ssr`
  // re-optimization, so it renders deterministically — and matches prod runtime.
  // Always starts its own server (no reuse) for a deterministic, identical
  // runtime locally and in CI; cost is one build per run (e2e is already a heavy
  // gate). `wrangler dev` reads `.dev.vars` for runtime secrets; the build
  // inherits this process's env.
  webServer: {
    command: "npm run test:e2e:serve",
    url: process.env.E2E_BASE_URL ?? "http://localhost:4321",
    timeout: 180_000,
    reuseExistingServer: false,
  },
  projects: [
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: "playwright/.auth/user.json" },
      dependencies: ["setup"],
      // The four cloud happy-path specs and the admin test-path spec live in their
      // own chained projects below.
      testIgnore: [
        "**/north-star-cloud-result.spec.ts",
        "**/chroma-postpass-on.spec.ts",
        "**/sunburst-generative-edit.spec.ts",
        "**/maxim-denoise-path.spec.ts",
        "**/admin-test-path-hidden-from-public.spec.ts",
      ],
    },
    // Both cloud happy-path specs boot the one-shot fixture server on the FIXED
    // port 8787 — the Edge Function's E2E_ALLOWED_OUTPUT_ORIGIN allowlist is read
    // at serve startup, so the origin cannot vary per spec. Under fullyParallel
    // they raced for the port (EADDRINUSE; impl-review F1). Chained project
    // dependencies serialize exactly these two, keeping the rest parallel.
    {
      name: "cloud-northstar",
      use: { ...devices["Desktop Chrome"], storageState: "playwright/.auth/user.json" },
      dependencies: ["setup"],
      testMatch: "**/north-star-cloud-result.spec.ts",
    },
    {
      name: "cloud-chroma",
      use: { ...devices["Desktop Chrome"], storageState: "playwright/.auth/user.json" },
      dependencies: ["setup", "cloud-northstar"],
      testMatch: "**/chroma-postpass-on.spec.ts",
    },
    // The Sunburst spec switches the ACTIVE Cloud AI path, which the page reads
    // per request: any spec rendering the enhance page meanwhile would get the
    // Sunburst UI. It also holds port 8787 (its OpenAI stub). So it runs last,
    // after the whole `chromium` project and the cloud chain (change
    // `gpt-image-26-sunburst-delivery`, Phase 5). Dependencies run in full, so a
    // single-spec run of it executes those projects too.
    {
      name: "cloud-sunburst",
      use: { ...devices["Desktop Chrome"], storageState: "playwright/.auth/user.json" },
      dependencies: ["setup", "chromium", "cloud-chroma"],
      testMatch: "**/sunburst-generative-edit.spec.ts",
    },
    // The MAXIM spec switches the active path to `maxim` and holds port 8787 (its
    // fixture server), for the same reasons as the Sunburst spec, so it runs after
    // that one (change `maxim-cloud-path`, Phase 6).
    {
      name: "cloud-maxim",
      use: { ...devices["Desktop Chrome"], storageState: "playwright/.auth/user.json" },
      dependencies: ["setup", "chromium", "cloud-chroma", "cloud-sunburst"],
      testMatch: "**/maxim-denoise-path.spec.ts",
    },
    // The admin test-path spec sets cloud_settings.admin_test_path_id to `maxim` and
    // needs `maxim` inactive, which the MAXIM spec changes while it runs, so it runs
    // after that one, alone (change `cloud-admin-test-path`, Phase 4).
    {
      name: "cloud-admin-test-path",
      use: { ...devices["Desktop Chrome"], storageState: "playwright/.auth/user.json" },
      dependencies: ["setup", "chromium", "cloud-chroma", "cloud-sunburst", "cloud-maxim"],
      testMatch: "**/admin-test-path-hidden-from-public.spec.ts",
    },
  ],
});
