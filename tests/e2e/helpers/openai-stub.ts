/**
 * OpenAI `/v1/images/edits` stub for the Sunburst E2E flow (change
 * `gpt-image-26-sunburst-delivery`, Phase 5).
 *
 * The locally served Edge Function's `openai` provider POSTs its multipart
 * request to `E2E_OPENAI_BASE_URL` + `/v1/images/edits` when that seam is set
 * to a loopback or `host.docker.internal` origin (`resolveOpenAiBaseUrl`). This
 * server stands in for OpenAI there: it parses the multipart body, RECORDS what
 * it received (the form fields and the image part's bytes, for the spec's
 * assertions), and answers like OpenAI does: `data[0].b64_json` holding a real,
 * decodable PNG of exactly the requested `size`, plus a `usage` object. The
 * provider checks the PNG's chunk structure and that its IHDR matches the
 * requested size, so a stub that answered with any other picture would fail the
 * job as `start_failed`.
 *
 * It binds `0.0.0.0:8787`, the same fixed port as `fixture-server.ts`: the seam
 * origin is read at `functions serve` STARTUP, so it cannot vary per spec. Only
 * one spec may hold the port at a time; `playwright.config.ts` serializes the
 * specs that use it through chained projects.
 *
 * Node-only. No network leaves the machine: the Edge Function reaches this
 * server through the container's `host.docker.internal` mapping.
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

export const OPENAI_STUB_PORT = 8787;
const EDITS_PATH = "/v1/images/edits";

/** What the stub received for one `/v1/images/edits` call. */
export interface RecordedEdit {
  /** Every non-file form field, by name (`model`, `prompt`, `size`, …). */
  fields: Record<string, string>;
  /** The `image` file part's bytes: what would have left for OpenAI. */
  imageBytes: Buffer;
  /** The `image` file part's declared MIME type. */
  imageType: string;
}

export interface OpenAiStub {
  /** Every edits call received so far, in arrival order. */
  edits: RecordedEdit[];
  /** Stop the server (idempotent). */
  close: () => Promise<void>;
}

/** A PNG chunk: length, type, data, CRC over type + data. */
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, crc]);
}

/**
 * A solid-colour 8-bit RGB PNG of `width`×`height`: signature, IHDR, one IDAT
 * (each row a filter byte 0 then the pixels), IEND. A browser decodes it.
 */
export function solidPng(width: number, height: number, rgb: [number, number, number] = [96, 72, 160]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Parse `"<w>x<h>"`, the provider's `size` field. */
function parseSize(size: string | undefined): { width: number; height: number } | null {
  const match = /^(\d+)x(\d+)$/.exec(size ?? "");
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
}

/** Options for {@link serveOpenAiStub}. */
export interface OpenAiStubOptions {
  /**
   * Answer every well-formed edits call with this HTTP status and OpenAI error
   * `code` instead of an image — the call is still recorded first, so a check can
   * prove the failure came from the provider, after the claim. Used by the
   * manual failure-copy check of change `cloud-error-message-leak`.
   */
  failWith?: { status: number; code: string };
}

/**
 * Start the stub on `0.0.0.0:8787`. Resolves once the socket is listening. A
 * request it cannot honour (wrong path, no image part, no parsable size) gets a
 * 400 in OpenAI's error shape and is NOT recorded, so the job fails loudly as
 * `start_failed` and the spec's recorded-call assertion names the gap.
 */
export async function serveOpenAiStub(options: OpenAiStubOptions = {}): Promise<OpenAiStub> {
  const edits: RecordedEdit[] = [];

  const server = createServer((req, res) => {
    const reply = (status: number, body: unknown) => {
      const text = JSON.stringify(body);
      res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
      res.end(text);
    };
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      void (async () => {
        if (req.method !== "POST" || req.url !== EDITS_PATH) {
          reply(404, { error: { code: "stub_unknown_route", message: `stub serves POST ${EDITS_PATH} only` } });
          return;
        }
        // Node's fetch Response parses multipart/form-data with the request's own boundary.
        const form = await new Response(Buffer.concat(chunks), {
          headers: { "Content-Type": req.headers["content-type"] ?? "" },
        }).formData();
        const fields: Record<string, string> = {};
        let image: File | null = null;
        for (const [name, value] of form.entries()) {
          if (typeof value === "string") fields[name] = value;
          else if (name === "image") image = value;
        }
        const size = parseSize(fields.size);
        if (!image || !size) {
          reply(400, { error: { code: "stub_bad_request", message: "stub needs an image part and a WxH size" } });
          return;
        }
        edits.push({ fields, imageBytes: Buffer.from(await image.arrayBuffer()), imageType: image.type });
        if (options.failWith) {
          reply(options.failWith.status, { error: { code: options.failWith.code, message: "stub forced failure" } });
          return;
        }
        reply(200, {
          created: Math.floor(Date.now() / 1000),
          data: [{ b64_json: solidPng(size.width, size.height).toString("base64") }],
          usage: {
            input_tokens: 1200,
            output_tokens: 6000,
            total_tokens: 7200,
            input_tokens_details: { image_tokens: 1000, text_tokens: 200 },
            output_tokens_details: { image_tokens: 6000, text_tokens: 0 },
          },
        });
      })().catch((err: unknown) => {
        reply(500, { error: { code: "stub_error", message: err instanceof Error ? err.message : String(err) } });
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(OPENAI_STUB_PORT, "0.0.0.0", () => {
      server.off("error", reject);
      resolve();
    });
  });

  let closed = false;
  return {
    edits,
    close: () =>
      closed
        ? Promise.resolve()
        : new Promise<void>((resolve, reject) => {
            closed = true;
            server.close((err) => {
              if (err) reject(err);
              else resolve();
            });
          }),
  };
}

/**
 * Read one variable of the Edge Function's serve env: the process env first,
 * else `supabase/functions/.env` (the file `functions serve --env-file` loads,
 * written by CI's serve-env step). Hard-fails loudly when neither has it — a
 * missing secret is a setup error, not a silent skip (same convention as
 * `resolveSigningSecret` in `replicate-stub.ts`).
 */
export function readServeEnv(name: string): string {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  try {
    const line = readFileSync("supabase/functions/.env", "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith(`${name}=`));
    if (line) return line.slice(name.length + 1).trim();
  } catch {
    /* fall through to the throw */
  }
  throw new Error(
    `readServeEnv: set ${name}, or add it to supabase/functions/.env (the enhance function's serve env — ` +
      "context/foundation/test-plan.md §6.3).",
  );
}
