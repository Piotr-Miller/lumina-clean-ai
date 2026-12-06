/**
 * Admin identity for the owner's Cloud AI panel (change `cloud-ai-paths-admin`).
 *
 * The admin is any signed-in user whose auth uuid is listed in the server
 * secret `ADMIN_USER_IDS` (comma-separated). There is no role system and no
 * database admin table — one env allowlist, deliberately.
 *
 * Pure and env-free (lesson "Server-only service-role clients live in their own
 * module"): callers resolve `ADMIN_USER_IDS` from `astro:env/server` and pass
 * the raw string in, so Vitest can load this module under Node.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AdminIds {
  /** Valid admin uuids, lower-cased, de-duplicated. */
  ids: ReadonlySet<string>;
  /** Non-empty entries that are not uuids — ignored, reported so a typo is visible. */
  malformed: readonly string[];
  /** Whether the raw value carried anything at all (unset and whitespace-only are both "not configured"). */
  configured: boolean;
}

/** Parse the raw `ADMIN_USER_IDS` value. Unset or empty means no admin: every admin route answers 404. */
export function parseAdminIds(raw: string | undefined | null): AdminIds {
  const entries = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  const ids = new Set<string>();
  const malformed: string[] = [];
  for (const entry of entries) {
    if (UUID_RE.test(entry)) ids.add(entry.toLowerCase());
    else malformed.push(entry);
  }
  return { ids, malformed, configured: (raw ?? "").trim() !== "" };
}

/** True only for a signed-in user whose uuid is on the allowlist (case-insensitive). */
export function isAdmin(userId: string | null | undefined, admins: AdminIds): boolean {
  if (!userId) return false;
  return admins.ids.has(userId.toLowerCase());
}

export interface AdminLink {
  href: string;
  label: string;
}

/** Every page of the admin surface, in the order the dashboard lists them. */
const ADMIN_LINKS: readonly AdminLink[] = [{ href: "/admin/cloud", label: "Cloud AI admin" }];

/**
 * The admin links a page may show this user: all of them for an admin, none
 * for anyone else (signed out, a non-admin, or no ADMIN_USER_IDS at all). The
 * routes stay guarded on their own; this only decides what a page reveals, so a
 * non-admin never learns the admin surface exists.
 */
export function adminLinksFor(userId: string | null | undefined, admins: AdminIds): readonly AdminLink[] {
  return isAdmin(userId, admins) ? ADMIN_LINKS : [];
}

/**
 * Whether a pathname belongs to the admin surface: `/admin`, `/api/admin` and
 * anything below them. A plain prefix match would also catch `/administrator`.
 */
export function isAdminRoute(pathname: string): boolean {
  return ["/admin", "/api/admin"].some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

/**
 * The configuration warnings worth logging on an admin request, each naming
 * its consequence (lesson "A best-effort integration that degrades silently…").
 * Unset is a legitimate state (no admin anywhere) and logs nothing.
 */
export function adminConfigWarnings(admins: AdminIds): string[] {
  const warnings: string[] = [];
  if (admins.malformed.length > 0) {
    warnings.push(
      `ADMIN_USER_IDS: ignored ${admins.malformed.length} malformed entr${admins.malformed.length === 1 ? "y" : "ies"} (not a uuid); those users are NOT admins`,
    );
  }
  if (admins.configured && admins.ids.size === 0) {
    warnings.push("ADMIN_USER_IDS is set but holds no valid uuid: no admin; panel unreachable");
  }
  return warnings;
}

/** The 404 the admin surface gives everyone who is not an admin — indistinguishable from a missing route. */
export function adminNotFound(pathname: string): Response {
  if (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) {
    return new Response(JSON.stringify({ error: { code: "not_found", message: "Not found." } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
