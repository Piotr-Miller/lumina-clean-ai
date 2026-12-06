import { describe, expect, it } from "vitest";
import {
  adminConfigWarnings,
  adminLinksFor,
  adminNotFound,
  isAdmin,
  isAdminRoute,
  parseAdminIds,
} from "@/lib/admin-access";

/**
 * The owner panel's identity gate (change `cloud-ai-paths-admin`): a signed-in
 * user is an admin only when their auth uuid is in `ADMIN_USER_IDS`. Unset or
 * empty means no admin anywhere — every admin route answers 404.
 */

const A = "0b6a3f5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const B = "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a";

describe("parseAdminIds + isAdmin", () => {
  it("an unset value means no admin and is not 'configured'", () => {
    const admins = parseAdminIds(undefined);
    expect(admins.ids.size).toBe(0);
    expect(admins.configured).toBe(false);
    expect(isAdmin(A, admins)).toBe(false);
  });

  it("an empty or whitespace-only value means no admin", () => {
    for (const raw of ["", "   "]) {
      const admins = parseAdminIds(raw);
      expect(admins.ids.size).toBe(0);
      expect(admins.configured).toBe(false);
      expect(isAdmin(A, admins)).toBe(false);
    }
  });

  it("matches uuids case-insensitively, in either direction", () => {
    expect(isAdmin(A, parseAdminIds(A.toUpperCase()))).toBe(true);
    expect(isAdmin(A.toUpperCase(), parseAdminIds(A))).toBe(true);
  });

  it("accepts several ids around whitespace", () => {
    const admins = parseAdminIds(` ${A} ,\t${B} `);
    expect(isAdmin(A, admins)).toBe(true);
    expect(isAdmin(B, admins)).toBe(true);
    expect(isAdmin("11111111-2222-4333-8444-555555555555", admins)).toBe(false);
  });

  it("ignores and reports a malformed entry, keeping the valid ones", () => {
    const admins = parseAdminIds(`${A},not-a-uuid,${B.slice(0, -1)}`);
    expect([...admins.ids]).toEqual([A]);
    expect(admins.malformed).toEqual(["not-a-uuid", B.slice(0, -1)]);
    expect(isAdmin("not-a-uuid", admins)).toBe(false);
  });

  it("never treats an anonymous visitor as an admin", () => {
    const admins = parseAdminIds(A);
    expect(isAdmin(null, admins)).toBe(false);
    expect(isAdmin(undefined, admins)).toBe(false);
    expect(isAdmin("", admins)).toBe(false);
  });
});

describe("adminConfigWarnings", () => {
  it("is silent when unset (a legitimate state) and when every entry is valid", () => {
    expect(adminConfigWarnings(parseAdminIds(undefined))).toEqual([]);
    expect(adminConfigWarnings(parseAdminIds(`${A},${B}`))).toEqual([]);
  });

  it("names the consequence when the value is set but holds no valid uuid", () => {
    for (const raw of ["owner@example.com", " , ,"]) {
      expect(adminConfigWarnings(parseAdminIds(raw))).toContain(
        "ADMIN_USER_IDS is set but holds no valid uuid: no admin; panel unreachable",
      );
    }
  });

  it("reports ignored malformed entries without echoing them", () => {
    const warnings = adminConfigWarnings(parseAdminIds(`${A},typo`));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/ignored 1 malformed entry .* NOT admins/);
    expect(warnings[0]).not.toContain("typo");
  });
});

describe("isAdminRoute + adminNotFound", () => {
  it("covers /admin, /api/admin and everything below them, and nothing that merely shares the prefix", () => {
    for (const p of ["/admin", "/admin/", "/admin/cloud", "/api/admin", "/api/admin/cloud-settings"]) {
      expect(isAdminRoute(p)).toBe(true);
    }
    for (const p of ["/", "/administrator", "/adminx/cloud", "/api/administrator", "/api/enhance/cloud/create-job"]) {
      expect(isAdminRoute(p)).toBe(false);
    }
  });

  it("answers an API path with the JSON 404 envelope and a page with a plain 404", async () => {
    const api = adminNotFound("/api/admin/cloud-paths");
    expect(api.status).toBe(404);
    expect(await api.json()).toEqual({ error: { code: "not_found", message: "Not found." } });

    const page = adminNotFound("/admin/cloud");
    expect(page.status).toBe(404);
    expect(await page.text()).not.toMatch(/admin/i);
  });
});

describe("adminLinksFor", () => {
  it("gives an admin the link to the Cloud AI panel", () => {
    expect(adminLinksFor(A, parseAdminIds(A))).toEqual([{ href: "/admin/cloud", label: "Cloud AI admin" }]);
  });

  it("matches the admin uuid case-insensitively", () => {
    expect(adminLinksFor(A.toUpperCase(), parseAdminIds(A))).toHaveLength(1);
  });

  it("shows a signed-in non-admin nothing", () => {
    expect(adminLinksFor(B, parseAdminIds(A))).toEqual([]);
  });

  it("shows a signed-out visitor nothing", () => {
    expect(adminLinksFor(undefined, parseAdminIds(A))).toEqual([]);
    expect(adminLinksFor(null, parseAdminIds(A))).toEqual([]);
  });

  it("shows nobody anything when ADMIN_USER_IDS is unset or malformed", () => {
    expect(adminLinksFor(A, parseAdminIds(undefined))).toEqual([]);
    expect(adminLinksFor("not-a-uuid", parseAdminIds("not-a-uuid"))).toEqual([]);
  });

  it("links only to routes the admin gate guards", () => {
    for (const link of adminLinksFor(A, parseAdminIds(A))) expect(isAdminRoute(link.href)).toBe(true);
  });
});
