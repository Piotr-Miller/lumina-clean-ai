/**
 * Read a response body into memory bounded by `maxBytes`, to bound PEAK memory,
 * not just the stored object. Shared by the Replicate output download
 * (`index.ts` `/callback`) and the OpenAI answer (`providers.ts`, impl review
 * phase 3, F2). Side-effect-free, so `deno test` can drive it.
 *
 * A present Content-Length is pre-checked so an oversized response is rejected
 * before reading; then the body stream is read chunk by chunk and cancelled the
 * moment the running total would exceed the cap, so a missing or lying header is
 * still bounded. (A plain `arrayBuffer()` or `text()` buffers the whole body
 * first, defeating the cap.)
 */

/** The body is larger than the cap; nothing beyond the cap was kept. */
export class BodyCapExceededError extends Error {
  constructor(
    readonly label: string,
    readonly maxBytes: number,
    readonly declared: number | null,
  ) {
    super(
      declared === null
        ? `${label} exceeds ${maxBytes}-byte cap`
        : `${label} exceeds ${maxBytes}-byte cap (Content-Length ${declared})`,
    );
    this.name = "BodyCapExceededError";
  }
}

export interface ReadBodyCappedOptions {
  /** Treat a response with no body (`res.body === null`) as empty instead of an error. */
  allowMissingBody?: boolean;
}

export async function readBodyCapped(
  res: Response,
  maxBytes: number,
  label: string,
  opts: ReadBodyCappedOptions = {},
): Promise<Uint8Array> {
  const declared = res.headers.get("content-length");
  if (declared) {
    const len = Number(declared);
    if (Number.isFinite(len) && len > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new BodyCapExceededError(label, maxBytes, len);
    }
  }
  const reader = res.body?.getReader();
  if (!reader) {
    if (opts.allowMissingBody) return new Uint8Array(0);
    throw new Error(`${label} response had no readable body`);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    // Check BEFORE accumulating so the bound is strict — never hold more than
    // maxBytes resident (the over-cap chunk is neither counted nor retained).
    if (total + value.byteLength > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new BodyCapExceededError(label, maxBytes, null);
    }
    total += value.byteLength;
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
