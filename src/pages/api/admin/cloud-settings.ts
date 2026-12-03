import type { APIRoute } from "astro";
import { ADMIN_USER_IDS, CLOUD_DAILY_CAP, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from "astro:env/server";
import { adminNotFound, isAdmin, parseAdminIds } from "@/lib/admin-access";
import { createAdminClient } from "@/lib/supabase-admin";
import { updateCloudSettingsResponse } from "@/lib/services/cloud-admin.handler";

export const prerender = false;

/**
 * Thin env-coupled shell for PUT /api/admin/cloud-settings (owner admin panel, change
 * `cloud-ai-paths-admin`). Reads `astro:env/server`, builds the service-role
 * client and delegates to the env-free core, which re-checks the admin identity
 * on every request — the middleware 404 is not the only gate.
 */
export const PUT: APIRoute = async (context) => {
  const admins = parseAdminIds(ADMIN_USER_IDS);
  // Answer a non-admin before touching any configuration, so a missing secret
  // can never tell an outsider that the route exists.
  if (!isAdmin(context.locals.user?.id, admins)) return adminNotFound(context.url.pathname);

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    // eslint-disable-next-line no-console
    console.error("cloud-settings: Supabase admin env is not configured; nothing can be saved");
    return new Response(
      JSON.stringify({
        error: { code: "internal_error", message: "The admin panel is not configured on this server." },
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  return updateCloudSettingsResponse({
    user: context.locals.user,
    admins,
    request: context.request,
    admin: createAdminClient({ url: SUPABASE_URL, serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY }),
    envCap: CLOUD_DAILY_CAP,
  });
};
