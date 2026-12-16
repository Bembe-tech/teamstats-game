import type { WorkforceView } from "@openfront/engine-api/game/TspViews";
export type { WorkforceView } from "@openfront/engine-api/game/TspViews";
// TeamStats.Pro "Troops and Workers": numbers shared by the engine and the
// client (see packages/engine/src/game/Workforce.ts).

export const WORKFORCE = {
  /** Starting troop ratio (%) for everyone; bots and nations keep it. */
  startPercent: 70,
  /** Gold per tick = goldFactor * workers^goldExponent (old OpenFront). */
  goldFactor: 0.045,
  goldExponent: 0.7,
  /** Max share of the population cap moved between troops and workers per tick. */
  adjustShareOfCap: 1 / 1000,
  /** Troops become workers this many times faster than the other way round. */
  downSpeed: 5,
  /** How often (ticks) the workers count is sent to the client view. */
  viewEveryTicks: 10,
} as const;
