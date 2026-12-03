/** Highest job cap the admin panel and its API accept. */
export const MAX_ADMIN_CAP = 1_000_000;

/** Blank means unrestricted. Invalid text remains distinct from an empty cap. */
export function parseAdminCap(text: string): number | null | undefined {
  const value = text.trim();
  if (value === "") return null;
  if (!/^\d+$/.test(value)) return undefined;
  const cap = Number(value);
  return cap <= MAX_ADMIN_CAP ? cap : undefined;
}
