import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isAdmin, type AdminIds } from "@/lib/admin-access";
import { MAX_ADMIN_CAP } from "@/lib/cloud-admin-caps";
import type {
  CloudAdminState,
  CloudEnvOverride,
  CloudPathAdmin,
  CloudSettingsAdmin,
  CloudUsage,
  UpdateCloudPathRequest,
  UpdateCloudSettingsRequest,
} from "@/types";

/**
 * Env-free core of the owner admin panel (change `cloud-ai-paths-admin`).
 *
 * Reads the Cloud AI policy (`cloud_settings`, `cloud_paths`) and the counted
 * usage (`read_cloud_usage`) for `/admin/cloud`, and serves the two write
 * routes `PUT /api/admin/cloud-settings` and `PUT /api/admin/cloud-paths`. It
 * receives the service-role client, the parsed admin allowlist and the raw env
 * override as parameters instead of reading `astro:env/server`, so Vitest can
 * load it under Node (Lesson #4); the page and the two thin route wrappers own
 * the env-coupled shell.
 *
 * Every write re-checks the admin identity itself — the middleware 404 is the
 * outer gate, not the only one — and takes `updated_by` from the session, never
 * from the body. The database stays the authority on admission: these routes
 * only change the values `admit_cloud_job` reads.
 */

/** Minimal JSON responder. Error bodies follow the AGENTS.md envelope and never include `status`. */
function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(code: string, message: string, status: number): Response {
  return json({ error: { code, message } }, status);
}

/** A read the panel cannot do without. Distinct from zero usage: the panel shows it as a failure. */
export class CloudAdminReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CloudAdminReadError";
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Highest budget or estimate the panel accepts, in USD. */
export const MAX_ADMIN_USD = 10_000;

const capSchema = z.number().int().min(0).max(MAX_ADMIN_CAP);
/** Same pattern as the `cloud_paths.id` CHECK. */
const pathIdSchema = z.string().regex(/^[a-z0-9-]{1,32}$/, "must be a path id such as bread");
const revisionSchema = z.int32().nonnegative();

/**
 * A non-negative USD amount as a decimal string with at most 4 places, up to
 * MAX_ADMIN_USD. A string, not a number, so no value passes through floating
 * point on its way to a `numeric` column. Exponents, signs and NaN are refused
 * by the pattern itself.
 */
const usdSchema = z
  .string()
  .regex(/^\d{1,5}(\.\d{1,4})?$/, "must be a non-negative decimal with at most 4 places, e.g. 0.0011")
  .refine((value) => Number(value) <= MAX_ADMIN_USD, `must be at most ${MAX_ADMIN_USD} USD`);

/** The complete global form. Strict: `updated_by` (or anything else) in the body is a 400. */
export const updateCloudSettingsSchema = z.strictObject({
  expected_revision: revisionSchema,
  paused: z.boolean(),
  global_daily_cap: capSchema,
  global_monthly_cap: capSchema,
  global_daily_budget_usd: usdSchema.nullable(),
  global_monthly_budget_usd: usdSchema.nullable(),
  // The admin test path (change `cloud-admin-test-path`): null = none. Any path
  // id, enabled or not; one that does not exist is refused by the foreign key.
  admin_test_path_id: pathIdSchema.nullable(),
}) satisfies z.ZodType<UpdateCloudSettingsRequest>;

/** The complete form of one path. Per-path caps and budgets may be null (unrestricted); the estimate may not. */
export const updateCloudPathSchema = z.strictObject({
  expected_revision: revisionSchema,
  id: pathIdSchema,
  enabled: z.boolean(),
  activate: z.boolean(),
  daily_cap: capSchema.nullable(),
  monthly_cap: capSchema.nullable(),
  daily_budget_usd: usdSchema.nullable(),
  monthly_budget_usd: usdSchema.nullable(),
  est_cost_usd: usdSchema,
}) satisfies z.ZodType<UpdateCloudPathRequest>;

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

// USD columns are cast to text in PostgREST so they arrive as exact decimal
// strings, not JSON numbers.
const SETTINGS_COLUMNS =
  "revision, paused, global_daily_cap, global_monthly_cap, global_daily_budget_usd::text, global_monthly_budget_usd::text, admin_test_path_id, updated_at, updated_by";
const PATH_COLUMNS =
  "id, revision, label, provider, enabled, is_active, daily_cap, monthly_cap, daily_budget_usd::text, monthly_budget_usd::text, est_cost_usd::text, updated_at, updated_by";

/** How the raw `CLOUD_DAILY_CAP` override combines with the DB's global daily cap (mirrors `admit_cloud_job`). */
export function resolveEnvOverride(envCap: number | undefined, dbDailyCap: number): CloudEnvOverride {
  if (envCap === undefined) {
    return { mode: "unset", configured: null, effective_daily_cap: dbDailyCap, source: "database" };
  }
  if (envCap === 0) {
    return { mode: "paused", configured: 0, effective_daily_cap: 0, source: "env" };
  }
  return {
    mode: "ceiling",
    configured: envCap,
    effective_daily_cap: Math.min(dbDailyCap, envCap),
    source: envCap < dbDailyCap ? "env" : "database",
  };
}

function isUsage(value: unknown): value is CloudUsage {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<CloudUsage>;
  return typeof v.as_of === "string" && typeof v.global === "object" && typeof v.paths === "object";
}

/**
 * Load everything the panel shows. Throws {@link CloudAdminReadError} when any
 * read fails or the settings singleton is missing, so a failed read can never
 * render as zero usage or as an unrestricted policy.
 */
export async function loadCloudAdminState(admin: SupabaseClient, envCap: number | undefined): Promise<CloudAdminState> {
  const [settingsRes, pathsRes, usageRes] = await Promise.all([
    admin.from("cloud_settings").select(SETTINGS_COLUMNS).eq("id", true).maybeSingle(),
    admin.from("cloud_paths").select(PATH_COLUMNS).order("id"),
    admin.rpc("read_cloud_usage"),
  ]);

  if (settingsRes.error) throw new CloudAdminReadError(`reading cloud_settings failed: ${settingsRes.error.message}`);
  if (!settingsRes.data) {
    // A configuration fault, not "no limits": admission answers `paused` without it.
    throw new CloudAdminReadError(
      "the cloud_settings row is missing — admission fails closed (paused) until the migration's seed row is restored",
    );
  }
  if (pathsRes.error) throw new CloudAdminReadError(`reading cloud_paths failed: ${pathsRes.error.message}`);
  if (usageRes.error) throw new CloudAdminReadError(`read_cloud_usage failed: ${usageRes.error.message}`);
  if (!isUsage(usageRes.data)) throw new CloudAdminReadError("read_cloud_usage returned no usable data");

  const settings = settingsRes.data as unknown as CloudSettingsAdmin;
  return {
    settings,
    paths: pathsRes.data as unknown as CloudPathAdmin[],
    usage: usageRes.data,
    env: resolveEnvOverride(envCap, settings.global_daily_cap),
  };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export interface CloudAdminWriteInput {
  /** Authoritative session user (`context.locals.user`); `null` for anonymous. */
  user: { id: string } | null;
  /** The parsed `ADMIN_USER_IDS` allowlist. */
  admins: AdminIds;
  request: Request;
  /** Service-role client (bypasses RLS; reached only after the admin check). */
  admin: SupabaseClient;
  /** The raw `CLOUD_DAILY_CAP` override, `undefined` when unset — used to report the resulting state. */
  envCap: number | undefined;
}

type Parsed<T> = { ok: true; data: T } | { ok: false; response: Response };

/** The checks every admin write shares: admin identity → JSON content type → JSON body → schema. */
async function readAdminBody<T>(input: CloudAdminWriteInput, schema: z.ZodType<T>): Promise<Parsed<T>> {
  if (!isAdmin(input.user?.id, input.admins)) {
    return { ok: false, response: errorResponse("not_found", "Not found.", 404) };
  }

  // A cross-site HTML form cannot send application/json, so requiring it keeps
  // these cookie-authenticated writes out of reach of a forged form post.
  const mediaType = (input.request.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    return {
      ok: false,
      response: errorResponse("unsupported_media_type", "Send the form as Content-Type: application/json.", 415),
    };
  }

  let raw: unknown;
  try {
    raw = await input.request.json();
  } catch {
    return { ok: false, response: errorResponse("invalid_body", "Request body must be valid JSON.", 400) };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue.path.length > 0 ? issue.path.join(".") : "body";
    return { ok: false, response: errorResponse("invalid_body", `Invalid ${where}: ${issue.message}`, 400) };
  }
  return { ok: true, data: parsed.data };
}

/** After a successful write: answer with the fresh state, or say plainly that the write landed but the re-read did not. */
async function stateResponse(admin: SupabaseClient, envCap: number | undefined, route: string): Promise<Response> {
  try {
    return json(await loadCloudAdminState(admin, envCap), 200);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`${route}: saved, but re-reading the panel state failed:`, err instanceof Error ? err.message : err);
    return errorResponse(
      "state_unavailable",
      "Saved, but the current values could not be read back. Reload the page to see them.",
      500,
    );
  }
}

/** `PUT /api/admin/cloud-settings`: replace the global form in one statement. */
export async function updateCloudSettingsResponse(input: CloudAdminWriteInput): Promise<Response> {
  const body = await readAdminBody(input, updateCloudSettingsSchema);
  if (!body.ok) return body.response;
  const userId = (input.user as { id: string }).id;
  const { expected_revision: expectedRevision, ...settings } = body.data;

  try {
    const { data, error } = await input.admin
      .from("cloud_settings")
      .update({ ...settings, updated_by: userId })
      .eq("id", true)
      .eq("revision", expectedRevision)
      .select("id");
    // A foreign-key violation means the chosen admin test path names no
    // `cloud_paths` row: the admin's input, not a server fault.
    if (error?.code === FOREIGN_KEY_VIOLATION) {
      return errorResponse("unknown_path", PATH_REJECTIONS.unknown_path, 400);
    }
    if (error) throw new Error(error.message);
    if (data.length !== 1) {
      // The write already declined. Read only to distinguish a conflict from
      // a missing singleton, which is an operational fault.
      const { data: current, error: readError } = await input.admin
        .from("cloud_settings")
        .select("id")
        .eq("id", true)
        .maybeSingle();
      if (readError) throw new Error(readError.message);
      if (current) return stalePolicyResponse();
      // eslint-disable-next-line no-console
      console.error("cloud-settings: the cloud_settings row is missing; nothing was saved");
      return errorResponse(
        "settings_missing",
        "The global settings row is missing, so nothing was saved. Cloud AI stays paused until it is restored.",
        500,
      );
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("cloud-settings: update failed:", err instanceof Error ? err.message : err);
    return errorResponse("internal_error", "Could not save the global settings.", 500);
  }

  return stateResponse(input.admin, input.envCap, "cloud-settings");
}

/** SQLSTATE `foreign_key_violation`. */
const FOREIGN_KEY_VIOLATION = "23503";

function stalePolicyResponse(): Response {
  return errorResponse(
    "stale_policy",
    "The policy changed since you opened this form. Reload and reapply your edit.",
    409,
  );
}

/** Expected `update_cloud_path` rejections → readable 400s. */
const PATH_REJECTIONS: Record<string, string> = {
  unknown_path: "There is no Cloud AI path with that id.",
  disabled_path: "A path must be enabled to become the active path.",
  active_path_must_stay_enabled:
    "The active path cannot be disabled. To stop Cloud AI admissions, turn on the pause in the global settings.",
};

/** `PUT /api/admin/cloud-paths`: forward the complete path form to `update_cloud_path` (one locked RPC). */
export async function updateCloudPathResponse(input: CloudAdminWriteInput): Promise<Response> {
  const body = await readAdminBody(input, updateCloudPathSchema);
  if (!body.ok) return body.response;
  const userId = (input.user as { id: string }).id;
  const form = body.data;

  let outcome: unknown;
  try {
    const { data, error } = (await input.admin.rpc("update_cloud_path", {
      p_path_id: form.id,
      p_admin: userId,
      p_enabled: form.enabled,
      p_activate: form.activate,
      p_daily_cap: form.daily_cap,
      p_monthly_cap: form.monthly_cap,
      p_daily_budget_usd: form.daily_budget_usd,
      p_monthly_budget_usd: form.monthly_budget_usd,
      p_est_cost_usd: form.est_cost_usd,
      p_expected_revision: form.expected_revision,
    })) as { data: unknown; error: { message: string } | null };
    if (error) throw new Error(error.message);
    outcome = data;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("cloud-paths: update_cloud_path failed:", err instanceof Error ? err.message : err);
    return errorResponse("internal_error", "Could not save the path.", 500);
  }

  if (outcome === "updated") return stateResponse(input.admin, input.envCap, "cloud-paths");
  if (outcome === "stale_policy") return stalePolicyResponse();
  if (typeof outcome === "string" && Object.hasOwn(PATH_REJECTIONS, outcome)) {
    return errorResponse(outcome, PATH_REJECTIONS[outcome], 400);
  }
  // eslint-disable-next-line no-console
  console.error("cloud-paths: update_cloud_path returned an unknown outcome:", outcome);
  return errorResponse("internal_error", "Could not save the path.", 500);
}
