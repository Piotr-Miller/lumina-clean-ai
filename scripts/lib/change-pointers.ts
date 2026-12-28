/**
 * Stale change pointers: references in live files to `context/changes/<id>`
 * (or `../changes/<id>`) whose change has since been archived to
 * `context/archive/<date>-<id>/`. Archiving moves the folder, so every such
 * reference leads nowhere until someone repoints it.
 *
 *   npm run check:pointers        # scripts/check-change-pointers.ts
 *
 * The unit suite runs the same scan (`tests/change-pointers.repo.test.ts`), so
 * the pre-push hook and the `ci` job fail on a new stale pointer, including in
 * the PR that archives the change.
 *
 * What counts (change `stale-change-pointers`, plan § Definitions):
 *
 * - A **pointer** is `context/changes/<id>` or `../changes/<id>`, where `<id>`
 *   is the run of `[A-Za-z0-9._-]` after the slash with trailing dots dropped.
 *   A template such as `context/changes/<change-id>/` has no id and is ignored.
 * - An id is **archived** when a folder `context/archive/YYYY-MM-DD-<id>/`
 *   exists. The id comes from the folder name, not from `change.md`: seven old
 *   archives have no `change_id` field. An id that is also an active change
 *   (`context/changes/<id>/` exists) counts as active.
 * - A pointer is **stale** when its id is archived and not active. Made-up
 *   fixture ids (`x`, `old`, …) are neither, so they are never reported.
 * - Only **tracked** files are scanned (their working-tree content), outside
 *   `context/archive/`. A new file is seen once it is `git add`ed, which is
 *   always true by the time it is pushed.
 *
 * Paths that are deliberately left pointing at the old location are listed in
 * `EXEMPTIONS`, each with its reason. Add one there, with a reason, rather
 * than repointing a path a tool reads or writes at run time.
 *
 * Unit-tested in `tests/change-pointers.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

/** One line `git grep` matched: a repo-relative path, its 1-based line number and the line's text. */
export interface GrepHit {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

/** Active change ids, and archived ids mapped to their archive folder name. */
export interface ChangeIds {
  readonly active: ReadonlySet<string>;
  readonly archived: ReadonlyMap<string, string>;
}

/** A pointer in a live file to a change that now lives in `context/archive/<archiveFolder>/`. */
export interface StalePointer {
  readonly path: string;
  readonly line: number;
  readonly id: string;
  /** The pointer as written, from `context/changes/` (or `../changes/`) to the end of its path. */
  readonly pointer: string;
  readonly archiveFolder: string;
}

/** A path, a single file or a single pointer that is deliberately left as it is. */
export type Exemption =
  | { readonly kind: "prefix"; readonly path: string; readonly reason: string }
  | { readonly kind: "file"; readonly path: string; readonly reason: string }
  | { readonly kind: "pointer"; readonly path: string; readonly pointer: string; readonly reason: string };

/**
 * Exemptions, each with the reason it is left alone (owner decision 2026-12-28
 * for the tooling; the rest are plan assumptions in change `stale-change-pointers`).
 */
export const EXEMPTIONS: readonly Exemption[] = [
  {
    kind: "prefix",
    path: "context/archive/",
    reason: "archived changes are immutable; their pointers record where things were",
  },
  // The tooling of closed studies is exempt folder by folder, not as all of
  // `scripts/`: maintained scripts there (`scripts/lib/`, `check-*.ts`, …) are
  // scanned like any other live file. A new study folder gets its own line here.
  ...["scripts/s19/", "scripts/s20/", "scripts/gpt26/", "scripts/spikes/"].map((path): Exemption => ({
    kind: "prefix",
    path,
    reason:
      "tooling of a closed study reads and writes these paths at run time or in pre-registered configs; repointing would make it write into the archive",
  })),
  ...["scripts/gen_auto_params_fixtures.py", "scripts/prod-result-dimensions.py"].map((path): Exemption => ({
    kind: "file",
    path,
    reason:
      "tooling of a closed study reads or writes its change folder at run time; repointing would make it use the archive",
  })),
  {
    kind: "file",
    path: "scripts/lib/change-pointers.ts",
    reason: "holds the exemption constants, which name the old paths on purpose",
  },
  {
    kind: "prefix",
    path: "packages/code-reviewer/scripts/",
    reason:
      "probe and grading scripts read their change folders at run time; repointing would make them read the archive",
  },
  {
    kind: "prefix",
    path: "supabase/migrations/",
    reason: "applied migrations stay byte-identical, comments included",
  },
  {
    kind: "file",
    path: "test-photos/s17-benchmark-v2.json",
    reason: "its bytes are pinned by test-photos/s17-benchmark-v2.sha256",
  },
  {
    kind: "pointer",
    path: "packages/code-reviewer/evals/README.md",
    pointer: "context/changes/finder-tool-loop-evals/results/",
    reason: "the output path of an export command; repointed, it would tell a reader to write into the archive",
  },
  // Change impl-review-excluded-paths replays PR #431, whose plan sat at its
  // pre-archive path in that PR's head commit (65d347c).
  {
    kind: "pointer",
    path: "context/changes/impl-review-excluded-paths/plan.md",
    pointer: "context/changes/stale-change-pointers/plan.md",
    reason:
      "the Phase 3 replay reads PR #431's plan with git show 65d347c:<path>, where it lived before the archive; repointed, the command names a path that commit does not have",
  },
  {
    kind: "file",
    path: "context/changes/impl-review-excluded-paths/evaluations/replay-431.json",
    reason:
      "machine-written record of PR #431's inputs at commit 65d347c; its paths are as they were then, and rewriting them would falsify the record",
  },
];

/** The `git grep -E` pattern that finds candidate lines. `findStalePointers` re-parses each one. */
export const POINTER_GREP_PATTERN = "(context/changes/|\\.\\./changes/)[A-Za-z0-9._-]+";

const POINTER_RE = /(?:context\/changes\/|\.\.\/changes\/)([A-Za-z0-9._-]+)((?:\/[A-Za-z0-9._-]*)*)/g;
const ARCHIVE_FOLDER_RE = /^\d{4}-\d{2}-\d{2}-(.+)$/;

/** Read active ids from `context/changes/*` directories and archived ids from `context/archive/YYYY-MM-DD-<id>/`. */
export function readChangeIds(root: string): ChangeIds {
  const dirs = (rel: string): string[] =>
    readdirSync(join(root, rel), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  const active = new Set(dirs("context/changes"));
  const archived = new Map<string, string>();
  // Sorted ascending, so a (never expected) second archive of the same id maps to the later date.
  for (const folder of dirs("context/archive")) {
    const match = ARCHIVE_FOLDER_RE.exec(folder);
    if (match) archived.set(match[1], folder);
  }
  return { active, archived };
}

/** Every pointer on the hit lines, as `{ id, pointer }` in line order. Templates and empty ids are skipped. */
export function parsePointers(text: string): { id: string; pointer: string }[] {
  const found: { id: string; pointer: string }[] = [];
  for (const match of text.matchAll(POINTER_RE)) {
    const id = match[1].replace(/\.+$/, "");
    if (id === "") continue;
    found.push({ id, pointer: match[0].replace(/\.+$/, "") });
  }
  return found;
}

/** The stale pointers on the given lines, sorted by path, then line, then position on the line. */
export function findStalePointers(hits: readonly GrepHit[], ids: ChangeIds): StalePointer[] {
  const stale: StalePointer[] = [];
  for (const hit of hits) {
    for (const { id, pointer } of parsePointers(hit.text)) {
      if (ids.active.has(id)) continue;
      const archiveFolder = ids.archived.get(id);
      if (archiveFolder === undefined) continue;
      stale.push({ path: hit.path, line: hit.line, id, pointer, archiveFolder });
    }
  }
  // A stable sort keeps same-line pointers in their order on the line.
  return stale.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
}

/** True when the exemption covers this pointer. */
function exempts(exemption: Exemption, stale: StalePointer): boolean {
  switch (exemption.kind) {
    case "prefix":
      return stale.path.startsWith(exemption.path);
    case "file":
      return stale.path === exemption.path;
    case "pointer":
      return stale.path === exemption.path && stale.pointer.startsWith(exemption.pointer);
  }
}

/** Drop the pointers an exemption covers. */
export function applyExemptions(
  stale: readonly StalePointer[],
  exemptions: readonly Exemption[] = EXEMPTIONS,
): StalePointer[] {
  return stale.filter((pointer) => !exemptions.some((exemption) => exempts(exemption, pointer)));
}

/** Split `git grep -z -n` output (`path\0line\0text\n` per line) into hits. */
export function parseGrepOutput(output: string): GrepHit[] {
  const hits: GrepHit[] = [];
  for (const record of output.split("\n")) {
    if (record === "") continue;
    const first = record.indexOf("\0");
    const second = record.indexOf("\0", first + 1);
    if (first < 0 || second < 0) throw new Error(`unexpected git grep output line: ${JSON.stringify(record)}`);
    const line = Number(record.slice(first + 1, second));
    if (!Number.isInteger(line) || line < 1)
      throw new Error(`unexpected git grep line number in: ${JSON.stringify(record)}`);
    hits.push({ path: record.slice(0, first), line, text: record.slice(second + 1).replace(/\r$/, "") });
  }
  return hits;
}

/** Git variables that would point a subprocess at another repository, index or work tree (a hook exports them). */
const GIT_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_COMMON_DIR",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CEILING_DIRECTORIES",
];

/** Lines of tracked text files outside `context/archive/` that may hold a pointer. Throws when `git grep` fails. */
export function grepPointerLines(root: string): GrepHit[] {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !GIT_ENV.includes(name)));
  // Config overrides keep a user's grep/colour settings from changing the output format.
  const args = [
    "-c",
    "grep.column=false",
    "-c",
    "grep.fallbackToNoIndex=false",
    "-c",
    "color.grep=never",
    "-C",
    root,
    "grep",
    "-z",
    "-n",
    "-I",
    "-E",
    "-e",
    POINTER_GREP_PATTERN,
    "--",
    ".",
    ":(exclude)context/archive",
  ];
  try {
    return parseGrepOutput(
      execFileSync("git", args, {
        encoding: "utf8",
        env,
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  } catch (error: unknown) {
    const failure = error as { status?: number | null; stdout?: string; stderr?: string; message?: string };
    // `git grep` exits 1 with no output when nothing matches: that is "no pointers", not a failure.
    if (failure.status === 1 && (failure.stdout ?? "") === "" && (failure.stderr ?? "").trim() === "") return [];
    const stderr = (failure.stderr ?? "").trim();
    const detail = stderr !== "" ? stderr : (failure.message ?? String(error));
    throw new Error(`git grep failed in ${root} (exit ${String(failure.status ?? "unknown")}): ${detail}`);
  }
}

/** The result of a scan: the stale pointers left after the exemptions, and how many pointers were read at all. */
export interface ScanResult {
  readonly stale: StalePointer[];
  /** Every pointer found on tracked lines outside `context/archive/` (active, made-up and archived). */
  readonly pointersRead: number;
}

/** Scan the repository at `root`. Throws when it cannot read the change folders or run `git grep`. */
export function scanRepo(root: string): ScanResult {
  const ids = readChangeIds(root);
  const hits = grepPointerLines(root);
  const pointersRead = hits.reduce((sum, hit) => sum + parsePointers(hit.text).length, 0);
  return { stale: applyExemptions(findStalePointers(hits, ids)), pointersRead };
}

/** The report `npm run check:pointers` prints and the repo-wide test fails with. */
export function renderScanReport(result: ScanResult): string {
  if (result.stale.length === 0) {
    return `check:pointers: no live pointer to an archived change (${String(result.pointersRead)} pointers to context/changes/ read in tracked files outside context/archive/).`;
  }
  const files = new Set(result.stale.map((pointer) => pointer.path)).size;
  return [
    `check:pointers: ${String(result.stale.length)} live pointer(s) to archived changes in ${String(files)} file(s):`,
    ...result.stale.map(
      (pointer) =>
        `  ${pointer.path}:${String(pointer.line)} — ${pointer.pointer} → repoint to context/archive/${pointer.archiveFolder}/…`,
    ),
    "",
    "Repoint each one to its archive folder, keeping the rest of the path, and keep a relative link relative",
    "(`../context/archive/…` where it was `../context/changes/…`). If the path is read or written at run time,",
    "pinned by a hash, or a fixture, add an exemption with its reason to EXEMPTIONS in scripts/lib/change-pointers.ts.",
  ].join("\n");
}
