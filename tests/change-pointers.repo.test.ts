// Change stale-change-pointers, Phase 2: the repo-wide pointer guard.
// Fails the unit suite — and so the pre-push hook and the `ci` job — when a
// tracked file outside context/archive/ still points at context/changes/<id>
// after that change was archived. Rules and exemptions:
// scripts/lib/change-pointers.ts; the same scan is `npm run check:pointers`.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { renderScanReport, scanRepo } from "../scripts/lib/change-pointers";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("live pointers to archived changes", () => {
  it("leaves none in tracked files outside context/archive/", () => {
    const result = scanRepo(ROOT);
    // A scan that read nothing cannot prove there is nothing to find.
    expect(result.pointersRead, "the scan read no pointer at all; is git grep seeing the repository?").toBeGreaterThan(
      0,
    );
    expect(result.stale, renderScanReport(result)).toEqual([]);
  });
});
