// TeamStats.Pro Improved Teams: warships and submarines sail out of the blast
// of a nuke that is falling near them (on water or on a coast) instead of
// waiting to be sunk. Used by WarshipExecution and SubmarineExecution.
import { Game, Unit } from "./Game";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";

/** Extra tiles of safety around the blast. */
export const NUKE_DODGE_MARGIN = 4;

const NUKES = [
  UnitType.AtomBomb,
  UnitType.HydrogenBomb,
  UnitType.MIRVWarhead,
] as const;

/** 16 compass directions (fixed numbers: no Math.sin/cos in the simulation). */
const DIRECTIONS: readonly (readonly [number, number])[] = [
  [1.0, 0.0],
  [0.9239, 0.3827],
  [0.7071, 0.7071],
  [0.3827, 0.9239],
  [0.0, 1.0],
  [-0.3827, 0.9239],
  [-0.7071, 0.7071],
  [-0.9239, 0.3827],
  [-1.0, 0.0],
  [-0.9239, -0.3827],
  [-0.7071, -0.7071],
  [-0.3827, -0.9239],
  [0, -1.0],
  [0.3827, -0.9239],
  [0.7071, -0.7071],
  [0.9239, -0.3827],
];

export interface NukeThreat {
  /** Where the nuke will land. */
  target: TileRef;
  /** Its blast radius (units inside are destroyed). */
  radius: number;
}

/** The nuke in flight whose blast (plus margin) covers `tile`, if any. */
export function nukeThreat(game: Game, tile: TileRef): NukeThreat | null {
  let best: NukeThreat | null = null;
  let bestD = Infinity;
  for (const nuke of game.units(NUKES)) {
    const target = nuke.targetTile();
    if (target === undefined || !nuke.isActive()) continue;
    const radius = game.config().nukeMagnitudes(nuke.type()).outer;
    const r = radius + NUKE_DODGE_MARGIN;
    const d = game.euclideanDistSquared(tile, target);
    if (d > r * r || d >= bestD) continue;
    best = { target, radius };
    bestD = d;
  }
  return best;
}

/**
 * A water tile in the ship's sea just outside the blast, straight away from
 * the impact if possible, else turning further and further aside.
 */
export function dodgeTile(
  game: Game,
  ship: Unit,
  threat: NukeThreat,
): TileRef | null {
  const from = ship.tile();
  const comp = game.getWaterComponent(from);
  if (comp === null) return null;
  const cx = game.x(threat.target);
  const cy = game.y(threat.target);
  let dx = game.x(from) - cx;
  const dy = game.y(from) - cy;
  if (dx === 0 && dy === 0) dx = 1;
  // directions closest to "straight away from the impact" first
  const order = DIRECTIONS.map((d, i) => ({ i, dot: d[0] * dx + d[1] * dy }))
    .sort((a, b) => b.dot - a.dot || a.i - b.i)
    .map((o) => DIRECTIONS[o.i]);
  const dist = threat.radius + NUKE_DODGE_MARGIN + 2;
  for (const [ux, uy] of order) {
    for (const extra of [0, 4, 8]) {
      const x = Math.round(cx + ux * (dist + extra));
      const y = Math.round(cy + uy * (dist + extra));
      if (!game.isValidCoord(x, y)) continue;
      const t = game.ref(x, y);
      if (game.isWater(t) && game.hasWaterComponent(t, comp)) return t;
    }
  }
  return null;
}
