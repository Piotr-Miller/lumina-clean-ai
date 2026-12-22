/**
 * MAXIM (Replicate) input mapping — a pure, dependency-free module.
 *
 * Shared verbatim across the Deno boundary, like `bread.ts`: imported by both
 * the Astro app / Vitest (`@/lib/services/maxim`) and the Supabase Edge
 * Function (relative path). Keep it free of `@/` imports and of any
 * npm-/Deno-specific API so it resolves cleanly in every context (lesson #4 —
 * no `astro:env`, no Deno globals).
 *
 * The model, the version and the long-edge bound are the recipe the owner rated
 * blind on 2026-12-22 (change `maxim-cloud-path`, `evaluations/verify.md`): one
 * "Image Denoising" call on a browser-redrawn PNG whose long edge is at most
 * 1536 px.
 */

/**
 * Pinned `google-research/maxim` model version: Replicate's only listed
 * version, created 2022-04-23 (`scripts/spikes/maxim-denoise.py`, API read
 * 2026-12-13). Never hand-edit it to follow "latest".
 */
export const MAXIM_VERSION = "494ca4d578293b4b93945115601b6a38190519da18467556ca223d219c3af9f9";

/** The MAXIM task the path runs. The model card offers several; only this one was rated. */
export const MAXIM_MODEL = "Image Denoising";

/**
 * The browser's upload bound: the long edge becomes `min(MAXIM_MAX_LONG_EDGE,
 * source long edge)`. Fixed at Bread's 1536 so a warm instance sees few padded
 * shapes (plan, "Critical Implementation Details").
 */
export const MAXIM_MAX_LONG_EDGE = 1536;

/** Shape of MAXIM's prediction `input` object. */
export interface MaximInput {
  model: typeof MAXIM_MODEL;
  image: string;
}

/**
 * Map a fetchable source image URL to MAXIM's prediction input. `imageUrl` is a
 * short-TTL signed READ URL for the private source object (Replicate fetches it
 * directly). MAXIM takes no per-job parameters: the gamma is applied in the
 * browser after the result arrives.
 */
export function buildMaximInput(imageUrl: string): MaximInput {
  return { model: MAXIM_MODEL, image: imageUrl };
}
