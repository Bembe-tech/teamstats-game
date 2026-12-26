import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { SpatialQuery } from "../pathfinding/spatial/SpatialQuery";
import { Game, Player, Unit } from "./Game";

// Ships that carry troops to a teammate (TroopConvoyExecution).
const convoyShips = new WeakSet<Unit>();

export function markConvoyShip(ship: Unit): void {
  convoyShips.add(ship);
}

/** Boats that count toward boatMaxNumber: help for a teammate does not. */
export function boatsInUse(player: Player): number {
  const all = player.unitCount(UnitType.TransportShip);
  if (all === 0) return all;
  let convoys = 0;
  for (const u of player.units(UnitType.TransportShip)) {
    if (convoyShips.has(u)) convoys++;
  }
  return all - convoys;
}

export function canBuildTransportShip(
  game: Game,
  player: Player,
  tile: TileRef,
): TileRef | false {
  if (
    boatsInUse(player) >= game.config().boatMaxNumber()
  ) {
    return false;
  }

  const dst = targetTransportTile(game, player, tile);
  if (dst === null) {
    return false;
  }

  const other = game.owner(tile);
  if (other === player) {
    return false;
  }
  if (other.isPlayer() && !player.canAttackPlayer(other)) {
    return false;
  }

  const spatial = new SpatialQuery(game);
  return spatial.closestShoreByWater(player, dst) ?? false;
}

export function targetTransportTile(
  gm: Game,
  attacker: Player,
  tile: TileRef,
): TileRef | null {
  const spatial = new SpatialQuery(gm);
  // Only consider landing shores the attacker can actually reach by water, so a
  // shore facing a disconnected inland lake is never chosen as the target.
  return spatial.closestReachableShore(gm.owner(tile), attacker, tile);
}

export function bestShoreDeploymentSource(
  gm: Game,
  player: Player,
  dst: TileRef,
): TileRef | null {
  const spatial = new SpatialQuery(gm);
  return spatial.closestShoreByWater(player, dst);
}
