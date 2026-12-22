import { useEffect, useRef, useState } from "react";
import * as Sentry from "@sentry/astro";
import { createLatestGate, renderGammaResult } from "@/lib/services/cloud-gamma.client";

/** The raw Cloud result and the gamma to show it at (change `maxim-cloud-path`, Phase 5). */
export interface CloudGammaInput {
  /** False on every path but MAXIM: the raw result passes through untouched. */
  enabled: boolean;
  /** `useCloudJob`'s result: the URL it shows, the fetched bytes and their size (null before a result). */
  afterUrl: string | null;
  blob: Blob | null;
  width: number | null;
  height: number | null;
  /** The debounced slider value. */
  gamma: number;
}

export interface CloudGammaOutput {
  /** The URL to show: the gamma JPEG's object URL, or the raw result's URL on fallback. Null until the first render. */
  afterUrl: string | null;
  /** The bytes to download, always the ones `afterUrl` shows. */
  blob: Blob | null;
  /** Non-null when the browser could not apply the gamma and the raw output is shown. */
  fallbackReason: string | null;
  /** True while the shown render is not yet the one for the current blob and gamma. */
  rendering: boolean;
}

interface Published {
  /** The raw blob and gamma this render belongs to. */
  forBlob: Blob;
  forGamma: number;
  afterUrl: string;
  blob: Blob;
  fallbackReason: string | null;
}

/**
 * MAXIM's result with the current gamma, re-applied when the slider settles and never with a
 * request (plan.md Definitions, "MAXIM result" and "Live re-tune").
 *
 * - The raw output is decoded once (cached in `cloud-gamma.client.ts`); each render applies the
 *   LUT to a copy and mints a new object URL. The previous one is revoked when the next is
 *   published, and the last one on teardown (the revoke-prior pattern `useCloudJob.ts` names
 *   for decoupled minting).
 * - Latest wins: a render that finishes after a newer one began, or after Start over, is
 *   discarded and its URL never minted.
 * - On failure the raw MAXIM output is shown and downloaded, and one Sentry warning per result
 *   names the consequence: the result is shown without brightening.
 * - Disabled (Bread, Sunburst), the input passes through untouched.
 */
export function useCloudGamma({ enabled, afterUrl, blob, width, height, gamma }: CloudGammaInput): CloudGammaOutput {
  const [published, setPublished] = useState<Published | null>(null);
  const gateRef = useRef(createLatestGate());
  // The object URL currently shown, revoked when a newer render replaces it and on teardown.
  const mintedRef = useRef<string | null>(null);
  // One fallback warning per raw result, not one per slider move.
  const warnedForRef = useRef<Blob | null>(null);

  useEffect(() => {
    const gate = gateRef.current;
    if (!enabled || !blob || !afterUrl || width === null || height === null) {
      // Start over or no result yet: discard any render in flight, and free the shown JPEG,
      // which nothing displays any more.
      gate.cancel();
      if (mintedRef.current) URL.revokeObjectURL(mintedRef.current);
      mintedRef.current = null;
      return;
    }
    const token = gate.begin();
    void renderGammaResult({ raw: { blob, width, height }, gamma }).then((outcome) => {
      if (!gate.isLatest(token)) return;
      let shownUrl = afterUrl;
      if (outcome.processed) {
        shownUrl = URL.createObjectURL(outcome.blob);
      } else if (warnedForRef.current !== blob) {
        warnedForRef.current = blob;
        // Quality degradation, not result loss: the denoised photo still shows, without the gamma.
        // eslint-disable-next-line no-console
        console.warn("useCloudGamma: the result is shown without brightening:", outcome.fallbackReason);
        Sentry.captureMessage("maxim gamma: result shown without brightening", {
          level: "warning",
          extra: { fallbackReason: outcome.fallbackReason, width, height },
        });
      }
      const prior = mintedRef.current;
      mintedRef.current = outcome.processed ? shownUrl : null;
      if (prior) URL.revokeObjectURL(prior);
      setPublished({
        forBlob: blob,
        forGamma: gamma,
        afterUrl: shownUrl,
        blob: outcome.blob,
        fallbackReason: outcome.fallbackReason,
      });
    });
    return () => {
      gate.cancel();
    };
  }, [enabled, afterUrl, blob, width, height, gamma]);

  // Teardown: revoke the last minted URL.
  useEffect(
    () => () => {
      if (mintedRef.current) URL.revokeObjectURL(mintedRef.current);
      mintedRef.current = null;
    },
    [],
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
