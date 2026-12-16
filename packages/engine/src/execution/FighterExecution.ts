import type { ExecRecord } from "../snapshot/SnapshotContext";
import { tspSnapshotUnsupported } from "./TspSnapshot";
// TeamStats.Pro "Airports and Planes": the fighter (a Warship unit, so the
// build menu, selection and move orders of warships keep working). It takes
// off from the nearest own airport, flies to its patrol tile and circles it.
// Enemy planes in sight (troop planes first, then fighters, then cargo planes
// not flying to us or an ally) are chased up to FIGHTER_LEASH from the patrol
// tile. A troop plane falls with one hit, fighters take FIGHTER_DAMAGE per
// hit, and a cargo plane is intercepted like a warship takes a trade ship: it
// becomes ours and lands at our nearest airport, and we get its gold
// (CargoPlaneExecution). With no airport left it is shot down instead.
// Fighters are the only thing that can shoot planes down.
// Repair (like warships at ports): a fighter at or below
// FIGHTER_REPAIR_HEALTH_PERCENT flies to its owner's nearest airport, parks
// there ("docked", out of the fight and not a target) and heals
// FIGHTER_REPAIR_PER_LEVEL x airport level per tick, then goes back to patrol.
// A new move order cancels the trip; without an airport it keeps fighting.
import {
  chebyshev,
  FIGHTER_DAMAGE,
  FIGHTER_FIRE_COOLDOWN_TICKS,
  FIGHTER_GUN_RANGE,
  FIGHTER_LEASH,
  FIGHTER_PATROL_RADIUS,
  FIGHTER_REPAIR_HEALTH_PERCENT,
  FIGHTER_REPAIR_ORDER_GRACE_TICKS,
  FIGHTER_REPAIR_PER_LEVEL,
  FIGHTER_SIGHT,
  FIGHTER_SPEED,
  stepToward,
} from "../game/Airports";
import { Execution, Game, Player, Unit } from "../game/Game";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";

export class FighterExecution implements Execution {
  snapshot(): ExecRecord {
    return tspSnapshotUnsupported(this);
  }

  private active = true;
  private mg: Game;
  private fighter: Unit;
  private random: PseudoRandom;
  private waypoint: TileRef | null = null;
  private lastShot = -1000;
  private lastPatrolTile: TileRef | undefined = undefined;
  private lastOrderTick = -1000;

  constructor(
    private readonly owner: Player,
    private readonly patrolTile: TileRef,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    const spawn = this.owner.canBuild(UnitType.Warship, this.patrolTile);
    if (spawn === false) {
      this.active = false;
      return;
    }
    this.fighter = this.owner.buildUnit(UnitType.Warship, spawn, {
      patrolTile: this.patrolTile,
    });
    this.random = new PseudoRandom(this.fighter.id() * 7919 + ticks);
  }

  tick(ticks: number): void {
    if (!this.active) return;
    if (!this.fighter.isActive()) {
      this.active = false;
      return;
    }
    const patrol = this.fighter.warshipState().patrolTile ?? this.patrolTile;
    if (this.repair(ticks, patrol)) return;

    let target = this.fighter.targetUnit();
    if (
      target !== undefined &&
      (!target.isActive() ||
        !this.isEnemyPlane(target) ||
        chebyshev(this.mg, target.tile(), patrol) > FIGHTER_LEASH)
    ) {
      target = undefined;
      this.fighter.setTargetUnit(undefined);
      this.fighter.touch();
    }
    if (target === undefined) {
      target = this.findTarget(patrol);
      if (target !== undefined) {
        this.fighter.setTargetUnit(target);
        this.fighter.touch();
      }
    }

    if (target !== undefined) {
      this.fighter.updateWarshipState({ isInCombat: true });
      const d = chebyshev(this.mg, this.fighter.tile(), target.tile());
      if (d > FIGHTER_GUN_RANGE - 1) {
        this.fighter.move(
          stepToward(
            this.mg,
            this.fighter.tile(),
            target.tile(),
            FIGHTER_SPEED,
          ),
        );
      }
      if (
        chebyshev(this.mg, this.fighter.tile(), target.tile()) <=
          FIGHTER_GUN_RANGE &&
        ticks - this.lastShot >= FIGHTER_FIRE_COOLDOWN_TICKS
      ) {
        this.lastShot = ticks;
        this.shoot(target);
      }
      return;
    }

    this.patrol(patrol);
  }

  private shoot(target: Unit): void {
    const me = this.fighter.owner();
    const type = target.type();
    if (type === UnitType.Warship) {
      target.modifyHealth(-FIGHTER_DAMAGE, me);
      if (!target.isActive()) this.fighter.recordKill(UnitType.Warship);
    } else if (type === UnitType.TradeShip && this.hasAirport(me)) {
      // Cargo plane: intercepted, it lands at our airport with its gold
      me.captureUnit(target);
      this.fighter.recordTradeCapture();
    } else {
      // Troop plane (or cargo with nowhere to land): shot down
      target.delete(true, me);
      if (type === UnitType.TransportShip) {
        this.fighter.recordKill(UnitType.TransportShip);
      } else {
        this.fighter.recordTradeCapture();
      }
    }
    if (!target.isActive() || target.owner() === me) {
      this.fighter.setTargetUnit(undefined);
      this.fighter.touch();
    }
  }

  /** Fly home to repair and park there while healing; true while busy with it. */
  private repair(ticks: number, patrol: TileRef): boolean {
    const f = this.fighter;
    if (this.lastPatrolTile !== undefined && patrol !== this.lastPatrolTile) {
      // A new move order: go there, repair later
      this.lastOrderTick = ticks;
      if (f.warshipState().state !== "patrolling") this.stopRepair();
    }
    this.lastPatrolTile = patrol;

    // A doomed side (Doomsday Clock) cannot repair, like its warships
    if (f.owner().inDoomsdayClock()) {
      if (f.warshipState().state !== "patrolling") this.stopRepair();
      return false;
    }

    let state = f.warshipState().state;
    if (state === "patrolling") {
      if (ticks - this.lastOrderTick < FIGHTER_REPAIR_ORDER_GRACE_TICKS) {
        return false;
      }
      const threshold = Math.floor(
        (f.maxHealth() * FIGHTER_REPAIR_HEALTH_PERCENT) / 100,
      );
      if (f.health() > threshold) return false;
      const airport = this.nearestAirport();
      if (airport === undefined) return false;
      f.updateWarshipState({
        state: "retreating",
        retreatPort: airport.tile(),
      });
      f.setTargetUnit(undefined);
      f.touch();
      state = "retreating";
    }

    const airport = this.repairAirport();
    if (airport === undefined) {
      // That airport is gone: the nearest other one, or back to the fight
      const next = this.nearestAirport();
      if (next === undefined) {
        this.stopRepair();
        return false;
      }
      f.updateWarshipState({ state: "retreating", retreatPort: next.tile() });
      return this.repair(ticks, patrol);
    }

    f.updateWarshipState({ isInCombat: false });
    if (state === "retreating") {
      f.move(stepToward(this.mg, f.tile(), airport.tile(), FIGHTER_SPEED));
      if (f.tile() === airport.tile()) {
        f.updateWarshipState({ state: "docked" });
        f.touch();
      }
      return true;
    }

    // Docked: heal, then back to patrol when whole again
    f.modifyHealth(FIGHTER_REPAIR_PER_LEVEL * Math.max(1, airport.level()));
    if (f.health() >= f.maxHealth()) this.stopRepair();
    return true;
  }

  private stopRepair(): void {
    this.fighter.updateWarshipState({
      state: "patrolling",
      retreatPort: undefined,
    });
    this.fighter.touch();
  }

  private usableAirports(): Unit[] {
    return this.fighter
      .owner()
      .units(UnitType.Port)
      .filter(
        (a) =>
          a.isActive() && !a.isUnderConstruction() && !a.isMarkedForDeletion(),
      );
  }

  private nearestAirport(): Unit | undefined {
    const here = this.fighter.tile();
    let best: Unit | undefined;
    let bestD = 0;
    for (const a of this.usableAirports()) {
      const d = this.mg.euclideanDistSquared(here, a.tile());
      if (
        best === undefined ||
        d < bestD ||
        (d === bestD && a.id() < best.id())
      ) {
        best = a;
        bestD = d;
      }
    }
    return best;
  }

  private repairAirport(): Unit | undefined {
    const tile = this.fighter.warshipState().retreatPort;
    if (tile === undefined) return undefined;
    return this.usableAirports().find((a) => a.tile() === tile);
  }

  private hasAirport(p: Player): boolean {
    return p
      .units(UnitType.Port)
      .some(
        (a) =>
          a.isActive() && !a.isUnderConstruction() && !a.isMarkedForDeletion(),
      );
  }

  private isEnemyPlane(unit: Unit): boolean {
    const me = this.fighter.owner();
    if (unit === this.fighter || unit.owner() === me) return false;
    // Fighters parked at their airport for repair are out of the fight
    if (
      unit.type() === UnitType.Warship &&
      unit.warshipState().state === "docked"
    ) {
      return false;
    }
    if (!me.canAttackPlayer(unit.owner(), true)) return false;
    if (unit.type() === UnitType.TradeShip) {
      // Never shoot cargo flying to us or to an ally
      const dst = unit.targetUnit()?.owner();
      if (dst !== undefined && (dst === me || dst.isFriendly(me))) {
        return false;
      }
    }
    return true;
  }

  private findTarget(patrol: TileRef): Unit | undefined {
    const near = this.mg.nearbyUnits(this.fighter.tile(), FIGHTER_SIGHT, [
      UnitType.TransportShip,
      UnitType.Warship,
      UnitType.TradeShip,
    ]);
    let best: Unit | undefined;
    let bestPrio = 0;
    let bestD = 0;
    for (const { unit, distSquared } of near) {
      if (!this.isEnemyPlane(unit)) continue;
      if (chebyshev(this.mg, unit.tile(), patrol) > FIGHTER_LEASH) continue;
      const t = unit.type();
      const prio =
        t === UnitType.TransportShip ? 0 : t === UnitType.Warship ? 1 : 2;
      if (
        best === undefined ||
        prio < bestPrio ||
        (prio === bestPrio &&
          (distSquared < bestD ||
            (distSquared === bestD && unit.id() < best.id())))
      ) {
        best = unit;
        bestPrio = prio;
        bestD = distSquared;
      }
    }
    return best;
  }

  private patrol(patrol: TileRef): void {
    const here = this.fighter.tile();
    if (
      this.waypoint === null ||
      here === this.waypoint ||
      chebyshev(this.mg, this.waypoint, patrol) > FIGHTER_PATROL_RADIUS
    ) {
      this.waypoint = this.pickWaypoint(patrol);
    }
    this.fighter.move(stepToward(this.mg, here, this.waypoint, FIGHTER_SPEED));
  }

  private pickWaypoint(patrol: TileRef): TileRef {
    const r = FIGHTER_PATROL_RADIUS;
    const px = this.mg.x(patrol);
    const py = this.mg.y(patrol);
    const x = Math.min(
      this.mg.width() - 1,
      Math.max(0, px + this.random.nextInt(-r, r + 1)),
    );
    const y = Math.min(
      this.mg.height() - 1,
      Math.max(0, py + this.random.nextInt(-r, r + 1)),
    );
    return this.mg.ref(x, y);
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
