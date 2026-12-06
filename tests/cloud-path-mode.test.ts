import { describe, expect, it } from "vitest";
import { convertResubmitPathId, isGenerativeEditPath } from "@/lib/cloud-path-mode";
import type { ActiveCloudPath } from "@/types";

const SECOND_OPENAI_PATH: ActiveCloudPath = { id: "sunburst-hd", provider: "openai" };

/**
 * Generative-edit gating by provider (change `gpt-image-26-sunburst-delivery`,
 * final review F4). The browser must key the consent, the EXIF-free redraw and
 * the Convert-to-RGB refusal on the provider the Edge Function routes by, so a
 * second `openai` path with another id is still treated as a generative edit.
 */
describe("isGenerativeEditPath", () => {
  it("is true for the sunburst path and for any other openai path", () => {
    expect(isGenerativeEditPath({ provider: "openai" })).toBe(true);
    expect(isGenerativeEditPath(SECOND_OPENAI_PATH)).toBe(true);
  });

  it("is false for replicate and for no path", () => {
    expect(isGenerativeEditPath({ provider: "replicate" })).toBe(false);
    expect(isGenerativeEditPath(null)).toBe(false);
  });
});

describe("convertResubmitPathId", () => {
  it("re-submits to a non-generative path by its id", () => {
    expect(convertResubmitPathId({ id: "bread", provider: "replicate" })).toBe("bread");
  });

  it("refuses to re-submit on any openai path, whatever its id, and with no path", () => {
    expect(convertResubmitPathId({ id: "sunburst", provider: "openai" })).toBeNull();
    expect(convertResubmitPathId({ id: "bread", provider: "openai" })).toBeNull();
    expect(convertResubmitPathId(null)).toBeNull();
  });
});
