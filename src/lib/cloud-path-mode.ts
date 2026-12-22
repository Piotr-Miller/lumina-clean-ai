import type { ActiveCloudPath } from "@/types";

/**
 * The browser's mode per Cloud AI provider. The browser gates every per-path behaviour on the
 * PROVIDER, the same key the Edge Function uses to pick the backend, never on a path id:
 *
 * - `generative` (`openai`, change `gpt-image-26-sunburst-delivery`, final review F4): the
 *   generative-edit label, the per-photo consent, the EXIF-free JPEG redraw and the aspect
 *   refusal. A second `openai` path must not reach OpenAI without consent or with the photo's
 *   EXIF/GPS.
 * - `maxim` (`replicate-maxim`, change `maxim-cloud-path`): the EXIF-free PNG redraw at Bread's
 *   size, a gamma-only panel, and the longer processing watchdog.
 * - `bread` (`replicate`): the raw-bytes upload with Bread's params and the Convert-to-RGB
 *   recovery.
 * - `unavailable`: no active path, or a provider this page does not know. Create-job is never
 *   called for it, so an unknown provider can never get Bread's raw-bytes upload.
 */
export type CloudPathMode = "generative" | "maxim" | "bread" | "unavailable";

const MODE_BY_PROVIDER: Readonly<Record<string, Exclude<CloudPathMode, "unavailable">>> = {
  openai: "generative",
  "replicate-maxim": "maxim",
  replicate: "bread",
};

/** The mode for the active path; `null` or an unknown provider → `unavailable`. */
export function cloudPathMode(path: Pick<ActiveCloudPath, "provider"> | null): CloudPathMode {
  if (path === null || !Object.hasOwn(MODE_BY_PROVIDER, path.provider)) return "unavailable";
  return MODE_BY_PROVIDER[path.provider];
}

/** True when the active path sends the photo to a generative provider. `null` → false. */
export function isGenerativeEditPath(path: Pick<ActiveCloudPath, "provider"> | null): boolean {
  return cloudPathMode(path) === "generative";
}

/**
 * The path id the Convert-to-RGB recovery may re-submit to, or `null` when it
 * must not. That recovery re-submits the flattened file with Bread params and
 * no consent check or redraw, so it is allowed only on the Bread mode.
 */
export function convertResubmitPathId(path: ActiveCloudPath | null): string | null {
  if (path === null || cloudPathMode(path) !== "bread") return null;
  return path.id;
}

/**
 * The default processing watchdog (see `useCloudJob`): 300 s from the first `processing` event.
 * Cold boots over 300 s were observed on Bread under platform load.
 */
export const PROCESSING_WATCHDOG_MS = 300_000;

/**
 * MAXIM's processing watchdog: 600 s. One cold MAXIM call took 460 s end to end
 * (`context/changes/maxim-cloud-path/research.md`), over the default budget.
 */
export const MAXIM_PROCESSING_WATCHDOG_MS = 600_000;

/** The processing watchdog for a mode: MAXIM's for `maxim`, the default for every other. */
export function processingWatchdogMsFor(mode: CloudPathMode): number {
  return mode === "maxim" ? MAXIM_PROCESSING_WATCHDOG_MS : PROCESSING_WATCHDOG_MS;
}
