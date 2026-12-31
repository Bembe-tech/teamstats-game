import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Game } from "../../game/Game";

/** Land up to this many tiles with water all around is an island; Tasmania has 14.7k. */
const ISLAND_TILES = 20_000;

export interface Island {
  tiles: number;
  shore: TileRef[];
}

const found = new WeakMap<Game, Island[]>();

/**
 * The islands of the map, biggest first (looked up once per game). On Australia, Bembe saw
 * them stay free to the end of the game (2026-12-30): Tasmania and 18 small ones, 20k tiles.
 */
export function trainerIslands(game: Game): Island[] {
  let islands = found.get(game);
  if (islands !== undefined) return islands;
  islands = [];
  const size = game.width() * game.height();
  const seen = new Uint8Array(size);
  const queue: TileRef[] = [];
  for (let start = 0; start < size; start++) {
    if (seen[start] === 1 || !game.isLand(start)) continue;
    seen[start] = 1;
    queue.length = 0;
    queue.push(start);
    let tiles = 0;
    const shore: TileRef[] = [];
    for (let i = 0; i < queue.length; i++) {
      const tile = queue[i];
      if (!game.isImpassable(tile)) {
        tiles++;
        if (tiles <= ISLAND_TILES && game.isShore(tile)) shore.push(tile);
      }
      game.forEachNeighbor(tile, (n) => {
        if (seen[n] === 1 || !game.isLand(n)) return;
        seen[n] = 1;
        queue.push(n);
      });
    }
    if (tiles <= ISLAND_TILES && shore.length > 0)
      islands.push({ tiles, shore });
  }
  islands.sort((a, b) => b.tiles - a.tiles || a.shore[0] - b.shore[0]);
  found.set(game, islands);
  return islands;
}
