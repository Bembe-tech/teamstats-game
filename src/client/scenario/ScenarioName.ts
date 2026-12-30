/**
 * A scenario's name and thumbnail, for the lobby cards and lists. Kept apart
 * from the loader so the homepage can name a scenario lobby without loading
 * it. TeamStats.Pro: scenarios come from our own Scenario Gallery.
 */

import {
  loadTspScenarios,
  tspScenarioInfo,
  tspScenarioUrl,
} from "../TspScenariosClient";

// Names of scenarios loaded here, which the public list may no longer have.
const loadedNames = new Map<string, string>();
// When an id the list didn't have was last asked for: the lobby lists
// re-render on every update.
const asked = new Map<string, number>();
const SCENARIO_NAME_RETRY_MS = 30_000;

export function rememberScenarioName(id: string, name: string): void {
  loadedNames.set(id, name);
}

/**
 * A scenario's name, or undefined until it is known: `onLoaded` runs once it
 * is, so the caller can re-render. Safe to call every render.
 */
export function publishedScenarioName(
  id: string,
  onLoaded: () => void,
): string | undefined {
  const name = loadedNames.get(id) ?? tspScenarioInfo(id)?.name;
  if (name !== undefined) return name;
  if (Date.now() - (asked.get(id) ?? -Infinity) < SCENARIO_NAME_RETRY_MS) {
    return undefined;
  }
  asked.set(id, Date.now());
  void loadTspScenarios().then(() => {
    if (tspScenarioInfo(id) !== undefined) onLoaded();
  });
  return undefined;
}

/**
 * For an `<img>`'s load and error events: a thumbnail that isn't there shows
 * nothing. Lit reuses the element for the next one, so a load shows it again.
 */
export function showThumbnail(e: Event): void {
  (e.target as HTMLElement).style.visibility =
    e.type === "error" ? "hidden" : "";
}

/** A version's thumbnail, for an `<img>`; it may 404. */
export function scenarioThumbnailUrl(id: string, version: number): string {
  return tspScenarioUrl(id, version, "thumb");
}
