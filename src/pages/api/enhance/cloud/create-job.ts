import type { APIRoute } from "astro";
import { ADMIN_USER_IDS, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLOUD_DAILY_CAP } from "astro:env/server";
import { isAdmin, parseAdminIds } from "@/lib/admin-access";
import { createAdminClient } from "@/lib/supabase-admin";
import { createCloudJobResponse, json } from "@/lib/services/cloud-create-job.handler";

export const prerender = false;

/**
 * Thin env-coupled shell for POST /api/enhance/cloud/create-job.
 *
 * Reads the four `astro:env/server` values, decides `isAdmin` from the session
 * uuid against `ADMIN_USER_IDS`, keeps the env-presence 500 guard,
 * builds the service-role admin client, and delegates the full request→response
 * logic to the env-free `createCloudJobResponse` core. Splitting the core out of
 * this `astro:env/server` importer lets Vitest exercise the route-boundary
 * contract under Node (Lesson #4); this wrapper stays manually verified.
 */
export const POST: APIRoute = async (context) => {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    // eslint-disable-next-line no-console
    console.error("create-job: Supabase admin env is not configured");
    return json({ error: { code: "internal_error", message: "Cloud processing is unavailable." } }, 500);
  }

  const admin = createAdminClient({ url: SUPABASE_URL, serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY });

  const user = context.locals.user;

  return createCloudJobResponse({
    user,
    request: context.request,
    admin,
    // Optional env override: undefined when unset (the DB caps rule), 0 pauses,
    // a positive value is a ceiling on the DB's global daily job cap.
    envCap: CLOUD_DAILY_CAP,
    // From the session uuid only, never the body: a maintainer in
    // ADMIN_USER_IDS passes both pauses (caps and budgets still apply).
    isAdmin: isAdmin(user?.id, parseAdminIds(ADMIN_USER_IDS)),
  });
};
