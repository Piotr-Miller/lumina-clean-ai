import type { SupabaseClient } from "@supabase/supabase-js";
import { isAdmin as isOnAllowlist, type AdminIds } from "@/lib/admin-access";
import { createPhotoJob, sweepStalePendingJobsForOwner } from "@/lib/services/photo-job.service";
import { createPhotoJobRequestSchema } from "@/lib/services/photo-job.schema";
import type { AdmissionRejection } from "@/types";

/**
 * Env-free core of POST /api/enhance/cloud/create-job.
 *
 * Carries the full auth → parse → zod → env pause → sweep → guarded admission
 * request→response sequence, but receives the already-built admin client and the
 * raw env override as parameters instead of reading `astro:env/server`. Keeping
 * this module free of that build-time virtual import means Vitest can load it
 * under Node (Lesson #4) and drive the route-boundary contract with a stub admin
 * client — including the env-0 pause answered before any database work, and the
 * mapping of every admission reason onto its HTTP response (PRD FR-014).
 *
 * The thin route wrapper (`src/pages/api/enhance/cloud/create-job.ts`) owns the
 * env-coupled shell: reading the three `astro:env/server` values, the
 * env-presence 500 guard, and building the admin client. Runtime behavior of the
 * two together matches the pre-refactor single-file route on every reachable
 * path, with one deliberate divergence: the env-presence 500 guard now runs in
 * the wrapper *before* this core's auth/parse/zod checks, whereas the original
 * placed it after them. That only changes the status code (500 vs 401/400) when
 * `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` is unset — a deploy-time
 * misconfiguration that never occurs in a configured deployment, so it is
 * unobservable in practice.
 */

/** Minimal JSON responder. Error bodies follow the CLAUDE.md envelope and never include `status`. */
export function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * The `daily_cap_reached` body: a daily job cap or a daily USD budget is used up,
 * globally or on the active path. Byte-identical to the body clients have always
 * received, so existing client copy keeps working.
 */
const DAILY_CAP_REACHED_BODY = {
  error: {
    code: "daily_cap_reached",
    message: "The daily Cloud AI limit has been reached. Please try again tomorrow.",
  },
} as const;

/**
 * The `monthly_cap_reached` body: a monthly job cap or a monthly USD budget is
 * used up. Its own code and copy, because "try again tomorrow" is wrong for a
 * limit that resets on the first of the next UTC month.
 */
const MONTHLY_CAP_REACHED_BODY = {
  error: {
    code: "monthly_cap_reached",
    message: "The monthly Cloud AI limit has been reached. Please use the Local engine until next month.",
  },
} as const;

/**
 * The pause body. A pause is an operator decision (env `CLOUD_DAILY_CAP=0`, the
 * DB pause flag, a missing settings row, or no active Cloud AI path), not a
 * used-up day, so it must not tell the user to come back tomorrow. Change
 * `cloud-pause-message`.
 */
const CLOUD_PAUSED_BODY = {
  error: {
    code: "cloud_paused",
    message: "Cloud AI is temporarily unavailable due to maintenance. Please use the Local engine in the meantime.",
  },
} as const;

/**
 * The 400 for a body whose `pathId` is missing or malformed: the page predates
 * the required field (a cached tab across a deploy), so the fix is a reload.
 */
const STALE_PAGE_BODY = {
  error: { code: "invalid_body", message: "This page is out of date. Reload it and try again." },
} as const;

/** int4 maximum: the `p_env_cap` sent when no env override is configured, so the DB caps rule alone. */
export const NO_ENV_CEILING = 2147483647;

/** Every admission rejection onto its HTTP response. */
const REJECTION_RESPONSES: Record<AdmissionRejection, { body: unknown; status: number }> = {
  paused: { body: CLOUD_PAUSED_BODY, status: 503 },
  no_path: { body: CLOUD_PAUSED_BODY, status: 503 },
  daily_cap: { body: DAILY_CAP_REACHED_BODY, status: 429 },
  daily_budget: { body: DAILY_CAP_REACHED_BODY, status: 429 },
  monthly_cap: { body: MONTHLY_CAP_REACHED_BODY, status: 429 },
  monthly_budget: { body: MONTHLY_CAP_REACHED_BODY, status: 429 },
};

export interface CreateCloudJobInput {
  /** Authoritative session user (`context.locals.user`); `null` for anonymous. */
  user: { id: string } | null;
  /** The inbound request, carrying the JSON body. */
  request: Request;
  /** Service-role client (built via `createAdminClient`; bypasses RLS). */
  admin: SupabaseClient;
  /**
   * The raw `CLOUD_DAILY_CAP` env override, `undefined` when unset. `0` pauses
   * Cloud (503 `cloud_paused`, before any database work); a positive value is a
   * ceiling on the database's global daily job cap; unset leaves the database
   * caps in force alone.
   */
  envCap: number | undefined;
  /**
   * The parsed `ADMIN_USER_IDS` allowlist. This core decides whether the session
   * `user` is on it — never from the request body — so the identity ↔ allowlist
   * join is covered by the same hermetic tests as the bypass it unlocks. A
   * maintainer passes both pauses for the pilot: the env `0` kill-switch here,
   * and the DB `paused` flag via `p_bypass_pause`. A maintainer may also be
   * admitted on the admin test path via `p_allow_test_path`. Every cap and
   * budget, and a positive env ceiling, still apply. An anonymous caller is
   * never an admin.
   */
  admins: AdminIds;
}

/**
 * Mint a signed upload URL + create a `queued` job row for a signed-in user.
 *
 * Auth-gated (401 for anonymous). The body carries `fileExtension` + `mimeType`
 * (zod-validated, advisory), the required `pathId` the page showed, and the
 * optional Bread params; the authoritative `userId` comes from
 * the session, never the body. The source path is derived server-side by
 * `createPhotoJob`. Cloud bytes are uploaded by the client directly to the
 * returned absolute `uploadUrl` (raw PUT) — this route never proxies them.
 */
export async function createCloudJobResponse(input: CreateCloudJobInput): Promise<Response> {
  const { user, request, admin, envCap } = input;

  if (!user) {
    return json({ error: { code: "unauthorized", message: "Sign in to use Cloud AI." } }, 401);
  }
  // From the verified session uuid only; the body has no say in it.
  const isAdmin = isOnAllowlist(user.id, input.admins);

  // Defensive parse: a malformed / non-JSON body is a client error (400),
  // not an unexpected server failure (500). Keep it out of the outer catch.
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: { code: "invalid_body", message: "Request body must be valid JSON." } }, 400);
  }

  const parsed = createPhotoJobRequestSchema.safeParse(raw);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === "pathId")) {
      return json(STALE_PAGE_BODY, 400);
    }
    return json(
      { error: { code: "invalid_body", message: "Expected fileExtension (jpg|png) and matching mimeType." } },
      400,
    );
  }

  // Env kill-switch: answer before any database work. With env 0 neither the
  // sweep nor the admission can change the outcome. Auth and validation above
  // still run first, so an anonymous caller keeps getting 401. A maintainer
  // passes it (pilot while Cloud is paused): for them env 0 means "no env
  // ceiling", and the database caps alone decide.
  if (envCap === 0 && !isAdmin) {
    return json(CLOUD_PAUSED_BODY, 503);
  }
  const effectiveEnvCap = envCap === undefined || envCap === 0 ? NO_ENV_CEILING : envCap;

  try {
    // Best-effort retention sweep (S-08 Phase 3): reclaim THIS caller's own
    // browser-closed stale jobs + their sources before doing new work. Runs
    // BEFORE admission on purpose — flipping an abandoned row that was never
    // claimed for a provider call frees its cap slot and its cost estimate, so
    // the admission count is more accurate (a claimed row keeps counting).
    // The helper is internally fail-safe; this guard is belt-and-suspenders so a
    // sweep fault can never affect admission.
    try {
      await sweepStalePendingJobsForOwner(admin, user.id);
    } catch (sweepErr) {
      // eslint-disable-next-line no-console
      console.warn(
        "create-job: stale-job sweep failed (non-fatal):",
        sweepErr instanceof Error ? sweepErr.message : sweepErr,
      );
    }

    // THE admission gate, and the only one (PRD FR-014). `admit_cloud_job`
    // checks the DB pause (skipped for a maintainer), that the requested path is
    // the enabled active one (or, for a maintainer, `p_allow_test_path`, the
    // admin test path), and every job cap and USD budget —
    // global and per path, per UTC day and month — inside one transaction-scoped
    // advisory lock, and inserts the row only when every level admits. There is
    // deliberately no JavaScript pre-check: a copy of four-level policy logic in
    // JS would drift from the SQL, and a declined admission only costs an unused
    // signed upload token. An RPC fault throws to the outer catch → 500.
    const result = await createPhotoJob(admin, {
      userId: user.id,
      fileExtension: parsed.data.fileExtension,
      mimeType: parsed.data.mimeType,
      envCap: effectiveEnvCap,
      pathId: parsed.data.pathId,
      bypassPause: isAdmin,
      // The admin test path (change `cloud-admin-test-path`): only a maintainer
      // may be admitted on it, and only when the body names it. Same decision,
      // separate flag, so `p_bypass_pause` keeps meaning "skip the pause" alone.
      allowTestPath: isAdmin,
      // S-12 Bread params (validated + bounded by the schema; undefined → defaults).
      gamma: parsed.data.gamma,
      strength: parsed.data.strength,
    });
    if ("rejected" in result) {
      const { body, status } = REJECTION_RESPONSES[result.rejected];
      return json(body, status);
    }
    return json(result, 200);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("create-job failed:", err instanceof Error ? err.message : err);
    return json({ error: { code: "internal_error", message: "Could not create the cloud job." } }, 500);
  }
}
