import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Structures, UnitType } from "@openfront/engine-api/game/GameTypes";
import { Game, Player, Unit } from "../../game/Game";
import { duoPartner } from "./TrainerDuo";

type Bomb = UnitType.AtomBomb | UnitType.HydrogenBomb;

/** Share of the blast that may lie on our own land: a ragged border, not more. */
const OWN_LAND = 0.01;

/** How far our land grows while a bomb is on its way, once their army is beaten. */
const ROLLING_REACH = 40;

/** What destroying a building is worth, in city levels. */
const WORTH: Partial<Record<UnitType, number>> = {
  [UnitType.City]: 1,
  [UnitType.MissileSilo]: 1,
  [UnitType.SAMLauncher]: 0.8,
  [UnitType.Factory]: 0.6,
  [UnitType.Port]: 0.4,
  [UnitType.DefensePost]: 0.3,
};

const SIDES: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.707, 0.707],
  [0.707, -0.707],
  [-0.707, 0.707],
  [-0.707, -0.707],
];

/** Ours and, in a 2v2, the partner's: no bomb comes down on either. */
const friendly = (game: Game, player: Player): Unit[] => {
  const partner = duoPartner(game, player);
  return partner === null
    ? buildings(player)
    : [...buildings(player), ...buildings(partner)];
};

const buildings = (p: Player): Unit[] =>
  p.units().filter((u) => Structures.has(u.type()));

/** True while our attacks on the opponent carry over this many times their army at home. */
export function overruns(
  player: Player,
  opponent: Player,
  times: number,
): boolean {
  let troops = 0;
  for (const a of player.outgoingAttacks()) {
    if (a.target() === opponent && !a.retreating()) troops += a.troops();
  }
  return troops > times * opponent.troops();
}

/** True if this bomb would destroy a building of ours (all within its outer circle go). */
export function hitsOwnBuilding(
  game: Game,
  player: Player,
  tile: TileRef,
  type: Bomb,
): boolean {
  const outer = game.config().nukeMagnitudes(type).outer;
  return friendly(game, player).some(
    (u) => game.euclideanDistSquared(u.tile(), tile) < outer * outer,
  );
}

/**
 * Where a bomb destroys the most of the opponent's buildings and none of ours, for the trainer
 * bot (Bembe, 2026-12-30: "so that it does not destroy its own buildings and itself"). The
 * blast may be moved off a building near the border, as long as that still destroys it. Next to
 * the buildings, land counts: it takes troops with it. `target`: this building has to go, and
 * own land next to it is only kept as small as possible. While our army overruns them, bombs
 * keep well away from it: they came down on land it had just taken.
 */
export function trainerAim(
  game: Game,
  player: Player,
  opponent: Player,
  type: Bomb,
  allowed: (tile: TileRef) => boolean,
  {
    atMost = Infinity,
    target,
    doomed = () => false,
  }: {
    atMost?: number;
    target?: Unit;
    doomed?: (building: Unit) => boolean; // these count for nothing
  } = {},
): TileRef | null {
  const outer = game.config().nukeMagnitudes(type).outer;
  const outer2 = outer * outer;
  const ours = friendly(game, player);
  const partner = duoPartner(game, player);
  const theirs = buildings(opponent).filter((u) => !doomed(u));
  const spots: { tile: TileRef; worth: number }[] = [];
  const seen = new Set<TileRef>();
  const consider = (x: number, y: number) => {
    if (!game.isValidCoord(x, y)) return;
    const tile = game.ref(x, y);
    if (seen.has(tile)) return;
    seen.add(tile);
    // On land, so its fallout shows that it hit
    if (!game.isLand(tile) || game.isImpassable(tile)) return;
    if (
      target !== undefined &&
      game.euclideanDistSquared(target.tile(), tile) >= outer2
    ) {
      return;
    }
    if (ours.some((u) => game.euclideanDistSquared(u.tile(), tile) < outer2)) {
      return;
    }
    let worth = 0;
    let cities = 0;
    for (const u of theirs) {
      if (game.euclideanDistSquared(u.tile(), tile) >= outer2) continue;
      if (u.type() === UnitType.City) cities += u.level();
      worth += (WORTH[u.type()] ?? 0.3) * u.level();
    }
    if (cities > atMost || (target === undefined && worth < 1)) return;
    spots.push({ tile, worth });
  };
  for (const u of target === undefined ? theirs : [target]) {
    const x = game.x(u.tile());
    const y = game.y(u.tile());
    consider(x, y);
    for (const share of [0.3, 0.6, 0.9]) {
      for (const [dx, dy] of SIDES) {
        consider(
          x + Math.round(dx * outer * share),
          y + Math.round(dy * outer * share),
        );
      }
    }
  }
  spots.sort((a, b) => b.worth - a.worth);

  const step = Math.max(1, Math.floor(outer / 16));
  const reach = overruns(player, opponent, 1.5) ? outer + ROLLING_REACH : outer;
  let best: { tile: TileRef; score: number } | null = null;
  for (const { tile, worth } of spots) {
    // The land adds at most half a city
    if (best !== null && worth + 0.5 <= best.score) break;
    const cx = game.x(tile);
    const cy = game.y(tile);
    let all = 0;
    let own = 0;
    let land = 0;
    let soon = 0; // ours by the time it lands
    for (let dy = -reach; dy <= reach; dy += step) {
      for (let dx = -reach; dx <= reach; dx += step) {
        const d2 = dx * dx + dy * dy;
        if (d2 > reach * reach) continue;
        if (d2 <= outer2) all++;
        if (!game.isValidCoord(cx + dx, cy + dy)) continue;
        const owner = game.owner(game.ref(cx + dx, cy + dy));
        if (owner === player || (partner !== null && owner === partner)) {
          if (d2 <= outer2) own++;
          else soon++;
        } else if (d2 <= outer2 && owner === opponent) land++;
      }
    }
    if (soon > 0) continue;
    if (target === undefined && own > all * OWN_LAND) continue;
    // For one building (a silo) our own land weighs more than whatever else goes with it
    const score = worth + (0.5 * land) / all - (20 * own) / all;
    if (best !== null && score <= best.score) continue;
    if (!allowed(tile)) continue;
    best = { tile, score };
  }
  return best?.tile ?? null;
}
