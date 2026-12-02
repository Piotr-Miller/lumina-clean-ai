import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createAdminClient } from "@/lib/supabase-admin";

const HINT = "(see tests/README.md — run `npx supabase start` and export the three env vars before `npm test`)";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

// Node can launch the CLI's JavaScript entry point with separate arguments on
// Windows as well as Unix. Running from this checkout binds both CLI commands
// to the same supabase/config.toml, regardless of the caller's directory.
export const supabaseCli = createRequire(import.meta.url).resolve("supabase/dist/supabase.js");
export const supabaseWorkdir = fileURLToPath(new URL("../", import.meta.url));

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`tests/env.ts: missing required env var ${name} ${HINT}`);
  }
  return value;
}

function localApiUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`tests/env.ts: expected a local Supabase API URL ${HINT}`);
  }
  if (
    !LOOPBACK_HOSTS.has(url.hostname) ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.pathname !== "/" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(`tests/env.ts: expected a loopback Supabase API URL ${HINT}`);
  }
  return url;
}

function resolveLocalStackUrl(configuredUrl: string): string {
  const configured = localApiUrl(configuredUrl);
  let apiUrl: unknown;
  try {
    const raw = execFileSync(process.execPath, [supabaseCli, "status", "-o", "json"], {
      cwd: supabaseWorkdir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    });
    const status = JSON.parse(raw) as { API_URL?: unknown } | null;
    apiUrl = status?.API_URL;
  } catch {
    // CLI status output can contain credentials. Report the failed precondition
    // without relaying the status output or the subprocess error.
    throw new Error(`tests/env.ts: cannot read the local Supabase status for this checkout ${HINT}`);
  }
  if (typeof apiUrl !== "string") {
    throw new Error(`tests/env.ts: local Supabase status did not report an API URL ${HINT}`);
  }
  const local = localApiUrl(apiUrl);
  if (configured.protocol !== local.protocol || configured.port !== local.port) {
    throw new Error(`tests/env.ts: SUPABASE_URL must match the Supabase stack at ${local.origin} ${HINT}`);
  }
  return local.origin;
}

export const supabaseAnonKey = requireEnv("SUPABASE_KEY");
export const supabaseServiceRoleKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
export const supabaseUrl = resolveLocalStackUrl(requireEnv("SUPABASE_URL"));

/**
 * Shared admin client built once at module init. Imported by test files and
 * helpers so each test doesn't re-construct it.
 */
export const supabaseAdmin = createAdminClient({
  url: supabaseUrl,
  serviceRoleKey: supabaseServiceRoleKey,
});
