import { STRINGS } from "@/lib/enhance-strings";
import { redrawToMaximPng, redrawToSrgbJpeg, redrawUprightJpeg } from "@/lib/engines/canvas-helpers";
import {
  SUNBURST_REDRAW_JPEG_QUALITY,
  SUNBURST_REDRAW_MAX_PIXELS,
  UploadRefusedError,
} from "@/lib/engines/redraw-bound";
import { isOriented, readOrientation } from "@/lib/engines/exif-orientation";
import { validateImageFile } from "@/lib/engines/image-helpers";
import type { BreadParams } from "@/lib/engines/types";
import type { CreatePhotoJobRequest, CreatePhotoJobResponse } from "@/types";

/**
 * Client-side cloud submission: mint a job + upload the source directly to
 * the signed URL. A local preparation step, then two requests, no supabase-js
 * client:
 *
 *   0. Prepare the file: by default an EXIF-oriented JPEG (tag 2–8) is redrawn
 *      upright, because Bread ignores the tag; on the Sunburst path the caller
 *      passes {@link prepareSunburstUpload}, and on the MAXIM path
 *      {@link prepareMaximUpload}, each of which redraws every photo. This
 *      runs BEFORE the POST, which spends a daily-cap slot — a preparation
 *      failure must cost nothing.
 *   1. POST {fileExtension, mimeType, pathId} to the create-job route → returns an
 *      absolute, token-bearing `uploadUrl`.
 *   2. Raw `PUT` the file bytes to `uploadUrl` (the token rides in the URL;
 *      POST would 403). Bytes go browser → Supabase, never through the Worker.
 *
 * `userId` and the storage path are derived server-side — the body only
 * carries the (advisory) format. Maps both legs' failures to user-facing
 * messages. Pure of any `astro:env` import so it's unit-testable; it touches
 * the DOM only when the default preparation redraws an oriented photo.
 */

const CREATE_JOB_ENDPOINT = "/api/enhance/cloud/create-job";

/** User-facing copy per error envelope `code` from the create-job route. */
const ROUTE_MESSAGES: Record<string, string> = STRINGS.uploadErrors.route;

const GENERIC_ROUTE_MESSAGE = STRINGS.uploadErrors.genericRoute;

/**
 * Derive the create-job request body from a validated File and (optional) Bread
 * params. Defaults to JPEG; PNG is the only other branch. The params, when
 * present, ride this SINGLE create-job POST — the only cost-bearing path; no
 * slider/Auto action ever issues a request (S-12 cost-safety invariant).
 */
function deriveRequest(file: File, pathId: string, params?: BreadParams): CreatePhotoJobRequest {
  const base: CreatePhotoJobRequest =
    file.type === "image/png"
      ? { fileExtension: "png", mimeType: "image/png", pathId }
      : { fileExtension: "jpg", mimeType: "image/jpeg", pathId };
  return params ? { ...base, gamma: params.gamma, strength: params.strength } : base;
}

async function routeErrorMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: { code?: string; message?: string } };
    const code = data.error?.code;
    // The one invalid_body the user can fix by reloading, not by changing the photo.
    if (code === "invalid_body" && data.error?.message === STRINGS.uploadErrors.stalePage) {
      return STRINGS.uploadErrors.stalePage;
    }
    if (code && code in ROUTE_MESSAGES) return ROUTE_MESSAGES[code];
  } catch {
    // Non-JSON error body — fall through to the generic message.
  }
  return GENERIC_ROUTE_MESSAGE;
}

function uploadErrorMessage(status: number): string {
  if (status === 413) return STRINGS.uploadErrors.uploadTooLarge;
  if (status === 403) return STRINGS.uploadErrors.uploadRejected;
  return STRINGS.uploadErrors.uploadFailed;
}

const NETWORK_MESSAGE = STRINGS.uploadErrors.network;

/** `fetch` that maps a network-layer rejection (offline, DNS) to friendly copy instead of the raw `TypeError`. */
async function safeFetch(input: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new Error(NETWORK_MESSAGE);
  }
}

/**
 * Default upload preparation: redraw an oriented photo upright; return every
 * other file — tag 1, tag 0, no Exif, a PNG — as the identical `File`, so it is
 * PUT byte-for-byte. Unreadable metadata uploads as stored, with a warning.
 */
async function prepareUpload(file: File): Promise<File> {
  const detection = await readOrientation(file);
  if (detection.kind === "unreadable") {
    // eslint-disable-next-line no-console
    console.warn(
      `cloud-upload: couldn't read the EXIF orientation of "${file.name}" (${detection.reason}); ` +
        "uploading it as stored — the Cloud AI result may come back rotated or mirrored.",
    );
    return file;
  }
  return isOriented(detection) ? redrawUprightJpeg(file) : file;
}

/**
 * The Sunburst path's preparation (change `gpt-image-26-sunburst-delivery`):
 * EVERY photo is redrawn to an upright, EXIF-free sRGB JPEG of at most 12 MP at
 * quality 0.95, so no EXIF or GPS data leaves the browser. The original and the
 * planned redraw must both fit the 3:1 aspect limit. Any refusal raises an
 * {@link UploadRefusedError} before admission.
 */
export function prepareSunburstUpload(file: File): Promise<File> {
  return redrawToSrgbJpeg(file, { maxPixels: SUNBURST_REDRAW_MAX_PIXELS, quality: SUNBURST_REDRAW_JPEG_QUALITY });
}

/**
 * The MAXIM path's preparation (change `maxim-cloud-path`): EVERY photo is redrawn upright to an
 * EXIF-free PNG at Bread's size (long edge at most 1536 px) by the Pillow-exact Lanczos port, so
 * no EXIF or GPS data leaves the browser and MAXIM sees the input the owner rated. A redraw
 * failure stops before create-job, so it costs no cap slot. The request carries no params: the
 * gamma is applied in the browser to MAXIM's output.
 */
export function prepareMaximUpload(file: File): Promise<File> {
  return redrawToMaximPng(file);
}

/** What one cloud submission carries besides the file. */
export interface SubmitCloudJobOptions {
  /** The active Cloud AI path the page showed the user; the server admits only that path. */
  pathId: string;
  /** Optional Bread params (S-12). */
  params?: BreadParams;
  /** Upload preparation; defaults to the EXIF-orientation redraw. Injectable for tests. */
  prepare?: (file: File) => Promise<File>;
}

/**
 * Submit `file` for cloud processing. Resolves with the created `jobId`
 * (used by S-04's Realtime subscription); throws an `Error` whose message is
 * safe to show the user on any failure. `prepare` and the re-validation of its
 * output both finish before the create-job POST.
 */
export async function submitCloudJob(
  file: File,
  { pathId, params, prepare = prepareUpload }: SubmitCloudJobOptions,
): Promise<{ jobId: string }> {
  let prepared: File;
  try {
    prepared = await prepare(file);
  } catch (err) {
    // A deliberate refusal already carries copy that names its reason.
    if (err instanceof UploadRefusedError) throw new Error(err.message);
    // eslint-disable-next-line no-console
    console.warn(
      `cloud-upload: couldn't prepare "${file.name}" for upload; no job was created:`,
      err instanceof Error ? err.message : err,
    );
    throw new Error(STRINGS.uploadErrors.prepareFailed);
  }
  // Re-encoding can grow a file past the bucket limit; reject it before a cap slot is spent.
  const validation = validateImageFile(prepared);
  if (!validation.ok) {
    throw new Error(validation.message);
  }

  const body = deriveRequest(prepared, pathId, params);

  const res = await safeFetch(CREATE_JOB_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(await routeErrorMessage(res));
  }

  const job = (await res.json()) as CreatePhotoJobResponse;

  const put = await safeFetch(job.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": body.mimeType },
    body: prepared,
  });
  if (!put.ok) {
    throw new Error(uploadErrorMessage(put.status));
  }

  return { jobId: job.jobId };
}
