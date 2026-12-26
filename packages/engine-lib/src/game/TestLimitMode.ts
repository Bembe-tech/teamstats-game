// TeamStats.Pro "TeamStats Test Limit" (GameConfig.testLimit).
//
// A stress-test mode: always the World 10000 map (10000 x 5000 tiles) with up
// to 1000 AI nations, and an engine that cuts corners so it still runs
// smoothly. Only single player and private lobbies (Config.testLimit() is
// off in public games). Turning the mode on (HostLobbyModal card,
// SinglePlayerModal option; server ConfigPatch locks the map) sets the nation
// count; the numbers below decide how much work the
// simulation skips. Everything here is deterministic (same on every client).
import {
  Difficulty,
  GameMapSize,
  GameMapType,
} from "@openfront/engine-api/game/GameTypes";

export const TEST_LIMIT = {
  /** The only map of the mode. */
  map: GameMapType.World10000,
  mapSize: GameMapSize.Normal,
  /** Nations when the host leaves the count on default. */
  defaultNations: 1000,
  /** Tribes and nation difficulty set when the mode is turned on (Bembe 12-20). */
  defaultTribes: 400,
  defaultDifficulty: Difficulty.Hard,

  // ── Nation AI (NationExecution) ──
  /** Nations think this many times slower (attack/build decisions). */
  nationRateMult: 2,
  /** Targets a nation checks a way to (boat route search) per kind of attack. */
  nationReachTries: 10,
  /** Embargo bookkeeping (loops over every player) on every Nth decision. */
  embargoEvery: 8,
  /** Warship/boat tracking every N ticks instead of every tick. */
  shipTrackingEvery: 10,
  /** Nations never plan MIRVs (the planner scans every player each decision). */
  nationMirvs: false,
  /** Which nations share a sea (port planning) rebuilt every N ticks (normal 30). */
  sharedWaterTicks: 150,
  /** ...re-scanned in this many slices of players, one slice per build. */
  sharedWaterSlices: 10,
  /** Nations send no casual emojis. */
  nationEmojis: false,

  // ── Territory (PlayerExecution) ──
  /**
   * Land attacks take land in aligned blocks of this many tiles per side
   * (2 = 2x2): one queue entry, neighbour scan and battle calculation per
   * block instead of per tile. Losses and speed scale with the tiles taken,
   * so attacks move and cost the same as tile by tile.
   */
  conquestBlock: 2,
  /** Surrounded-land check (flood fill of the whole territory) every N ticks (normal 20). */
  clusterCalcTicks: 100,
  /** Small players (< 100 tiles) are checked every N ticks instead of every tick. */
  smallClusterCalcTicks: 10,

  // ── Updates for the screen (GameRunner) ──
  /** Name boxes of all players recomputed every N ticks (normal 30). */
  namePlacementTicks: 100,
} as const;

export function isTestLimitMap(map: GameMapType): boolean {
  return map === TEST_LIMIT.map;
}
