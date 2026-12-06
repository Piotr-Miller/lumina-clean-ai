import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The privacy notice (change `sunburst-beta-privacy`) is a public legal page:
 * it must never ship with an unfilled owner placeholder such as
 * "[street, postcode, city]". Tailwind arbitrary values (`text-[11px]`) hold no
 * whitespace, so a bracketed run containing whitespace or a comma is a
 * placeholder.
 */
const PAGE = readFileSync(new URL("../src/pages/privacy.astro", import.meta.url), "utf8");

describe("privacy page", () => {
  it("has no unfilled [placeholder] left in it", () => {
    const placeholders = PAGE.match(/\[[^\]]*[\s,][^\]]*\]/g) ?? [];
    expect(placeholders).toEqual([]);
  });

  it("names the controller, the contact address and every processor the code uses", () => {
    expect(PAGE).toContain("Piotr Miller");
    expect(PAGE).toContain('const CONTACT = "privacy@luminacleanai.com"');
    for (const processor of ["Supabase", "Cloudflare", "OpenAI", "Resend", "Sentry"]) {
      expect(PAGE, processor).toContain(processor);
    }
  });

  it("mentions Replicate only as switched off (owner decision 2026-12-06: no DPA, so no transfer)", () => {
    const mentions = PAGE.match(/[^.]*Replicate[^.]*\./g) ?? [];
    expect(mentions).toHaveLength(1);
    expect(mentions[0]).toMatch(/switched off/);
  });

  it("states the retention the reaper enforces", () => {
    expect(PAGE).toMatch(/within 24\s+hours/);
    expect(PAGE).toMatch(/within 7\s+days/);
  });
});
