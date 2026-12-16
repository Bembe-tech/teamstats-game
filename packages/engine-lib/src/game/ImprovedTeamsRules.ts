// TeamStats.Pro "Improved Teams" (GameConfig.improvedTeams): numbers and pure
// rules shared by the engine and the client (Config, overlays). The game-side
// parts (pirates, grudges) are in packages/engine/src/game/ImprovedTeams.ts.

import { GameMapType } from "@openfront/engine-api/game/GameTypes";
import { simpleHash } from "../Util";

export const IMPROVED_TEAMS = {
  /** Start troops multiplier for players and nations (25k -> 37.5k). */
  startTroopsMult: 1.5,
  /** Free cities built on the spawn when the spawn phase ends. */
  startCities: 1,
  /** Smart team bots per team when the host has not picked a number. */
  defaultBotsPerTeam: 3,
  /**
   * Troop ships (troops sent to a mate without a rail link) sail this many
   * times faster than trade ships (1 tile a tick).
   */
  troopShipSpeedMult: 3,
  /**
   * Received troops may push a player above the troop cap. The part above
   * the cap then drains: this share of the excess per second, at least
   * overCapMinDecay troops a second, and there is no troop growth meanwhile.
   */
  overCapDecayPerSecond: 0.02,
  overCapMinDecay: 100,
  /** Smart team bots send a mate at most up to this share of its cap. */
  botDonateFillTo: 1.5,
  /** Most smart team bots per team the host can pick. */
  maxBotsPerTeam: 20,
};

/**
 * Maps made for this mode: two continents (one per team) and pirate nations
 * on the islands between them. Add new ones here; the lobby offers only
 * these while the mode is on and the server swaps any other map for the first.
 */
export const IMPROVED_TEAMS_MAPS: readonly GameMapType[] = [
  GameMapType.PirateSeas,
];

/**
 * Troops a player above the cap loses this tick: overCapDecayPerSecond of the
 * excess per second (at least overCapMinDecay a second), never more than the
 * excess, so the player lands exactly on the cap. Integer result.
 */
export function improvedTeamsOverCapDrain(
  excess: number,
  msPerTick: number,
): number {
  if (excess <= 0) return 0;
  const perSecond = Math.max(
    IMPROVED_TEAMS.overCapMinDecay,
    excess * IMPROVED_TEAMS.overCapDecayPerSecond,
  );
  const drain = Math.max(1, Math.floor((perSecond * msPerTick) / 1000));
  return Math.min(Math.ceil(excess), drain);
}

/**
 * True when the two team spawn areas are swapped (Red on the right side).
 * "random" hashes the human player ids, so every client gets the same answer
 * (GameImpl.teamSpawnArea in the engine, SpawnAreaOverlay in the client).
 */
export function improvedTeamsSwapSides(
  sides: "red_left" | "red_right" | "random" | null | undefined,
  humanIds: readonly string[],
): boolean {
  if (sides === "red_right") return true;
  if (sides !== "random") return false;
  const ids = [...humanIds].sort();
  return simpleHash(ids.join(",")) % 2 === 1;
}

export function isImprovedTeamsMap(map: GameMapType | string): boolean {
  return (IMPROVED_TEAMS_MAPS as readonly string[]).includes(map);
}

/**
 * Submarines (only in this mode). Built at a port like a warship. Under water:
 * only the owner's team and allies see them. Enemies see a submarine only
 * while one of their own submarines is within sonar range of it, and then the
 * two can torpedo each other. Submarines torpedo enemy troop boats and, when
 * the owner turns on "sink trade", enemy trade ships (sunk, never captured).
 * Warships, SAMs and defense posts can't target them.
 */
export const SUBMARINE = {
  /** First submarine costs this, every next one this much more... */
  cost: 300_000,
  /** ...up to this price. */
  maxCost: 1_200_000,
  maxHealth: 600,
  /** Tiles: an enemy submarine this close is detected (both ways). */
  sonarRange: 70,
  /** Tiles: how far a torpedo is fired. */
  torpedoRange: 55,
  /** Ticks between torpedoes (troop boats need no reload, like warships). */
  reloadTicks: 25,
  /** Tiles around the ordered spot that the submarine lurks in. */
  lurkRadius: 12,
  /** Atom bombs only (no hydrogen bomb, no MIRV): how far from the submarine. */
  nukeRange: 120,
  /** Ticks before a submarine can launch its next atom bomb (60 s). */
  nukeReloadTicks: 600,
  /** Ticks a launch reveals the submarine to everyone (10 s). */
  revealTicks: 100,
};

/** A submarine that launched an atom bomb is seen by everyone for a while. */
export function submarineRevealed(
  launchTicks: readonly number[],
  now: number,
): boolean {
  const last = launchTicks[launchTicks.length - 1];
  return last !== undefined && now - last < SUBMARINE.revealTicks;
}
