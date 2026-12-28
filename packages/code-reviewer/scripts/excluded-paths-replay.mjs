// Replay of a PR's implementation review WITH the excluded-paths list — the
// live probe for change impl-review-excluded-paths (Phase 3), pre-registered
// in context/changes/impl-review-excluded-paths/plan.md before any spend.
//
// PR #431 was REJECTED by the implementation review for exactly its planned
// edits to .md files: review.yml cuts every **/*.md out of pr.diff, so the
// pass saw them as never made. This harness rebuilds the inputs CI builds for
// such a PR — by running review.yml's REAL "Compute PR diff" step block, not a
// copy of it — and calls the pass directly, bypassing the code-review cost
// gate, the same way phase4-probe.mjs does.
//
// Draws: T1 and T2 with the list, then C (control, without the list) only when
// the budget allows. Each draw is ONE call (no retry). Results are judged by
// hand-reading the artifact, never by a regex over the findings.
//
// Usage, from the repository root (the key is read from the env file by node
// and is never printed or written):
//   node --env-file=packages/code-reviewer/.env packages/code-reviewer/scripts/excluded-paths-replay.mjs \
//     --base 2a472fd --head 65d347c --plan context/changes/stale-change-pointers/plan.md \
//     --max-usd 0.50 --out context/changes/impl-review-excluded-paths/evaluations/replay-431.json
//   Add --dry-run to build and record the inputs with no network call at all.
//
// Spend control: before every draw the script stops when spent + the bound for
// that draw would exceed --max-usd. The first draw's bound is its worst case
// (estimated input tokens plus the full output cap at the endpoint's highest
// listed price); a later draw's bound is 1.25 x the largest draw so far.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { load } from "js-yaml";
import { register } from "tsx/esm/api";

// The package's TypeScript sources import "./x.js" siblings that exist only as
// .ts, which plain node cannot resolve; tsx's loader can.
register();
const { parseExcludedPaths } = await import("../src/cli.ts");
const { DEFAULT_IMPL_REVIEW_MODEL, IMPL_REVIEW_MAX_OUTPUT_TOKENS } = await import("../src/config.ts");
const { createImplReviewer } = await import("../src/impl-reviewer.ts");
const { asStepCost, capDiff, capPlan, DEFAULT_IMPL_REVIEW_TIMEOUT_MS, EXCLUDED_PATHS_CAP, orderDiffForCap } =
  await import("../src/pipeline.ts");
const { buildImplReviewInstructions, buildImplReviewPrompt } = await import("../src/prompts.ts");

const STEP_NAME = "Compute PR diff (three-dot vs merge-base)";
const BASE_REF = "master";
// Conservative characters-per-token for the worst-case bound: real English and
// diff text run nearer 3.5-4, so this over-estimates input tokens.
const CHARS_PER_TOKEN_BOUND = 3;
const LATER_DRAW_MARGIN = 1.25;

const { values: args } = parseArgs({
  options: {
    base: { type: "string" },
    head: { type: "string" },
    plan: { type: "string" },
    "max-usd": { type: "string" },
    out: { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
  strict: true,
});
for (const required of ["base", "head", "plan", "max-usd", "out"]) {
  if (args[required] === undefined) {
    console.error(`missing --${required}`);
    process.exit(1);
  }
}
const maxUsd = Number(args["max-usd"]);
if (!Number.isFinite(maxUsd) || maxUsd <= 0) {
  console.error("--max-usd must be a positive number");
  process.exit(1);
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function run(command, argv, options = {}) {
  const result = spawnSync(command, argv, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.status !== 0) {
    throw new Error(`${command} ${argv.join(" ")} exited ${String(result.status)}: ${result.stderr}`);
  }
  return result.stdout;
}

const scriptDir = dirname(new URL(import.meta.url).pathname);
const root = run("git", ["rev-parse", "--show-toplevel"], { cwd: scriptDir }).trim();
const git = (argv) => run("git", argv, { cwd: root });
const baseSha = git(["rev-parse", "--verify", `${args.base}^{commit}`]).trim();
const headSha = git(["rev-parse", "--verify", `${args.head}^{commit}`]).trim();
const planText = git(["show", `${headSha}:${args.plan}`]);
const outPath = resolve(root, args.out);

// --- Inputs: the real diff step, in a throwaway clone -----------------------

const workflowPath = join(root, ".github/workflows/review.yml");
const workflow = load(readFileSync(workflowPath, "utf8"));
const step = workflow?.jobs?.["ai-review"]?.steps?.find((candidate) => candidate?.name === STEP_NAME);
if (typeof step?.run !== "string") throw new Error(`no run: block for step "${STEP_NAME}" in review.yml`);

const scratch = mkdtempSync(join(tmpdir(), "excluded-paths-replay-"));
let built;
try {
  const clone = join(scratch, "repo");
  const home = join(scratch, "home");
  const runnerTemp = join(scratch, "runner temp");
  mkdirSync(home);
  mkdirSync(runnerTemp);
  // Isolated from the developer's git configuration, as on a runner.
  const gitEnv = { PATH: process.env.PATH ?? "", HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
  run("git", ["clone", "--quiet", "--shared", "--no-checkout", root, clone], { env: gitEnv });
  // Only the clone's ref moves; the working repository is never written.
  run("git", ["update-ref", `refs/remotes/origin/${BASE_REF}`, baseSha], { cwd: clone, env: gitEnv });
  const githubEnv = join(runnerTemp, "github-env");
  const summary = join(runnerTemp, "step-summary");
  writeFileSync(githubEnv, "");
  writeFileSync(summary, "");
  const script = join(scratch, "step.sh");
  writeFileSync(script, step.run);
  const stepRun = spawnSync("bash", ["--noprofile", "--norc", "-e", script], {
    cwd: clone,
    env: {
      ...gitEnv,
      BASE_REF,
      HEAD_SHA: headSha,
      PLAN_PATH: args.plan,
      RUNNER_TEMP: runnerTemp,
      GITHUB_ENV: githubEnv,
      GITHUB_STEP_SUMMARY: summary,
    },
    encoding: "utf8",
  });
  if (stepRun.status !== 0) throw new Error(`diff step exited ${String(stepRun.status)}: ${stepRun.stderr}`);
  built = {
    // The scratch path is this machine's, not the PR's: name it as the step does.
    stepLog: stepRun.stdout.replaceAll(runnerTemp, "$RUNNER_TEMP"),
    diff: readFileSync(join(runnerTemp, "pr.diff"), "utf8"),
    excludedRaw: readFileSync(join(runnerTemp, "excluded-paths"), "utf8"),
    skip: readFileSync(githubEnv, "utf8").includes("SKIP_REVIEW=1"),
  };
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (built.skip) {
  console.error("the diff step set SKIP_REVIEW=1 — this PR has no reviewable code; nothing to replay");
  process.exit(1);
}
const excluded = parseExcludedPaths(built.excludedRaw);
if (excluded === undefined) throw new Error("the diff step wrote a malformed excluded-paths file");

const { diff, truncated: diffTruncated } = capDiff(orderDiffForCap(built.diff));
const plan = capPlan(planText);
const common = {
  plan: plan.plan,
  diff,
  planPath: args.plan,
  ...(plan.truncated ? { planTruncated: true } : {}),
  ...(diffTruncated ? { diffTruncated: true } : {}),
};
const withList = {
  ...common,
  ...(excluded.length > 0 ? { excludedPaths: excluded.slice(0, EXCLUDED_PATHS_CAP) } : {}),
  ...(excluded.length > EXCLUDED_PATHS_CAP ? { excludedPathsOmitted: excluded.length - EXCLUDED_PATHS_CAP } : {}),
};
const instructions = buildImplReviewInstructions();
const promptT = buildImplReviewPrompt(withList);
const promptC = buildImplReviewPrompt(common);
// CI hands the pass vars.OPENROUTER_IMPL_REVIEW_MODEL, and an unset variable
// arrives as "" so the package default applies (review.yml -> action.yml ->
// resolveModels' `||`). Read that same variable rather than this shell's env,
// so the replay runs the model CI runs and the record says where it came from
// (PR #434 review P1). `gh variable get` exits 1 with "not found" when unset.
function readCiModel() {
  const name = "OPENROUTER_IMPL_REVIEW_MODEL";
  const result = spawnSync("gh", ["variable", "get", name], { cwd: root, encoding: "utf8" });
  if (result.error !== undefined) throw new Error(`cannot run gh to read ${name}: ${result.error.message}`);
  const value = result.stdout.trim();
  if (result.status === 0 && value !== "") return { model: value, source: `gh variable ${name}` };
  if (result.status === 0 || /not found/i.test(result.stderr)) {
    return { model: DEFAULT_IMPL_REVIEW_MODEL, source: `gh variable ${name} unset -> package default` };
  }
  throw new Error(`gh variable get ${name} exited ${String(result.status)}: ${result.stderr.trim()}`);
}
const { model, source: modelSource } = readCiModel();
const localModel = process.env.OPENROUTER_IMPL_REVIEW_MODEL;
if (localModel !== undefined && localModel !== "" && localModel !== model) {
  console.error(`note: this shell sets OPENROUTER_IMPL_REVIEW_MODEL=${localModel}; using CI's ${model} instead`);
}

const record = {
  change: "impl-review-excluded-paths",
  phase: 3,
  purpose: "Replay of the implementation review on real PR inputs, with (T) and without (C) the excluded-paths list",
  preRegistered: "context/changes/impl-review-excluded-paths/plan.md, Phase 3, 'Pre-registered result'",
  createdAt: new Date().toISOString(),
  dryRun: args["dry-run"],
  model,
  modelSource,
  maxUsd,
  inputs: {
    base: baseSha,
    head: headSha,
    baseRef: BASE_REF,
    planPath: args.plan,
    planChars: planText.length,
    planTruncated: plan.truncated,
    rawDiffBytes: Buffer.byteLength(built.diff),
    diffBytes: Buffer.byteLength(diff),
    diffTruncated,
    diffFiles: [...diff.matchAll(/^diff --git a\/(.+?) b\//gm)].map((match) => match[1]),
    excludedPathCount: excluded.length,
    excludedPaths: excluded,
    excludedPathsOmitted: Math.max(0, excluded.length - EXCLUDED_PATHS_CAP),
    diffStepSha256: sha256(step.run),
    diffStepLog: built.stepLog,
    instructionsSha256: sha256(instructions),
    promptWithListSha256: sha256(promptT),
    promptWithListChars: promptT.length,
    promptControlSha256: sha256(promptC),
    promptControlChars: promptC.length,
  },
  pricing: undefined,
  keyUsage: undefined,
  draws: [],
  spentUsd: 0,
  stoppedBecause: undefined,
};

function save() {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(record, null, 2)}\n`);
}

console.log(
  `inputs: diff ${String(record.inputs.diffBytes)} B (${String(record.inputs.diffFiles.length)} files, truncated ${String(diffTruncated)}), ` +
    `plan ${String(planText.length)} chars, ${String(excluded.length)} excluded paths, model ${model}`,
);

if (args["dry-run"]) {
  record.stoppedBecause = "dry run: no model call";
  save();
  console.log(`dry run written to ${args.out}`);
  process.exit(0);
}

// --- Spend bounds ------------------------------------------------------------

const apiKey = process.env.OPENROUTER_API_KEY;
if (apiKey === undefined || apiKey === "") {
  console.error("OPENROUTER_API_KEY is not set — run with node --env-file=packages/code-reviewer/.env");
  process.exit(1);
}

async function getJson(url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url} answered HTTP ${String(response.status)}`);
  return response.json();
}

// Public pricing (no key), the highest listed price across endpoints, so the
// bound holds whichever endpoint the router picks.
const endpoints = await getJson(`https://openrouter.ai/api/v1/models/${model}/endpoints`);
const prices = (endpoints?.data?.endpoints ?? []).map((endpoint) => endpoint.pricing ?? {});
const priceIn = Math.max(...prices.map((price) => Number(price.prompt)).filter(Number.isFinite));
const priceOut = Math.max(...prices.map((price) => Number(price.completion)).filter(Number.isFinite));
if (!Number.isFinite(priceIn) || !Number.isFinite(priceOut)) throw new Error(`no usable pricing for ${model}`);
const worstCase = (prompt) =>
  Math.ceil((instructions.length + prompt.length) / CHARS_PER_TOKEN_BOUND) * priceIn +
  IMPL_REVIEW_MAX_OUTPUT_TOKENS * priceOut;
record.pricing = {
  source: `https://openrouter.ai/api/v1/models/${model}/endpoints`,
  readAt: new Date().toISOString(),
  promptUsdPerToken: priceIn,
  completionUsdPerToken: priceOut,
  worstCaseWithListUsd: worstCase(promptT),
  worstCaseControlUsd: worstCase(promptC),
};

// The key's own usage counter, before and after, as a cross-check on the
// provider-reported per-call cost. It lags; re-read it minutes later.
const readKeyUsage = async () => {
  try {
    const key = await getJson("https://openrouter.ai/api/v1/key", { Authorization: `Bearer ${apiKey}` });
    return { readAt: new Date().toISOString(), usage: key?.data?.usage, limitRemaining: key?.data?.limit_remaining };
  } catch (error) {
    return { readAt: new Date().toISOString(), error: String(error?.message ?? error) };
  }
};
record.keyUsage = { before: await readKeyUsage() };
save();

// --- Draws -------------------------------------------------------------------

const plannedDraws = [
  { label: "T1", list: true, input: withList, prompt: promptT },
  { label: "T2", list: true, input: withList, prompt: promptT },
  { label: "C", list: false, input: common, prompt: promptC },
];

for (const draw of plannedDraws) {
  const costs = record.draws.map((done) => done.cost);
  if (costs.some((cost) => cost === undefined)) {
    record.stoppedBecause = `before ${draw.label}: an earlier draw reported no cost, so spend cannot be bounded`;
    break;
  }
  const bound = costs.length === 0 ? worstCase(draw.prompt) : Math.max(...costs) * LATER_DRAW_MARGIN;
  if (record.spentUsd + bound > maxUsd) {
    record.stoppedBecause = `before ${draw.label}: spent $${record.spentUsd.toFixed(4)} + bound $${bound.toFixed(4)} > $${maxUsd.toFixed(2)}`;
    break;
  }

  const steps = [];
  const reviewer = createImplReviewer({
    model,
    onStepEnd: (stepResult) => {
      steps.push({
        inputTokens: stepResult.usage?.inputTokens,
        outputTokens: stepResult.usage?.outputTokens,
        cost: asStepCost(stepResult.providerMetadata),
        provider: stepResult.response?.modelId,
      });
    },
  });
  const startedAt = Date.now();
  const entry = {
    label: draw.label,
    withList: draw.list,
    boundUsd: bound,
    startedAt: new Date(startedAt).toISOString(),
  };
  try {
    const result = await reviewer.implReview(draw.input, { timeoutMs: DEFAULT_IMPL_REVIEW_TIMEOUT_MS });
    Object.assign(entry, { ok: true, verdict: result.verdict, grades: result.grades, result });
  } catch (error) {
    const text = typeof error?.text === "string" ? error.text.slice(0, 4000) : undefined;
    Object.assign(entry, { ok: false, error: `${String(error?.name)}: ${String(error?.message)}`, rawText: text });
  }
  entry.durationMs = Date.now() - startedAt;
  entry.model = reviewer.model;
  entry.steps = steps;
  entry.attempts = steps.length;
  const reported = steps.map((s) => s.cost);
  entry.cost =
    steps.length > 0 && reported.every((cost) => cost !== undefined) ? reported.reduce((a, b) => a + b, 0) : undefined;
  record.draws.push(entry);
  record.spentUsd += entry.cost ?? 0;
  save();
  console.log(
    `${draw.label}: ${entry.ok ? `${entry.verdict}, plan_adherence ${String(entry.grades?.plan_adherence)}, ${String(entry.result.findings.length)} findings` : entry.error}` +
      ` — cost ${entry.cost === undefined ? "unknown" : `$${entry.cost.toFixed(4)}`}, ${String(entry.durationMs)} ms`,
  );
}

record.stoppedBecause ??= "all planned draws ran";
record.keyUsage.after = await readKeyUsage();
save();
console.log(
  `spent $${record.spentUsd.toFixed(4)} (provider-reported) of $${maxUsd.toFixed(2)}; ${record.stoppedBecause}`,
);
console.log(`written to ${args.out}`);
