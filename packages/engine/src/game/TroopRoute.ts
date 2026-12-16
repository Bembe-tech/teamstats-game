// TeamStats.Pro Improved Teams: how donated troops reach a teammate or ally:
// by train on a shared rail network, else by a fast troop ship between ports
// on the same water, else not at all. Used by Player.canDonateTroops and
// execution/TroopConvoyExecution.ts.
import { Game, Player, Unit } from "./Game";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import { getOrientedRailroad } from "./Railroad";
import { TrainStation } from "./TrainStation";

export type TroopRoute =
  | { kind: "rail"; path: TileRef[]; to: Unit }
  | { kind: "sea"; from: Unit; to: Unit };

const STATION_TYPES = [UnitType.City, UnitType.Port, UnitType.Factory];

function stationsOf(mg: Game, p: Player): TrainStation[] {
  const sm = mg.railNetwork().stationManager();
  const out: TrainStation[] = [];
  for (const u of p.units(STATION_TYPES)) {
    if (!u.isActive() || u.isUnderConstruction()) continue;
    const st = sm.findStation(u);
    if (st !== null && st.getCluster() !== null) out.push(st);
  }
  return out;
}

function railRoute(mg: Game, from: Player, to: Player): TroopRoute | null {
  const mine = stationsOf(mg, from);
  if (mine.length === 0) return null;
  const theirs = stationsOf(mg, to);
  const pairs: { a: TrainStation; b: TrainStation; d: number }[] = [];
  for (const a of mine) {
    for (const b of theirs) {
      if (a.getCluster() !== b.getCluster()) continue;
      pairs.push({ a, b, d: mg.manhattanDist(a.tile(), b.tile()) });
    }
  }
  pairs.sort((x, y) => x.d - y.d);
  for (const { a, b } of pairs.slice(0, 3)) {
    const stations = mg.railNetwork().findStationsPath(a, b);
    if (!stations || stations.length < 2) continue;
    const path: TileRef[] = [];
    let ok = true;
    for (let i = 0; i + 1 < stations.length; i++) {
      const seg = getOrientedRailroad(stations[i], stations[i + 1]);
      if (!seg) {
        ok = false;
        break;
      }
      path.push(...seg.getTiles());
    }
    if (ok && path.length > 0) return { kind: "rail", path, to: b.unit };
  }
  return null;
}

function waterComponents(mg: Game, port: Unit): Set<number> {
  const out = new Set<number>();
  for (const n of mg.neighbors(port.tile())) {
    if (!mg.isWater(n)) continue;
    const c = mg.getWaterComponent(n);
    if (c !== null) out.add(c);
  }
  return out;
}

function seaRoute(mg: Game, from: Player, to: Player): TroopRoute | null {
  if (mg.config().airports()) return null;
  if (mg.config().isUnitDisabled(UnitType.TransportShip)) return null;
  const ready = (u: Unit) => u.isActive() && !u.isUnderConstruction();
  const theirs = to.units(UnitType.Port).filter(ready);
  if (theirs.length === 0) return null;
  let best: TroopRoute | null = null;
  let bestD = Infinity;
  for (const a of from.units(UnitType.Port).filter(ready)) {
    const comps = waterComponents(mg, a);
    for (const b of theirs) {
      const d = mg.manhattanDist(a.tile(), b.tile());
      if (d >= bestD) continue;
      if (![...comps].some((c) => mg.hasWaterComponent(b.tile(), c))) continue;
      best = { kind: "sea", from: a, to: b };
      bestD = d;
    }
  }
  return best;
}

/** How troops from `from` would reach `to`, or null when they can't. */
export function findTroopRoute(
  mg: Game,
  from: Player,
  to: Player,
): TroopRoute | null {
  return railRoute(mg, from, to) ?? seaRoute(mg, from, to);
}
