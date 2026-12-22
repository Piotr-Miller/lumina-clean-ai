import { useEffect, useState } from "react";
import * as Sentry from "@sentry/astro";
import { createGammaPipeline, renderGammaResult, type PublishedRender } from "@/lib/services/cloud-gamma.client";

/** The raw Cloud result and the gamma to show it at (change `maxim-cloud-path`, Phase 5). */
export interface CloudGammaInput {
  /** False on every path but MAXIM: the raw result passes through untouched. */
  enabled: boolean;
  /** `useCloudJob`'s result: the URL it shows, the fetched bytes and their size (null before a result). */
  afterUrl: string | null;
  blob: Blob | null;
  width: number | null;
  height: number | null;
  /** The slider's current value, not debounced: the hook debounces re-tunes itself. */
  gamma: number;
  /** How long a re-tune waits for the slider to settle (Local's debounce). Read once, at mount. */
  debounceMs: number;
}

export interface CloudGammaOutput {
  /** The URL to show: an object URL of the gamma JPEG, or of the raw PNG on fallback. Null until the first render. */
  afterUrl: string | null;
  /** The bytes to download, always the ones `afterUrl` shows. */
  blob: Blob | null;
  /** Non-null when the browser could not apply the gamma and the raw output is shown. */
  fallbackReason: string | null;
  /** True while the shown render is not yet the one for the current blob and gamma. */
  rendering: boolean;
}

/**
 * MAXIM's result with the current gamma, re-applied when the slider settles and never with a
 * request (plan.md Definitions, "MAXIM result" and "Live re-tune"). The lifecycle lives in
 * `createGammaPipeline` (`cloud-gamma.client.ts`, unit-tested); this hook supplies the browser
 * timers, object URLs and the Sentry warning, and feeds it the current result.
 *
 * - A new result renders at once with the current gamma; a re-tune after `debounceMs`.
 * - Latest wins, and Start over (no result) discards a render in flight and the shown image.
 * - On failure the raw MAXIM output is shown and downloaded from its own object URL, with one
 *   warning per result: the result is shown without brightening.
 * - Disabled (Bread, Sunburst), the input passes through untouched.
 */
export function useCloudGamma({
  enabled,
  afterUrl,
  blob,
  width,
  height,
  gamma,
  debounceMs,
}: CloudGammaInput): CloudGammaOutput {
  const [published, setPublished] = useState<PublishedRender | null>(null);
  const [pipeline] = useState(() =>
    createGammaPipeline({
      debounceMs,
      render: (raw, g) => renderGammaResult({ raw, gamma: g }),
      publish: setPublished,
      schedule: (fn, ms) => {
        const id = setTimeout(fn, ms);
        return () => {
          clearTimeout(id);
        };
      },
      createUrl: (b) => URL.createObjectURL(b),
      revokeUrl: (u) => {
        URL.revokeObjectURL(u);
      },
      onFallback: (raw, reason) => {
        // Quality degradation, not result loss: the denoised photo still shows, without the gamma.
        // eslint-disable-next-line no-console
        console.warn("useCloudGamma: the result is shown without brightening:", reason);
        Sentry.captureMessage("maxim gamma: result shown without brightening", {
          level: "warning",
          extra: { fallbackReason: reason, width: raw.width, height: raw.height },
        });
      },
    }),
  );

  useEffect(() => {
    if (!enabled || !blob || width === null || height === null) {
      pipeline.discard();
      return;
    }
    pipeline.request({ blob, width, height }, gamma);
  }, [pipeline, enabled, blob, width, height, gamma]);

  // Unmount: cancel a pending render and revoke the shown URL.
  useEffect(
    () => () => {
      pipeline.dispose();
    },
    [pipeline],
  );

  if (!enabled) {
    return { afterUrl, blob, fallbackReason: null, rendering: false };
  }
  // Only a render of THIS raw result counts: after Start over or a new job, nothing shows until
  // the first render of the new one lands.
  const current = blob !== null && published?.forBlob === blob ? published : null;
  return {
    afterUrl: current?.afterUrl ?? null,
    blob: current?.blob ?? null,
    fallbackReason: current?.fallbackReason ?? null,
    rendering: blob !== null && current?.forGamma !== gamma,
  };
}
