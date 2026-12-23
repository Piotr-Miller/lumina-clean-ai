/**
 * teardown.ts — run every teardown step, whatever happens before it, and never
 * swallow an error.
 *
 * A spec's `afterEach` used to run its steps in sequence, so a throw while
 * closing a stub skipped the job cleanup and the `cloud_paths` restore, and the
 * `{ error }` a Supabase call returned was ignored. `runTeardown` runs each step,
 * collects every failure, and then throws one error listing `label: message` for
 * each (change `cloud-e2e-teardown-guards`, Phase 3).
 */
import type { adminClient } from "./env";

export interface TeardownStep {
  label: string;
  run: () => Promise<void>;
}

export async function runTeardown(caller: string, steps: TeardownStep[]): Promise<void> {
  const failures: string[] = [];
  for (const step of steps) {
    try {
      await step.run();
    } catch (err) {
      failures.push(`${step.label}: ${err instanceof Error ? err.message : String(err)}`);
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
