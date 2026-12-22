/**
 * Pure helpers for the parameter panel (S-12) — DOM-free so they're unit-tested
 * under vitest's `node` environment. Keep all panel value math here.
 */
import type { CloudPathMode } from "@/lib/cloud-path-mode";
import type { BreadParams, EngineId, LocalParams, LumaStats, MaximParams } from "@/lib/engines/types";

/** Slider range descriptor (a slice of `PARAM_RANGES`). */
export interface ParamRange {
  min: number;
  max: number;
  step: number;
  default: number;
}

/** Clamp a raw slider value into its range (defensive; Radix also clamps). */
export function clampParamValue(value: number, range: Pick<ParamRange, "min" | "max">): number {
  if (!Number.isFinite(value)) return range.min;
  return Math.min(Math.max(value, range.min), range.max);
}

/**
 * Format a parameter value for display, with decimals inferred from the step:
 * step ≥ 0.1 → 1 decimal (e.g. blur 1.2); finer steps → 2 decimals (gamma 1.05).
 */
export function formatParamValue(value: number, step: number): string {
  const decimals = step >= 0.1 ? 1 : 2;
  return value.toFixed(decimals);
}

/** Parameter keys, per engine — the panel iterates these. */
export type LocalParamKey = keyof LocalParams;
export type BreadParamKey = "gamma" | "strength";
export type MaximParamKey = keyof MaximParams;
export type ParamKey = LocalParamKey | BreadParamKey | MaximParamKey;

/** The parameter set the panel shows: Local's, Bread's or MAXIM's (gamma only). */
export type PanelParams = LocalParams | BreadParams | MaximParams;

/** Return a new override set with `key` added (immutable; never mutates input). */
export function withOverride<K extends string>(prev: ReadonlySet<K>, key: K): Set<K> {
  const next = new Set(prev);
  next.add(key);
  return next;
}

/**
 * Type guard: does a params object carry Bread's `provisional` flag? MAXIM's gamma-only set is
 * not Bread's, so the Provisional note never shows on the MAXIM path.
 */
export function isBreadParams(params: PanelParams): params is BreadParams {
  return "strength" in params;
}

/**
 * Whether MAXIM's exact Auto sample runs: the full-size read through the Pillow-exact Lanczos
 * port, about a second on a desktop and longer on a phone. Only on the MAXIM path with the Cloud
 * engine selected (change `maxim-cloud-path`, Phase 4 review F1), so Local and signed-out
 * visitors never pay for it and Local's first Auto render is never held back.
 */
export function needsMaximSample(mode: CloudPathMode, engine: EngineId): boolean {
  return mode === "maxim" && engine === "cloud";
}

/** MAXIM's exact Auto sample for one photo; `stats: null` records a sample that failed. */
export interface MaximSample {
  url: string;
  stats: LumaStats | null;
}

/**
 * The stats MAXIM's Auto gamma is computed from: the exact sample when it ran and succeeded for
 * this photo, otherwise the canvas sample (`sampleImageLuma`), whose Auto gamma may sit one p50
 * level from it (plan.md Phase 4, owner decision 2026-12-22). Never another photo's sample, and
 * never a stale value after a failure (Phase 4 review F2).
 */
export function maximAutoStats(sample: MaximSample | null, sourceUrl: string, canvas: LumaStats): LumaStats {
  return sample?.url === sourceUrl && sample.stats ? sample.stats : canvas;
}
