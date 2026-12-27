// @ts-check
import { defineConfig, envField } from "astro/config";

import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import cloudflare from "@astrojs/cloudflare";
import sentry from "@sentry/astro";
import { readdirSync } from "node:fs";

const SITE = "https://luminacleanai.com";

// Every indexable page is rendered on demand (so the Nav sees the session), and
// @astrojs/sitemap only enumerates prerendered routes, so list them here. Guide
// slugs mirror the `guides` collection's glob loader: one non-underscore .md
// file in src/content/guides per /guides/<slug>/ page.
const guideSlugs = readdirSync("./src/content/guides")
  .filter((file) => file.endsWith(".md") && !file.startsWith("_"))
  .map((file) => file.slice(0, -".md".length))
  .sort();
const sitemapPages = [`${SITE}/`, `${SITE}/privacy/`, ...guideSlugs.map((slug) => `${SITE}/guides/${slug}/`)];

// https://astro.build/config
export default defineConfig({
  output: "server",
  // Canonical production origin. Revives @astrojs/sitemap (which no-ops without
  // `site`) and is the base for Layout's canonical + absolute OG image URLs.
  site: SITE,
  // @sentry/astro wires the client SDK (sentry.client.config.ts) + source-map
  // generation + upload. Server capture is the custom workerd entry point
  // (sentry.server.config.ts via wrangler `main`), NOT this integration.
  // org/project/authToken come from the BUILD env (CI deploy job); absent
  // locally → upload is skipped (build still succeeds). Source-map generation is
  // configured explicitly in the `vite` block below for BOTH the SSR build and
  // the client island build (Astro 6 needs the client env key — see that
  // comment). `filesToDeleteAfterUpload` below deletes the emitted maps AFTER
  // upload so they never ship publicly (follow-up 3.7 — see
  // context/archive/2026-06-18-sentry-prod-sourcemaps).
  integrations: [
    react(),
    // All indexable pages are on demand, so they come from `sitemapPages`
    // above. `filter` stays as a guard: a public sitemap lists only `/`,
    // `/privacy/` and the guides, never the auth flow, dashboard or admin.
    sitemap({
      customPages: sitemapPages,
      filter: (page) => !/\/(auth|dashboard|admin)(\/|$)/.test(page),
    }),
    sentry({
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      // Broad glob is the @sentry maintainer recommendation — the plugin
      // auto-filters to .js/.map and it covers both dist/client and dist/server.
      sourcemaps: {
        assets: ["./dist/**/*"],
        // Delete the emitted maps AFTER upload so they never ship publicly. Each
        // of Astro's two sequential builds uploads (in writeBundle `try`) before
        // this deletion (`finally`), so the repo-wide glob is safe — no cross-build
        // race. Set explicitly (not left to @sentry/astro's auto-inject) so it
        // applies even though `vite.build.sourcemap` is now configured.
        filesToDeleteAfterUpload: ["./dist/**/*.map"],
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
    // Dev-only fix for issue #15 (`npm run dev` SSR crash on the enhance page).
    //
    // The crash was never a duplicated React install — it is Vite's SSR dep
    // optimizer discovering deps DURING a request. Astro's own subpaths are
    // reached only while rendering, so the first render of the enhance page
    // triggered `new dependencies optimized → reloading` mid-flight, which
    // re-emits the SSR chunks under fresh `?v=` hashes while the in-flight
    // render still holds the old ones. The observed symptoms are two faces of
    // that one race: "more than one copy of React" / `useState` of null
    // (2026-06-08), and a hard "file does not exist … deps_ssr/chunk-*.js?v=…"
    // (2026-08-23). Pre-bundling the triggers at startup means no
    // re-optimization fires mid-request.
    //
    // The list was built EMPIRICALLY by reading the dev log and re-running
    // until no `new dependencies optimized` line appears during a request —
    // not by guessing. Each entry was observed triggering a mid-request
    // re-optimization; `astro/env/runtime` (the archived note's single
    // candidate) was only the first of several, which is why the documented
    // one-knob fix would not have closed the race.
    //
    // A render that survives a mid-request reload is NOT proof the race is
    // gone — it only means that round was won. The bar is a clean log.
    //
    // `ssr.*` (not top-level `optimizeDeps`): top-level dep-optimization
    // applies to the CLIENT environment only and is deliberately not inherited
    // by server environments (Vite environment API), which is why an earlier
    // client-side `optimizeDeps.include` attempt had no effect. Vite merges
    // this into `environments.ssr.optimizeDeps`.
    //
    // Dev-only by construction: the optimizer does not run in `astro build`,
    // so production output is byte-unaffected.
    ssr: {
      optimizeDeps: {
        include: ["astro/env/runtime", "astro/zod", "@sentry/astro/middleware", "zod"],
      },
    },
    // Source-map generation for BOTH builds (follow-up 3.7). Astro 6 reads the
    // CLIENT island build's sourcemap ONLY from `vite.environments.client.build`
    // (astro core static-build.js — the client env defaults to `false` and does
    // NOT inherit `vite.build.sourcemap`); `vite.build.sourcemap` drives the SSR
    // build. `@sentry/astro` only sets `vite.build.sourcemap`, so without the
    // client-env key the client never emits maps → prod client frames stay
    // minified. Setting `vite.build.sourcemap` here also flips @sentry/astro off
    // its "unset" path so it does NOT auto-inject a delete glob (we set our own).
    build: { sourcemap: "hidden" },
    environments: {
      client: {
        build: { sourcemap: "hidden" },
      },
    },
  },
  adapter: cloudflare(),
  env: {
    schema: {
      SUPABASE_URL: envField.string({ context: "server", access: "secret", optional: true }),
      SUPABASE_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      SUPABASE_SERVICE_ROLE_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      // Cloud-job hard-cancel (change `cloud-job-cancel`): the Worker proxies the
      // Replicate compute-cancel to the enhance Edge Function — the ONLY holder of
      // the Replicate token. EDGE_FUNCTION_URL is that function's public https base
      // (`https://<ref>.supabase.co/functions/v1/enhance`); DB_WEBHOOK_SECRET is the
      // shared bearer the Edge validates (same secret as /start + /reap). Both
      // optional: unset → cancel degrades to DB-flip + source-delete only (the
      // prediction runs to completion as a self-cleaning orphan), never an error.
      EDGE_FUNCTION_URL: envField.string({ context: "server", access: "secret", optional: true }),
      DB_WEBHOOK_SECRET: envField.string({ context: "server", access: "secret", optional: true }),
      // Cost guard for the S-04 cloud pipeline. OFF in prod until S-05's daily
      // cap lands; the Edge Function `/start` route no-ops when this is false.
      CLOUD_PIPELINE_ENABLED: envField.boolean({ context: "server", access: "secret", default: false }),
      // Emergency override for Cloud AI admission. The caps themselves live in
      // the database (`cloud_settings` / `cloud_paths`, edited from the admin
      // panel; migration 20261127120000), so this is OPTIONAL with no default:
      //   - unset    → no override; the database caps rule alone;
      //   - 0        → Cloud paused: create-job answers 503 cloud_paused before
      //                any database work (the kill-switch);
      //   - positive → a ceiling: the effective global daily job cap is
      //                min(DB global daily cap, this value).
      // Constrained to a valid int4: it is passed as the `p_env_cap integer`
      // argument of `public.admit_cloud_job`, so a fractional, negative, or
      // out-of-range value must fail at config load rather than as a runtime
      // Postgres error inside the admission path.
      CLOUD_DAILY_CAP: envField.number({
        context: "server",
        access: "secret",
        optional: true,
        int: true,
        min: 0,
        max: 2147483647,
      }),
      // Owner admin panel (`/admin/cloud`, change `cloud-ai-paths-admin`): the
      // comma-separated auth uuids allowed in. Unset or empty → no admin, and
      // every `/admin` + `/api/admin` route answers 404 for everyone. Malformed
      // entries are ignored with a warning; matching is case-insensitive.
      ADMIN_USER_IDS: envField.string({ context: "server", access: "secret", optional: true }),
      // Chroma-denoise post-pass (S-11) — a client-side quality layer over the
      // Bread result. Read at SSR and threaded into the enhance island as the
      // `chromaEnabled` prop, so it's a runtime kill-switch (`wrangler secret put`,
      // no code change) rather than a build-time const. The resolved boolean is
      // intentionally client-visible (quality toggle, not a credential); the env
      // binding itself remains server-only. Default OFF; flip ON only after the
      // F3 real-Bread GO + telemetry (change `chroma-postpass-enable`).
      CHROMA_POSTPASS_ENABLED: envField.boolean({ context: "server", access: "secret", default: false }),
      // ⚠️ LOCAL/CI-ONLY test seam — NEVER set in production. When true, the
      // enhance page honors `?chroma=1` to force the post-pass ON for a single
      // E2E spec while the shared e2e server keeps every other spec on the real
      // default. Guarded so prod (where this is unset → false) ignores the query
      // param entirely — a browser can't flip the feature. Mirrors the
      // `E2E_ALLOWED_OUTPUT_ORIGIN` local/CI-only convention.
      E2E_CHROMA_OVERRIDE: envField.boolean({ context: "server", access: "secret", default: false }),
      // Sentry DSN — public by design. Server entry point reads SENTRY_DSN from
      // the workerd env directly; the browser reads PUBLIC_SENTRY_DSN. Same value.
      SENTRY_DSN: envField.string({ context: "server", access: "secret", optional: true }),
      PUBLIC_SENTRY_DSN: envField.string({ context: "client", access: "public", optional: true }),
      // Sentry environment tag (not secret) — segments events by env so local
      // workerd dev / preview / production don't mix. Read by the client via
      // astro:env/client and by the server entry point via the workerd env.
      // Defaults to "development"; CI/prod must set it to "production".
      PUBLIC_SENTRY_ENVIRONMENT: envField.string({ context: "client", access: "public", default: "development" }),
    },
  },
});
