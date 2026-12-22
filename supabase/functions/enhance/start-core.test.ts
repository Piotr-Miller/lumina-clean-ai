/**
 * start-core.test.ts — the body of `/start` (change `cloud-ai-provider-seam`).
 *
 * The invariants under test:
 * - the claim, which sets the counted-job marker, comes after every check that
 *   may fail without billing, and before the billable call;
 * - failures before the claim use the queued-only write, failures after it the
 *   processing-only write (review F12);
 * - a sync provider answers 202 before any slow work (review F1), from ONE
 *   bounded read that also chose the mode (review F8, re-review 2 F16);
 * - an async prediction the row never recorded is cancelled by its id (F2).
 *
 * A fake `jobs` row stands in for the database; providers are fakes, except
 * where the real `replicateProvider` is driven through an injected `fetch`.
 */
import { assert, assertEquals, assertStrictEquals } from "jsr:@std/assert@^1.0.8";
import type { MarkJobFailedCommand, PhotoJob, RecordJobPredictionCommand } from "@/types";
import { BREAD_GAMMA, BREAD_STRENGTH, BREAD_VERSION } from "../../../src/lib/services/bread.ts";
import { MAXIM_VERSION } from "../../../src/lib/services/maxim.ts";
import type { CompletionInput } from "./complete.ts";
import { BILLING_LIMIT_ALERT, MAX_B64_JSON_CHARS, MAX_RESPONSE_BYTES } from "./openai-images.ts";
import { jpegHeader, PLAN_BILLING_LIMIT_CODES, pngB64 } from "./openai-test-images.ts";
import {
  type CloudProvider,
  maximProvider,
  openaiProvider,
  type ProviderDeps,
  type ProviderStartDeps,
  PROVIDERS,
  replicateProvider,
  resolveProvider,
} from "./providers.ts";
import { REPLICATE_PREDICTIONS_URL } from "./replicate-create.ts";
import { LOOKUP_TIMEOUT_MS, runStart, type StartCoreDeps } from "./start-core.ts";

const JOB_ID = "job-1";

function makeJob(status: PhotoJob["status"] = "queued"): PhotoJob {
  return {
    id: JOB_ID,
    user_id: "user-1",
    status,
    source_path: "user-1/job-1/source.jpg",
    result_path: null,
    replicate_prediction_id: null,
    model_version: null,
    gamma: null,
    strength: null,
    error_code: null,
    error_message: null,
    path_id: "bread",
    est_cost_usd: 0,
    provider_called_at: null,
    created_at: "2026-12-04T00:00:00Z",
    updated_at: "2026-12-04T00:00:00Z",
    completed_at: null,
  } as PhotoJob;
}

/** A provider fake that records what reached it. */
function fakeProvider(
  id: string,
  mode: "async" | "sync",
  behaviour: { startError?: Error; prepareError?: Error } = {},
) {
  const seen = { prepared: 0, started: [] as { job: PhotoJob; deps: ProviderStartDeps }[], canceled: [] as string[] };
  const provider: CloudProvider<string> = {
    id,
    mode,
    prepare: () => {
      seen.prepared++;
      return behaviour.prepareError ? Promise.reject(behaviour.prepareError) : Promise.resolve("prepared");
    },
    start: (job, deps, prepared) => {
      assertEquals(prepared, "prepared");
      seen.started.push({ job, deps });
      if (behaviour.startError) return Promise.reject(behaviour.startError);
      return Promise.resolve(
        mode === "async"
          ? { kind: "async", predictionId: "pred-1", modelVersion: "v1" }
          : { kind: "sync", bytes: new Uint8Array([9]), contentType: "image/png", modelVersion: "fake-sync-v1" },
      );
    },
    cancel: (predictionId) => {
      seen.canceled.push(predictionId);
      return Promise.resolve("canceled");
    },
  };
  return { provider: provider as CloudProvider, seen };
}

function harness(
  opts: {
    provider?: string;
    registry?: Record<string, CloudProvider>;
    status?: PhotoJob["status"];
    /** Fields of the job row that differ from `makeJob`, on both the read and the claimed row. */
    job?: Partial<PhotoJob>;
  } = {},
) {
  const row = { status: opts.status ?? ("queued" as PhotoJob["status"]), sourceDeleted: false, marker: false };
  const calls = {
    reads: 0,
    timeouts: [] as number[],
    signs: 0,
    claims: 0,
    recorded: [] as RecordJobPredictionCommand[],
    failed: [] as MarkJobFailedCommand[],
    completed: [] as CompletionInput[],
    exceptions: [] as { err: unknown; operation: string }[],
    messages: [] as string[],
    warnings: [] as string[],
    logs: [] as string[],
    alerts: [] as string[],
    sourceReads: 0,
    rechecks: 0,
    flushes: 0,
    tasks: [] as Promise<unknown>[],
  };
  const controller = new AbortController();
  const providerDeps: ProviderDeps = {
    fetch: () => Promise.reject(new Error("no network in tests")),
    sleep: () => Promise.resolve(),
    env: () => undefined,
    callbackUrl: (jobId) => `https://fn.example/callback?jobId=${jobId}`,
    warn: (m) => calls.warnings.push(m),
    log: (m) => calls.logs.push(m),
    alert: (m) => calls.alerts.push(m),
  };
  const deps: StartCoreDeps = {
    readJob: () => {
      calls.reads++;
      return Promise.resolve({ job: { ...makeJob(row.status), ...opts.job }, provider: opts.provider ?? "fake-async" });
    },
    timeoutSignal: (ms) => {
      calls.timeouts.push(ms);
      return controller.signal;
    },
    registry: opts.registry ?? {},
    providerDeps,
    signSource: () => {
      calls.signs++;
      return Promise.resolve("https://signed.example/source.jpg");
    },
    readSource: () => {
      calls.sourceReads++;
      return Promise.resolve({ bytes: new Uint8Array([0xff, 0xd8]), contentType: "image/jpeg" });
    },
    isProcessing: () => {
      calls.rechecks++;
      return Promise.resolve(row.status === "processing");
    },
    claim: () => {
      calls.claims++;
      if (row.status !== "queued") return Promise.resolve(null);
      row.status = "processing";
      row.marker = true;
      return Promise.resolve({ ...makeJob("processing"), ...opts.job });
    },
    recordPrediction: (cmd) => {
      calls.recorded.push(cmd);
      return Promise.resolve(row.status === "processing");
    },
    markFailed: (cmd) => {
      calls.failed.push(cmd);
      const from = cmd.fromStatus ? [cmd.fromStatus] : ["queued", "processing"];
      if (!from.includes(row.status)) return Promise.resolve(false);
      row.status = "failed";
      row.sourceDeleted = true;
      return Promise.resolve(true);
    },
    complete: (_job, input) => {
      calls.completed.push(input);
      if (row.status !== "processing") return Promise.resolve({ outcome: "row_already_terminal", resultPath: "k" });
      row.status = "succeeded";
      return Promise.resolve({ outcome: "succeeded", resultPath: "user-1/job-1/result.a.png" });
    },
    waitUntil: (task) => calls.tasks.push(task),
    captureException: (err, { operation }) => calls.exceptions.push({ err, operation }),
    captureMessage: (m) => calls.messages.push(m),
    flush: () => {
      calls.flushes++;
      return Promise.resolve();
    },
  };
  return { deps, row, calls, controller, providerDeps };
}

/** A fetch stub for the real Replicate providers. `bodies` holds each JSON request body, parsed. */
function replicateFetch(...responses: (() => Response)[]) {
  const urls: string[] = [];
  const inits: (RequestInit | undefined)[] = [];
  const bodies: unknown[] = [];
  let i = 0;
  const fetchImpl = ((url: string | URL | Request, init?: RequestInit) => {
    urls.push(String(url));
    inits.push(init);
    if (typeof init?.body === "string") bodies.push(JSON.parse(init.body));
    return Promise.resolve(responses[Math.min(i++, responses.length - 1)]());
  }) as typeof fetch;
  return { fetchImpl, urls, inits, bodies };
}

/** `token: null` = no REPLICATE_API_TOKEN configured. Registers both Replicate providers. */
function withReplicate(h: ReturnType<typeof harness>, fetchImpl: typeof fetch, token: string | null = "r8-token") {
  h.deps.registry = {
    replicate: replicateProvider as CloudProvider,
    "replicate-maxim": maximProvider as CloudProvider,
  };
  h.deps.providerDeps.fetch = fetchImpl;
  h.deps.providerDeps.env = (name) => (name === "REPLICATE_API_TOKEN" ? (token ?? undefined) : undefined);
}

/**
 * Everything this run handed Sentry: each captured exception's message and each
 * captured message. Diagnostic detail goes here, never to the row (change
 * `cloud-error-message-leak`).
 */
function sentryText(h: ReturnType<typeof harness>): string {
  return [
    ...h.calls.exceptions.map((e) => (e.err instanceof Error ? e.err.message : String(e.err))),
    ...h.calls.messages,
  ].join("\n");
}

/** A failure write carries the code and the guard, and no text: the row's sentence is chosen by the code. */
function assertCodeOnly(cmd: MarkJobFailedCommand) {
  assertEquals(Object.keys(cmd).sort(), ["errorCode", "fromStatus", "jobId"], JSON.stringify(cmd));
}

// --- async --------------------------------------------------------------

Deno.test("async success records the id and returns 200 (real Replicate provider)", async () => {
  const h = harness({ provider: "replicate" });
  const f = replicateFetch(() => new Response(JSON.stringify({ id: "pred-9" }), { status: 201 }));
  withReplicate(h, f.fetchImpl);
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 200);
  assertEquals(res.body, { jobId: JOB_ID, predictionId: "pred-9", status: "processing" });
  assertEquals(h.calls.recorded, [{ jobId: JOB_ID, replicatePredictionId: "pred-9", modelVersion: BREAD_VERSION }]);
  assertEquals(h.calls.failed, []);
  assert(h.row.marker);
});

Deno.test("async 429 is classified provider_rate_limited, after the claim, and still counts", async () => {
  const h = harness({ provider: "replicate" });
  const f = replicateFetch(() => new Response("slow down", { status: 429 }));
  withReplicate(h, f.fetchImpl);
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 500);
  assertEquals((res.body.error as { code: string }).code, "provider_rate_limited");
  assertEquals(h.calls.claims, 1);
  assert(h.row.marker, "the claim set the marker, so the failed job counts");
  assertEquals(h.calls.failed.length, 1);
  assertEquals(h.calls.failed[0].errorCode, "provider_rate_limited");
  assertEquals(h.calls.failed[0].fromStatus, "processing");
  assertEquals(h.row.status, "failed");
});

Deno.test(
  "a Replicate error echoing the signed source URL reaches Sentry redacted, and the row not at all",
  async () => {
    const h = harness({ provider: "replicate" });
    const f = replicateFetch(
      () =>
        new Response("bad input https://signed.example/source.jpg?token=SECRET-SIGNED-TOKEN-123 r8_abcdefghijk", {
          status: 422,
        }),
    );
    withReplicate(h, f.fetchImpl);
    await runStart(JOB_ID, h.deps);
    assertCodeOnly(h.calls.failed[0]);
    const msg = sentryText(h);
    assert(msg.includes("Replicate predictions.create failed (422)"), msg);
    assert(!msg.includes("SECRET-SIGNED-TOKEN") && !msg.includes("r8_abcdefghijk"), msg);
    assert(msg.includes("[redacted]"), msg);
  },
);

Deno.test("a JSON Replicate error has its sensitive keys redacted before it reaches Sentry", async () => {
  const h = harness({ provider: "replicate" });
  const body = JSON.stringify({
    detail: "invalid input",
    authorization: "opaque-credential",
    meta: { api_token: "opaque-2", api_key: "opaque-3" },
  });
  withReplicate(h, replicateFetch(() => new Response(body, { status: 422 })).fetchImpl);
  await runStart(JOB_ID, h.deps);
  assertCodeOnly(h.calls.failed[0]);
  const msg = sentryText(h);
  assert(msg.includes("invalid input"), msg);
  assert(!msg.includes("opaque"), msg);
  assert(msg.includes("[redacted]"), msg);
});

// 2b — the two leaks observed in production, reproduced through the real provider.
Deno.test(
  "a fetch timeout goes to Sentry; the row gets start_failed and no text (real Replicate provider)",
  async () => {
    const h = harness({ provider: "replicate" });
    const fetchImpl = (() => Promise.reject(new DOMException("Signal timed out.", "TimeoutError"))) as typeof fetch;
    withReplicate(h, fetchImpl);
    const res = await runStart(JOB_ID, h.deps);
    assertEquals(res.status, 500);
    assertEquals(h.calls.failed.length, 1);
    assertCodeOnly(h.calls.failed[0]);
    assertEquals(h.calls.failed[0].errorCode, "start_failed");
    assertEquals(h.calls.failed[0].fromStatus, "processing");
    assert(
      h.calls.exceptions.some(
        (e) => e.operation === "start.provider" && (e.err as Error).message === "Signal timed out.",
      ),
      sentryText(h),
    );
  },
);

Deno.test(
  "a 502 HTML page goes to Sentry; the row gets start_failed and no text (real Replicate provider)",
  async () => {
    const h = harness({ provider: "replicate" });
    const page = "<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>";
    withReplicate(h, replicateFetch(() => new Response(page, { status: 502 })).fetchImpl);
    const res = await runStart(JOB_ID, h.deps);
    assertEquals(res.status, 500);
    assertEquals(h.calls.failed.length, 1);
    assertCodeOnly(h.calls.failed[0]);
    assertEquals(h.calls.failed[0].errorCode, "start_failed");
    const detail = sentryText(h);
    assert(detail.includes("(502)") && detail.includes("Bad Gateway"), detail);
  },
);

Deno.test("a missing Replicate token fails in prepare, before the claim, and releases the slot", async () => {
  const h = harness({ provider: "replicate" });
  withReplicate(h, replicateFetch().fetchImpl, null);
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 500);
  assertEquals(h.calls.claims, 0);
  assertEquals(h.calls.signs, 0);
  assertEquals(h.row.marker, false);
  assertEquals(h.calls.failed[0].fromStatus, "queued");
  assertEquals(h.calls.failed[0].errorCode, "start_failed");
});

Deno.test("a non-HTTPS callback fails in prepare unless the local opt-in is set", async () => {
  const h = harness({ provider: "replicate" });
  withReplicate(h, replicateFetch().fetchImpl);
  h.deps.providerDeps.callbackUrl = () => "http://host.docker.internal:54321/callback";
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 500);
  assertEquals(h.calls.claims, 0);
  assertEquals(h.calls.failed[0].fromStatus, "queued");
});

// --- MAXIM on Replicate (change `maxim-cloud-path`) ------------------------

const SIGNED_SOURCE = "https://signed.example/source.jpg";
const CALLBACK = `https://fn.example/callback?jobId=${JOB_ID}`;

Deno.test("the registry resolves replicate-maxim to the async MAXIM provider, and replicate stays Bread", () => {
  const maxim = resolveProvider(PROVIDERS, "replicate-maxim");
  assertStrictEquals(maxim, maximProvider as CloudProvider);
  assertEquals(maxim?.mode, "async");
  assertStrictEquals(resolveProvider(PROVIDERS, "replicate"), replicateProvider as CloudProvider);
});

Deno.test("a MAXIM start sends exactly the rated body, no gamma or strength, and records MAXIM's version", async () => {
  // The row carries Bread-style params; MAXIM must not send them (the browser applies the gamma).
  const h = harness({ provider: "replicate-maxim", job: { path_id: "maxim", gamma: 1.35, strength: 0.1 } });
  const f = replicateFetch(() => new Response(JSON.stringify({ id: "pred-m1" }), { status: 201 }));
  withReplicate(h, f.fetchImpl);
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 200);
  assertEquals(f.urls, [REPLICATE_PREDICTIONS_URL]);
  assertEquals(f.bodies, [
    {
      version: MAXIM_VERSION,
      input: { model: "Image Denoising", image: SIGNED_SOURCE },
      webhook: CALLBACK,
      webhook_events_filter: ["completed"],
    },
  ]);
  assertEquals(h.calls.recorded, [{ jobId: JOB_ID, replicatePredictionId: "pred-m1", modelVersion: MAXIM_VERSION }]);
  assertEquals(h.calls.failed, []);
  assert(h.row.marker);
});

Deno.test("Bread's create body is unchanged by the factory: per-job params, then the locked defaults", async () => {
  const withParams = harness({ provider: "replicate", job: { gamma: 1.35, strength: 0.1 } });
  const f1 = replicateFetch(() => new Response(JSON.stringify({ id: "pred-b1" }), { status: 201 }));
  withReplicate(withParams, f1.fetchImpl);
  assertEquals((await runStart(JOB_ID, withParams.deps)).status, 200);

  const defaults = harness({ provider: "replicate" });
  const f2 = replicateFetch(() => new Response(JSON.stringify({ id: "pred-b2" }), { status: 201 }));
  withReplicate(defaults, f2.fetchImpl);
  assertEquals((await runStart(JOB_ID, defaults.deps)).status, 200);

  const bread = (gamma: number, strength: number) => ({
    version: BREAD_VERSION,
    input: { image: SIGNED_SOURCE, gamma, strength },
    webhook: CALLBACK,
    webhook_events_filter: ["completed"],
  });
  assertEquals(f1.bodies, [bread(1.35, 0.1)]);
  assertEquals(f2.bodies, [bread(BREAD_GAMMA, BREAD_STRENGTH)]);
  assertEquals(withParams.calls.recorded[0].modelVersion, BREAD_VERSION);
});

Deno.test("a MAXIM cancel posts to the prediction's cancel URL with the token; no token cancels nothing", async () => {
  const h = harness();
  const f = replicateFetch(() => new Response("{}", { status: 200 }));
  h.providerDeps.fetch = f.fetchImpl;
  h.providerDeps.env = (name) => (name === "REPLICATE_API_TOKEN" ? "r8-token" : undefined);
  const cancel = maximProvider.cancel;
  assert(cancel, "MAXIM is async, so it can be canceled");
  assertEquals(await cancel("pred-m1", h.providerDeps), "canceled");
  assertEquals(f.urls, [`${REPLICATE_PREDICTIONS_URL}/pred-m1/cancel`]);
  assertEquals(f.inits[0]?.method, "POST");
  assertEquals(new Headers(f.inits[0]?.headers).get("Authorization"), "Bearer r8-token");

  h.providerDeps.env = () => undefined;
  assertEquals(await cancel("pred-m1", h.providerDeps), "no_token");
  assertEquals(f.urls.length, 1, "no request without a token");
});

Deno.test("a missing Replicate token fails MAXIM in prepare, before the claim, and releases the slot", async () => {
  const h = harness({ provider: "replicate-maxim", job: { path_id: "maxim" } });
  const f = replicateFetch();
  withReplicate(h, f.fetchImpl, null);
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 500);
  assertEquals(h.calls.claims, 0);
  assertEquals(h.calls.signs, 0);
  assertEquals(h.row.marker, false);
  assertEquals(f.urls, []);
  assertEquals(h.calls.failed[0].fromStatus, "queued");
  assertEquals(h.calls.failed[0].errorCode, "start_failed");
});

Deno.test("async: recording returns false → cancel receives the returned id (review F2)", async () => {
  const { provider, seen } = fakeProvider("fake-async", "async");
  const h = harness({ registry: { "fake-async": provider } });
  h.deps.recordPrediction = (cmd) => {
    h.calls.recorded.push(cmd);
    return Promise.resolve(false);
  };
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 500);
  assertEquals(seen.canceled, ["pred-1"]);
  assertEquals(h.calls.failed[0].fromStatus, "processing");
});

Deno.test("async: recording throws → cancel receives the returned id (review F2)", async () => {
  const { provider, seen } = fakeProvider("fake-async", "async");
  const h = harness({ registry: { "fake-async": provider } });
  h.deps.recordPrediction = () => Promise.reject(new Error("db down"));
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 500);
  assertEquals(seen.canceled, ["pred-1"]);
});

// --- sync ---------------------------------------------------------------

Deno.test("sync success completes in the task and returns 202 before the task ends", async () => {
  const { provider, seen } = fakeProvider("fake-sync", "sync");
  const h = harness({ provider: "fake-sync", registry: { "fake-sync": provider } });
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 202);
  assertEquals(h.calls.tasks.length, 1);
  assertEquals(h.calls.completed.length, 0, "completion must not run before the response");
  await h.calls.tasks[0];
  assertEquals(seen.started.length, 1);
  assertEquals(seen.started[0].deps.sourceUrl, "https://signed.example/source.jpg");
  assertEquals(h.calls.completed.length, 1);
  assertEquals(h.calls.completed[0].contentType, "image/png");
  assertEquals(h.calls.completed[0].modelVersion, "fake-sync-v1");
  assertEquals(h.row.status, "succeeded");
});

Deno.test(
  "sync: the response is 202 while signing still retries, and the claim happens inside the task (review F1)",
  async () => {
    const { provider } = fakeProvider("fake-sync", "sync");
    const h = harness({ provider: "fake-sync", registry: { "fake-sync": provider } });
    let finishSigning!: (url: string) => void;
    h.deps.signSource = () => {
      h.calls.signs++;
      return new Promise((resolve) => (finishSigning = resolve));
    };
    const res = await runStart(JOB_ID, h.deps);
    assertEquals(res.status, 202);
    assertEquals(h.calls.claims, 0, "nothing is claimed before the response");
    finishSigning("https://signed.example/late.jpg");
    await h.calls.tasks[0];
    assertEquals(h.calls.claims, 1);
    assertEquals(h.row.status, "succeeded");
  },
);

Deno.test("a sync provider error marks the job failed and still counts, because it was claimed", async () => {
  const { provider } = fakeProvider("fake-sync", "sync", { startError: new Error("model exploded") });
  const h = harness({ provider: "fake-sync", registry: { "fake-sync": provider } });
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 202);
  await h.calls.tasks[0];
  assert(h.row.marker);
  assertEquals(h.row.status, "failed");
  assertEquals(h.calls.failed, [{ jobId: JOB_ID, errorCode: "start_failed", fromStatus: "processing" }]);
  assert(
    h.calls.exceptions.some((e) => e.operation === "start.provider" && (e.err as Error).message === "model exploded"),
  );
  assert(h.calls.flushes >= 1, "the task flushes Sentry before it ends");
});

Deno.test("the sync task never repeats the lookup", async () => {
  const { provider } = fakeProvider("fake-sync", "sync");
  const h = harness({ provider: "fake-sync", registry: { "fake-sync": provider } });
  await runStart(JOB_ID, h.deps);
  await h.calls.tasks[0];
  assertEquals(h.calls.reads, 1);
});

// --- mode, races, lookup -------------------------------------------------

Deno.test("the mode comes from the bounded read; async still answers 200 after awaiting (review F8)", async () => {
  const asyncFake = fakeProvider("fake-async", "async");
  const syncFake = fakeProvider("fake-sync", "sync");
  const registry = { "fake-async": asyncFake.provider, "fake-sync": syncFake.provider };

  const a = harness({ provider: "fake-async", registry });
  const ra = await runStart(JOB_ID, a.deps);
  assertEquals(ra.status, 200);
  assertEquals(asyncFake.seen.started.length, 1, "async awaited the call before answering");
  assertEquals(a.calls.tasks.length, 0);

  const s = harness({ provider: "fake-sync", registry });
  const rs = await runStart(JOB_ID, s.deps);
  assertEquals(rs.status, 202);
  assertEquals(s.calls.tasks.length, 1);
});

Deno.test("a lost claim race is skipped: no call, no failure write", async () => {
  const { provider, seen } = fakeProvider("fake-async", "async");
  const h = harness({ registry: { "fake-async": provider } });
  h.deps.claim = () => Promise.resolve(null);
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res, { status: 200, body: { skipped: "already_claimed_or_terminal" } });
  assertEquals(seen.started.length, 0);
  assertEquals(h.calls.failed, []);
});

Deno.test(
  "a duplicate that fails preparation leaves its peer's processing row and source untouched (review F12)",
  async () => {
    const { provider } = fakeProvider("fake-async", "async");
    const h = harness({ registry: { "fake-async": provider } });
    h.deps.signSource = () => {
      // The peer invocation claims the job while this one is still signing.
      h.row.status = "processing";
      h.row.marker = true;
      return Promise.reject(new Error("Object not found"));
    };
    const res = await runStart(JOB_ID, h.deps);
    assertEquals(res.status, 500);
    assertEquals(h.calls.failed[0].fromStatus, "queued");
    assertEquals(h.row.status, "processing");
    assertEquals(h.row.sourceDeleted, false);
  },
);

Deno.test(
  "the bounded read times out at 1500 ms → no claim, one queued-only failure write, 503 (re-review 2, F16)",
  async () => {
    const { provider } = fakeProvider("fake-sync", "sync");
    const h = harness({ provider: "fake-sync", registry: { "fake-sync": provider } });
    h.deps.readJob = () => {
      h.calls.reads++;
      h.controller.abort(); // the deadline fires while the read is in flight
      return new Promise(() => {}); // a reader that ignores the signal
    };
    const res = await runStart(JOB_ID, h.deps);
    assertEquals(LOOKUP_TIMEOUT_MS, 1500);
    assertEquals(h.calls.timeouts, [1500]);
    assertEquals(res.status, 503);
    assertEquals((res.body.error as { code: string }).code, "lookup_unavailable");
    assertEquals(h.calls.claims, 0);
    // The write runs after the answer, kept alive by waitUntil (impl review phase 3, F2).
    assertEquals(h.calls.tasks.length, 1);
    await h.calls.tasks[0];
    assertEquals(h.calls.failed.length, 1);
    assertEquals(h.calls.failed[0].fromStatus, "queued");
    assert(h.calls.flushes >= 1);
  },
);

Deno.test("early-failure answers never wait on the failure write (impl review phase 3, F2)", async () => {
  for (const setup of ["lookup", "unknown-provider"] as const) {
    const h = harness({ provider: setup === "unknown-provider" ? "openai" : "fake-async", registry: {} });
    if (setup === "lookup") h.deps.readJob = () => Promise.reject(new Error("connection refused"));
    h.deps.markFailed = (cmd) => {
      h.calls.failed.push(cmd);
      return new Promise(() => {}); // a database that never answers
    };
    const res = await runStart(JOB_ID, h.deps);
    assertEquals(res.status, setup === "lookup" ? 503 : 500, setup);
    assertEquals(h.calls.tasks.length, 1, setup);
  }
});

Deno.test("a read error is handled like a timeout", async () => {
  const h = harness();
  h.deps.readJob = () => Promise.reject(new Error("connection refused"));
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 503);
  await h.calls.tasks[0];
  assertEquals(h.calls.failed[0].fromStatus, "queued");
});

Deno.test("an unknown provider fails with a Sentry message naming it", async () => {
  const h = harness({ provider: "openai", registry: {} });
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 500);
  await h.calls.tasks[0];
  const failure = h.calls.failed[0];
  assertEquals(failure.fromStatus, "queued");
  assertEquals(failure.errorCode, "start_failed");
  assertCodeOnly(failure);
  assert(
    h.calls.messages.some((m) => m.includes("'openai'")),
    sentryText(h),
  );
  assertEquals(h.calls.claims, 0);
});

Deno.test(
  "a provider id naming a built-in object member is unknown, not resolved (impl review phase 3, F3)",
  async () => {
    for (const id of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const { provider } = fakeProvider("fake-async", "async");
      const h = harness({ provider: id, registry: { "fake-async": provider } });
      const res = await runStart(JOB_ID, h.deps);
      assertEquals(res.status, 500, id);
      assertEquals(h.calls.claims, 0, `${id} must not be claimed`);
      await h.calls.tasks[0];
      assertCodeOnly(h.calls.failed[0]);
      assert(
        h.calls.messages.some((m) => m.includes(`'${id}'`)),
        id,
      );
    }
  },
);

Deno.test("a failure write that throws is still flushed to Sentry (impl review phase 3, F1)", async () => {
  const { provider } = fakeProvider("fake-sync", "sync", { startError: new Error("model exploded") });
  const h = harness({ provider: "fake-sync", registry: { "fake-sync": provider } });
  const order: string[] = [];
  h.deps.markFailed = () => Promise.reject(new Error("db blip"));
  h.deps.captureException = (_err, { operation }) => order.push(`capture:${operation}`);
  h.deps.flush = () => {
    order.push("flush");
    return Promise.resolve();
  };
  await runStart(JOB_ID, h.deps);
  await h.calls.tasks[0];
  const writeCapture = order.indexOf("capture:job.mark_failed");
  assert(writeCapture >= 0, order.join(", "));
  assert(order.indexOf("flush", writeCapture) > writeCapture, `no flush after the failed write: ${order.join(", ")}`);
});

Deno.test("a not-queued job is skipped", async () => {
  const { provider, seen } = fakeProvider("fake-async", "async");
  const h = harness({ registry: { "fake-async": provider }, status: "processing" });
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res, { status: 200, body: { skipped: "already_claimed_or_terminal" } });
  assertEquals(seen.prepared, 0);
  assertEquals(h.calls.claims, 0);
});

Deno.test("a missing job answers 404", async () => {
  const h = harness();
  h.deps.readJob = () => Promise.resolve(null);
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 404);
  assertEquals(h.calls.failed, []);
});

// --- openai (Sunburst) ---------------------------------------------------------

/** OpenAI's own error text: it must reach the Edge log and never the job row. */
const OPENAI_TEXT = "Your request was rejected by OPENAI-INTERNAL-DETAIL-42";

interface SentRequest {
  url: string;
  auth: string | null;
  redirect: RequestRedirect;
  form: FormData;
}

/** `answer` is one OpenAI reply, or a thrown transport error. */
function withOpenAi(
  h: ReturnType<typeof harness>,
  answer: (() => Response) | Error,
  opts: { key?: string | null; baseUrl?: string; source?: Uint8Array } = {},
) {
  const sent: SentRequest[] = [];
  h.deps.registry = { openai: openaiProvider as CloudProvider };
  h.deps.providerDeps.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const req = new Request(url, init);
    sent.push({
      url: String(url),
      auth: req.headers.get("Authorization"),
      redirect: req.redirect,
      form: await req.formData(),
    });
    if (answer instanceof Error) throw answer;
    return answer();
  }) as typeof fetch;
  const key = opts.key === undefined ? "sk-test-not-real" : opts.key;
  h.deps.providerDeps.env = (name) =>
    name === "OPENAI_API_KEY" ? (key ?? undefined) : name === "E2E_OPENAI_BASE_URL" ? opts.baseUrl : undefined;
  const source = opts.source ?? jpegHeader(4032, 3024, { app1: true });
  h.deps.readSource = () => {
    h.calls.sourceReads++;
    return Promise.resolve({ bytes: source, contentType: "image/jpeg" });
  };
  return sent;
}

const openAiError =
  (status: number, code: string | null, type: string | null = null) =>
  () =>
    new Response(JSON.stringify({ error: { code, type, message: OPENAI_TEXT } }), { status });

const openAiSuccess = (width: number, height: number) => () =>
  new Response(
    JSON.stringify({
      data: [{ b64_json: pngB64(width, height) }],
      usage: {
        input_tokens: 1588,
        output_tokens: 2223,
        input_tokens_details: { image_tokens: 1452, text_tokens: 136 },
        output_tokens_details: { image_tokens: 2223 },
      },
    }),
    { status: 200 },
  );

/** Run one Sunburst job to the end of its background task. */
async function runSunburst(h: ReturnType<typeof harness>) {
  const res = await runStart(JOB_ID, h.deps);
  assertEquals(res.status, 202);
  await h.calls.tasks[0];
  return res;
}

/** The usage line the provider logged for its one call. */
function usageLine(h: ReturnType<typeof harness>) {
  const lines = h.calls.logs.map((l) => JSON.parse(l) as Record<string, unknown>);
  assertEquals(lines.length, 1, h.calls.logs.join("\n"));
  assertEquals(lines[0].event, "enhance.sunburst_call");
  assertEquals(lines[0].jobId, JOB_ID);
  return lines[0];
}

/** A counted failure: claimed, written from `processing`, no text in the row and no OpenAI text in Sentry. */
function assertCountedFailure(h: ReturnType<typeof harness>, code: string) {
  assert(h.row.marker, "the claim set the marker, so the job counts");
  assertEquals(h.calls.failed.length, 1);
  assertEquals(h.calls.failed[0].errorCode, code);
  assertEquals(h.calls.failed[0].fromStatus, "processing");
  assertEquals(h.row.status, "failed");
  assertCodeOnly(h.calls.failed[0]);
  for (const e of h.calls.exceptions) {
    assert(!String((e.err as Error).message).includes("OPENAI-INTERNAL"), "Sentry gets the app text only");
  }
  assertEquals(h.calls.completed, []);
}

Deno.test("sunburst success: one call with the recipe, PNG to complete with modelVersion, usage logged", async () => {
  const h = harness({ provider: "openai" });
  const sent = withOpenAi(h, openAiSuccess(2192, 1648));
  await runSunburst(h);
  assertEquals(sent.length, 1, "exactly one call, no retry");
  assertEquals(sent[0].url, "https://api.openai.com/v1/images/edits");
  assertEquals(sent[0].auth, "Bearer sk-test-not-real");
  assertEquals(sent[0].redirect, "error", "a redirect must never re-send the photo elsewhere");
  assertEquals(h.calls.rechecks, 1, "the row is re-read once, before the call");
  assertEquals(sent[0].form.get("size"), "2192x1648");
  assertEquals(sent[0].form.get("model"), "gpt-image-2.6-sunburst");
  assertEquals(h.calls.sourceReads, 1);
  assertEquals(h.calls.completed.length, 1);
  assertEquals(h.calls.completed[0].contentType, "image/png");
  assertEquals(h.calls.completed[0].modelVersion, "gpt-image-2.6-sunburst");
  assertEquals([...h.calls.completed[0].bytes.slice(1, 4)], [0x50, 0x4e, 0x47]);
  assertEquals(h.row.status, "succeeded");
  assertEquals(h.calls.failed, []);
  const line = usageLine(h);
  assertEquals(line.outcome, "succeeded");
  assertEquals(line.httpStatus, 200);
  assertEquals(line.size, "2192x1648");
  assertEquals(line.estUsd, (2223 * 30 + 1452 * 8 + 136 * 10) / 1e6);
});

Deno.test("sunburst: a missing key fails in prepare, before the claim, and releases the slot", async () => {
  const h = harness({ provider: "openai" });
  const sent = withOpenAi(h, openAiSuccess(2192, 1648), { key: null });
  await runSunburst(h);
  assertEquals(h.calls.claims, 0);
  assertEquals(h.row.marker, false);
  assertEquals(h.calls.failed[0].fromStatus, "queued");
  assertEquals(h.calls.failed[0].errorCode, "start_failed");
  assertEquals(sent.length, 0);
});

Deno.test("sunburst: a non-allowed E2E_OPENAI_BASE_URL fails in prepare, and the key goes nowhere", async () => {
  for (const baseUrl of ["https://evil.example", "http://attacker.example:8787"]) {
    const h = harness({ provider: "openai" });
    const sent = withOpenAi(h, openAiSuccess(2192, 1648), { baseUrl });
    await runSunburst(h);
    assertEquals(h.calls.claims, 0, baseUrl);
    assertEquals(h.calls.failed[0].fromStatus, "queued", baseUrl);
    assertCodeOnly(h.calls.failed[0]);
    assert(sentryText(h).includes("E2E_OPENAI_BASE_URL"), baseUrl);
    assertEquals(sent.length, 0, baseUrl);
  }
});

Deno.test("sunburst: an allowed stub base URL is used", async () => {
  const h = harness({ provider: "openai" });
  const sent = withOpenAi(h, openAiSuccess(2192, 1648), { baseUrl: "http://host.docker.internal:8787" });
  await runSunburst(h);
  assertEquals(sent[0].url, "http://host.docker.internal:8787/v1/images/edits");
  assertEquals(h.row.status, "succeeded");
});

Deno.test("sunburst: 400 moderation_blocked → moderation_blocked, counted", async () => {
  const h = harness({ provider: "openai" });
  withOpenAi(h, openAiError(400, "moderation_blocked", "image_generation_user_error"));
  await runSunburst(h);
  assertCountedFailure(h, "moderation_blocked");
  assert(
    h.calls.warnings.some((w) => w.includes("OPENAI-INTERNAL")),
    "OpenAI's text reaches the Edge log",
  );
  assertEquals(h.calls.alerts, []);
  assertEquals(usageLine(h).outcome, "moderation_blocked");
});

Deno.test("sunburst: an aborted call → provider_timeout, counted", async () => {
  for (const name of ["TimeoutError", "AbortError"]) {
    const h = harness({ provider: "openai" });
    withOpenAi(h, new DOMException("The signal has been aborted", name));
    await runSunburst(h);
    assertCountedFailure(h, "provider_timeout");
    const line = usageLine(h);
    assertEquals(line.outcome, "provider_timeout");
    assertEquals(line.httpStatus, null);
  }
});

Deno.test("sunburst: 429 without a billing code → provider_rate_limited", async () => {
  for (const code of ["rate_limit_exceeded", "slow_down", null]) {
    const h = harness({ provider: "openai" });
    withOpenAi(h, openAiError(429, code));
    await runSunburst(h);
    assertCountedFailure(h, "provider_rate_limited");
    assertEquals(h.calls.alerts, [], String(code));
  }
});

Deno.test("sunburst: every billing code and type insufficient_quota → provider_billing_limit, one alert", async () => {
  const cases: [number, string | null, string | null][] = [
    ...PLAN_BILLING_LIMIT_CODES.map((code): [number, string | null, string | null] => [429, code, null]),
    [400, "credit_balance_exhausted", null],
    [429, null, "insufficient_quota"],
  ];
  for (const [status, code, type] of cases) {
    const h = harness({ provider: "openai" });
    withOpenAi(h, openAiError(status, code, type));
    await runSunburst(h);
    assertCountedFailure(h, "provider_billing_limit");
    assertEquals(h.calls.alerts, [BILLING_LIMIT_ALERT], `${status} ${code} ${type}`);
  }
});

Deno.test("sunburst: 500 → start_failed; a transport error → start_failed", async () => {
  const h = harness({ provider: "openai" });
  withOpenAi(h, openAiError(500, "server_error"));
  await runSunburst(h);
  assertCountedFailure(h, "start_failed");
  assertEquals(usageLine(h).httpStatus, 500);
  assert(sentryText(h).includes("HTTP 500, code server_error"), sentryText(h));

  const t = harness({ provider: "openai" });
  withOpenAi(t, new TypeError("error sending request: OPENAI-INTERNAL connection reset"));
  await runSunburst(t);
  assertCountedFailure(t, "start_failed");
});

Deno.test("sunburst: an oversized b64_json is refused before decoding", async () => {
  const h = harness({ provider: "openai" });
  withOpenAi(h, () => new Response(JSON.stringify({ data: [{ b64_json: "!".repeat(MAX_B64_JSON_CHARS + 1) }] })));
  await runSunburst(h);
  assertCountedFailure(h, "start_failed");
  assert(sentryText(h).includes("too large"), sentryText(h));
});

Deno.test("sunburst: a wrong output size → start_failed, and the usage OpenAI billed is still logged", async () => {
  const h = harness({ provider: "openai" });
  withOpenAi(h, openAiSuccess(2048, 1536));
  await runSunburst(h);
  assertCountedFailure(h, "start_failed");
  const line = usageLine(h);
  assertEquals(line.outcome, "start_failed");
  assertEquals(line.httpStatus, 200);
  assertEquals((line.usage as { output_tokens?: number }).output_tokens, 2223);
  assertEquals(line.estUsd, (2223 * 30 + 1452 * 8 + 136 * 10) / 1e6);
});

Deno.test("sunburst: an answer over the byte cap is refused while it is read, never held whole", async () => {
  const h = harness({ provider: "openai" });
  const CHUNK = 1_000_000;
  let produced = 0;
  withOpenAi(h, () => {
    // No Content-Length: only the streaming cap can stop the read early. The
    // stream ends a few chunks past the cap rather than running forever, so a
    // missing cap turns this test red (no "too large") instead of exhausting
    // memory: an unbounded version OOM-killed the host on 2026-12-05.
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (produced >= MAX_RESPONSE_BYTES + 3 * CHUNK) {
          c.close();
          return;
        }
        produced += CHUNK;
        c.enqueue(new Uint8Array(CHUNK).fill(0x20));
      },
    });
    return new Response(body, { status: 200 });
  });
  await runSunburst(h);
  assertCountedFailure(h, "start_failed");
  assert(sentryText(h).includes("too large"), sentryText(h));
  assert(produced <= MAX_RESPONSE_BYTES + 3 * CHUNK, `read ${produced} bytes`);
  assertEquals(usageLine(h).httpStatus, 200);
});

Deno.test("sunburst: a declared Content-Length over the cap is refused before reading", async () => {
  const h = harness({ provider: "openai" });
  withOpenAi(
    h,
    () => new Response("{}", { status: 200, headers: { "content-length": String(MAX_RESPONSE_BYTES + 1) } }),
  );
  await runSunburst(h);
  assertCountedFailure(h, "start_failed");
  assert(sentryText(h).includes("too large"), sentryText(h));
});

Deno.test("sunburst: an error answer with no body is classified by status alone", async () => {
  const h = harness({ provider: "openai" });
  withOpenAi(h, () => new Response(null, { status: 429 }));
  await runSunburst(h);
  assertCountedFailure(h, "provider_rate_limited");
});

Deno.test("sunburst: a cancel during the source download → nothing is sent and the row is left alone", async () => {
  const h = harness({ provider: "openai" });
  const sent = withOpenAi(h, openAiSuccess(2192, 1648));
  const source = jpegHeader(4032, 3024);
  h.deps.readSource = () => {
    h.calls.sourceReads++;
    // The owner cancels while the download is in flight.
    h.row.status = "failed";
    return Promise.resolve({ bytes: source, contentType: "image/jpeg" });
  };
  await runSunburst(h);
  assertEquals(sent.length, 0, "no billable call for a canceled job");
  assertEquals(h.calls.rechecks, 1);
  assertEquals(h.calls.failed, [], "the canceled row is not rewritten");
  assertEquals(h.calls.completed, []);
  assertEquals(h.calls.exceptions, [], "a cancel is not an error");
  assert(
    h.calls.warnings.some((w) => w.includes("not sent")),
    h.calls.warnings.join("\n"),
  );
  assertEquals(usageLine(h).outcome, "not_sent");
});

Deno.test("sunburst: a failed re-read before the call → nothing is sent, start_failed, counted", async () => {
  const h = harness({ provider: "openai" });
  const sent = withOpenAi(h, openAiSuccess(2192, 1648));
  h.deps.isProcessing = () => Promise.reject(new Error("db unreachable"));
  await runSunburst(h);
  assertEquals(sent.length, 0);
  assertCountedFailure(h, "start_failed");
  assert(sentryText(h).includes("nothing was sent"), sentryText(h));
});

Deno.test("sunburst: an aspect over 3:1 is refused after the claim, without a call", async () => {
  const h = harness({ provider: "openai" });
  const sent = withOpenAi(h, openAiSuccess(2192, 1648), { source: jpegHeader(4000, 1000) });
  await runSunburst(h);
  assertCountedFailure(h, "start_failed");
  assertEquals(sent.length, 0);
  assert(sentryText(h).includes("3:1"), sentryText(h));
});

Deno.test("sunburst: no failure path writes text to the row, or OpenAI's error text to Sentry", async () => {
  const answers: ((() => Response) | Error)[] = [
    openAiError(400, "moderation_blocked"),
    openAiError(429, "rate_limit_exceeded"),
    openAiError(429, "insufficient_quota"),
    openAiError(500, "server_error"),
    openAiError(401, "invalid_api_key"),
    () => new Response(`<html>${OPENAI_TEXT}</html>`, { status: 502 }),
    new DOMException("aborted", "TimeoutError"),
  ];
  for (const answer of answers) {
    const h = harness({ provider: "openai" });
    withOpenAi(h, answer);
    const res = await runSunburst(h);
    assertEquals(h.calls.failed.length, 1);
    assertCodeOnly(h.calls.failed[0]);
    assert(!sentryText(h).includes("OPENAI-INTERNAL"), sentryText(h));
    assert(!JSON.stringify(res.body).includes("OPENAI-INTERNAL"));
    assertEquals(h.calls.logs.length, 1, "the usage line is logged on failure too");
  }
});
