import type { ActiveCloudPath } from "@/types";

/**
 * Providers whose Cloud AI result is a generative redraw (change
 * `gpt-image-26-sunburst-delivery`, final review F4). The browser gates the
 * generative-edit label, the per-photo consent, the EXIF-free redraw and the
 * aspect refusal on the PROVIDER, the same key the Edge Function uses to pick
 * the backend, never on a path id: a second `openai` path must not reach
 * OpenAI without consent or with the photo's EXIF/GPS.
 */
const GENERATIVE_PROVIDERS: ReadonlySet<string> = new Set(["openai"]);

/** True when the active path sends the photo to a generative provider. `null` → false. */
export function isGenerativeEditPath(path: Pick<ActiveCloudPath, "provider"> | null): boolean {
  return path !== null && GENERATIVE_PROVIDERS.has(path.provider);
}

/**
 * The path id the Convert-to-RGB recovery may re-submit to, or `null` when it
 * must not. That recovery re-submits the flattened file with Bread params and
 * no consent check or redraw, so it is allowed only on a non-generative path.
 */
export function convertResubmitPathId(path: ActiveCloudPath | null): string | null {
  if (path === null || isGenerativeEditPath(path)) return null;
  return path.id;
}
