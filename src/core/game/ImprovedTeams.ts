// TeamStats.Pro "Improved Teams" (GameConfig.improvedTeams).
//
// A team mode with extra help for playing together:
// - arrows on the map show who attacks whom and who sends troops and gold to
//   whom (client: src/client/TeamArrowsOverlay.ts, purely visual),
// - every player and nation starts with a city already built on its spawn
//   and with more troops (ImprovedTeamsExecution, Config.startManpower).

import { Game, Player, PlayerID, PlayerType } from "./Game";

export const IMPROVED_TEAMS = {
  /** Start troops multiplier for players and nations (25k -> 37.5k). */
  startTroopsMult: 1.5,
  /** Free cities built on the spawn when the spawn phase ends. */
  startCities: 1,
};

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

/**
 * Pirates (only in this mode): the map's nations become pirates on their own
 * team. They start with a port, two warships and a big treasury, never attack
 * first and never capture trade ships. Whoever attacks a pirate is marked for
 * a while: pirates fight back on land and their warships sink that player's
 * boats and warships. Conquering a pirate gives its whole treasury (normal
 * nation conquest gold), which grows every minute.
 */
export const PIRATES = {
  /** Gold in the treasury when the spawn phase ends. */
  startTreasury: 1_000_000,
  /** Added to the treasury every minute. */
  treasuryPerMinute: 50_000,
  /** Free warships at the free port. */
  startWarships: 2,
  /** Ticks a player stays marked after attacking a pirate (2 min). */
  grudgeTicks: 1200,
  /** Share of troops a pirate sends back at a marked neighbour. */
  retaliateShare: 0.35,
  /** A pirate takes its whole island at the start, at most this many tiles. */
  maxIslandTiles: 60_000,
};

/** In Improved Teams the map's nations are pirates (smart team bots are not). */
export function isPirate(game: Game, player: Player): boolean {
  return (
    game.config().improvedTeams() === true &&
    player.type() === PlayerType.Nation &&
    !player.info().teamBot
  );
}

const grudges = new WeakMap<Game, Map<PlayerID, number>>();

/** Remember that `attacker` attacked a pirate (all pirates hold the grudge). */
export function markPirateEnemy(game: Game, attacker: Player): void {
  let m = grudges.get(game);
  if (m === undefined) {
    m = new Map();
    grudges.set(game, m);
  }
  m.set(attacker.id(), game.ticks());
}

/** Did `player` attack a pirate within the last PIRATES.grudgeTicks? */
export function isPirateEnemy(game: Game, player: Player): boolean {
  const t = grudges.get(game)?.get(player.id());
  return t !== undefined && game.ticks() - t < PIRATES.grudgeTicks;
}
