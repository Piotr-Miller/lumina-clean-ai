import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { load } from "js-yaml";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { parseExcludedPaths } from "./cli.js";

// Hermetic cover for the diff step of .github/workflows/review.yml and the CLI
// invocation in .github/actions/ai-review/action.yml (change
// impl-review-excluded-paths). Both run their ACTUAL run: blocks — extracted
// from the YAML, not copied — under bash, the way weekly-report-workflow.test.ts
// does: the diff step against a throwaway git repository, the action behind a
// stub `npm`. Nothing reaches GitHub or a model.
//
// The owner's requirement this pins (2026-12-28): a PR whose diff is only
// Markdown must still skip the AI review, even though the same step now also
// writes a non-empty list of the paths it cut.

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const WORKFLOW_PATH = join(REPO_ROOT, ".github/workflows/review.yml");
const ACTION_PATH = join(REPO_ROOT, ".github/actions/ai-review/action.yml");

const stepSchema = z.object({
  name: z.string().optional(),
  if: z.string().optional(),
  uses: z.string().optional(),
  run: z.string().optional(),
  with: z.record(z.string(), z.unknown()).optional(),
});

const workflowSchema = z.object({
  jobs: z.object({ "ai-review": z.object({ steps: z.array(stepSchema) }) }),
});

const actionSchema = z.object({
  inputs: z.record(z.string(), z.object({ required: z.boolean().optional(), default: z.string().optional() })),
  runs: z.object({ steps: z.array(stepSchema) }),
});

const workflowSteps = workflowSchema.parse(load(readFileSync(WORKFLOW_PATH, "utf8"))).jobs["ai-review"].steps;
const action = actionSchema.parse(load(readFileSync(ACTION_PATH, "utf8")));

const stepNamed = (steps: z.infer<typeof stepSchema>[], name: string) => {
  const step = steps.find((candidate) => candidate.name === name);
  if (step === undefined) throw new Error(`no step named "${name}"`);
  return step;
};

const diffStep = stepNamed(workflowSteps, "Compute PR diff (three-dot vs merge-base)");
const reviewStep = stepNamed(workflowSteps, "AI review");
const actionRunStep = stepNamed(action.runs.steps, "Run two-pass review");

const tempRoot = mkdtempSync(join(tmpdir(), "review-workflow-"));
afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

// Isolated from the developer's own git configuration: a global
// diff.noprefix, diff.renames or core.quotePath would change what the step
// produces, and the runner has none of them.
const gitHome = mkdtempSync(join(tempRoot, "home-"));
const GIT_ENV = {
  PATH: process.env.PATH ?? "",
  HOME: gitHome,
  XDG_CONFIG_HOME: gitHome,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

/**
 * A repository whose `origin/master` is the base commit and whose HEAD is the
 * PR head — the two refs the step diffs, three-dot.
 */
function makeRepo(base: Record<string, string>, changeHead: (dir: string) => void): { dir: string; headSha: string } {
  const dir = mkdtempSync(join(tempRoot, "repo-"));
  git(dir, ["init", "-q", "-b", "feature"]);
  writeFiles(dir, base);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "base"]);
  git(dir, ["update-ref", "refs/remotes/origin/master", git(dir, ["rev-parse", "HEAD"])]);
  changeHead(dir);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "head"]);
  return { dir, headSha: git(dir, ["rev-parse", "HEAD"]) };
}

/** Runs the diff step's run: block the way GitHub runs a step with no `shell:` (bash -e). */
function runDiffStep(dir: string, headSha: string, planPath: string) {
  const block = diffStep.run;
  if (block === undefined) throw new Error("the diff step has no run: block");
  const runnerTemp = mkdtempSync(join(tempRoot, "runner temp "));
  const githubEnv = join(runnerTemp, "github-env");
  const summary = join(runnerTemp, "step-summary");
  writeFileSync(githubEnv, "");
  writeFileSync(summary, "");
  const script = join(runnerTemp, "step.sh");
  writeFileSync(script, block);
  const result = spawnSync("bash", ["--noprofile", "--norc", "-e", script], {
    cwd: dir,
    env: {
      ...GIT_ENV,
      BASE_REF: "master",
      HEAD_SHA: headSha,
      PLAN_PATH: planPath,
      RUNNER_TEMP: runnerTemp,
      GITHUB_ENV: githubEnv,
      GITHUB_STEP_SUMMARY: summary,
    },
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    diff: readFileSync(join(runnerTemp, "pr.diff"), "utf8"),
    excluded: parseExcludedPaths(readFileSync(join(runnerTemp, "excluded-paths"), "utf8")),
    githubEnv: readFileSync(githubEnv, "utf8"),
    summary: readFileSync(summary, "utf8"),
  };
}

// Code-point order, so the expectation does not depend on the test host's locale.
const byPath = (entries: { status: string; path: string }[] | undefined) =>
  [...(entries ?? [])].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

const PLAN = "context/changes/x/plan.md";
const BASE_FILES = {
  "src/a.ts": "export const a = 1;\n",
  "AGENTS.md": "# Agents\n",
  "README.md": "readme\n",
  [PLAN]: "## Phase 1\n",
};

describe("review.yml diff step", () => {
  it("markdown-only PR skips with a non-empty list", () => {
    const { dir, headSha } = makeRepo(BASE_FILES, (repo) => {
      writeFiles(repo, {
        "AGENTS.md": "# Agents\nchanged\n",
        "README.md": "readme\nchanged\n",
        "docs/new.md": "new\n",
        "logs/run.jsonl": '{"row":1}\n',
        [PLAN]: "## Phase 1\n- [x] done\n",
      });
    });
    const run = runDiffStep(dir, headSha, PLAN);
    expect(run.status, run.stderr).toBe(0);
    // Exactly empty, so the skip fires — the list beside it changes nothing.
    expect(run.diff).toBe("");
    expect(run.githubEnv).toContain("SKIP_REVIEW=1");
    expect(run.summary).toContain("skipping the AI review");
    expect(byPath(run.excluded)).toEqual([
      // **/*.md matches a root-level file too.
      { status: "M", path: "AGENTS.md" },
      { status: "M", path: "README.md" },
      { status: "A", path: "docs/new.md" },
      { status: "A", path: "logs/run.jsonl" },
    ]);
    expect(run.stdout).toContain("excluded changed paths: 4");
  });

  it("mixed PR", () => {
    const { dir, headSha } = makeRepo(BASE_FILES, (repo) => {
      writeFiles(repo, {
        "src/a.ts": "export const a = 2;\n",
        "README.md": "readme\nchanged\n",
        "notes.md": "notes\n",
        [PLAN]: "## Phase 1\n- [x] done\n",
      });
    });
    const run = runDiffStep(dir, headSha, PLAN);
    expect(run.status, run.stderr).toBe(0);
    expect(run.diff).toContain("src/a.ts");
    expect(run.diff).not.toContain("README.md");
    expect(run.diff).not.toContain("notes.md");
    expect(run.diff).not.toContain("plan.md");
    expect(run.githubEnv).not.toContain("SKIP_REVIEW");
    // The plan is left out: the pass already receives its whole text.
    expect(byPath(run.excluded)).toEqual([
      { status: "M", path: "README.md" },
      { status: "A", path: "notes.md" },
    ]);
  });

  it("move and odd names", () => {
    const { dir, headSha } = makeRepo(
      { "src/a.ts": "export const a = 1;\n", "context/changes/y/notes.md": "notes\n" },
      (repo) => {
        writeFiles(repo, { "src/a.ts": "export const a = 2;\n", "docs/with space.md": "spaced\n" });
        git(repo, ["mv", "context/changes/y", "context/archive-y"]);
      },
    );
    // No plan resolved: the step must still run, and exclude nothing extra.
    const run = runDiffStep(dir, headSha, "");
    expect(run.status, run.stderr).toBe(0);
    expect(byPath(run.excluded)).toEqual([
      { status: "A", path: "context/archive-y/notes.md" },
      { status: "D", path: "context/changes/y/notes.md" },
      { status: "A", path: "docs/with space.md" },
    ]);
  });

  it("writes an empty, parseable list when nothing was excluded", () => {
    const { dir, headSha } = makeRepo(BASE_FILES, (repo) => {
      writeFiles(repo, { "src/a.ts": "export const a = 3;\n" });
    });
    const run = runDiffStep(dir, headSha, PLAN);
    expect(run.status, run.stderr).toBe(0);
    expect(run.excluded).toEqual([]);
    expect(run.stdout).toContain("excluded changed paths: 0");
  });
});

describe("skip gate and wiring", () => {
  // The gate is what makes an empty pr.diff cost nothing; the list must reach
  // the action without becoming part of that condition.
  it("gates the AI review on SKIP_REVIEW alone and hands it the list", () => {
    expect(reviewStep.if).toBe("env.SKIP_REVIEW != '1'");
    expect(reviewStep.uses).toBe("./.github/actions/ai-review");
    expect(reviewStep.with?.["excluded-paths-file"]).toBe("${{ runner.temp }}/excluded-paths");
    expect(action.inputs["excluded-paths-file"]).toEqual({ required: false, default: "" });
  });

  const CALL_MARKER = "__npm_stub_call__";

  /** Runs the action's CLI block behind a stub `npm` that records its argv. */
  function runActionStep(env: Record<string, string>): { status: number | null; stderr: string; calls: string[][] } {
    const block = actionRunStep.run;
    if (block === undefined) throw new Error("the Run two-pass review step has no run: block");
    const dir = mkdtempSync(join(tempRoot, "action-"));
    const log = join(dir, "npm-argv");
    writeFileSync(log, "");
    const script = join(dir, "step.sh");
    writeFileSync(script, `npm() { printf '%s\\0' ${CALL_MARKER} "$@" >> "$NPM_ARGV_LOG"; }\n${block}`);
    // Composite `shell: bash` runs as bash --noprofile --norc -eo pipefail.
    const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
      env: { PATH: process.env.PATH ?? "", NPM_ARGV_LOG: log, ...env },
      encoding: "utf8",
    });
    const calls: string[][] = [];
    for (const field of readFileSync(log, "utf8").split("\0").slice(0, -1)) {
      if (field === CALL_MARKER) calls.push([]);
      else calls.at(-1)?.push(field);
    }
    return { status: result.status, stderr: result.stderr, calls };
  }

  const ACTION_ENV = {
    DIFF_FILE: "/runner temp/pr.diff",
    PROJECT_CONTEXT_FILE: "",
    PLAN_FILE: "/runner temp/plan.md",
    PLAN_PATH: "context/changes/x/plan.md",
    GITHUB_WORKSPACE: "/workspace",
  };
  const LEGACY_ARGV = [
    "run",
    "review",
    "--",
    "--diff-file",
    "/runner temp/pr.diff",
    "--out-dir",
    ".review-out",
    "--source-root",
    "/workspace",
    "--plan-file",
    "/runner temp/plan.md",
  ];

  it("passes --excluded-paths-file only when the input is set", () => {
    const withList = runActionStep({ ...ACTION_ENV, EXCLUDED_PATHS_FILE: "/runner temp/excluded-paths" });
    expect(withList.status, withList.stderr).toBe(0);
    expect(withList.calls).toEqual([[...LEGACY_ARGV, "--excluded-paths-file", "/runner temp/excluded-paths"]]);

    // Another caller that does not set the input keeps today's argv exactly.
    const withoutList = runActionStep({ ...ACTION_ENV, EXCLUDED_PATHS_FILE: "" });
    expect(withoutList.status, withoutList.stderr).toBe(0);
    expect(withoutList.calls).toEqual([LEGACY_ARGV]);
  });
});
