// Scenarios of the teamstats.pro Scenario Gallery (like TspMapsClient.ts): the public list, and the URLs of
// one version's files. They come from the game's front (teamstats/front.cjs), which keeps every version it
// ever served, so games and replays on a scenario its author edited or hid still play.
//   /api/tsp/scenarios                           list of the public scenarios
//   /api/tsp/scenarios/<id>/<v>/scenario.json    the document (OpenFront's scenario file, format 2)
//   /api/tsp/scenarios/<id>/<v>/thumb            picture

export interface TspScenarioInfo {
  id: string;
  v: number;
  name: string;
  description: string;
  owner: string;
  w: number;
  h: number;
  nations: number;
  playable: number;
  /** 0 for a free-for-all scenario. */
  teams: number;
  rating: number;
  ratings: number;
  updatedAt: number;
}

export interface TspScenarioList {
  items: TspScenarioInfo[];
  /** The list could not be loaded (not: it is empty). */
  failed: boolean;
  /** teamstats.pro pages, when the front knows the site. */
  gallery: string | null;
  editor: string | null;
}

const FAILED: TspScenarioList = {
  items: [],
  failed: true,
  gallery: null,
  editor: null,
};
const KEEP_MS = 60 * 1000;
let cached: { at: number; list: Promise<TspScenarioList> } | null = null;
const known = new Map<string, TspScenarioInfo>();

export function loadTspScenarios(fresh = false): Promise<TspScenarioList> {
  if (!fresh && cached && Date.now() - cached.at < KEEP_MS) return cached.list;
  const link = (v: unknown) => (typeof v === "string" ? v : null);
  const list = fetch(`/api/tsp/scenarios${fresh ? "?fresh=1" : ""}`, {
    credentials: "same-origin",
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((d): TspScenarioList => {
      if (!Array.isArray(d?.items)) return FAILED;
      const items: TspScenarioInfo[] = d.items;
      for (const it of items) known.set(it.id, it);
      return {
        items,
        failed: d.failed === true,
        gallery: link(d.gallery),
        editor: link(d.editor),
      };
    })
    .catch(() => FAILED);
  const entry = { at: Date.now(), list };
  cached = entry;
  // A failure is asked again by the next caller
  void list.then((l) => {
    if (l.failed && cached === entry) cached = null;
  });
  return list;
}

/** What the last list said about a scenario (its newest version). */
export function tspScenarioInfo(id: string): TspScenarioInfo | undefined {
  return known.get(id);
}

/** How many of its nations the computer plays with `players` in the lobby. */
export function tspScenarioAiNations(id: string, players: number): number {
  return Math.max(0, (known.get(id)?.nations ?? 0) - players);
}

export function tspScenarioUrl(
  id: string,
  version: number,
  file: "scenario.json" | "thumb",
): string {
  return `/api/tsp/scenarios/${encodeURIComponent(id)}/${version}/${file}`;
}
