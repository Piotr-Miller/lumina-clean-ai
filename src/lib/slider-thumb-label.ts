/**
 * The accessible name of one slider thumb. Every thumb carries role="slider", so each
 * needs its own name (change `cloud-e2e-teardown-guards`, Phase 1).
 *
 * - One thumb keeps the caller's name unchanged.
 * - Two thumbs with a name get "<name>, minimum" and "<name>, maximum".
 * - Three or more get "<name>, value N of M".
 * - Several thumbs and no name give `undefined`. The caller must then omit the prop:
 *   an explicit `aria-label={undefined}` erases Radix's own "Minimum"/"Maximum" or
 *   "Value N of M".
 */
export function sliderThumbLabel(label: string | undefined, index: number, count: number): string | undefined {
  if (count === 1) return label;
  if (label === undefined) return undefined;
  if (count === 2) return index === 0 ? `${label}, minimum` : `${label}, maximum`;
  return `${label}, value ${index + 1} of ${count}`;
}
