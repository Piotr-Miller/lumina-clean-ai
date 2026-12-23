/**
 * teardown.ts — run every teardown step, whatever happens before it, and never
 * swallow an error.
 *
 * A spec's `afterEach` used to run its steps in sequence, so a throw while
 * closing a stub skipped the job cleanup and the `cloud_paths` restore, and the
 * `{ error }` a Supabase call returned was ignored. `runTeardown` runs each step,
 * collects every failure, and then throws one error listing `label: message` for
 * each (change `cloud-e2e-teardown-guards`, Phase 3). Each step is bounded by a
 * timeout, so one that never settles is reported and the runner moves on.
 */
import type { adminClient } from "./env";

export interface TeardownStep {
  label: string;
  run: () => Promise<void>;
}

/** How long one step may take before the runner reports it and moves on (plan review F3). */
export const TEARDOWN_STEP_TIMEOUT_MS = 10_000;

class StepTimeout extends Error {}

/** Settles with the step, or rejects with StepTimeout after `ms`. A timed-out step keeps running unawaited. */
function withTimeout(run: () => Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new StepTimeout());
    }, ms);
  });
  return Promise.race([Promise.resolve().then(run), timeout]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * Runs each step in order, each bounded by `timeoutMs`, so a step that never
 * settles cannot use up the hook's time before the later steps run. Put the
 * step that protects shared state (the `cloud_paths` restore) first.
 */
export async function runTeardown(
  caller: string,
  steps: TeardownStep[],
  { timeoutMs = TEARDOWN_STEP_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<void> {
  const failures: string[] = [];
  for (const step of steps) {
    try {
      await withTimeout(step.run, timeoutMs);
    } catch (err) {
      const message =
        err instanceof StepTimeout
          ? `timed out after ${timeoutMs / 1000} s`
          : err instanceof Error
            ? err.message
            : String(err);
      failures.push(`${step.label}: ${message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `${caller}: teardown failed in ${failures.length} step(s):\n${failures.map((f) => `- ${f}`).join("\n")}`,
    );
  }
}

/** Turns a Supabase result's `{ error }` into a throw, so a teardown step cannot ignore it. */
export function orThrow<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what} failed: ${result.error.message}`);
  return result.data;
}

/**
 * Deletes exactly the captured job row and its storage prefix (`<user_id>/<jobId>`),
 * checking every `{ error }`. A job row already gone is not an error.
 */
export async function deleteCapturedJob(admin: ReturnType<typeof adminClient>, jobId: string): Promise<void> {
  const row = orThrow(
    await admin.from("jobs").select("user_id").eq("id", jobId).maybeSingle<{ user_id: string }>(),
    `reading job ${jobId}`,
  );
  if (!row) return;
  const prefix = `${row.user_id}/${jobId}`;
  const objects = orThrow(await admin.storage.from("photos").list(prefix), `listing storage ${prefix}`) ?? [];
  if (objects.length > 0) {
    orThrow(
      await admin.storage.from("photos").remove(objects.map((o) => `${prefix}/${o.name}`)),
      `removing storage ${prefix}`,
    );
  }
  orThrow(await admin.from("jobs").delete().eq("id", jobId), `deleting job ${jobId}`);
}
