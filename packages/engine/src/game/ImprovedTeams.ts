// TeamStats.Pro "Improved Teams" (GameConfig.improvedTeams).
//
// A team mode with extra help for playing together:
// - arrows on the map show who attacks whom and who sends troops and gold to
//   whom (client: src/client/TeamArrowsOverlay.ts, purely visual),
// - every player and nation starts with a city already built on its spawn
//   and with more troops (ImprovedTeamsExecution, Config.startManpower).

import type { PlayerID } from "@openfront/engine-api/game/GameTypes";
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import type { Game, Player } from "./Game";

export * from "@openfront/engine-lib/game/ImprovedTeamsRules";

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
