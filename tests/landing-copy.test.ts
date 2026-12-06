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
