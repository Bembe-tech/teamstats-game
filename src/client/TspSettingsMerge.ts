// TeamStats.Pro settings sync (TspProfile.ts): what the account and this browser add up to.
export type SettingsMap = Record<string, string>;

/**
 * `base` is what this browser and the account last agreed on. A setting changed here since then keeps the value
 * from here, also when it was removed; every other one is the account's, so a change made on another device (or
 * here, but not saved in time) is not lost. No base (first login in this browser): the account's settings.
 */
export function mergeSettings(
  base: SettingsMap | null,
  local: SettingsMap,
  account: SettingsMap,
): SettingsMap {
  if (base === null) return { ...account };
  const out: SettingsMap = {};
  for (const k of new Set([...Object.keys(local), ...Object.keys(account)])) {
    const v = local[k] !== base[k] ? local[k] : account[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}
