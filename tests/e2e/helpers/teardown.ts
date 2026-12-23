/**
 * teardown.ts — run every teardown step, whatever happens before it, and never
 * swallow an error.
 *
 * A spec's `afterEach` used to run its steps in sequence, so a throw while
 * closing a stub skipped the job cleanup and the `cloud_paths` restore, and the
 * `{ error }` a Supabase call returned was ignored. `runTeardown` runs each step,
 * collects every failure, and then throws one error listing `label: message` for
 * each (change `cloud-e2e-teardown-guards`, Phase 3). Each step is bounded by a
 * timeout, so one that never settles is reported and the runner moves on; the
 * step's AbortSignal fires at that moment, so it starts no further write.
 */
import type { adminClient } from "./env";

export interface TeardownStep {
  label: string;
  /** `signal` fires when the step times out: a step that writes checks it before every write. */
  run: (signal: AbortSignal) => Promise<void>;
}

/** How long one step may take before the runner reports it and moves on (plan review F3). */
export const TEARDOWN_STEP_TIMEOUT_MS = 10_000;

class StepTimeout extends Error {}

/**
 * Settles with the step, or rejects with StepTimeout after `ms` and aborts the
 * step's signal, so a step that honours it starts no further write (impl review
 * F2). A step that settles after its timeout cannot change the runner's result;
 * a late rejection is logged with `onLate`, never lost.
 */
function withTimeout(run: (signal: AbortSignal) => Promise<void>, ms: number, onLate: (err: unknown) => void) {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const step = Promise.resolve().then(() => run(controller.signal));
  step.catch((err: unknown) => {
    if (timedOut) onLate(err);
  });
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new StepTimeout());
      reject(new StepTimeout());
    }, ms);
  });
  return Promise.race([step, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Runs each step in order, each bounded by `timeoutMs`, so a step that never
 * settles cannot use up the hook's time before the later steps run. Put the
 * step that protects shared state (the `cloud_paths` restore) first.
 */
export async function runTeardown(
  caller: string,
  steps: TeardownStep[],
  {
    timeoutMs = TEARDOWN_STEP_TIMEOUT_MS,
    log = (line: string) => {
      // eslint-disable-next-line no-console
      console.warn(line);
    },
  }: { timeoutMs?: number; log?: (line: string) => void } = {},
): Promise<void> {
  const failures: string[] = [];
  for (const step of steps) {
    try {
      await withTimeout(step.run, timeoutMs, (err) => {
        log(`${caller}: teardown step "${step.label}" rejected after its timeout: ${messageOf(err)}`);
      });
    } catch (err) {
      failures.push(
        `${step.label}: ${err instanceof StepTimeout ? `timed out after ${timeoutMs / 1000} s` : messageOf(err)}`,
      );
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
