import { describe, expect, it } from "vitest";
import { restoreCloudPaths, type CloudPathsStore, type PathRow, type PathValues } from "./e2e/helpers/cloud-paths";
import { runTeardown } from "./e2e/helpers/teardown";

/**
 * Pins the path-switching specs' teardown (tests/e2e/helpers/cloud-paths.ts and
 * teardown.ts) with an in-memory store that applies `update_cloud_path`'s own
 * rules (change `cloud-e2e-teardown-guards`, Phase 3). The rule it protects: a
 * failed teardown never leaves the shared local stack on the wrong active path,
 * never rewrites a row the spec did not change, and never hides an error.
 */
const CALLER = "some-path.spec.ts";

function row(id: string, over: Partial<PathRow> = {}): PathRow {
  return {
    id,
    enabled: false,
    is_active: false,
    daily_cap: 3,
    monthly_cap: 30,
    daily_budget_usd: null,
    monthly_budget_usd: null,
    est_cost_usd: 0.02,
    revision: 1,
    ...over,
  };
}

interface Write {
  id: string;
  activate: boolean;
  values: PathValues;
}

/**
 * A store that behaves like update_cloud_path: stale revision → "stale_policy",
 * disabling the active path → "active_path_must_stay_enabled", activating deactivates
 * the others (advancing their revisions). `failOn` makes the write for an id reject.
 */
function memoryStore(initial: PathRow[], failOn: Record<string, string> = {}) {
  const rows = initial.map((r) => ({ ...r }));
  const writes: Write[] = [];
  const store: CloudPathsStore = {
    read: () => Promise.resolve(rows.map((r) => ({ ...r }))),
    update(id, values, activate, expectedRevision) {
      writes.push({ id, activate, values });
      if (id in failOn) return Promise.reject(new Error(failOn[id]));
      const target = rows.find((r) => r.id === id);
      if (!target) return Promise.resolve("unknown_path");
      if (target.revision !== expectedRevision) return Promise.resolve("stale_policy");
      if (target.is_active && !values.enabled) return Promise.resolve("active_path_must_stay_enabled");
      if (activate && !values.enabled) return Promise.resolve("disabled_path");
      if (activate && !target.is_active) {
        for (const r of rows) {
          if (r.is_active) {
            r.is_active = false;
            r.revision += 1;
          }
        }
      }
      Object.assign(target, values, { is_active: target.is_active || activate, revision: target.revision + 1 });
      return Promise.resolve("updated");
    },
  };
  return { store, rows, writes };
}

const SNAPSHOT = [
  row("bread", { enabled: true, is_active: true, daily_cap: null, monthly_cap: null, revision: 10 }),
  row("maxim", { revision: 20 }),
  row("sunburst", { est_cost_usd: 0.21, revision: 30 }),
];

describe("restoreCloudPaths", () => {
  it("writes nothing when no row changed, so every revision stays put", async () => {
    const { store, rows, writes } = memoryStore(SNAPSHOT);
    await restoreCloudPaths(CALLER, SNAPSHOT, store);
    expect(writes).toEqual([]);
    expect(rows.map((r) => r.revision)).toEqual([10, 20, 30]);
  });

  it("after an active-path swap, restores the originally active row first, then the other, and leaves an untouched row alone", async () => {
    // The spec enabled and activated maxim (which deactivated bread).
    const { store, rows, writes } = memoryStore([
      row("bread", { enabled: true, is_active: false, daily_cap: null, monthly_cap: null, revision: 11 }),
      row("maxim", { enabled: true, is_active: true, revision: 21 }),
      row("sunburst", { est_cost_usd: 0.21, revision: 30 }),
    ]);
    await restoreCloudPaths(CALLER, SNAPSHOT, store);
    expect(writes.map((w) => [w.id, w.activate])).toEqual([
      ["bread", true],
      ["maxim", false],
    ]);
    const policy = (r: PathRow) => ({ ...r, revision: 0 });
    expect(rows.map(policy)).toEqual(SNAPSHOT.map(policy));
    expect(rows.find((r) => r.id === "sunburst")?.revision).toBe(30);
  });

  it("does not rewrite a row whose only change was is_active once the active restore fixed it", async () => {
    // The spec activated sunburst, which was already enabled.
    const snapshot = [
      row("bread", { enabled: true, is_active: true, revision: 10 }),
      row("sunburst", { enabled: true, revision: 30 }),
    ];
    const { store, writes } = memoryStore([
      row("bread", { enabled: true, is_active: false, revision: 11 }),
      row("sunburst", { enabled: true, is_active: true, revision: 31 }),
    ]);
    await restoreCloudPaths(CALLER, snapshot, store);
    expect(writes.map((w) => w.id)).toEqual(["bread"]);
  });

  it("still attempts the second write when the first fails, and reports both failures", async () => {
    const { store, writes } = memoryStore(
      [
        row("bread", { enabled: true, is_active: false, daily_cap: null, monthly_cap: null, revision: 11 }),
        row("maxim", { enabled: true, is_active: true, revision: 21 }),
        row("sunburst", { est_cost_usd: 0.21, revision: 30 }),
      ],
      { bread: "connection reset", maxim: "timeout" },
    );
    const error = await restoreCloudPaths(CALLER, SNAPSHOT, store).catch((e: unknown) => e as Error);
    expect(writes.map((w) => w.id)).toEqual(["bread", "maxim"]);
    expect(error?.message).toContain(CALLER);
    expect(error?.message).toContain('restoring "bread" (originally active): connection reset');
    expect(error?.message).toContain('restoring "maxim": timeout');
  });

  it("reports a function result other than updated, naming it", async () => {
    // The active path cannot be disabled: an attempt to restore it disabled is refused.
    const snapshot = [row("maxim", { enabled: false, revision: 20 })];
    const { store } = memoryStore([row("maxim", { enabled: true, is_active: true, revision: 21 })]);
    await expect(restoreCloudPaths(CALLER, snapshot, store)).rejects.toThrow(
      /no row was active in the snapshot, but "maxim" is active now[\s\S]*returned "active_path_must_stay_enabled"/,
    );
  });

  it("reports a snapshot with no active row while one is active now", async () => {
    const snapshot = [row("bread", { enabled: true, revision: 10 }), row("maxim", { revision: 20 })];
    const { store } = memoryStore([
      row("bread", { enabled: true, revision: 10 }),
      row("maxim", { enabled: true, is_active: true, revision: 21 }),
    ]);
    await expect(restoreCloudPaths(CALLER, snapshot, store)).rejects.toThrow(
      /no row was active in the snapshot, but "maxim" is active now; update_cloud_path cannot deactivate it/,
    );
  });

  it("reports a row missing now and a row added since the snapshot, and still restores the rest", async () => {
    const { store, rows } = memoryStore([
      row("bread", { enabled: true, is_active: true, daily_cap: 5, monthly_cap: null, revision: 11 }),
      row("sunburst", { est_cost_usd: 0.21, revision: 30 }),
      row("extra", { revision: 1 }),
    ]);
    const error = await restoreCloudPaths(CALLER, SNAPSHOT, store).catch((e: unknown) => e as Error);
    expect(error?.message).toContain('row "maxim" is missing now');
    expect(error?.message).toContain('row "extra" was added since the snapshot');
    expect(rows.find((r) => r.id === "bread")?.daily_cap).toBeNull();
  });

  it("refuses to write anything when the first read fails", async () => {
    const store: CloudPathsStore = {
      read: () => Promise.reject(new Error("reading cloud_paths failed: JWT expired")),
      update: () => Promise.reject(new Error("must not be called")),
    };
    await expect(restoreCloudPaths(CALLER, SNAPSHOT, store)).rejects.toThrow(/failed before any write: .*JWT expired/);
  });
});

describe("runTeardown", () => {
  it("runs every step when the first one throws, and lists each failure with its label", async () => {
    const ran: string[] = [];
    const error = await runTeardown(CALLER, [
      {
        label: "close fixture",
        run: () => {
          ran.push("close");
          return Promise.reject(new Error("Server is not running."));
        },
      },
      {
        label: "delete job",
        run: () => {
          ran.push("delete");
          return Promise.resolve();
        },
      },
      {
        label: "restore cloud_paths",
        run: () => {
          ran.push("restore");
          return Promise.reject(new Error("stale_policy"));
        },
      },
    ]).catch((e: unknown) => e as Error);
    expect(ran).toEqual(["close", "delete", "restore"]);
    expect(error?.message).toBe(
      `${CALLER}: teardown failed in 2 step(s):\n- close fixture: Server is not running.\n- restore cloud_paths: stale_policy`,
    );
  });

  it("reports a step that never settles as timed out, and still runs the steps after it", async () => {
    const ran: string[] = [];
    const error = await runTeardown(
      CALLER,
      [
        { label: "restore cloud_paths", run: () => (ran.push("restore"), Promise.resolve()) },
        { label: "close fixture", run: () => (ran.push("close"), new Promise<void>(() => undefined)) },
        { label: "delete job", run: () => (ran.push("delete"), Promise.resolve()) },
      ],
      { timeoutMs: 20 },
    ).catch((e: unknown) => e as Error);
    expect(ran).toEqual(["restore", "close", "delete"]);
    expect(error?.message).toBe(`${CALLER}: teardown failed in 1 step(s):\n- close fixture: timed out after 0.02 s`);
  });

  it("a restore whose first write settles after the timeout never starts a second write, and the late result is logged", async () => {
    // Two rows differ, so an unbounded restore would write twice.
    const now = [
      row("bread", { enabled: true, is_active: false, daily_cap: null, monthly_cap: null, revision: 11 }),
      row("maxim", { enabled: true, is_active: true, revision: 21 }),
      row("sunburst", { est_cost_usd: 0.5, revision: 30 }),
    ];
    const writes: string[] = [];
    const signals: (AbortSignal | undefined)[] = [];
    let settleFirst: (result: string) => void = () => undefined;
    const store: CloudPathsStore = {
      read: () => Promise.resolve(now.map((r) => ({ ...r }))),
      update(id, _values, _activate, _rev, signal) {
        writes.push(id);
        signals.push(signal);
        return new Promise<string>((resolve) => {
          settleFirst = resolve;
        });
      },
    };
    const logged: string[] = [];
    let restore: Promise<void> | undefined;
    const error = await runTeardown(
      CALLER,
      [
        {
          label: "restore cloud_paths",
          run: (signal) => (restore = restoreCloudPaths(CALLER, SNAPSHOT, store, signal)),
        },
      ],
      { timeoutMs: 20, log: (line) => logged.push(line) },
    ).catch((e: unknown) => e as Error);
    expect(error?.message).toBe(
      `${CALLER}: teardown failed in 1 step(s):\n- restore cloud_paths: timed out after 0.02 s`,
    );
    expect(writes).toEqual(["bread"]);
    expect(signals[0]?.aborted).toBe(true);

    settleFirst("updated");
    await restore?.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(writes).toEqual(["bread"]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(
      /teardown step "restore cloud_paths" rejected after its timeout: stopped: the teardown step timed out/,
    );
  });

  it("reports a step that throws synchronously, and runs the rest", async () => {
    const ran: string[] = [];
    const error = await runTeardown(CALLER, [
      {
        label: "close fixture",
        run: () => {
          throw new Error("sync boom");
        },
      },
      { label: "delete job", run: () => (ran.push("delete"), Promise.resolve()) },
    ]).catch((e: unknown) => e as Error);
    expect(ran).toEqual(["delete"]);
    expect(error?.message).toContain("- close fixture: sync boom");
  });

  it("resolves when every step succeeds", async () => {
    await expect(runTeardown(CALLER, [{ label: "a", run: () => Promise.resolve() }])).resolves.toBeUndefined();
  });
});
