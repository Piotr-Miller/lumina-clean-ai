import { useEffect, useRef, useState } from "react";
import * as Sentry from "@sentry/astro";
import type { AutoSampleStatus } from "@/components/enhance/param-panel-helpers";
import { sampleImageLuma } from "@/lib/engines/auto-params.client";
import {
  analyzePhoto,
  createAutoSampleWorker,
  describeAutoSampleFallback,
  type AutoSampleSource,
} from "@/lib/engines/auto-sample.client";
import { decodeImageUrl } from "@/lib/engines/canvas-helpers";
import type { LumaStats } from "@/lib/engines/types";

/** The current photo's Auto sample. `stats` is null until it lands, and when no sample could be taken. */
export interface AutoSample {
  status: AutoSampleStatus;
  stats: LumaStats | null;
  source: AutoSampleSource | null;
  url: string | null;
}

/** A sample that landed for the photo still shown (`url`). */
export interface LandedAutoSample {
  url: string;
  stats: LumaStats | null;
  source: AutoSampleSource | null;
}

/**
 * One Auto analysis per photo (change `local-auto-deterministic-sample`): the exact sample from
 * a Web Worker, or the canvas estimate when the worker cannot give it (`analyzePhoto`, which is
 * unit-tested; this hook supplies the browser pieces and the Sentry warning).
 *
 * - A new photo, Start over or unmount cancels the analysis in flight; its late result is dropped.
 * - `onLanded` runs for the current photo only, in the same task as the state update that ends
 *   `analyzing`, so the params it sets render together with the freed Enhance button.
 * - A photo that will not decode, or a fallback that throws, lands with `stats: null`: the
 *   sliders keep their values and nothing waits any longer.
 */
export function useAutoSample(
  file: File | null,
  url: string | null,
  onLanded?: (sample: LandedAutoSample) => void,
): AutoSample {
  const [landed, setLanded] = useState<LandedAutoSample | null>(null);
  // The latest callback, without restarting the analysis when its identity changes.
  const onLandedRef = useRef(onLanded);
  useEffect(() => {
    onLandedRef.current = onLanded;
  });

  useEffect(() => {
    if (!file || !url) return;
    let live = true;
    let cancel = () => {
      /* nothing started yet */
    };
    const land = (sample: LandedAutoSample) => {
      if (!live) return;
      onLandedRef.current?.(sample);
      setLanded(sample);
    };
    decodeImageUrl(url)
      .then((img) => {
        if (!live) return null;
        const analysis = analyzePhoto(file, {
          createWorker: createAutoSampleWorker,
          fallback: () => sampleImageLuma(img),
          report: (reason, error, outcome) => {
            const { message, extra } = describeAutoSampleFallback(
              reason,
              error,
              outcome,
              img.naturalWidth,
              img.naturalHeight,
            );
            // eslint-disable-next-line no-console
            console.warn(`useAutoSample: ${extra.consequence} (${reason}).`);
            Sentry.captureMessage(message, { level: "warning", extra });
          },
        });
        cancel = analysis.cancel;
        return analysis.result;
      })
      .then((result) => {
        if (result) land({ url, stats: result.stats, source: result.source });
      })
      .catch((err: unknown) => {
        // The photo would not decode, or the canvas fallback threw: no Auto for this photo.
        // eslint-disable-next-line no-console
        console.warn("useAutoSample: no Auto sample; the sliders keep their values:", err);
        land({ url, stats: null, source: null });
      });
    return () => {
      live = false;
      cancel();
    };
  }, [file, url]);

  if (!file || !url) return { status: "idle", stats: null, source: null, url: null };
  // Derived, not stored: between a new photo and the effect starting its analysis, the previous
  // photo's sample must not count as this one's.
  if (landed?.url !== url) return { status: "analyzing", stats: null, source: null, url };
  return { status: "ready", stats: landed.stats, source: landed.source, url };
}
