import { TileRef } from "@openfront/engine-api/game/GameMap";
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import { Game, Player } from "../../game/Game";

/** Tiles looked at before giving up: a circle of about 300 tiles. */
const MAX_TILES = 300_000;

/**
 * The tribes on the shortest way over land from our border to the sea, for the trainer bot
 * without a coast of its own. The way never crosses the opponent's land. Empty with a coast,
 * or with no sea in reach.
 */
export function tribesToCoast(game: Game, player: Player): Set<Player> {
  const map = game.map();
  const us = player.smallID();
  const from = new Map<TileRef, TileRef | null>();
  const queue: TileRef[] = [];
  let atSea = false;
  player.borderTiles().forEach((t) => {
    if (map.isOceanShore(t)) atSea = true;
    from.set(t, null);
    queue.push(t);
  });
  const tribes = new Set<Player>();
  if (atSea) return tribes;
  const nbuf: TileRef[] = [0, 0, 0, 0];
  for (let i = 0; i < queue.length && queue.length < MAX_TILES; i++) {
    const n = map.neighbors4(queue[i], nbuf);
    for (let j = 0; j < n; j++) {
      const t = nbuf[j];
      if (from.has(t) || !map.isLand(t) || map.isImpassable(t)) continue;
      const id = map.ownerID(t);
      if (id === us) continue;
      const owner = game.playerBySmallID(id);
      if (owner.isPlayer() && owner.type() !== PlayerType.Bot) continue;
      from.set(t, queue[i]);
      if (!map.isOceanShore(t)) {
        queue.push(t);
        continue;
      }
      for (let at: TileRef | null = t; at !== null; at = from.get(at)!) {
        const on = game.owner(at);
        if (on.isPlayer() && on !== player) tribes.add(on);
      }
      return tribes;
    }
  }
  return tribes;
}
