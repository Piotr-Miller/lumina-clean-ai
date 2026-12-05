import { describe, expect, it } from "vitest";
import { landingCopyFor, STRINGS } from "@/lib/enhance-strings";

/**
 * The landing's path-aware copy (change `gpt-image-26-sunburst-delivery`,
 * Phase 4): on Sunburst nothing may claim a night-photo model, GPU time, a cold
 * boot, the Convert-to-RGB helper or 24-hour deletion, and the photo's
 * destination (OpenAI) is named. Every other path, and `null`, is unchanged.
 */

function allText(copy: ReturnType<typeof landingCopyFor>): string {
  return [...copy.cards.map((c) => c.body), ...copy.faqItems.flatMap((i) => [i.q, i.a])].join("\n");
}

describe("landingCopyFor", () => {
  it("renders the existing text unchanged for bread and for a null path", () => {
    for (const id of ["bread", null]) {
      const copy = landingCopyFor(id);
      expect(copy.cards).toBe(STRINGS.landing.howItWorks.cards);
      expect(copy.faqItems).toBe(STRINGS.landing.faq.items);
    }
  });

  it("on Sunburst drops every untrue claim and names OpenAI", () => {
    const text = allText(landingCopyFor("sunburst"));
    for (const stale of ["night-photo model", "GPU time", "24 hours", "boots from cold", "Convert to RGB"]) {
      expect(text, stale).not.toContain(stale);
    }
    expect(text).toContain("OpenAI");
  });

  it("on Sunburst keeps the card and FAQ counts, and the one-photo-at-a-time answer", () => {
    const copy = landingCopyFor("sunburst");
    expect(copy.cards).toHaveLength(STRINGS.landing.howItWorks.cards.length);
    expect(copy.faqItems).toHaveLength(STRINGS.landing.faq.items.length);
    expect(copy.faqItems.at(-1)).toBe(STRINGS.landing.faq.items.at(-1));
  });
});
