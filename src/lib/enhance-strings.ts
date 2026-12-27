/**
 * Single source of user-facing copy for the Enhance surface (screen `/`).
 *
 * i18n-readiness (change `enhance-ui-refresh`): the later DE/PL localization
 * slice localizes this screen by editing/branching THIS module only — no JSX
 * re-touching. Every value is byte-identical to the inline literal it replaced.
 *
 * ⚠️ Several values are load-bearing for the Playwright E2E specs, which match
 * them verbatim via getByRole/getByLabel/getByText (see the "E2E locator
 * contract" freeze list in context/archive/2026-06-30-enhance-ui-refresh/plan.md). Do not
 * reword without updating the specs in the same change.
 *
 * Plain TS with no `astro:env` imports — importable from Astro frontmatter,
 * React islands, lib services, and Vitest alike (see lessons.md on module
 * loading). Internal Error messages that never reach the UI (e.g. "Image
 * failed to decode.") deliberately stay at their throw sites.
 */

import { cloudPathMode } from "@/lib/cloud-path-mode";
import type { ActiveCloudPath } from "@/types";
export const STRINGS = {
  /** `src/pages/index.astro` — page shell. */
  page: {
    title: "LuminaClean AI — fix your night photos",
    /** E2E freeze: heading role. */
    heading: "Fix your night photos",
    subtitle: "Upload a dark, grainy shot and brighten it instantly — right in your browser. No account needed.",
    /** Idle-state key-visual banner (enhance-ui-refresh kit, state 01). */
    bannerAlt: "LuminaClean AI — from noise to perfection",
  },

  /**
   * `src/pages/index.astro` — below-the-fold content sections (change
   * landing-content, Phase 3). Static SSR copy for How-it-works, FAQ (native
   * `<details>`), and the guide teasers. Teaser title/cover/reading-time come
   * from the `guides` content collection; only the teaser blurb + section
   * chrome live here. Not E2E-frozen (static content carries no risk-map row).
   */
  landing: {
    howItWorks: {
      heading: "How it works",
      lede: "The two engines, the controls, and what's free — with the finer details waiting in tooltips right at each control.",
      cards: [
        {
          kicker: "Engines",
          title: "Local vs Cloud AI",
          body: "Local brightens instantly in your browser — nothing is uploaded. Cloud AI sends the photo to a night-photo model for a visibly cleaner result (free account required).",
        },
        {
          kicker: "Controls",
          title: "Sliders + Auto",
          body: "Auto reads your photo and sets the sliders; drag any of them to take over. Every slider explains itself when you hover or focus it.",
        },
        {
          kicker: "Cost",
          title: "What's free?",
          body: "Local is free and unlimited. Cloud AI is free within a small daily community limit — sliders never trigger processing; only the explicit process button does.",
        },
      ],
    },
    faq: {
      heading: "FAQ",
      items: [
        {
          q: "Is my photo uploaded anywhere?",
          a: "With the Local engine — never; everything happens in your browser. With Cloud AI the photo is uploaded over an encrypted connection and processed; the uploaded photo is automatically deleted within 24 hours and the result within 7 days. Details are in the privacy notice at /privacy.",
        },
        {
          q: "Why does Cloud AI need an account?",
          a: "Cloud processing costs real GPU time. A free account plus a shared daily limit keeps it free for everyone.",
        },
        {
          q: "Which files can I upload?",
          a: 'JPG or PNG up to 25 MB. HEIC and RAW support is coming soon. PNGs with transparency get a one-click "Convert to RGB and try again" helper for the cloud model.',
        },
        {
          q: "Why did my first cloud photo take a few minutes?",
          a: "After a quiet period the AI model boots from cold — the first run can take a few minutes; the next ones finish in seconds.",
        },
        {
          q: "Can I process more than one photo at once?",
          a: "No — Cloud AI works on one photo at a time and there's no queue. Starting a new photo leaves the current run behind, but it may still finish on our servers and count toward the day's shared cloud limit — so download your result before you switch.",
        },
      ],
    },
    guides: {
      heading: "Learn the craft",
      lede: "Three evergreen guides — also the SEO surface of the landing.",
      readLink: "Read the guide →",
      /** Teaser order + slug→blurb map; title/cover/min read come from the collection. */
      order: ["what-ruins-night-photos", "shoot-better-night-photos", "shooting-in-difficult-light"],
      teasers: {
        "what-ruins-night-photos":
          "Noise, underexposure, motion blur: which of the three your editor can rescue, and which you have to avoid at capture time.",
        "shoot-better-night-photos":
          "Brace, expose for the highlights, skip digital zoom, let night mode finish — practical habits that beat any filter.",
        "shooting-in-difficult-light":
          "Backlight, harsh sun, mixed colour, high contrast: name the light you're standing in, and the one move that saves the shot follows.",
      },
    },
  },

  /** `EngineToggle.tsx`. */
  engine: {
    /** E2E freeze: group aria-label. */
    groupLabel: "Processing engine",
    local: "Local",
    /** E2E freeze: button name. */
    cloud: "Cloud AI",
  },

  /**
   * The Sunburst path (change `gpt-image-26-sunburst-delivery`): shown only while
   * the active Cloud AI path is `sunburst`. NEW keys; no frozen locator moves.
   */
  generative: {
    /** Beside the frozen "Cloud AI" button, never inside its accessible name. */
    label: "Generative edit",
    /** The per-photo consent checkbox's label. */
    consent: "Send this photo to OpenAI for a generative edit. I'll be asked again for each new photo.",
    /** Owner decision 2026-12-04, round 2 — verbatim. Shown before upload and beside Download. */
    warning:
      "Cloud AI may redraw faces, change or invent text, add or remove details, and shift colours. Compare with your original before downloading.",
    /** Replaces the cold-boot hint on this path: there is no model boot to wait for. */
    slowHint: "Cloud AI redraws the whole photo. This can take a little while.",
  },

  /**
   * The MAXIM path (change `maxim-cloud-path`): shown only while the active Cloud AI path's
   * provider is `replicate-maxim`. NEW keys; no frozen locator moves.
   */
  maxim: {
    /** Replaces the cold-boot hint: one cold MAXIM call took 460 s, and the watchdog allows 600 s. */
    coldStartHint: "After a quiet period the first run can take up to about 8 minutes.",
    /** Beside Download when the brightness could not be applied and the raw MAXIM result is shown (Phase 5). */
    gammaFallbackNote:
      "The brightness adjustment couldn't be applied in your browser, so this is the denoised photo without it.",
  },

  /**
   * The admin test path (change `cloud-admin-test-path`): shown only to a maintainer
   * (`ADMIN_USER_IDS`) while the page shows the path set in `/admin/cloud` instead of the
   * public active one. NEW keys; no frozen locator moves.
   */
  adminTest: {
    /** Under the engine toggle while Cloud AI is selected. Names the path the job will run on. */
    notice: (pathId: string) => `Admin test path: ${pathId}. Only admins see this; jobs count toward every cap.`,
  },

  /** `ImageUploader.tsx`. */
  uploader: {
    ctaStrong: "Click to upload",
    ctaRest: "or drag & drop",
    constraints: "JPG or PNG · up to 25 MB",
    /** E2E freeze: file-input aria-label. */
    inputLabel: "Upload an image",
  },

  /** `BeforeAfterSlider.tsx`. */
  slider: {
    /** E2E freeze: slider aria-label. */
    ariaLabel: "Before and after comparison — drag or use arrow keys to compare",
    /** E2E freeze (chroma spec): img name derives as `"Your photo — enhanced"`. */
    enhancedAlt: (alt: string) => `${alt} — enhanced`,
    enhancedFallback: "Enhanced result",
    originalAlt: (alt: string) => `${alt} — original`,
    originalFallback: "Original",
    /** Decorative corner chips on the comparison stage (kit states 04/08). */
    beforeLabel: "Before",
    afterLabel: "After",
  },

  /** `EnhanceWorkspace.tsx` — actions, statuses, alts. */
  workspace: {
    photoAlt: "Your photo",
    selectedAlt: "Selected photo",
    /** E2E freeze: button name (the "photo loaded" signal). */
    enhance: "Enhance",
    enhancing: "Enhancing…",
    /** Shown on Enhance and Process with Cloud AI while Auto's sample runs (change `local-auto-deterministic-sample`). */
    analyzing: "Analyzing photo…",
    chooseAnother: "Choose another",
    /** E2E freeze: button name. */
    startOver: "Start over",
    submitting: "Submitting…",
    /** E2E freeze: button name. */
    processWithCloud: "Process with Cloud AI",
    converting: "Converting…",
    convertToRgb: "Convert to RGB and try again",
    /** E2E freeze: button name. */
    tryAgain: "Try again",
    /** E2E freeze: processing status line (asserted visible, then gone). */
    enhancingInCloud: "Enhancing in the cloud…",
    coldStartHint: "The first run after idle can take a few minutes.",
    /** Shown during cloud processing (change `cloud-job-cancel`): Start over now hard-cancels the running job AND deletes the uploaded source; a job already claimed for the provider call (`provider_called_at` set) counts toward the shared caps even when canceled, while one still queued does not — hence "may" (honest framing; change `cloud-ai-provider-seam`). */
    cloudSingleJobHint:
      "One photo at a time (no queue). Start over cancels this cloud job and deletes the photo you uploaded — if processing already began, it may still count toward today's shared cloud limit.",
    convertFailed: "We couldn't convert this image. Please try another photo.",
    /**
     * Shown beside Download when the result is smaller. Sunburst and MAXIM redraw the photo
     * before upload, so the size shown is the original's, not the upload's.
     */
    resolutionNote: (
      sourceWidth: number,
      sourceHeight: number,
      resultWidth: number,
      resultHeight: number,
      resizedBeforeUpload: boolean,
    ) =>
      `${resizedBeforeUpload ? "Original" : "Uploaded"} ${String(sourceWidth)}×${String(sourceHeight)} · result ${String(resultWidth)}×${String(resultHeight)}`,
  },

  /** `CloudSignInPrompt.tsx` — the anonymous Cloud gate. */
  signInPrompt: {
    /** E2E freeze: heading (seed spec asserts visible for anon, gone signed-in). */
    heading: "Sign in to use Cloud AI",
    body: "Cloud AI delivers a noticeably cleaner result than the local engine. Sign in (or create a free account) to process this photo in the cloud — your photo stays loaded.",
    signIn: "Sign in",
    createAccount: "Create account",
  },

  /** `DownloadButton.tsx`. */
  download: {
    /** E2E freeze: button name. */
    button: "Download",
  },

  /** `ParameterPanel.tsx` (S-12). */
  panel: {
    heading: "Adjustments",
    auto: "Auto",
    autoOn: "on",
    autoOff: "off",
    adjusted: "· adjusted",
    recalculate: "Recalculate",
    restoreAuto: "Restore Auto",
    provisionalNote: "Provisional — Cloud Auto values are conservative estimates and may be refined.",
    paramLabels: {
      gamma: "Brightness (gamma)",
      blur: "Smoothing (blur)",
      strength: "Denoise strength",
    },
    /**
     * Option tooltips (Phase 4) — one-sentence explainers in the landing
     * How-it-works voice, keyed by param key plus the Auto chip. NOT E2E-frozen
     * (the `paramLabels` / Slider aria-labels above are the frozen contract).
     */
    tooltips: {
      gamma:
        "Lifts shadows to brighten the shot without blowing out the highlights — Auto picks a starting value from your photo.",
      blur: "Smooths away grain with a gentle blur; too much softens real detail, so Auto keeps it light.",
      strength:
        "How hard the cloud AI denoises — higher clears more grain but can flatten fine texture, so it stays conservative.",
      auto: "Reads your photo and sets every slider for you; nudge any slider to take over, or Recalculate to let Auto try again.",
    },
  },

  /** `useLocalEnhance.ts` — Local engine failures. */
  localErrors: {
    tooLarge: (maxDimension: number) =>
      `This photo is too large to process in your browser (max ${String(maxDimension)}×${String(maxDimension)} px) — try a smaller copy.`,
    genericFailure:
      "We couldn't process this image — it may be corrupted or in an unsupported format. Try another photo.",
  },

  /** `useCloudSubmit.ts` — submit-stage failures. */
  cloudSubmitErrors: {
    noFile: "Choose a photo first.",
    genericFailure: "Couldn't submit to Cloud AI. Please try again.",
  },

  /**
   * `cloud-job-decisions.ts` + `useCloudJob.ts` — pipeline failure copy.
   * Re-exported by `cloud-job-decisions.ts` under its original names
   * (TIMEOUT_MESSAGE, …) so tests and consumers keep their imports.
   */
  cloudErrors: {
    /** E2E freeze: stall spec asserts this exact alert text. */
    timeout: "Cloud processing took too long. Please try again.",
    genericFailed: "Cloud processing failed. Please try again.",
    providerRateLimited: "Cloud AI is busy right now — please try again in a moment, or switch to the Local engine.",
    rgbaAlpha: "This image has a transparency layer the cloud model can't read. Convert it to RGB and try again.",
    resultLoad: "The enhanced result couldn't be loaded. Please try again.",
    /**
     * Page copy for a `canceled` row (change `cloud-job-cancel`). Rarely seen — the
     * workspace resets optimistically on cancel. The row itself holds the
     * `canceled` record sentence from `JOB_FAILURE_RECORD`, not this text.
     */
    canceled: "You canceled this job.",
    /** Sunburst `moderation_blocked` — owner decision 2026-12-04, round 2, verbatim. Try again stays offered. */
    moderationBlocked:
      "The provider's safety filter blocked this result. It sometimes happens with ordinary photos. You can try again (it counts toward today's limit) or use the Local engine.",
    /** Sunburst `provider_billing_limit`: every job fails until the owner raises the limit. */
    providerBillingLimit: "Cloud AI is temporarily unavailable. Please use the Local engine.",
    /** Sunburst `provider_timeout` (the 120 s abort): the same copy as the watchdog's timeout. */
    providerTimeout: "Cloud processing took too long. Please try again.",
    /** No active Cloud AI path (or the page could not read it): the `cloud_paused` body's text. */
    cloudUnavailable:
      "Cloud AI is temporarily unavailable due to maintenance. Please use the Local engine in the meantime.",
  },

  /** `cloud-upload.client.ts` — create-job route + signed-upload failures. */
  uploadErrors: {
    route: {
      unauthorized: "Please sign in to use Cloud AI.",
      invalid_body: "This photo can't be sent to Cloud AI — please use a JPG or PNG.",
      daily_cap_reached: "The daily Cloud AI limit has been reached. Try the Local engine, or come back tomorrow.",
      monthly_cap_reached: "The monthly Cloud AI limit has been reached. Please use the Local engine until next month.",
      cloud_paused:
        "Cloud AI is temporarily unavailable due to maintenance. Please use the Local engine in the meantime.",
      internal_error: "Cloud processing is temporarily unavailable. Please try again.",
    },
    /**
     * The create-job 400 for a missing or malformed `pathId`: the page predates
     * the current contract. Byte-identical to the server's message
     * (`cloud-create-job.handler.ts`), which is how the client tells it apart
     * from the format `invalid_body` (pinned by a parity test).
     */
    stalePage: "This page is out of date. Reload it and try again.",
    genericRoute: "Couldn't start Cloud processing. Please try again.",
    uploadTooLarge: "This photo is too large to upload (max 25 MB). Try a smaller copy.",
    uploadRejected: "The upload link was rejected. Please try again.",
    uploadFailed: "Upload failed. Please try again.",
    network: "Couldn't reach Cloud AI — check your connection and try again.",
    prepareFailed: "Couldn't prepare this photo for Cloud AI. Try a lower-resolution photo or a different browser.",
    /**
     * The Sunburst path's pre-admission refusal (`sunburstUploadPlan`), keyed by
     * the shared size rule's reason. Nothing is uploaded and nothing counts.
     */
    sunburstRefused: {
      aspect:
        "This photo is too long and narrow for Cloud AI: its long side is more than 3 times its short side. Crop it, or use the Local engine.",
      too_small: "This photo is too small for Cloud AI. Try a larger photo, or use the Local engine.",
    },
  },

  /** `image-helpers.ts` — file validation (shared by Local + Cloud submit). */
  fileValidation: {
    heicUnsupported: "HEIC photos aren't supported yet — please convert to JPG or PNG and try again.",
    unsupportedType: "Unsupported file type. Please upload a JPG or PNG image.",
    tooLarge: "This image is too large (max 25 MB). Try a smaller copy.",
  },
} as const;

/**
 * Landing copy that depends on the active Cloud AI path (change
 * `gpt-image-26-sunburst-delivery`, Phase 4). On Sunburst the night-photo-model,
 * GPU-time, cold-boot and Convert-to-RGB wording is untrue. The retention
 * answer names OpenAI's own retention (up to 30 days for abuse monitoring, per
 * its API data controls, checked 2026-12-06 — change `sunburst-beta-privacy`,
 * which replaced the 2026-12-04 decision to withhold it). Any other path, and `null`
 * (no active path, or the read failed), renders the existing text unchanged.
 */
const SUNBURST_LANDING_OVERRIDES = {
  cloudCardBody:
    "Local brightens instantly in your browser — nothing is uploaded. Cloud AI sends the photo to OpenAI for a generative edit that can clean it up further, but may change details (free account required).",
  faq: [
    {
      q: "Is my photo uploaded anywhere?",
      a: "With the Local engine — never; everything happens in your browser. With Cloud AI your browser first redraws the photo as a plain JPEG, without location or camera data, then uploads it over an encrypted connection and sends it to OpenAI for a generative edit. You are asked before each photo is sent. Your uploaded photo is deleted within 24 hours and the result within 7 days; OpenAI does not train on it and may keep it for up to 30 days to monitor abuse. Details are in the privacy notice at /privacy.",
    },
    {
      q: "Why does Cloud AI need an account?",
      a: "Every Cloud AI edit is paid for. A free account plus a shared daily limit keeps it free for everyone.",
    },
    {
      q: "Which files can I upload?",
      a: "JPG or PNG up to 25 MB. HEIC and RAW support is coming soon. For Cloud AI, photos larger than 12 megapixels are scaled down in your browser, and photos more than 3 times longer than they are wide can't be sent.",
    },
    {
      q: "How long does a cloud photo take?",
      a: "Usually under a minute. Cloud AI redraws the whole photo, so it takes longer than the Local engine, and the result is about 3.7 megapixels whatever the size of your upload.",
    },
  ],
} as const;

/**
 * Landing answers that are untrue on the MAXIM path (change `maxim-cloud-path`), keyed by the
 * base FAQ question they replace. Only these two change: the cold boot is longer than on Bread,
 * and Cloud AI's photos are scaled to 1536 px with no Convert-to-RGB helper (it is Bread-only).
 * The other answers, the upload/retention answer included, stay the base text.
 */
const MAXIM_LANDING_OVERRIDES = {
  faqAnswers: {
    "Which files can I upload?":
      "JPG or PNG up to 25 MB. HEIC and RAW support is coming soon. For Cloud AI, photos larger than 1536 px on their long side are scaled down to 1536 px in your browser, so the result is at most 1536 px on its long side.",
    "Why did my first cloud photo take a few minutes?":
      "After a quiet period the AI model boots from cold, so the first run can take up to about 8 minutes. After that a photo usually takes about a minute.",
  },
} as const;

/**
 * The How-it-works cards and FAQ items for the active Cloud AI path (or `null`).
 * Keyed on the provider's mode, like the workspace (final review F4): any
 * generative path gets the Sunburst wording, which names OpenAI, and any
 * `replicate-maxim` path the MAXIM answers. Bread, no path and an unknown
 * provider render the existing text unchanged.
 */
export function landingCopyFor(activeCloudPath: Pick<ActiveCloudPath, "provider"> | null) {
  const { howItWorks, faq } = STRINGS.landing;
  const mode = cloudPathMode(activeCloudPath);
  if (mode === "maxim") {
    const answers: Readonly<Record<string, string>> = MAXIM_LANDING_OVERRIDES.faqAnswers;
    return {
      cards: howItWorks.cards,
      faqItems: faq.items.map((item) => (Object.hasOwn(answers, item.q) ? { q: item.q, a: answers[item.q] } : item)),
    };
  }
  if (mode !== "generative") {
    return { cards: howItWorks.cards, faqItems: faq.items };
  }
  const [engines, ...restCards] = howItWorks.cards;
  // The last base item (one photo at a time) holds on every path.
  const queueItem = faq.items[faq.items.length - 1];
  return {
    cards: [{ ...engines, body: SUNBURST_LANDING_OVERRIDES.cloudCardBody }, ...restCards],
    faqItems: [...SUNBURST_LANDING_OVERRIDES.faq, queueItem],
  };
}
