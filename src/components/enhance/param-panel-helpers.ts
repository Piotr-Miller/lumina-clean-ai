/**
 * Pure helpers for the parameter panel (S-12) — DOM-free so they're unit-tested
 * under vitest's `node` environment. Keep all panel value math here.
 */
import type { BreadParams, EngineId, LocalParams, MaximParams } from "@/lib/engines/types";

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

/** Where the photo's Auto sample stands (`useAutoSample`): no photo, running, or landed. */
export type AutoSampleStatus = "idle" | "analyzing" | "ready";

/**
 * Whether Enhance (Local) or Process with Cloud AI (Bread, MAXIM) waits for the Auto sample
 * (plan.md Definitions, "Enhance waits for Auto"): only while Auto is on and the current photo's
 * sample has not landed. With Auto off nothing waits, and Sunburst takes no parameters, so it
 * never waits either.
 */
export function waitsForAutoSample({
  autoOn,
  status,
  engine,
  isSunburst,
}: {
  autoOn: boolean;
  status: AutoSampleStatus;
  engine: EngineId;
  isSunburst: boolean;
}): boolean {
  if (!autoOn || status !== "analyzing") return false;
  return !(engine === "cloud" && isSunburst);
}

/**
 * Auto's recommendation, keeping each value the user already set by hand. Auto lands after the
 * photo's sample, so a slider moved while it ran must not jump back (the rule MAXIM's late exact
 * sample followed, change `maxim-cloud-path`). Keys of another engine are ignored.
 */
export function withAutoKeepingOverrides<P extends object>(
  recommended: P,
  current: P,
  overridden: ReadonlySet<string>,
): P {
  const next = { ...recommended };
  for (const key of overridden) {
    if (key in current) {
      (next as Record<string, unknown>)[key] = (current as Record<string, unknown>)[key];
    }
  }
  return next;
}
