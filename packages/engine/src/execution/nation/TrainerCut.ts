import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Structures } from "@openfront/engine-api/game/GameTypes";
import { Game, Player } from "../../game/Game";

/** Coarse cells the search works on, in tiles */
const CELL = 6;
/** Narrow spots looked at per search */
const MAX_SPOTS = 40;

export interface TrainerCut {
  tile: TileRef; // where the bomb goes
  tiles: number; // about how much land it cuts off
  structures: number; // structure levels on that land
}

/**
 * 1v1 Trainer (Bembe, 2026-12-29: "one atom bomb on a narrow strip, then a small attack, and the
 * land behind it is annexed"). Land cut off from a player's main body falls to the neighbour
 * when its whole border is that neighbour's, tribes' or a crater's: no water, no free land, no
 * map edge (PlayerExecution's pinch pass). Finds the narrow spot of the target's land whose
 * crater (everything within `radius`) cuts off the most such land next to us.
 */
export function findTrainerCut(
  game: Game,
  player: Player,
  target: Player,
  radius: number,
  allowed: (tile: TileRef) => boolean,
): TrainerCut | null {
  // The whole map: the target's largestClusterBoundingBox is of its border, which leaves out
  // land that ends at the map's edge
  const w = Math.floor((game.width() - 1) / CELL) + 1;
  const h = Math.floor((game.height() - 1) / CELL) + 1;
  // 0 open (water, free land), 1 theirs, 2 ours, 3 a wall (tribe, crater)
  const cells = new Uint8Array(w * h);
  const them = target.smallID();
  const us = player.smallID();
  const own: number[] = [];
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < w; cx++) {
      const t = game.ref(cx * CELL, cy * CELL);
      const owner = game.ownerID(t);
      const i = cy * w + cx;
      if (owner === them) {
        cells[i] = 1;
        own.push(i);
      } else if (owner === us) cells[i] = 2;
      else if (owner !== 0 || (game.isLand(t) && game.hasFallout(t)))
        cells[i] = 3;
    }
  }
  if (own.length < 40) return null;

  // Narrow: not theirs on two opposite sides within the crater's reach
  const reach = Math.max(1, Math.floor(radius / CELL));
  const isTheirs = (cx: number, cy: number) =>
    cx >= 0 && cy >= 0 && cx < w && cy < h && cells[cy * w + cx] === 1;
  const ends = (cx: number, cy: number, dx: number, dy: number) => {
    let a = false;
    let b = false;
    for (let k = 1; k <= reach; k++) {
      a ||= !isTheirs(cx + dx * k, cy + dy * k);
      b ||= !isTheirs(cx - dx * k, cy - dy * k);
    }
    return a && b;
  };
  let narrow = own.filter((i) => {
    const cx = i % w;
    const cy = (i - cx) / w;
    return (
      ends(cx, cy, 1, 0) ||
      ends(cx, cy, 0, 1) ||
      ends(cx, cy, 1, 1) ||
      ends(cx, cy, 1, -1)
    );
  });
  if (narrow.length > MAX_SPOTS) {
    const step = narrow.length / MAX_SPOTS;
    narrow = Array.from(
      { length: MAX_SPOTS },
      (_, k) => narrow[Math.floor(k * step)],
    );
  }

  const units = target
    .units()
    .filter((u) => Structures.has(u.type()))
    .map((u) => ({
      cell:
        Math.floor(game.y(u.tile()) / CELL) * w +
        Math.floor(game.x(u.tile()) / CELL),
      level: u.level(),
    }));

  const mark = new Int32Array(w * h);
  const r2 = (radius / CELL) * (radius / CELL);
  let best: TrainerCut | null = null;
  for (const spot of narrow) {
    const tile = game.ref((spot % w) * CELL, Math.floor(spot / w) * CELL);
    if (!allowed(tile)) continue;
    mark.fill(0);
    const sx = spot % w;
    const sy = Math.floor(spot / w);
    const inCrater = (i: number) => {
      const dx = (i % w) - sx;
      const dy = Math.floor(i / w) - sy;
      return dx * dx + dy * dy <= r2;
    };
    // The parts that are left once the crater is out
    const parts: { size: number; sealed: boolean; ours: number; id: number }[] =
      [];
    for (const start of own) {
      if (mark[start] !== 0 || inCrater(start)) continue;
      const id = parts.length + 1;
      const part = { size: 0, sealed: true, ours: 0, id };
      const stack = [start];
      mark[start] = id;
      while (stack.length > 0) {
        const i = stack.pop()!;
        part.size++;
        const cx = i % w;
        const cy = Math.floor(i / w);
        if (cx === 0 || cy === 0 || cx === w - 1 || cy === h - 1) {
          part.sealed = false;
          continue;
        }
        for (const n of [i - 1, i + 1, i - w, i + w]) {
          if (cells[n] === 1) {
            if (mark[n] === 0 && !inCrater(n)) {
              mark[n] = id;
              stack.push(n);
            }
          } else if (cells[n] === 0) part.sealed = false;
          else if (cells[n] === 2) part.ours++;
        }
      }
      parts.push(part);
    }
    if (parts.length < 2) continue;
    const main = parts.reduce((a, b) => (b.size > a.size ? b : a));
    let tiles = 0;
    let structures = 0;
    for (const p of parts) {
      if (p === main || !p.sealed || p.ours === 0) continue;
      tiles += p.size * CELL * CELL;
      for (const u of units) if (mark[u.cell] === p.id) structures += u.level;
    }
    if (tiles === 0) continue;
    if (
      best === null ||
      tiles + structures * 5000 > best.tiles + best.structures * 5000
    ) {
      best = { tile, tiles, structures };
    }
  }
  return best;
}
