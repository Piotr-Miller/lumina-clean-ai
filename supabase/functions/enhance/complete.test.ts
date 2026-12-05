/**
 * complete.test.ts — the shared completion tail (change `cloud-ai-provider-seam`).
 *
 * What must hold: a completion only ever deletes its OWN object, and only when
 * its loss is certain. A losing or uncertain attempt must never remove the
 * winner's result, which is what the per-attempt key buys (review F3, F11, F17).
 *
 * The fake models one `jobs` row and the `photos` bucket in memory.
 */
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@^1.0.8";
import type { MarkJobSucceededCommand, PhotoJob } from "@/types";
import { type CompleteDeps, completeJobWithResult, resultObjectKey } from "./complete.ts";

const JOB = { id: "job-1", user_id: "user-1" };
const BYTES = new Uint8Array([1, 2, 3]);

interface World {
  row: { status: PhotoJob["status"]; result_path: string | null } | null;
  objects: Set<string>;
  deleted: string[];
  reports: { message: string; extra: Record<string, unknown> }[];
  succeededCalls: MarkJobSucceededCommand[];
}

function world(status: PhotoJob["status"] = "processing"): World {
  return {
    row: { status, result_path: null },
    objects: new Set(),
    deleted: [],
    reports: [],
    succeededCalls: [],
  };
}

/** The guarded `processing → succeeded` write, applied to the fake row. */
function guardedWrite(w: World, cmd: MarkJobSucceededCommand): boolean {
  if (!w.row || w.row.status !== "processing") return false;
  w.row = { status: "succeeded", result_path: cmd.resultPath };
  return true;
}

function deps(w: World, overrides: Partial<CompleteDeps> = {}, ids: string[] = ["a1"]): CompleteDeps {
  let i = 0;
  return {
    upload: (key) => {
      w.objects.add(key);
      return Promise.resolve();
    },
    markSucceeded: (cmd) => {
      w.succeededCalls.push(cmd);
      return Promise.resolve(guardedWrite(w, cmd));
    },
    readJob: () => Promise.resolve(w.row ? ({ ...JOB, ...w.row } as PhotoJob) : null),
    deleteResult: (key) => {
      w.deleted.push(key);
      w.objects.delete(key);
      return Promise.resolve();
    },
    report: (message, extra) => w.reports.push({ message, extra }),
    attemptId: () => ids[i++] ?? `a${i}`,
    ...overrides,
  };
}

Deno.test("upload then success stores the per-attempt key", async () => {
  const w = world();
  const res = await completeJobWithResult(deps(w), JOB, { bytes: BYTES, contentType: "image/png" });
  assertEquals(res, { outcome: "succeeded", resultPath: "user-1/job-1/result.a1.png" });
  assertEquals(w.row?.result_path, "user-1/job-1/result.a1.png");
  assert(w.objects.has("user-1/job-1/result.a1.png"));
  assertEquals(w.deleted, []);
  // No prediction id given → none is passed, so the stored id is never nulled.
  assertEquals("replicatePredictionId" in w.succeededCalls[0], false);
});

Deno.test("the prediction id is passed through when given", async () => {
  const w = world();
  await completeJobWithResult(deps(w), JOB, { bytes: BYTES, contentType: "image/jpeg", replicatePredictionId: "p1" });
  assertEquals(w.succeededCalls[0].replicatePredictionId, "p1");
});

Deno.test("modelVersion reaches markSucceeded when given, and is absent when not", async () => {
  const w = world();
  await completeJobWithResult(deps(w), JOB, {
    bytes: BYTES,
    contentType: "image/png",
    modelVersion: "gpt-image-2.6-sunburst",
  });
  assertEquals(w.succeededCalls[0].modelVersion, "gpt-image-2.6-sunburst");

  const v = world();
  await completeJobWithResult(deps(v), JOB, { bytes: BYTES, contentType: "image/png" });
  assertEquals("modelVersion" in v.succeededCalls[0], false, "omitted, so a stored version is never nulled");
});

Deno.test("the key is bucket-relative and never starts with photos/ (review F9)", async () => {
  const w = world();
  const res = await completeJobWithResult(deps(w), JOB, { bytes: BYTES, contentType: null });
  assert(!res.resultPath.startsWith("photos/"));
  assert(res.resultPath.startsWith(`${JOB.user_id}/${JOB.id}/`));
  assertEquals(resultObjectKey(JOB, "x", "jpg"), "user-1/job-1/result.x.jpg");
});

Deno.test("the extension falls back to the output URL when the Content-Type names none", async () => {
  const w = world();
  const res = await completeJobWithResult(deps(w), JOB, {
    bytes: BYTES,
    contentType: "application/octet-stream",
    sourceUrlForExt: "https://replicate.delivery/x/out.webp",
  });
  assertEquals(res.resultPath, "user-1/job-1/result.a1.webp");
});

Deno.test("a row already terminal deletes only its own key", async () => {
  const w = world("failed");
  w.objects.add("user-1/job-1/result.other.jpg");
  const res = await completeJobWithResult(deps(w), JOB, { bytes: BYTES, contentType: "image/jpeg" });
  assertEquals(res.outcome, "row_already_terminal");
  assertEquals(w.deleted, ["user-1/job-1/result.a1.jpg"]);
  assert(w.objects.has("user-1/job-1/result.other.jpg"));
});

Deno.test("two overlapping completions leave the winner's stored key readable (review F3)", async () => {
  const w = world();
  // Both upload before either writes: the worst interleaving for a shared key.
  let releaseFirst!: () => void;
  const firstUploaded = new Promise<void>((r) => (releaseFirst = r));
  const d = deps(w, {}, ["first", "second"]);
  const slowWrite: CompleteDeps = {
    ...d,
    markSucceeded: async (cmd) => {
      await firstUploaded;
      return guardedWrite(w, cmd);
    },
  };
  const a = completeJobWithResult(slowWrite, JOB, { bytes: BYTES, contentType: "image/jpeg" });
  const b = completeJobWithResult(slowWrite, JOB, { bytes: BYTES, contentType: "image/jpeg" });
  releaseFirst();
  const results = await Promise.all([a, b]);
  const winner = results.find((r) => r.outcome === "succeeded");
  const loser = results.find((r) => r.outcome === "row_already_terminal");
  assert(winner && loser);
  assertEquals(w.row?.result_path, winner.resultPath);
  assert(w.objects.has(winner.resultPath), "the stored key must still exist");
  assertEquals(w.deleted, [loser.resultPath]);
});

Deno.test("a thrown success write whose commit landed keeps the object (review F11)", async () => {
  const w = world();
  const d = deps(w, {
    markSucceeded: (cmd) => {
      guardedWrite(w, cmd); // committed…
      return Promise.reject(new Error("connection reset")); // …but the answer was lost
    },
  });
  const res = await completeJobWithResult(d, JOB, { bytes: BYTES, contentType: "image/jpeg" });
  assertEquals(res.outcome, "succeeded");
  assertEquals(w.deleted, []);
});

Deno.test("a thrown write followed by a terminal row with another key deletes its own object", async () => {
  const w = world();
  const d = deps(w, {
    markSucceeded: () => {
      w.row = { status: "succeeded", result_path: "user-1/job-1/result.peer.jpg" };
      return Promise.reject(new Error("timeout"));
    },
  });
  const res = await completeJobWithResult(d, JOB, { bytes: BYTES, contentType: "image/jpeg" });
  assertEquals(res.outcome, "row_already_terminal");
  assertEquals(w.deleted, ["user-1/job-1/result.a1.jpg"]);
});

Deno.test("a thrown write and a failed read-back keep the object and report the key", async () => {
  const w = world();
  const d = deps(w, {
    markSucceeded: () => Promise.reject(new Error("timeout")),
    readJob: () => Promise.reject(new Error("db down")),
  });
  const res = await completeJobWithResult(d, JOB, { bytes: BYTES, contentType: "image/jpeg" });
  assertEquals(res.outcome, "indeterminate");
  assertEquals(w.deleted, []);
  assertEquals(w.reports.length, 1);
  assertEquals(w.reports[0].extra.resultPath, "user-1/job-1/result.a1.jpg");
  assertEquals(w.reports[0].extra.jobId, "job-1");
});

Deno.test(
  "a thrown write with the row still processing is indeterminate; a late commit stays readable (re-review 2, F17)",
  async () => {
    const w = world();
    let lateCommit!: () => void;
    const d = deps(w, {
      markSucceeded: (cmd) => {
        lateCommit = () => guardedWrite(w, cmd);
        return Promise.reject(new Error("statement timeout"));
      },
    });
    const res = await completeJobWithResult(d, JOB, { bytes: BYTES, contentType: "image/jpeg" });
    assertEquals(res.outcome, "indeterminate");
    assertEquals(w.deleted, []);
    assertEquals(w.reports.length, 1);
    lateCommit();
    assertEquals(w.row?.result_path, res.resultPath);
    assert(w.objects.has(res.resultPath), "the late-committed key must still exist");
  },
);

Deno.test("a missing row after a thrown write is indeterminate and keeps the object", async () => {
  const w = world();
  const d = deps(w, {
    markSucceeded: () => {
      w.row = null;
      return Promise.reject(new Error("timeout"));
    },
  });
  const res = await completeJobWithResult(d, JOB, { bytes: BYTES, contentType: "image/jpeg" });
  assertEquals(res.outcome, "indeterminate");
  assertEquals(w.deleted, []);
});

Deno.test("an upload error propagates, with no write and no delete", async () => {
  const w = world();
  const d = deps(w, { upload: () => Promise.reject(new Error("bucket full")) });
  await assertRejects(
    () => completeJobWithResult(d, JOB, { bytes: BYTES, contentType: "image/jpeg" }),
    Error,
    "bucket full",
  );
  assertEquals(w.succeededCalls, []);
  assertEquals(w.deleted, []);
});
