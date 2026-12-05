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
