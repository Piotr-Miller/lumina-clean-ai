/**
 * cloud-paths.ts — read, write and restore the `cloud_paths` rows a spec switches.
 *
 * The two path-switching specs (sunburst-generative-edit, maxim-denoise-path)
 * each kept their own copy of these helpers, and on teardown rewrote EVERY row.
 * Rewriting an unchanged row still advances its `revision` and nulls `updated_by`
 * (20261203113101_cloud_policy_revisions.sql), and the first failed write
 * stopped the rest. `restoreCloudPaths` writes only the rows that differ from the
 * snapshot, attempts every write, and reports every failure in one error
 * (change `cloud-e2e-teardown-guards`, Phase 3).
 *
 * Writes go through `update_cloud_path`, the admin panel's own guarded function.
 * It cannot deactivate a path except by activating another one, and it refuses
 * to disable the active path. So the originally active row is restored first,
 * which deactivates whatever the spec activated, and the rest follow.
 *
 * Exclusive use of the local stack is assumed (plan review F2). The restore
 * compares against the snapshot taken before the spec's first write, so an edit
 * made by anyone else in between (a second Playwright invocation, a hand edit in
 * the local /admin/cloud) reads as the spec's own change and is reverted. The
 * project chain in playwright.config.ts serializes the path-switching specs
 * within one invocation; anything else writing `cloud_paths` during the run is
 * unsupported.
 */
import { adminClient } from "./env";

/** The `cloud_paths` columns `update_cloud_path` writes, plus `revision`. */
export interface PathRow {
  id: string;
  enabled: boolean;
  is_active: boolean;
  daily_cap: number | null;
  monthly_cap: number | null;
  daily_budget_usd: number | null;
  monthly_budget_usd: number | null;
  est_cost_usd: number;
  revision: number;
}

export type PathValues = Omit<PathRow, "id" | "is_active" | "revision">;

/** The seven fields that decide whether a row changed. `revision`, `updated_by` and `updated_at` do not count. */
export const POLICY_FIELDS = [
  "enabled",
  "is_active",
  "daily_cap",
  "monthly_cap",
  "daily_budget_usd",
  "monthly_budget_usd",
  "est_cost_usd",
] as const satisfies readonly (keyof PathRow)[];

/** The I/O the helpers need, so a unit test can drive them with no database. */
export interface CloudPathsStore {
  read(signal?: AbortSignal): Promise<PathRow[]>;
  /** Calls `update_cloud_path` and resolves to its text result. Rejects on a returned `{ error }`. */
  update(
    id: string,
    values: PathValues,
    activate: boolean,
    expectedRevision: number,
    signal?: AbortSignal,
  ): Promise<string>;
}

/** The real store: the guarded service-role client from `helpers/env.ts`. */
export function supabaseCloudPathsStore(caller: string): CloudPathsStore {
  return {
    async read(signal) {
      let query = adminClient(caller)
        .from("cloud_paths")
        .select(
          "id, enabled, is_active, daily_cap, monthly_cap, daily_budget_usd, monthly_budget_usd, est_cost_usd, revision",
        );
      if (signal) query = query.abortSignal(signal);
      const { data, error } = await query.overrideTypes<PathRow[], { merge: false }>();
      if (error) throw new Error(`reading cloud_paths failed: ${error.message}`);
      return data;
    },
    async update(id, values, activate, expectedRevision, signal) {
      let call = adminClient(caller).rpc("update_cloud_path", {
        p_path_id: id,
        p_admin: null,
        p_enabled: values.enabled,
        p_activate: activate,
        p_daily_cap: values.daily_cap,
        p_monthly_cap: values.monthly_cap,
        p_daily_budget_usd: values.daily_budget_usd,
        p_monthly_budget_usd: values.monthly_budget_usd,
        p_est_cost_usd: values.est_cost_usd,
        p_expected_revision: expectedRevision,
      });
      if (signal) call = call.abortSignal(signal);
      const { data, error } = (await call) as { data: string | null; error: { message: string } | null };
      if (error) throw new Error(`update_cloud_path(${id}) failed: ${error.message}`);
      return String(data);
    },
  };
}

/** Throws when `signal` has fired: called before every read and write, so a timed-out restore starts no more. */
function stopIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new Error("stopped: the teardown step timed out, so no further cloud_paths read or write");
}

export function readCloudPaths(
  caller: string,
  store = supabaseCloudPathsStore(caller),
  signal?: AbortSignal,
): Promise<PathRow[]> {
  return Promise.resolve()
    .then(() => {
      stopIfAborted(signal);
      return store.read(signal);
    })
    .catch((err: unknown) => {
      throw new Error(`${caller}: ${(err as Error).message}`);
    });
}

/** One write at the row's CURRENT revision, read immediately before. Throws unless the result is "updated". */
export async function updateCloudPath(
  caller: string,
  id: string,
  values: PathValues,
  activate: boolean,
  store = supabaseCloudPathsStore(caller),
  signal?: AbortSignal,
): Promise<void> {
  const current = (await readCloudPaths(caller, store, signal)).find((p) => p.id === id);
  if (!current) throw new Error(`${caller}: no cloud_paths row "${id}"`);
  stopIfAborted(signal);
  const result = await store.update(id, values, activate, current.revision, signal);
  if (result !== "updated") {
    throw new Error(`${caller}: update_cloud_path(${id}) returned "${result}", expected "updated"`);
  }
}

function differs(a: PathRow, b: PathRow): boolean {
  return POLICY_FIELDS.some((field) => a[field] !== b[field]);
}

function values(row: PathRow): PathValues {
  return {
    enabled: row.enabled,
    daily_cap: row.daily_cap,
    monthly_cap: row.monthly_cap,
    daily_budget_usd: row.daily_budget_usd,
    monthly_budget_usd: row.monthly_budget_usd,
    est_cost_usd: row.est_cost_usd,
  };
}

/**
 * Put the rows back as `snapshot` had them, writing only the rows that differ
 * on POLICY_FIELDS. The originally active row goes first, with activate, then
 * every row that still differs, at its own current revision. Every write is
 * attempted. Throws ONE error listing every failure, a row missing now, a row
 * added since the snapshot, and the case where no row was active in the
 * snapshot but one is now (the function cannot deactivate it).
 *
 * `signal` is the teardown step's (helpers/teardown.ts): once it fires, the
 * restore starts no further read or write and stops with what it has. A write
 * the server already accepted may still commit, so its outcome is unknown until
 * read back (impl review F2).
 */
export async function restoreCloudPaths(
  caller: string,
  snapshot: PathRow[],
  store = supabaseCloudPathsStore(caller),
  signal?: AbortSignal,
): Promise<void> {
  const failures: string[] = [];
  const attempt = async (what: string, write: () => Promise<void>) => {
    stopIfAborted(signal);
    try {
      await write();
    } catch (err) {
      failures.push(`${what}: ${(err as Error).message}`);
    }
  };

  let current: PathRow[];
  try {
    current = await readCloudPaths(caller, store, signal);
  } catch (err) {
    throw new Error(`${caller}: restoring cloud_paths failed before any write: ${(err as Error).message}`);
  }

  for (const snap of snapshot) {
    if (!current.some((row) => row.id === snap.id)) failures.push(`row "${snap.id}" is missing now`);
  }
  for (const row of current) {
    if (!snapshot.some((snap) => snap.id === row.id)) failures.push(`row "${row.id}" was added since the snapshot`);
  }

  // Each row is written at most once, even when its first write failed.
  const attempted = new Set<string>();
  const originallyActive = snapshot.find((row) => row.is_active);
  if (!originallyActive) {
    const activeNow = current.find((row) => row.is_active);
    if (activeNow) {
      failures.push(
        `no row was active in the snapshot, but "${activeNow.id}" is active now; update_cloud_path cannot deactivate it`,
      );
    }
  } else {
    const now = current.find((row) => row.id === originallyActive.id);
    if (now && differs(now, originallyActive)) {
      attempted.add(originallyActive.id);
      await attempt(`restoring "${originallyActive.id}" (originally active)`, () =>
        updateCloudPath(caller, originallyActive.id, values(originallyActive), true, store, signal),
      );
    }
  }

  // The first write deactivated whatever the spec activated, so re-read before
  // deciding what still differs: a row whose only change was is_active needs no write.
  let afterActive: PathRow[] | null = null;
  stopIfAborted(signal);
  try {
    afterActive = await readCloudPaths(caller, store, signal);
  } catch (err) {
    failures.push(`re-reading cloud_paths after the active restore: ${(err as Error).message}`);
  }
  if (afterActive) {
    for (const snap of snapshot) {
      const now = afterActive.find((row) => row.id === snap.id);
      if (!now || attempted.has(snap.id) || !differs(now, snap)) continue;
      attempted.add(snap.id);
      await attempt(`restoring "${snap.id}"`, () =>
        updateCloudPath(caller, snap.id, values(snap), snap.is_active, store, signal),
      );
    }
  }

  if (failures.length > 0) {
    throw new Error(`${caller}: restoring cloud_paths failed:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  }
}
