import type { ExecRecord } from "../snapshot/SnapshotContext";
import { tspSnapshotUnsupported } from "./TspSnapshot";
// TeamStats.Pro Improved Teams (game/ImprovedTeams.ts): donated troops travel.
// When a player sends troops to a teammate or ally, they go
// - by train, if a station (city, port, factory) of the sender and one of the
//   receiver are on the same rail network: from the sender's station to the
//   receiver's, the closest pair, along the rails,
// - otherwise by a fast troop ship from the sender's port to the receiver's
//   port on the same water (IMPROVED_TEAMS.troopShipSpeedMult times faster
//   than trade ships); enemy warships and submarines can sink it,
// - and not at all without such a connection (canDonateTroops says no).
// The troops leave the sender at once and reach the receiver on arrival. If
// the train or the ship is destroyed on the way, they are lost.
import { Execution, Game, Player, Unit } from "../game/Game";
import { TrainType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { IMPROVED_TEAMS } from "../game/ImprovedTeams";
import { markConvoyShip } from "../game/TransportShipUtils";
import { TroopRoute } from "../game/TroopRoute";
import { WaterPathFinder } from "../pathfinding/PathFinder";
import { PathStatus } from "../pathfinding/types";

/** Tiles per tick, like normal trains. */
const TRAIN_SPEED = 2;
/** Tiles per tick of a troop ship (trade ships sail 1). */
export const SEA_SPEED = IMPROVED_TEAMS.troopShipSpeedMult;

export class TroopConvoyExecution implements Execution {
  snapshot(): ExecRecord {
    return tspSnapshotUnsupported(this);
  }

  private active = true;
  private mg!: Game;
  private units: Unit[] = [];
  private index = 0;
  private pathfinder: WaterPathFinder | null = null;
  private boat: Unit | null = null;

  constructor(
    private sender: Player,
    private recipient: Player,
    private troops: number,
    private route: TroopRoute,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    const route = this.route;
    if (route.kind === "sea") {
      this.pathfinder = new WaterPathFinder(mg);
      // the troops already left the sender (Player.sendTroopConvoy)
      this.boat = this.sender.buildUnit(
        UnitType.TransportShip,
        route.from.tile(),
        { troops: 0, targetTile: route.to.tile() },
      );
      this.boat.setTroops(this.troops);
      markConvoyShip(this.boat);
      return;
    }
    const start = route.path[0];
    // engine, loaded carriage, tail engine: a short troop train
    this.units.push(
      this.sender.buildUnit(UnitType.Train, start, {
        targetUnit: route.to,
        trainType: TrainType.Engine,
      }),
      this.sender.buildUnit(UnitType.Train, start, {
        trainType: TrainType.Carriage,
        loaded: true,
      }),
      this.sender.buildUnit(UnitType.Train, start, {
        targetUnit: route.to,
        trainType: TrainType.TailEngine,
      }),
    );
  }

  tick(ticks: number): void {
    if (!this.active) return;
    const route = this.route;
    if (route.kind === "sea") {
      this.tickBoat(route.to);
      return;
    }
    const path = route.path;
    if (this.units.some((u) => !u.isActive())) return this.lost();
    this.index += TRAIN_SPEED;
    if (this.index >= path.length - 1) {
      this.arrive();
      return;
    }
    // cars follow 2 tiles apart
    for (let i = this.units.length - 1; i >= 0; i--) {
      const at = Math.max(0, this.index - i * 2);
      this.units[i].move(path[at]);
    }
  }

  /** The troop ship sails SEA_SPEED tiles a tick toward the receiver's port. */
  private tickBoat(dst: Unit): void {
    const boat = this.boat!;
    if (!boat.isActive()) return this.lost();
    if (!dst.isActive() || dst.owner() !== this.recipient) {
      // the receiving port is gone: the troops go back to the sender
      this.sender.addTroops(boat.troops());
      boat.delete(false);
      this.active = false;
      return;
    }
    let at = boat.tile();
    for (let step = 0; step < SEA_SPEED; step++) {
      const result = this.pathfinder!.next(at, dst.tile());
      if (result.status === PathStatus.COMPLETE) {
        boat.move(result.node);
        this.arrive();
        return;
      }
      if (result.status === PathStatus.NOT_FOUND) {
        this.sender.addTroops(boat.troops());
        boat.delete(false);
        this.active = false;
        return;
      }
      if (result.status !== PathStatus.NEXT) break;
      at = result.node;
    }
    boat.move(at);
  }

  private arrive(): void {
    this.active = false;
    for (const u of this.units) if (u.isActive()) u.delete(false);
    if (this.boat?.isActive()) this.boat.delete(false);
    if (this.recipient.isAlive()) {
      this.recipient.receiveTroopConvoy(this.sender, this.troops);
    }
  }

  /** Destroyed on the way: the troops are gone. */
  private lost(): void {
    this.active = false;
    for (const u of this.units) if (u.isActive()) u.delete(false);
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
