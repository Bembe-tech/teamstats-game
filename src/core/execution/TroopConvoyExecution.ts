// TeamStats.Pro Improved Teams (game/ImprovedTeams.ts): donated troops travel.
// When a player sends troops to a teammate or ally, they go
// - by train, if a station (city, port, factory) of the sender and one of the
//   receiver are on the same rail network: from the sender's station to the
//   receiver's, the closest pair, along the rails,
// - otherwise by ship, from the sender's port to the receiver's port on the
//   same water: a troop boat that enemy warships and submarines can sink,
// - and not at all without such a connection (canDonateTroops says no).
// The troops leave the sender at once and reach the receiver on arrival. If
// the train or the boat is destroyed on the way, they are lost.
import {
  Execution,
  Game,
  Player,
  TrainType,
  Unit,
  UnitType,
} from "../game/Game";
import { TileRef } from "../game/GameMap";
import { TroopRoute } from "../game/TroopRoute";
import { WaterPathFinder } from "../pathfinding/PathFinder";
import { PathStatus } from "../pathfinding/types";

/** Tiles per tick, like normal trains. */
const TRAIN_SPEED = 2;

export class TroopConvoyExecution implements Execution {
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
    if (this.route.kind === "rail") {
      const start = this.route.path[0];
      // engine, loaded carriage, tail engine: a short troop train
      this.units.push(
        this.sender.buildUnit(UnitType.Train, start, {
          targetUnit: this.route.to,
          trainType: TrainType.Engine,
        }),
        this.sender.buildUnit(UnitType.Train, start, {
          trainType: TrainType.Carriage,
          loaded: true,
        }),
        this.sender.buildUnit(UnitType.Train, start, {
          targetUnit: this.route.to,
          trainType: TrainType.TailEngine,
        }),
      );
    } else {
      this.pathfinder = new WaterPathFinder(mg);
      // the troops already left the sender (Player.sendTroopConvoy)
      this.boat = this.sender.buildUnit(
        UnitType.TransportShip,
        this.route.from.tile(),
        { troops: 0, targetTile: this.route.to.tile() },
      );
      this.boat.setTroops(this.troops);
    }
  }

  tick(ticks: number): void {
    if (!this.active) return;
    if (this.route.kind === "rail") this.tickTrain();
    else this.tickBoat();
  }

  private tickTrain(): void {
    const path = (this.route as { path: TileRef[] }).path;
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

  private tickBoat(): void {
    const boat = this.boat!;
    if (!boat.isActive()) return this.lost();
    const dst = (this.route as { to: Unit }).to;
    if (!dst.isActive() || dst.owner() !== this.recipient) {
      // the receiving port is gone: sail home and give the troops back
      this.sender.addTroops(boat.troops());
      boat.delete(false);
      this.active = false;
      return;
    }
    const result = this.pathfinder!.next(boat.tile(), dst.tile());
    switch (result.status) {
      case PathStatus.COMPLETE:
        boat.move(result.node);
        this.arrive();
        return;
      case PathStatus.NEXT:
        boat.move(result.node);
        return;
      case PathStatus.NOT_FOUND:
        this.sender.addTroops(boat.troops());
        boat.delete(false);
        this.active = false;
        return;
    }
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
