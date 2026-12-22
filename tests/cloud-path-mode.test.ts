import { describe, expect, it } from "vitest";
import {
  cloudPathMode,
  convertResubmitPathId,
  isGenerativeEditPath,
  MAXIM_PROCESSING_WATCHDOG_MS,
  PROCESSING_WATCHDOG_MS,
  processingWatchdogMsFor,
} from "@/lib/cloud-path-mode";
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

/**
 * One explicit mode per known provider (change `maxim-cloud-path`): an unknown provider is
 * unavailable, so it can never get Bread's raw-bytes upload.
 */
describe("cloudPathMode", () => {
  it.each([
    ["openai", "generative"],
    ["replicate-maxim", "maxim"],
    ["replicate", "bread"],
  ] as const)("%s → %s", (provider, mode) => {
    expect(cloudPathMode({ provider })).toBe(mode);
  });

  it("is unavailable with no path and for any provider it does not know", () => {
    expect(cloudPathMode(null)).toBe("unavailable");
    for (const provider of ["replicate_maxim", "Replicate-MAXIM", "maxim", "stability", "", "toString", "__proto__"]) {
      expect(cloudPathMode({ provider }), provider).toBe("unavailable");
    }
  });

  it("keys on the provider, not the path id", () => {
    const maximNamedBread: ActiveCloudPath = { id: "bread", provider: "replicate-maxim" };
    const breadNamedMaxim: ActiveCloudPath = { id: "maxim", provider: "replicate" };
    expect(cloudPathMode(maximNamedBread)).toBe("maxim");
    expect(cloudPathMode(breadNamedMaxim)).toBe("bread");
  });

  it("MAXIM is not a generative edit", () => {
    expect(isGenerativeEditPath({ provider: "replicate-maxim" })).toBe(false);
  });
});

describe("convertResubmitPathId — Bread only", () => {
  it("refuses the MAXIM path and an unknown provider", () => {
    expect(convertResubmitPathId({ id: "maxim", provider: "replicate-maxim" })).toBeNull();
    expect(convertResubmitPathId({ id: "bread", provider: "replicate-maxim" })).toBeNull();
    expect(convertResubmitPathId({ id: "bread", provider: "stability" })).toBeNull();
  });
});

describe("processingWatchdogMsFor", () => {
  it("gives MAXIM 600 s and every other mode the 300 s default", () => {
    expect(processingWatchdogMsFor("maxim")).toBe(MAXIM_PROCESSING_WATCHDOG_MS);
    expect(MAXIM_PROCESSING_WATCHDOG_MS).toBe(600_000);
    for (const mode of ["generative", "bread", "unavailable"] as const) {
      expect(processingWatchdogMsFor(mode), mode).toBe(PROCESSING_WATCHDOG_MS);
    }
    expect(PROCESSING_WATCHDOG_MS).toBe(300_000);
  });
});
