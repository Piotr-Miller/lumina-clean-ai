import { useEffect, useRef, useState } from "react";
import * as Sentry from "@sentry/astro";
import { CircleAlert, CloudUpload, RotateCcw, Sparkles } from "lucide-react";
import { STRINGS } from "@/lib/enhance-strings";
import { cancelCloudJob } from "@/lib/services/cloud-cancel.client";
import {
  prepareMaximUpload,
  prepareSunburstUpload,
  type SubmitCloudJobOptions,
} from "@/lib/services/cloud-upload.client";
import type { ActiveCloudPath } from "@/types";
import {
  cloudPathMode,
  convertResubmitPathId,
  isGenerativeEditPath,
  processingWatchdogMsFor,
} from "@/lib/cloud-path-mode";
import type { BreadParams, EngineId, LocalParams, LumaStats, MaximParams } from "@/lib/engines/types";
import { PARAM_RANGES, recommendMaximGamma, recommendParams } from "@/lib/engines/auto-params";
import { sampleImageLuma, sampleMaximLuma } from "@/lib/engines/auto-params.client";
import { flattenToRgbJpeg } from "@/lib/engines/canvas-helpers";
import { deriveDownloadName } from "@/lib/engines/image-helpers";
import { Button } from "@/components/ui/button";
import { useBeforeUnloadWarning } from "@/components/hooks/useBeforeUnloadWarning";
import { useCloudGamma } from "@/components/hooks/useCloudGamma";
import { useCloudJob } from "@/components/hooks/useCloudJob";
import { isCloudUnavailable, shouldCancelInFlight } from "@/components/hooks/cloud-job-decisions";
import { useCloudSubmit } from "@/components/hooks/useCloudSubmit";
import { useDebouncedValue } from "@/components/hooks/useDebouncedValue";
import { useLocalEnhance } from "@/components/hooks/useLocalEnhance";
import { BeforeAfterSlider } from "./BeforeAfterSlider";
import { shouldDiscloseResolution } from "@/lib/engines/result-scaling";
import { CloudSignInPrompt } from "./CloudSignInPrompt";
import { DownloadButton } from "./DownloadButton";
import { EngineToggle } from "./EngineToggle";
import { ImageUploader } from "./ImageUploader";
import { ParameterPanel } from "./ParameterPanel";
import {
  maximAutoStats,
  needsMaximSample,
  withOverride,
  type BreadParamKey,
  type LocalParamKey,
  type MaximParamKey,
  type MaximSample,
  type ParamKey,
} from "./param-panel-helpers";
import { cn } from "@/lib/utils";

interface EnhanceWorkspaceProps {
  /** Whether the current visitor has a session. Drives the Cloud sign-in gate. */
  isAuthenticated: boolean;
  /** Publishable Supabase URL for the browser Realtime client (S-04); `null` if unresolved. */
  supabaseUrl: string | null;
  /** Publishable anon key (RLS-gated) for the browser Realtime client; `null` if unresolved. */
  supabaseAnonKey: string | null;
  /** Short-lived user JWT for the Realtime subscription; `null` for anonymous visitors. */
  accessToken: string | null;
  /** Server-resolved chroma post-pass flag (runtime secret); gates the cloud-result post-pass. */
  chromaEnabled: boolean;
  /**
   * The active Cloud AI path the server read for this render (change
   * `gpt-image-26-sunburst-delivery`); its id is sent as create-job's `pathId`.
   * `null`: no path is active, or the read failed — Cloud AI shows as unavailable.
   */
  activeCloudPath: ActiveCloudPath | null;
  /**
   * True only when `activeCloudPath` is the admin test path rather than the public
   * active one (change `cloud-admin-test-path`): the server decided the visitor is a
   * maintainer. Shows a notice naming the path while Cloud AI is selected. Absent or
   * false for everyone else, so nothing changes for them.
   */
  cloudPathIsAdminTest?: boolean;
}

/** Spinner tints (kit): cyan-tipped on dark surfaces, void-dark inside the light beam primary. */
const SPINNER_ON_DARK = "border-(--lc-step-3) border-t-[#6fe3f2]";
const SPINNER_ON_BEAM = "border-[#050507]/30 border-t-[#050507]";

/** Auto-less defaults — the panel starts here until Auto computes from the image. */
const LOCAL_DEFAULTS: LocalParams = { gamma: PARAM_RANGES.local.gamma.default, blur: PARAM_RANGES.local.blur.default };
const BREAD_DEFAULTS: BreadParams = {
  gamma: PARAM_RANGES.cloud.gamma.default,
  strength: PARAM_RANGES.cloud.strength.default,
};
const MAXIM_DEFAULTS: MaximParams = { gamma: PARAM_RANGES.maxim.gamma.default };

/** Local re-process debounce while a slider is dragged (full-res, no live preview). */
const LOCAL_DEBOUNCE_MS = 350;

/** Decode an object URL into a loaded HTMLImageElement (rejects on bad data). */
function decodeImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error("Image failed to decode."));
    };
    img.src = url;
  });
}

/**
 * The single React island for the enhance flow. Holds the engine selection and
 * the source File, composes the reusable shell (uploader → action → slider →
 * download), and drives Local via `useLocalEnhance` and Cloud via
 * `useCloudSubmit`. The action area renders purely from engine + auth + the
 * active engine's status, so switching engines preserves the loaded photo but
 * never shows one engine's result alongside the other's action.
 *
 * S-12 adds the parameter panel: a deterministic Auto recommendation computed
 * from the selected image (no network), per-slider manual override, debounced
 * Local re-processing, and Cloud (Bread) params that ride the single create-job
 * POST — sliders/Auto never issue a request (cost-safety invariant).
 */
export default function EnhanceWorkspace({
  isAuthenticated,
  supabaseUrl,
  supabaseAnonKey,
  accessToken,
  chromaEnabled,
  activeCloudPath,
  cloudPathIsAdminTest = false,
}: EnhanceWorkspaceProps) {
  const enhancer = useLocalEnhance();
  const [engine, setEngine] = useState<EngineId>("local");
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const cloudSubmit = useCloudSubmit(sourceFile);
  // The active path's mode, keyed on its provider (change `maxim-cloud-path`): it picks the
  // upload preparation, the panel and the processing watchdog (600 s on MAXIM, 300 s otherwise).
  const cloudMode = cloudPathMode(activeCloudPath);
  const cloudJob = useCloudJob({
    url: supabaseUrl,
    anonKey: supabaseAnonKey,
    accessToken,
    jobId: cloudSubmit.jobId,
    sourceFileName: sourceFile?.name ?? null,
    chromaEnabled,
    processingWatchdogMs: processingWatchdogMsFor(cloudMode),
  });

  // --- S-12 parameter + Auto state ---
  const [localParams, setLocalParams] = useState<LocalParams>(LOCAL_DEFAULTS);
  const [breadParams, setBreadParams] = useState<BreadParams>(BREAD_DEFAULTS);
  const [autoOn, setAutoOn] = useState(true);
  const [localOverridden, setLocalOverridden] = useState<ReadonlySet<ParamKey>>(new Set());
  const [breadOverridden, setBreadOverridden] = useState<ReadonlySet<ParamKey>>(new Set());
  const [stats, setStats] = useState<LumaStats | null>(null);
  // MAXIM path (change `maxim-cloud-path`): one gamma, its own overrides, and its own sample —
  // a Pillow-exact Lanczos downscale of the full-size decode, not `sampleImageLuma`'s canvas one.
  // The exact sample runs only with the Cloud engine selected (Phase 4 review F1); until then,
  // and if it fails, Auto uses the canvas sample (review F2). Kept in a ref: only the effects and
  // the Auto handlers read it, and it must never trigger a render.
  const [maximParams, setMaximParams] = useState<MaximParams>(MAXIM_DEFAULTS);
  const [maximOverridden, setMaximOverridden] = useState<ReadonlySet<ParamKey>>(new Set());
  const maximSampleRef = useRef<MaximSample | null>(null);
  /** Intrinsic size of the upload, captured from the decode the analyze effect already performs (S-18). */
  const [sourceDims, setSourceDims] = useState<{ width: number; height: number } | null>(null);

  // RGBA → RGB recovery (Phase 2): `converting` disables the button + shows a
  // spinner while the canvas flatten runs; `convertError` surfaces a flatten
  // failure in the cloud error line.
  const [converting, setConverting] = useState(false);
  const [convertError, setConvertError] = useState<string | null>(null);

  // Sunburst path (change `gpt-image-26-sunburst-delivery`). Consent is per
  // photo: it must be ticked before the first submit of the current photo,
  // holds for Try again on that photo, and clears on a new photo or Start over.
  // Gated on the provider, not the path id (final review F4): any `openai` path
  // gets the label, the consent, the EXIF-free redraw and the aspect refusal.
  const isSunburst = isGenerativeEditPath(activeCloudPath);
  const isMaxim = cloudMode === "maxim";
  // No path, or a provider this page has no mode for: create-job is never called.
  const cloudUnavailable = isCloudUnavailable(activeCloudPath);
  const [sunburstConsent, setSunburstConsent] = useState(false);
  const hideParameterPanel = engine === "cloud" && isSunburst;

  const localProcessing = enhancer.status === "processing";
  const cloudSubmitting = cloudSubmit.status === "submitting";
  const busy = localProcessing || cloudSubmitting;

  const { sourceUrl, resultUrl, resultBlob, resultWidth, resultHeight, downloadName } = enhancer;

  // Read current Auto without making it a dep of the analyze effect (toggling
  // Auto must not re-decode the image; the toggle handler recomputes instead).
  const autoOnRef = useRef(autoOn);
  // The same for MAXIM's overrides: a late exact sample must not overwrite a gamma the user set.
  const maximOverriddenRef = useRef(maximOverridden);
  useEffect(() => {
    autoOnRef.current = autoOn;
    maximOverriddenRef.current = maximOverridden;
  });

  // Analyze the selected image once (client-side, no network) and, if Auto is
  // on, populate the sliders from the recommendation — all inside the async
  // callback so no setState fires synchronously in the effect body. Reset
  // clears `stats` explicitly, so the effect only needs the truthy branch.
  useEffect(() => {
    if (!sourceUrl) return;
    let cancelled = false;
    decodeImage(sourceUrl)
      .then((img) => {
        if (cancelled) return;
        // S-18: the decode already happened for luma sampling; keeping its
        // intrinsic dimensions costs no extra decode and no network, and the
        // resolution disclosure needs them.
        setSourceDims({ width: img.naturalWidth, height: img.naturalHeight });
        const s = sampleImageLuma(img);
        setStats(s);
        if (autoOnRef.current) {
          setLocalParams(recommendParams(s, "local"));
          setBreadParams(recommendParams(s, "cloud"));
          // MAXIM's Auto from the exact sample if it already landed for this photo, otherwise
          // from this canvas sample until the exact one replaces it (Phase 4 review F1, F2).
          setMaximParams({ gamma: recommendMaximGamma(maximAutoStats(maximSampleRef.current, sourceUrl, s)) });
          setLocalOverridden(new Set());
          setBreadOverridden(new Set());
          setMaximOverridden(new Set());
        }
      })
      .catch(() => {
        /* analysis failure → keep current params */
      });
    return () => {
      cancelled = true;
    };
  }, [sourceUrl]);

  // MAXIM's exact Auto sample: the full-size read through the Pillow-exact Lanczos port (owner
  // decision 2026-12-22). It costs about a second on a desktop, so it runs once per photo and only
  // with the Cloud engine selected on the MAXIM path (Phase 4 review F1). A failure is reported
  // and the canvas sample's gamma stays (review F2); Local's analysis is never touched.
  const sampleMaxim = needsMaximSample(cloudMode, engine);
  useEffect(() => {
    if (!sourceUrl || !sampleMaxim || maximSampleRef.current?.url === sourceUrl) return;
    let cancelled = false;
    decodeImage(sourceUrl)
      .then((img) => {
        if (cancelled) return;
        let ms: LumaStats | null = null;
        try {
          ms = sampleMaximLuma(img);
        } catch (err) {
          // Not a lost result: Auto keeps the canvas sample's gamma, which may sit one p50 level
          // from the exact one. Scrub-safe payload: integer dims and the error's class name.
          // eslint-disable-next-line no-console
          console.warn("EnhanceWorkspace: MAXIM Auto sample failed; Auto uses the canvas sample:", err);
          Sentry.captureMessage("maxim auto sample failed: canvas estimate kept", {
            level: "warning",
            extra: {
              width: img.naturalWidth,
              height: img.naturalHeight,
              error: err instanceof Error ? err.name : "unknown",
            },
          });
        }
        maximSampleRef.current = { url: sourceUrl, stats: ms };
        if (ms && autoOnRef.current && !maximOverriddenRef.current.has("gamma")) {
          setMaximParams({ gamma: recommendMaximGamma(ms) });
        }
      })
      .catch(() => {
        /* decode failure → the main analysis reports nothing either; Auto keeps the canvas value */
      });
    return () => {
      cancelled = true;
    };
  }, [sourceUrl, sampleMaxim]);

  // Keep the latest enhance fn reachable from the debounce effect without making
  // it a dep (the hook returns a fresh identity each render, which would
  // otherwise re-fire the effect every render).
  const enhanceRef = useRef(enhancer.enhance);
  useEffect(() => {
    enhanceRef.current = enhancer.enhance;
  });

  // Convert-and-retry re-submit (Phase 2). The convert handler swaps the source
  // File via the uploader's accept seam and flips `pendingResubmitRef`; the
  // effect below fires the cloud submit once the new File has propagated to
  // `useCloudSubmit` (whose `submit` closes over `[file]`). A REF trigger (not
  // state) keeps the submit off the effect's synchronous setState path — the
  // same no-sync-setState discipline the analyze/debounce effects use to satisfy
  // `react-hooks/set-state-in-effect`. The latest `submit`/`breadParams` are read
  // through refs (their identity changes each render) — refreshed here so the
  // updater runs before the sourceFile-keyed effect below.
  const pendingResubmitRef = useRef(false);
  const cloudSubmitRef = useRef(cloudSubmit.submit);
  const breadParamsRef = useRef(breadParams);
  useEffect(() => {
    cloudSubmitRef.current = cloudSubmit.submit;
    breadParamsRef.current = breadParams;
  });
  // Bread only: the Convert-to-RGB recovery answers Bread's RGBA rejection and
  // re-submits with no consent check or redraw, so it is refused on a generative
  // path (final review F4); the Sunburst redraw already flattens alpha anyway.
  const activePathIdRef = useRef(convertResubmitPathId(activeCloudPath));
  useEffect(() => {
    if (!pendingResubmitRef.current || !sourceFile) return;
    pendingResubmitRef.current = false;
    const pathId = activePathIdRef.current;
    if (pathId === null) return;
    void cloudSubmitRef.current({ pathId, params: breadParamsRef.current });
  }, [sourceFile]);

  // Params last handed to the engine. Guards the debounce effect from repeating
  // identical work when it re-fires on a status change (which would loop), and
  // lets a change made mid-process replay once processing finishes.
  const lastEnhancedRef = useRef<LocalParams | null>(null);

  // Debounced Local re-render: re-run the engine when Local params settle, but
  // only once a result already exists (the first enhance is the explicit click).
  // `enhancer.status` is a dep so a slider change made WHILE a previous re-render
  // is in flight replays here when status returns to "done" (F1) — the
  // `lastEnhancedRef` guard stops that same transition from looping.
  const debouncedLocalParams = useDebouncedValue(localParams, LOCAL_DEBOUNCE_MS);
  useEffect(() => {
    if (engine !== "local") return;
    if (enhancer.status !== "done") return;
    if (debouncedLocalParams === lastEnhancedRef.current) return;
    lastEnhancedRef.current = debouncedLocalParams;
    void enhanceRef.current(debouncedLocalParams);
  }, [debouncedLocalParams, engine, enhancer.status]);

  const localResultReady =
    engine === "local" &&
    enhancer.status === "done" &&
    resultUrl !== null &&
    resultBlob !== null &&
    downloadName !== null &&
    resultWidth !== null &&
    resultHeight !== null;

  // Destructured to local consts so the `cloudResultReady` `&&` chain narrows
  // the nullable fields to non-null inside the JSX (property accesses on
  // `cloudJob` would re-widen) — mirrors the `localResultReady` pattern.
  const {
    phase: cloudPhase,
    afterUrl: cloudAfterUrl,
    resultBlob: cloudBlob,
    resultWidth: cloudWidth,
    resultHeight: cloudHeight,
    downloadName: cloudDownloadName,
    errorMessage: cloudError,
    coldStartHint: cloudColdStartHint,
    isRgbaError: cloudIsRgbaError,
  } = cloudJob;
  // MAXIM's result is its raw output with the current gamma, applied in the browser and
  // re-applied when the slider settles, never with a request (change `maxim-cloud-path`,
  // Phase 5). On every other path the hook passes `useCloudJob`'s result through untouched.
  const cloudShown = useCloudGamma({
    enabled: isMaxim,
    afterUrl: cloudAfterUrl,
    blob: cloudBlob,
    width: cloudWidth,
    height: cloudHeight,
    // The live value: a new result renders at once with it, and a re-tune waits Local's debounce
    // (Phase 5 review F1).
    gamma: maximParams.gamma,
    debounceMs: LOCAL_DEBOUNCE_MS,
  });
  const cloudShownUrl = cloudShown.afterUrl;
  const cloudShownBlob = cloudShown.blob;
  // Download saves the bytes the slider shows: on MAXIM the gamma JPEG (`.jpg`), or the raw PNG
  // on fallback; elsewhere `useCloudJob`'s own name.
  const cloudShownName = isMaxim
    ? cloudShownBlob
      ? deriveDownloadName(sourceFile?.name ?? "photo", cloudShownBlob.type)
      : null
    : cloudDownloadName;
  // On MAXIM, ready also requires the first gamma render of this result.
  const cloudResultReady =
    engine === "cloud" &&
    isAuthenticated &&
    cloudPhase === "succeeded" &&
    cloudShownUrl !== null &&
    cloudShownBlob !== null &&
    cloudShownName !== null &&
    cloudWidth !== null &&
    cloudHeight !== null;

  // Guard an accidental refresh/close while there's unsaved work in flight — a
  // loaded photo (either engine) or an in-flight cloud job. A reload can't
  // restore a File/object-URL, so the native prompt is the fix, not recovery.
  useBeforeUnloadWarning(sourceUrl !== null || cloudPhase === "processing");

  /**
   * The one place a Cloud submit is built: the path the page showed, plus Bread's
   * params, or Sunburst's EXIF-free JPEG redraw and no params, or MAXIM's
   * EXIF-free PNG redraw and no params (its gamma is applied to the result in the
   * browser). With no active path, an unknown provider, or before consent on
   * Sunburst it never calls create-job.
   */
  function submitCloud() {
    if (activeCloudPath === null || cloudUnavailable) return;
    if (isSunburst && !sunburstConsent) return;
    const options: SubmitCloudJobOptions = isSunburst
      ? { pathId: activeCloudPath.id, prepare: prepareSunburstUpload }
      : isMaxim
        ? { pathId: activeCloudPath.id, prepare: prepareMaximUpload }
        : { pathId: activeCloudPath.id, params: breadParams };
    void cloudSubmit.submit(options);
  }

  function handleAccepted(file: File, objectUrl: string) {
    setSunburstConsent(false);
    setSourceFile(file);
    enhancer.onAccepted(file, objectUrl);
  }

  function handleReset() {
    setSunburstConsent(false);
    setSourceFile(null);
    enhancer.reset();
    cloudSubmit.reset();
    setLocalParams(LOCAL_DEFAULTS);
    setBreadParams(BREAD_DEFAULTS);
    setMaximParams(MAXIM_DEFAULTS);
    setLocalOverridden(new Set());
    setBreadOverridden(new Set());
    setMaximOverridden(new Set());
    setAutoOn(true);
    setStats(null);
    maximSampleRef.current = null;
    setSourceDims(null);
    lastEnhancedRef.current = null;
    // Disarm a pending convert-retry so a fresh upload (null → file) can't
    // inherit it and auto-submit.
    pendingResubmitRef.current = false;
    setConvertError(null);
    setConverting(false);
  }

  // Mid-processing cancel (change `cloud-job-cancel`): fold a real backend
  // hard-cancel into what was the mid-run "Start over". Capture the job id BEFORE
  // `handleReset` nulls `cloudSubmit.jobId`, fire the best-effort cancel POST for
  // an in-flight job only, then run the same optimistic client teardown — no
  // waiting on the network (the server guard + reaper backstop a lost POST).
  function handleCancelInFlight() {
    const jobId = cloudSubmit.jobId;
    if (shouldCancelInFlight(cloudPhase, jobId) && jobId !== null) {
      cancelCloudJob(jobId);
    }
    handleReset();
  }

  // RGBA recovery: flatten the source to an opaque RGB JPEG, hand it to the SAME
  // accept seam the uploader uses (keeps the preview/local state aligned and feeds
  // `useCloudSubmit`), then arm the re-submit effect. Flattening is one canvas
  // encode; the spinner covers it and the guard blocks a double click.
  async function handleConvertToRgb() {
    if (!sourceFile || converting) return;
    setConverting(true);
    setConvertError(null);
    try {
      const flattened = await flattenToRgbJpeg(sourceFile);
      const objectUrl = URL.createObjectURL(flattened);
      handleAccepted(flattened, objectUrl);
      pendingResubmitRef.current = true;
    } catch {
      setConvertError(STRINGS.workspace.convertFailed);
    } finally {
      setConverting(false);
    }
  }

  /** Recompute every engine's params from the current image stats and clear overrides. */
  function applyAuto() {
    if (!stats || !sourceUrl) return;
    setLocalParams(recommendParams(stats, "local"));
    setBreadParams(recommendParams(stats, "cloud"));
    setMaximParams({ gamma: recommendMaximGamma(maximAutoStats(maximSampleRef.current, sourceUrl, stats)) });
    setLocalOverridden(new Set());
    setBreadOverridden(new Set());
    setMaximOverridden(new Set());
  }

  /** Flip Auto; re-enabling it restores the recommendation for the current image. */
  function handleToggleAuto() {
    const next = !autoOn;
    setAutoOn(next);
    if (next) applyAuto();
  }

  function handleParamChange(key: ParamKey, value: number) {
    if (engine === "local") {
      setLocalParams((p) => ({ ...p, [key]: value }));
      setLocalOverridden((s) => withOverride(s, key as LocalParamKey));
    } else if (isMaxim) {
      setMaximParams((p) => ({ ...p, [key]: value }));
      setMaximOverridden((s) => withOverride(s, key as MaximParamKey));
    } else {
      setBreadParams((p) => ({ ...p, [key]: value }));
      setBreadOverridden((s) => withOverride(s, key as BreadParamKey));
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl">
      <div className="text-center">
        <EngineToggle
          engine={engine}
          onChange={setEngine}
          disabled={busy}
          cloudNote={isSunburst ? STRINGS.generative.label : undefined}
        />
        {engine === "cloud" && cloudPathIsAdminTest && activeCloudPath && (
          <p
            role="status"
            className="mx-auto mt-3 max-w-[60ch] rounded-(--lc-radius) border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-sm font-medium text-amber-200"
          >
            {STRINGS.adminTest.notice(activeCloudPath.id)}
          </p>
        )}
      </div>

      {/* Idle: uploader beside the key-visual banner (kit state 01 — the only
          state where the LCAI marketing graphic appears; dropped on mobile). */}
      {!sourceUrl && (
        <div className="grid items-stretch gap-6 md:grid-cols-[1.05fr_1fr]">
          <ImageUploader onAccepted={handleAccepted} disabled={busy} />
          <img
            src="/images/enhance-idle-banner.jpg"
            alt={STRINGS.page.bannerAlt}
            width={560}
            height={560}
            loading="eager"
            className="hidden h-full min-h-[420px] w-full rounded-xl object-cover md:block"
          />
        </div>
      )}

      {sourceUrl && (
        <div className={cn("grid gap-6", !hideParameterPanel && "md:grid-cols-[minmax(0,1fr)_320px]")}>
          <div className="flex flex-col items-center gap-4">
            {/* A ready Local OR Cloud result swaps the preview for the slider; every other
                state shows the plain preview. The `*ResultReady` flags already narrow the
                respective resultUrl/width/height to non-null. */}
            {localResultReady ? (
              <BeforeAfterSlider
                beforeSrc={sourceUrl}
                afterSrc={resultUrl}
                width={resultWidth}
                height={resultHeight}
                alt={STRINGS.workspace.photoAlt}
              />
            ) : cloudResultReady ? (
              <BeforeAfterSlider
                beforeSrc={sourceUrl}
                afterSrc={cloudShownUrl}
                width={cloudWidth}
                height={cloudHeight}
                alt={STRINGS.workspace.photoAlt}
              />
            ) : (
              <img
                src={sourceUrl}
                alt={STRINGS.workspace.selectedAlt}
                className="max-h-[60vh] w-full rounded-xl object-contain"
              />
            )}

            {/* LOCAL — not yet enhanced */}
            {engine === "local" && !localResultReady && (
              <div className="flex flex-wrap justify-center gap-3">
                <Button
                  type="button"
                  variant="beam"
                  onClick={() => {
                    lastEnhancedRef.current = localParams;
                    void enhancer.enhance(localParams);
                  }}
                  disabled={localProcessing}
                >
                  {localProcessing ? (
                    <span className="flex items-center gap-2">
                      <span className={`size-4 animate-spin rounded-full border-2 ${SPINNER_ON_BEAM}`} />
                      {STRINGS.workspace.enhancing}
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Sparkles className="size-4" />
                      {STRINGS.workspace.enhance}
                    </span>
                  )}
                </Button>
                <Button type="button" variant="lcquiet" onClick={handleReset} disabled={localProcessing}>
                  {STRINGS.workspace.chooseAnother}
                </Button>
              </div>
            )}

            {/* LOCAL — enhanced result (localResultReady narrows resultBlob/downloadName to non-null) */}
            {localResultReady && (
              <div className="flex flex-wrap justify-center gap-3">
                <DownloadButton blob={resultBlob} filename={downloadName} />
                <Button type="button" variant="lcquiet" onClick={handleReset} className="gap-2">
                  <RotateCcw className="size-4" />
                  {STRINGS.workspace.startOver}
                </Button>
              </div>
            )}

            {/* CLOUD — anonymous: prompt to sign in (photo stays loaded) */}
            {engine === "cloud" && !isAuthenticated && (
              <>
                <CloudSignInPrompt />
                <Button type="button" variant="lcquiet" onClick={handleReset}>
                  {STRINGS.workspace.chooseAnother}
                </Button>
              </>
            )}

            {/* CLOUD — signed in, but no active path (or the server couldn't read it):
                the maintenance copy, and create-job is never called. */}
            {engine === "cloud" && isAuthenticated && cloudUnavailable && (
              <div className="flex flex-col items-center gap-3 text-center">
                <p className="max-w-[60ch] text-sm text-(--lc-dim)">{STRINGS.cloudErrors.cloudUnavailable}</p>
                <Button type="button" variant="lcquiet" onClick={handleReset}>
                  {STRINGS.workspace.chooseAnother}
                </Button>
              </div>
            )}

            {/* CLOUD — Sunburst, not yet submitted: the warning and the per-photo consent. */}
            {engine === "cloud" && isAuthenticated && isSunburst && cloudSubmit.status !== "submitted" && (
              <div className="flex max-w-[60ch] flex-col items-center gap-3 text-center">
                <p className="text-xs text-(--lc-dim)">{STRINGS.generative.warning}</p>
                <label className="flex items-start gap-2 text-left text-sm text-(--lc-ink)">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-[#6fe3f2]"
                    checked={sunburstConsent}
                    disabled={cloudSubmitting}
                    onChange={(e) => {
                      setSunburstConsent(e.target.checked);
                    }}
                  />
                  <span>{STRINGS.generative.consent}</span>
                </label>
              </div>
            )}

            {/* CLOUD — signed in, not yet submitted */}
            {engine === "cloud" && isAuthenticated && !cloudUnavailable && cloudSubmit.status !== "submitted" && (
              <div className="flex flex-wrap justify-center gap-3">
                <Button
                  type="button"
                  variant="beam"
                  onClick={submitCloud}
                  disabled={cloudSubmitting || (isSunburst && !sunburstConsent)}
                >
                  {cloudSubmitting ? (
                    <span className="flex items-center gap-2">
                      <span className={`size-4 animate-spin rounded-full border-2 ${SPINNER_ON_BEAM}`} />
                      {STRINGS.workspace.submitting}
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <CloudUpload className="size-4" />
                      {STRINGS.workspace.processWithCloud}
                    </span>
                  )}
                </Button>
                <Button type="button" variant="lcquiet" onClick={handleReset} disabled={cloudSubmitting}>
                  {STRINGS.workspace.chooseAnother}
                </Button>
              </div>
            )}

            {/* CLOUD — submitted. The live pipeline status (pushed via Realtime) drives the
                terminal UX: a spinner while processing, the result download once succeeded
                (the slider is rendered above), or the error + Try again/Start over on
                failure/timeout. `cloudResultReady` narrows cloudBlob/cloudDownloadName to non-null. */}
            {engine === "cloud" && isAuthenticated && cloudSubmit.status === "submitted" && (
              <>
                {cloudResultReady ? (
                  <div className="flex flex-col items-center gap-2">
                    <div className="flex flex-wrap justify-center gap-3">
                      <DownloadButton blob={cloudShownBlob} filename={cloudShownName} />
                      <Button type="button" variant="lcquiet" onClick={handleReset} className="gap-2">
                        <RotateCcw className="size-4" />
                        {STRINGS.workspace.startOver}
                      </Button>
                    </div>
                    {/* Sunburst: the generative-edit warning, beside Download (the original
                        stays in the slider above for comparison). */}
                    {isSunburst && (
                      <p className="max-w-[60ch] text-center text-xs text-(--lc-dim)">{STRINGS.generative.warning}</p>
                    )}
                    {/* MAXIM: the gamma could not be applied, so the raw denoised output is shown and
                        downloaded (plan.md Definitions, "MAXIM result"). */}
                    {isMaxim && cloudShown.fallbackReason !== null && (
                      <p className="max-w-[60ch] text-center text-xs text-(--lc-dim)">
                        {STRINGS.maxim.gammaFallbackNote}
                      </p>
                    )}
                    {/* Compare with the original shown in the slider. Sunburst and MAXIM redraw that
                        photo locally before uploading it. Keep the note outside the slider. */}
                    {sourceDims !== null &&
                      shouldDiscloseResolution({
                        sourceWidth: sourceDims.width,
                        sourceHeight: sourceDims.height,
                        resultWidth: cloudWidth,
                        resultHeight: cloudHeight,
                      }) && (
                        <p className="font-lc-mono text-[11px] tracking-[0.08em] text-[rgba(250,250,252,0.55)]">
                          {STRINGS.workspace.resolutionNote(
                            sourceDims.width,
                            sourceDims.height,
                            cloudWidth,
                            cloudHeight,
                            isSunburst || isMaxim,
                          )}
                        </p>
                      )}
                  </div>
                ) : cloudPhase === "failed" ? (
                  <div className="flex flex-wrap justify-center gap-3">
                    {/* RGBA recovery: flatten alpha → RGB JPEG and re-submit (Phase 2). Bread
                        only: it keys off Bread's torch error text, which a Sunburst or MAXIM row
                        never holds, and both of their redraws already flattened alpha. */}
                    {cloudIsRgbaError && !isSunburst && !isMaxim && (
                      <Button
                        type="button"
                        variant="beam"
                        onClick={() => {
                          void handleConvertToRgb();
                        }}
                        disabled={converting}
                      >
                        {converting ? (
                          <span className="flex items-center gap-2">
                            <span className={`size-4 animate-spin rounded-full border-2 ${SPINNER_ON_BEAM}`} />
                            {STRINGS.workspace.converting}
                          </span>
                        ) : (
                          <span className="flex items-center gap-2">
                            <Sparkles className="size-4" />
                            {STRINGS.workspace.convertToRgb}
                          </span>
                        )}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant={cloudIsRgbaError ? "lcsecondary" : "beam"}
                      disabled={converting}
                      onClick={submitCloud}
                    >
                      <RotateCcw className="size-4" />
                      {STRINGS.workspace.tryAgain}
                    </Button>
                    <Button type="button" variant="lcquiet" onClick={handleReset} disabled={converting}>
                      {STRINGS.workspace.startOver}
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-3 text-center">
                    <p className="flex items-center gap-2 text-sm text-(--lc-dim)">
                      <span className={`size-4 animate-spin rounded-full border-2 ${SPINNER_ON_DARK}`} />
                      {STRINGS.workspace.enhancingInCloud}
                    </p>
                    {/* Progressive cold-start reassurance — only after the wait looks like a model boot. */}
                    {cloudColdStartHint && (
                      <p className="text-xs text-(--lc-faint)">
                        {isSunburst
                          ? STRINGS.generative.slowHint
                          : isMaxim
                            ? STRINGS.maxim.coldStartHint
                            : STRINGS.workspace.coldStartHint}
                      </p>
                    )}
                    {/* Single-job app, no queue: "Start over" mid-processing hard-cancels
                        this run + deletes the uploaded source (change cloud-job-cancel). */}
                    <p className="text-xs text-(--lc-faint)">{STRINGS.workspace.cloudSingleJobHint}</p>
                    <Button type="button" variant="lcquiet" onClick={handleCancelInFlight} className="gap-2">
                      <RotateCcw className="size-4" />
                      {STRINGS.workspace.startOver}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Both engines now have a working panel. Local sliders re-render the
              client result (debounced); Bread sliders/Auto only mutate state and
              ride the next Apply POST — never an on-change request. MAXIM shows one
              gamma slider that never reaches a request: it is applied to the result
              in the browser. Sunburst takes no parameters, so Cloud on that path has
              no panel. */}
          {!hideParameterPanel && (
            <ParameterPanel
              engine={engine}
              params={engine === "local" ? localParams : isMaxim ? maximParams : breadParams}
              ranges={engine === "local" ? PARAM_RANGES.local : isMaxim ? PARAM_RANGES.maxim : PARAM_RANGES.cloud}
              auto={{ on: autoOn, onToggle: handleToggleAuto, onRecalculate: applyAuto }}
              overridden={engine === "local" ? localOverridden : isMaxim ? maximOverridden : breadOverridden}
              onChange={handleParamChange}
              onRestoreAuto={applyAuto}
            />
          )}
        </div>
      )}

      {/* Per-engine error line (a stale error from the inactive engine never shows). */}
      {engine === "local" && enhancer.error && (
        <p className="mt-3 flex items-center justify-center gap-2 text-sm text-(--lc-error)" role="alert">
          <CircleAlert className="size-4 shrink-0" />
          {enhancer.error}
        </p>
      )}
      {/* Submit-stage errors (e.g. upload rejected) and pipeline/timeout/load errors
          never coexist; show whichever is set. */}
      {engine === "cloud" && (convertError ?? cloudSubmit.error ?? cloudError) && (
        <p className="mt-3 flex items-center justify-center gap-2 text-sm text-(--lc-error)" role="alert">
          <CircleAlert className="size-4 shrink-0" />
          {convertError ?? cloudSubmit.error ?? cloudError}
        </p>
      )}
    </div>
  );
}
