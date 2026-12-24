import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActiveCloudPath } from "@/types";

// Cloud's path lookup also runs for Local visitors, so bound the wait on Supabase.
const ACTIVE_PATH_LOOKUP_TIMEOUT_MS = 1_500;

/**
 * Reads the active Cloud AI path for the enhance page (change
 * `gpt-image-26-sunburst-delivery`, Phase 4): the one `cloud_paths` row that is
 * `is_active and enabled`. `cloud_paths` is readable by `service_role` only, so
 * the caller passes a service-role client. No `astro:env` import here, so
 * Vitest can load it (lessons.md, "Server-only service-role clients").
 *
 * Every failure — a query error, a thrown client, zero rows — returns `null`
 * and is logged with its consequence. The page still renders; the workspace
 * treats `null` as "Cloud AI unavailable" and never calls create-job.
 */
export async function readActiveCloudPath(admin: SupabaseClient): Promise<ActiveCloudPath | null> {
  try {
    const { data, error } = await admin
      .from("cloud_paths")
      .select("id, provider")
      .eq("is_active", true)
      .eq("enabled", true)
      .abortSignal(AbortSignal.timeout(ACTIVE_PATH_LOOKUP_TIMEOUT_MS))
      .retry(false)
      .maybeSingle<ActiveCloudPath>();
    if (error) {
      // eslint-disable-next-line no-console
      console.error(
        `cloud-path: reading the active Cloud AI path failed (${error.message}); the page shows Cloud AI as unavailable.`,
      );
      return null;
    }
    if (!data) {
      // eslint-disable-next-line no-console
      console.warn("cloud-path: no Cloud AI path is active and enabled; the page shows Cloud AI as unavailable.");
      return null;
    }
    return { id: data.id, provider: data.provider };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "cloud-path: reading the active Cloud AI path threw; the page shows Cloud AI as unavailable:",
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

/** What the enhance page renders: the path the island works in, and the public one. */
export interface CloudPathForPage {
  /** The path the island is given (its mode follows this provider); `null` = Cloud AI unavailable. */
  shown: ActiveCloudPath | null;
  /** The path the public sees. Landing copy follows this one, for everyone; the chroma gate follows `shown` ({@link chromaPostpassApplies}). */
  publicPath: ActiveCloudPath | null;
  /** True only when `shown` is the admin test path, a different path from `publicPath`. */
  isAdminTest: boolean;
}

/**
 * Resolves the path the enhance page shows (change `cloud-admin-test-path`,
 * Phase 2). Everyone gets the public active path ({@link readActiveCloudPath}).
 * A maintainer (`isAdmin`, decided by the caller from the session and
 * `ADMIN_USER_IDS`) with an admin test path set in
 * `cloud_settings.admin_test_path_id` gets that path instead, whatever its
 * `enabled` / `is_active`, so they see the mode of the path the database will
 * admit them on (`p_allow_test_path`, migration 20261223120000).
 *
 * A non-admin never triggers the settings read. For an admin, no test path set
 * or a test path equal to the public one shows the public path with no notice
 * (no difference for anyone). A failed test-path read — an error, a throw, a
 * timeout, a dangling id — is logged with its consequence and falls back to the
 * public path with `isAdminTest` false, so the page never shows a notice it
 * cannot back. Every query keeps the 1.5 s bound.
 */
export async function readCloudPathForPage(
  admin: SupabaseClient,
  { isAdmin }: { isAdmin: boolean },
): Promise<CloudPathForPage> {
  if (!isAdmin) {
    const publicPath = await readActiveCloudPath(admin);
    return { shown: publicPath, publicPath, isAdminTest: false };
  }
  const [publicPath, testPath] = await Promise.all([readActiveCloudPath(admin), readAdminTestPath(admin)]);
  if (!testPath || testPath.id === publicPath?.id) {
    return { shown: publicPath, publicPath, isAdminTest: false };
  }
  return { shown: testPath, publicPath, isAdminTest: true };
}

/**
 * Whether the island runs the chroma post-pass on its Cloud result. The pass was
 * tuned on Bread output only, so it is off on any other path whatever the flag
 * says (owner decision 2026-12-04, round 2). It follows the path the island is
 * given (`shown`), because that path produces the result it acts on: a
 * maintainer on an admin test path gets that path's behaviour, not the public
 * one's (impl review 575dca9 F1). For everyone else `shown` is the public path.
 */
export function chromaPostpassApplies(flagOn: boolean, cloudPath: CloudPathForPage): boolean {
  return flagOn && cloudPath.shown?.id === "bread";
}

const TEST_PATH_FALLBACK = "the admin sees the public active path and no admin test-path notice";

/** The admin test path's `id, provider`, or `null` when none is set or it cannot be read (logged). */
async function readAdminTestPath(admin: SupabaseClient): Promise<ActiveCloudPath | null> {
  try {
    const settings = await admin
      .from("cloud_settings")
      .select("admin_test_path_id")
      .abortSignal(AbortSignal.timeout(ACTIVE_PATH_LOOKUP_TIMEOUT_MS))
      .retry(false)
      .maybeSingle<{ admin_test_path_id: string | null }>();
    if (settings.error) {
      // eslint-disable-next-line no-console
      console.error(
        `cloud-path: reading the admin test path failed (${settings.error.message}); ${TEST_PATH_FALLBACK}.`,
      );
      return null;
    }
    const id = settings.data?.admin_test_path_id ?? null;
    if (id === null) return null;

    const path = await admin
      .from("cloud_paths")
      .select("id, provider")
      .eq("id", id)
      .abortSignal(AbortSignal.timeout(ACTIVE_PATH_LOOKUP_TIMEOUT_MS))
      .retry(false)
      .maybeSingle<ActiveCloudPath>();
    if (path.error) {
      // eslint-disable-next-line no-console
      console.error(
        `cloud-path: reading admin test path "${id}" failed (${path.error.message}); ${TEST_PATH_FALLBACK}.`,
      );
      return null;
    }
    if (!path.data) {
      // eslint-disable-next-line no-console
      console.error(`cloud-path: admin test path "${id}" has no cloud_paths row; ${TEST_PATH_FALLBACK}.`);
      return null;
    }
    return { id: path.data.id, provider: path.data.provider };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      `cloud-path: reading the admin test path threw; ${TEST_PATH_FALLBACK}:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}
