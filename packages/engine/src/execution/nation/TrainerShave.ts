import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Structures } from "@openfront/engine-api/game/GameTypes";
import { Game, Player } from "../../game/Game";

export interface Shave {
  /** Land of the victim that would hang on nothing: the engine hands it to a neighbour. */
  tiles: number;
  buildings: number;
  /** Where the biggest such piece is cut: a tile of the strip that goes. */
  neck: TileRef | null;
  /** Land the attack itself takes. */
  eaten: number;
}

// Per tile and call: eaten, or part of piece n
let marks = new Int32Array(0);
let stamp = 0;

/**
 * What a small attack along the whole border, `depth` tiles deep, would cut off. Mortality took
 * 83k tiles from the 1v1 bot that way, 40% of its land, with 27k troops (aFt4FCoqir, 2026-12-30),
 * and Kris 10k (aiNGi6pEbA): land without a coast of its own that hung on a thin strip.
 */
export function trainerShave(
  game: Game,
  attacker: Player,
  victim: Player,
  depth: number,
): Shave | null {
  const size = game.width() * game.height();
  if (marks.length !== size) {
    marks = new Int32Array(size);
    stamp = 0;
  }
  if (stamp > 2_000_000_000) {
    marks.fill(0);
    stamp = 0;
  }
  const gone = ++stamp;
  const first = stamp + 1;
  const me = attacker.smallID();
  const them = victim.smallID();

  let ring: TileRef[] = [];
  for (const t of victim.borderTiles()) {
    if (marks[t] === gone) continue;
    let touches = false;
    game.forEachNeighbor(t, (n) => {
      if (game.ownerID(n) === me) touches = true;
    });
    if (touches) {
      marks[t] = gone;
      ring.push(t);
    }
  }
  if (ring.length === 0) return null;
  let eaten = ring.length;
  const edges: TileRef[] = [];
  for (let d = 1; d < depth; d++) {
    const next: TileRef[] = [];
    for (const t of ring) {
      game.forEachNeighbor(t, (n) => {
        if (marks[n] === gone || game.ownerID(n) !== them) return;
        marks[n] = gone;
        next.push(n);
      });
    }
    eaten += next.length;
    ring = next;
  }
  // Every piece that is left touches the strip that went, or it was on its own before
  for (const t of ring) {
    game.forEachNeighbor(t, (n) => {
      if (marks[n] !== gone && game.ownerID(n) === them) edges.push(n);
    });
  }

  interface Piece {
    tiles: number;
    safe: boolean;
    from: TileRef;
  }
  const pieces: Piece[] = [];
  const queue: TileRef[] = [];
  for (const start of edges) {
    if (marks[start] >= first || marks[start] === gone) continue;
    const id = ++stamp;
    marks[start] = id;
    queue.length = 0;
    queue.push(start);
    // The engine leaves land with a shore, at the map's edge or next to free land alone
    let safe = false;
    for (let i = 0; i < queue.length; i++) {
      const t = queue[i];
      if (!safe && (game.isShore(t) || game.isOnEdgeOfMap(t))) safe = true;
      game.forEachNeighbor(t, (n) => {
        const owner = game.ownerID(n);
        if (owner === them) {
          if (marks[n] < gone) {
            marks[n] = id;
            queue.push(n);
          }
        } else if (owner === 0 && !game.hasFallout(n)) safe = true;
      });
    }
    pieces.push({ tiles: queue.length, safe, from: start });
  }
  if (pieces.length < 2) return { tiles: 0, buildings: 0, neck: null, eaten };
  let main = 0;
  for (let i = 1; i < pieces.length; i++) {
    if (pieces[i].tiles > pieces[main].tiles) main = i;
  }
  let tiles = 0;
  let biggest: Piece | null = null;
  const lost = new Set<number>();
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    // Crumbs go with the attack
    if (i === main || p.safe || p.tiles < 50) continue;
    tiles += p.tiles;
    lost.add(first + i);
    if (biggest === null || p.tiles > biggest.tiles) biggest = p;
  }
  let buildings = 0;
  if (lost.size > 0) {
    for (const u of victim.units()) {
      if (Structures.has(u.type()) && lost.has(marks[u.tile()])) buildings++;
    }
  }
  return { tiles, buildings, neck: biggest?.from ?? null, eaten };
}
