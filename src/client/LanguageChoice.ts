// TeamStats.Pro (Bembe 2026-12-26): English and our own Polish, picked with EN | PL on the home page.
// The other translation files are OpenFront's: they lack our screens and carry its name, so they are
// not offered. Another language of ours = a file in resources/lang/teamstats/ and its code here
// (texts missing there show in English).
export const OWN_LANGUAGES = ["en", "pl"] as const;
export type OwnLanguage = (typeof OWN_LANGUAGES)[number];

/** The language to show: the player's choice, else the browser's, else English. */
export function pickLanguage(
  saved: string | null,
  browser: string,
): OwnLanguage {
  const own = (tag: string | null) =>
    OWN_LANGUAGES.find((l) => l === tag?.toLowerCase().split("-")[0]);
  return own(saved) ?? own(browser) ?? "en";
}
