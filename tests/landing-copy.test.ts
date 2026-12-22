import { describe, expect, it } from "vitest";
import { landingCopyFor, STRINGS } from "@/lib/enhance-strings";
import type { ActiveCloudPath } from "@/types";

const SECOND_OPENAI_PATH: ActiveCloudPath = { id: "sunburst-hd", provider: "openai" };

/**
 * The landing's path-aware copy (change `gpt-image-26-sunburst-delivery`,
 * Phase 4): on Sunburst nothing may claim a night-photo model, GPU time, a cold
 * boot or the Convert-to-RGB helper, and the photo's destination (OpenAI) is
 * named. Both paths state the retention the privacy notice promises (change
 * `sunburst-beta-privacy`). Every other path, and `null`, is unchanged.
 */

function allText(copy: ReturnType<typeof landingCopyFor>): string {
  return [...copy.cards.map((c) => c.body), ...copy.faqItems.flatMap((i) => [i.q, i.a])].join("\n");
}

describe("landingCopyFor", () => {
  it("renders the existing text unchanged for a replicate path and for a null path", () => {
    for (const path of [{ provider: "replicate" }, null]) {
      const copy = landingCopyFor(path);
      expect(copy.cards).toBe(STRINGS.landing.howItWorks.cards);
      expect(copy.faqItems).toBe(STRINGS.landing.faq.items);
    }
  });

  it("on Sunburst drops every untrue claim and names OpenAI", () => {
    const text = allText(landingCopyFor({ provider: "openai" }));
    for (const stale of ["night-photo model", "GPU time", "boots from cold", "Convert to RGB"]) {
      expect(text, stale).not.toContain(stale);
    }
    expect(text).toContain("OpenAI");
  });

  it("states the retention on both paths: upload 24 hours, result 7 days, and OpenAI's 30 days on Sunburst", () => {
    const answer = (path: { provider: string } | null) =>
      landingCopyFor(path).faqItems.find((i) => i.q === "Is my photo uploaded anywhere?")?.a ?? "";
    for (const path of [{ provider: "replicate" }, { provider: "openai" }, null]) {
      const a = answer(path);
      expect(a, JSON.stringify(path)).toContain("deleted within 24 hours");
      expect(a, JSON.stringify(path)).toContain("the result within 7 days");
      expect(a, JSON.stringify(path)).toContain("/privacy");
    }
    expect(answer({ provider: "openai" })).toContain("up to 30 days");
    expect(answer({ provider: "replicate" })).not.toContain("OpenAI");
  });

  it("keys on the provider, so any openai path gets the Sunburst wording (final review F4)", () => {
    expect(landingCopyFor(SECOND_OPENAI_PATH)).toEqual(landingCopyFor({ provider: "openai" }));
  });

  it("on Sunburst keeps the card and FAQ counts, and the one-photo-at-a-time answer", () => {
    const copy = landingCopyFor({ provider: "openai" });
    expect(copy.cards).toHaveLength(STRINGS.landing.howItWorks.cards.length);
    expect(copy.faqItems).toHaveLength(STRINGS.landing.faq.items.length);
    expect(copy.faqItems.at(-1)).toBe(STRINGS.landing.faq.items.at(-1));
  });
});

/**
 * The MAXIM path (change `maxim-cloud-path`): only the cold-boot and file-types answers change;
 * every other card and answer, the upload/retention answer included, stays the base text.
 */
describe("landingCopyFor on the MAXIM path", () => {
  const MAXIM = { provider: "replicate-maxim" };
  const base = STRINGS.landing.faq.items;
  const answer = (q: string) => landingCopyFor(MAXIM).faqItems.find((i) => i.q === q)?.a ?? "";

  it("replaces exactly the two answers, in place, and keeps every question", () => {
    const copy = landingCopyFor(MAXIM);
    expect(copy.cards).toBe(STRINGS.landing.howItWorks.cards);
    expect(copy.faqItems.map((i) => i.q)).toEqual(base.map((i) => i.q));
    const changed = copy.faqItems.filter((item, i) => item.a !== base[i].a).map((i) => i.q);
    expect(changed).toEqual(["Which files can I upload?", "Why did my first cloud photo take a few minutes?"]);
  });

  it("states the long cold boot and the usual minute", () => {
    const a = answer("Why did my first cloud photo take a few minutes?");
    expect(a).toContain("up to about 8 minutes");
    expect(a).toContain("about a minute");
  });

  it("states the 1536 px scaling and drops the Bread-only Convert-to-RGB helper", () => {
    const a = answer("Which files can I upload?");
    expect(a).toContain("1536 px");
    expect(a).toContain("scaled down");
    expect(a).not.toContain("Convert to RGB");
    expect(a).toContain("JPG or PNG up to 25 MB");
  });

  it("keeps the base upload/retention answer until the privacy phase", () => {
    expect(answer("Is my photo uploaded anywhere?")).toBe(base[0].a);
  });

  it("keys on the provider: an unknown provider gets the base text, never MAXIM's or Sunburst's", () => {
    for (const provider of ["replicate_maxim", "stability"]) {
      const copy = landingCopyFor({ provider });
      expect(copy.cards).toBe(STRINGS.landing.howItWorks.cards);
      expect(copy.faqItems).toBe(base);
    }
  });
});

describe("the MAXIM workspace copy", () => {
  it("has its own cold-start hint and the Phase 5 gamma-fallback note", () => {
    expect(STRINGS.maxim.coldStartHint).toContain("up to about 8 minutes");
    expect(STRINGS.maxim.coldStartHint).not.toBe(STRINGS.workspace.coldStartHint);
    expect(STRINGS.maxim.gammaFallbackNote.length).toBeGreaterThan(0);
  });

  it("the resolution note says Original when the photo was redrawn before upload, Uploaded otherwise", () => {
    expect(STRINGS.workspace.resolutionNote(4032, 3024, 1536, 1152, true)).toBe(
      "Original 4032×3024 · result 1536×1152",
    );
    expect(STRINGS.workspace.resolutionNote(4032, 3024, 1536, 1152, false)).toBe(
      "Uploaded 4032×3024 · result 1536×1152",
    );
  });
});
