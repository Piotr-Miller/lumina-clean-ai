// Change stale-change-pointers, Phase 1: the pointer guard's rules, on fixture data.
// Every id here is made up (`zz-…`) so this file never names a real archived
// change: the repo-wide guard scans tests/ too, and would flag it.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  EXEMPTIONS,
  applyExemptions,
  findStalePointers,
  grepPointerLines,
  parseGrepOutput,
  parsePointers,
  readChangeIds,
  renderScanReport,
  scanRepo,
  type ChangeIds,
  type Exemption,
  type GrepHit,
  type StalePointer,
} from "../scripts/lib/change-pointers";

const IDS: ChangeIds = {
  active: new Set(["zz-live", "zz-both"]),
  archived: new Map([
    ["zz-old-one", "2026-01-02-zz-old-one"],
    ["zz-both", "2026-01-03-zz-both"],
  ]),
};

const hit = (path: string, line: number, text: string): GrepHit => ({ path, line, text });

describe("parsePointers", () => {
  it("ignores templates, which have no id", () => {
    expect(parsePointers("see `context/changes/<change-id>/plan.md` and `context/changes/*/plan.md`")).toEqual([]);
  });

  it("drops sentence punctuation from the id and the pointer", () => {
    expect(parsePointers("(see context/changes/zz-old-one).")).toEqual([
      { id: "zz-old-one", pointer: "context/changes/zz-old-one" },
    ]);
    expect(parsePointers("Archived in context/changes/zz-old-one.")).toEqual([
      { id: "zz-old-one", pointer: "context/changes/zz-old-one" },
    ]);
    expect(parsePointers("Read context/changes/zz-old-one/plan.md.")).toEqual([
      { id: "zz-old-one", pointer: "context/changes/zz-old-one/plan.md" },
    ]);
  });

  it("returns every pointer on a line, in order", () => {
    expect(parsePointers("context/changes/zz-old-one/a.md and context/changes/zz-live/b.md").map((p) => p.id)).toEqual([
      "zz-old-one",
      "zz-live",
    ]);
  });

  it("reads the relative forms", () => {
    expect(parsePointers("[x](../changes/zz-old-one/verdict.md)")).toEqual([
      { id: "zz-old-one", pointer: "../changes/zz-old-one/verdict.md" },
    ]);
    expect(parsePointers("[x](../context/changes/zz-old-one/notes.md)")).toEqual([
      { id: "zz-old-one", pointer: "context/changes/zz-old-one/notes.md" },
    ]);
  });

  it("does not read a parent-directory segment as an id", () => {
    expect(parsePointers("context/changes/../archive/2026-01-02-zz-old-one")).toEqual([]);
  });
});

describe("findStalePointers", () => {
  it("reports an archived id with the folder to point at", () => {
    expect(findStalePointers([hit("docs/a.md", 3, "see context/changes/zz-old-one/plan.md")], IDS)).toEqual([
      {
        path: "docs/a.md",
        line: 3,
        id: "zz-old-one",
        pointer: "context/changes/zz-old-one/plan.md",
        archiveFolder: "2026-01-02-zz-old-one",
      },
    ]);
  });

  it("leaves an active id alone", () => {
    expect(findStalePointers([hit("docs/a.md", 1, "context/changes/zz-live/plan.md")], IDS)).toEqual([]);
  });

  it("leaves a made-up id alone", () => {
    expect(findStalePointers([hit("tests/f.ts", 1, '"context/changes/x/plan.md"')], IDS)).toEqual([]);
  });

  it("counts an id that is both active and archived as active", () => {
    expect(findStalePointers([hit("docs/a.md", 1, "context/changes/zz-both/plan.md")], IDS)).toEqual([]);
  });

  it("sorts by path, then line, and keeps same-line pointers in order", () => {
    const stale = findStalePointers(
      [
        hit("docs/b.md", 2, "context/changes/zz-old-one/b.md"),
        hit("docs/a.md", 9, "context/changes/zz-old-one/second.md"),
        hit("docs/a.md", 4, "context/changes/zz-old-one/x.md then context/changes/zz-old-one/y.md"),
      ],
      IDS,
    );
    expect(stale.map((p) => `${p.path}:${String(p.line)} ${p.pointer}`)).toEqual([
      "docs/a.md:4 context/changes/zz-old-one/x.md",
      "docs/a.md:4 context/changes/zz-old-one/y.md",
      "docs/a.md:9 context/changes/zz-old-one/second.md",
      "docs/b.md:2 context/changes/zz-old-one/b.md",
    ]);
  });
});

describe("applyExemptions", () => {
  const stale = (path: string, pointer: string): StalePointer => ({
    path,
    line: 1,
    id: "zz-old-one",
    pointer,
    archiveFolder: "2026-01-02-zz-old-one",
  });
  const exemptions: Exemption[] = [
    { kind: "prefix", path: "tools/", reason: "fixture" },
    { kind: "file", path: "data/pinned.json", reason: "fixture" },
    { kind: "pointer", path: "docs/run.md", pointer: "context/changes/zz-old-one/results/", reason: "fixture" },
  ];

  it("drops a pointer under an exempt prefix", () => {
    expect(applyExemptions([stale("tools/run.py", "context/changes/zz-old-one/x")], exemptions)).toEqual([]);
  });

  it("drops a pointer in an exempt file, matched exactly", () => {
    const kept = stale("data/pinned.json.bak", "context/changes/zz-old-one/x");
    expect(applyExemptions([stale("data/pinned.json", "context/changes/zz-old-one/x"), kept], exemptions)).toEqual([
      kept,
    ]);
  });

  it("drops only the exempt pointer in its file", () => {
    const kept = stale("docs/run.md", "context/changes/zz-old-one/decision.md");
    expect(applyExemptions([stale("docs/run.md", "context/changes/zz-old-one/results/"), kept], exemptions)).toEqual([
      kept,
    ]);
  });

  it("ships the exemptions the plan decided, each with a reason", () => {
    expect(EXEMPTIONS.map((e) => `${e.kind} ${e.path}`)).toEqual([
      "prefix context/archive/",
      "prefix scripts/s19/",
      "prefix scripts/s20/",
      "prefix scripts/gpt26/",
      "prefix scripts/spikes/",
      "file scripts/gen_auto_params_fixtures.py",
      "file scripts/prod-result-dimensions.py",
      "file scripts/lib/change-pointers.ts",
      "prefix packages/code-reviewer/scripts/",
      "prefix supabase/migrations/",
      "file test-photos/s17-benchmark-v2.json",
      "pointer packages/code-reviewer/evals/README.md",
      "pointer context/changes/impl-review-excluded-paths/plan.md",
      "file context/changes/impl-review-excluded-paths/evaluations/replay-431.json",
    ]);
    for (const exemption of EXEMPTIONS) expect(exemption.reason.length).toBeGreaterThan(20);
  });

  it("still scans maintained scripts, exempting only the closed studies under scripts/", () => {
    const maintained = stale("scripts/lib/docs-only.ts", "context/changes/zz-old-one/plan.md");
    const study = stale("scripts/s20/common.py", "context/changes/zz-old-one/plan.md");
    expect(applyExemptions([maintained, study])).toEqual([maintained]);
  });
});

describe("parseGrepOutput", () => {
  it("splits path, line and text, and drops a CR", () => {
    expect(parseGrepOutput("docs/a:b.md\x0012\x00text with: colons\r\nsrc/c.ts\x003\x00more\n")).toEqual([
      { path: "docs/a:b.md", line: 12, text: "text with: colons" },
      { path: "src/c.ts", line: 3, text: "more" },
    ]);
  });

  it("refuses a line it cannot parse instead of dropping it", () => {
    expect(() => parseGrepOutput("docs/a.md:12:text\n")).toThrow(/unexpected git grep output/);
  });
});

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "change-pointers-"));
  temps.push(dir);
  return dir;
}

function write(root: string, rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

/** A git call on the fixture repo, never on the repository a hook exported through GIT_DIR. */
function git(root: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  execFileSync("git", ["-C", root, ...args], { env, stdio: "ignore" });
}

/** A fixture repository: one active change, one archived change and an odd archive folder. */
function fixtureRepo(): string {
  const root = tempDir();
  mkdirSync(join(root, "context/changes/zz-live"), { recursive: true });
  write(root, "context/changes/README.md", "index\n");
  mkdirSync(join(root, "context/archive/2026-01-02-zz-old-one"), { recursive: true });
  mkdirSync(join(root, "context/archive/no-date-prefix"), { recursive: true });
  git(root, "init", "-q");
  return root;
}

describe("readChangeIds", () => {
  it("reads active ids from directories and archived ids from dated folder names", () => {
    const ids = readChangeIds(fixtureRepo());
    expect([...ids.active]).toEqual(["zz-live"]);
    expect([...ids.archived]).toEqual([["zz-old-one", "2026-01-02-zz-old-one"]]);
  });
});

describe("scanRepo", () => {
  it("reports a tracked stale pointer and nothing the rules leave alone", () => {
    const root = fixtureRepo();
    write(root, "docs/a.md", "line one\nsee context/changes/zz-old-one/plan.md\n");
    write(root, "docs/live.md", "see context/changes/zz-live/plan.md\n");
    write(root, "docs/made-up.md", "see context/changes/x/plan.md\n");
    write(root, "scripts/s20/tool.py", 'CHANGE = "context/changes/zz-old-one"\n');
    write(root, "context/archive/2026-01-02-zz-old-one/plan.md", "see context/changes/zz-old-one/frame.md\n");
    git(root, "add", "--", ".");
    write(root, "docs/untracked.md", "see context/changes/zz-old-one/plan.md\n");

    const result = scanRepo(root);
    expect(result.stale).toEqual([
      {
        path: "docs/a.md",
        line: 2,
        id: "zz-old-one",
        pointer: "context/changes/zz-old-one/plan.md",
        archiveFolder: "2026-01-02-zz-old-one",
      },
    ]);
    // Read: a.md, live.md, made-up.md and the exempt scripts/s20/tool.py; not the archive, not the untracked file.
    expect(result.pointersRead).toBe(4);
  });

  it("returns no hits, not an error, when nothing matches", () => {
    const root = fixtureRepo();
    write(root, "docs/a.md", "nothing to see\n");
    git(root, "add", "--", ".");
    expect(scanRepo(root)).toEqual({ stale: [], pointersRead: 0 });
  });

  it("scans the repository it was given, even when a hook exported GIT_DIR", () => {
    const root = fixtureRepo();
    write(root, "docs/a.md", "see context/changes/zz-old-one/plan.md\n");
    git(root, "add", "--", ".");
    const saved = process.env.GIT_DIR;
    process.env.GIT_DIR = join(tempDir(), "not-a-repository");
    try {
      expect(scanRepo(root).stale.map((p) => p.path)).toEqual(["docs/a.md"]);
    } finally {
      if (saved === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved;
    }
  });

  it("fails loudly when git grep cannot run", () => {
    expect(() => grepPointerLines(tempDir())).toThrow(/git grep failed in .* \(exit \d+\): /);
  });
});

describe("renderScanReport", () => {
  it("says what it read when it finds nothing", () => {
    expect(renderScanReport({ stale: [], pointersRead: 7 })).toBe(
      "check:pointers: no live pointer to an archived change (7 pointers to context/changes/ read in tracked files outside context/archive/).",
    );
  });

  it("names each pointer, its line, the folder to use and the way out", () => {
    const report = renderScanReport({
      stale: findStalePointers([hit("docs/a.md", 2, "see context/changes/zz-old-one/plan.md")], IDS),
      pointersRead: 3,
    });
    expect(report).toContain("1 live pointer(s) to archived changes in 1 file(s)");
    expect(report).toContain(
      "docs/a.md:2 — context/changes/zz-old-one/plan.md → repoint to context/archive/2026-01-02-zz-old-one/…",
    );
    expect(report).toContain("add an exemption with its reason to EXEMPTIONS in scripts/lib/change-pointers.ts");
  });
});

describe("npm run check:pointers", () => {
  it("refuses an unknown argument with exit 2 and the usage", () => {
    const run = spawnSync("npm", ["run", "--silent", "check:pointers", "--", "--bogus"], { encoding: "utf8" });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("Unknown argument(s): --bogus. Usage: npm run check:pointers");
  });
});
