import type { ExecRecord } from "../snapshot/SnapshotContext";
import { tspSnapshotUnsupported } from "./TspSnapshot";
// TeamStats.Pro Improved Teams: the submarine (game/ImprovedTeams.ts SUBMARINE).
// Goes where its owner sends it (move order, like a warship) and lurks there,
// torpedoing enemy troop boats, detected enemy submarines and, when the owner
// turned on "sink trade", enemy trade ships. Torpedoes are shells (ShellExecution).
import { Execution, Game, isUnit, OwnerComp, Player, Unit, UnitParams } from "../game/Game";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import { SUBMARINE } from "../game/ImprovedTeams";
import { dodgeTile, nukeThreat } from "../game/NukeDodge";
import { WaterPathFinder } from "../pathfinding/PathFinder";
import { PathStatus } from "../pathfinding/types";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { ShellExecution } from "./ShellExecution";

export class SubmarineExecution implements Execution {
  snapshot(): ExecRecord {
    return tspSnapshotUnsupported(this);
  }

  private sub!: Unit;
  private mg!: Game;
  private pathfinder!: WaterPathFinder;
  private random!: PseudoRandom;
  private lastTorpedo = -1000;
  private lastPatrolTile: TileRef | undefined;
  private arrived = false;
  private alreadyShot = new Set<Unit>();
  private active = true;

  constructor(
    private input: (UnitParams<UnitType.Submarine> & OwnerComp) | Unit,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    this.pathfinder = new WaterPathFinder(mg);
    this.random = new PseudoRandom(mg.ticks());
    if (isUnit(this.input)) {
      this.sub = this.input;
    } else {
      const spawn = this.input.owner.canBuild(
        UnitType.Submarine,
        this.input.patrolTile,
      );
      if (spawn === false) {
        this.active = false;
        return;
      }
      this.sub = this.input.owner.buildUnit(UnitType.Submarine, spawn, {
        patrolTile: this.input.patrolTile,
      });
    }
  }

  tick(ticks: number): void {
    if (!this.active) return;
    if (!this.sub.isActive()) {
      this.active = false;
      return;
    }
    if (this.sub.health() <= 0) {
      this.sub.delete();
      this.active = false;
      return;
    }
    // atom bomb reload (Player.nukeSpawn / NukeExecution launch it)
    const launched = this.sub.missileTimerQueue()[0];
    if (
      launched !== undefined &&
      this.mg.ticks() - launched >= SUBMARINE.nukeReloadTicks
    ) {
      this.sub.reloadMissile();
    }
    // dive away from a falling nuke (game/NukeDodge.ts)
    if (this.dodgeNuke()) return;
    const target = findSubmarineTarget(this.mg, this.sub, this.alreadyShot);
    this.sub.setTargetUnit(target);
    if (target !== undefined) this.fire(target);
    this.move();
  }

  private fire(target: Unit): void {
    const oneShot = !target.hasHealth();
    if (
      !oneShot &&
      this.mg.ticks() - this.lastTorpedo < SUBMARINE.reloadTicks
    ) {
      return;
    }
    if (!oneShot) this.lastTorpedo = this.mg.ticks();
    this.mg.addExecution(
      new ShellExecution(this.sub.tile(), this.sub.owner(), this.sub, target),
    );
    // boats and trade ships sink from one torpedo: don't waste more on them
    if (oneShot) this.alreadyShot.add(target);
  }

  private dodgeTo: TileRef | null = null;

  private dodgeNuke(): boolean {
    const threat = nukeThreat(this.mg, this.sub.tile());
    if (threat === null) {
      this.dodgeTo = null;
      return false;
    }
    if (this.dodgeTo === null || nukeThreat(this.mg, this.dodgeTo) !== null) {
      this.dodgeTo = dodgeTile(this.mg, this.sub, threat);
    }
    if (this.dodgeTo === null) return false;
    this.sub.setTargetTile(undefined);
    const result = this.pathfinder.next(this.sub.tile(), this.dodgeTo);
    if (
      result.status === PathStatus.NEXT ||
      result.status === PathStatus.COMPLETE
    ) {
      this.sub.move(result.node);
    }
    return true;
  }

  /** Go to the ordered spot, then lurk around it. */
  private move(): void {
    const patrol = this.sub.warshipState().patrolTile;
    if (patrol === undefined || !this.mg.isValidRef(patrol)) return;
    if (patrol !== this.lastPatrolTile) {
      this.lastPatrolTile = patrol;
      this.arrived = false;
      this.sub.setTargetTile(this.mg.isWater(patrol) ? patrol : undefined);
    }
    if (this.sub.targetTile() === undefined) {
      if (!this.arrived) this.arrived = true;
      // lurk: a short hop now and then
      if (this.random.nextInt(0, 40) !== 0) return;
      this.sub.setTargetTile(this.lurkTile(patrol));
      if (this.sub.targetTile() === undefined) return;
    }
    const result = this.pathfinder.next(
      this.sub.tile(),
      this.sub.targetTile()!,
    );
    switch (result.status) {
      case PathStatus.COMPLETE:
        this.sub.move(result.node);
        this.sub.setTargetTile(undefined);
        break;
      case PathStatus.NEXT:
        this.sub.move(result.node);
        break;
      case PathStatus.NOT_FOUND:
        this.sub.setTargetTile(undefined);
        break;
    }
  }

  private lurkTile(center: TileRef): TileRef | undefined {
    const r = SUBMARINE.lurkRadius;
    const comp = this.mg.getWaterComponent(this.sub.tile());
    for (let i = 0; i < 30; i++) {
      const x = this.mg.x(center) + this.random.nextInt(-r, r + 1);
      const y = this.mg.y(center) + this.random.nextInt(-r, r + 1);
      if (!this.mg.isValidCoord(x, y)) continue;
      const t = this.mg.ref(x, y);
      if (!this.mg.isWater(t)) continue;
      if (comp !== null && !this.mg.hasWaterComponent(t, comp)) continue;
      return t;
    }
    return undefined;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}

/** An enemy for `owner`: not itself, not a teammate or ally, and at war-able. */
function isEnemy(owner: Player, other: Player): boolean {
  return (
    other !== owner &&
    !owner.isFriendly(other) &&
    owner.canAttackPlayer(other, true)
  );
}

/**
 * What a submarine shoots at, best first: enemy troop boats, then enemy
 * submarines in range (in range means detected: torpedo range < sonar range),
 * then enemy trade ships if its owner turned on "sink trade" (not ones going
 * to the owner's or a friend's port). Nearest first within a kind.
 */
export function findSubmarineTarget(
  mg: Game,
  sub: Unit,
  skip: Set<Unit> = new Set(),
): Unit | undefined {
  const owner = sub.owner();
  const types = owner.submarinesSinkTrade()
    ? [UnitType.TransportShip, UnitType.Submarine, UnitType.TradeShip]
    : [UnitType.TransportShip, UnitType.Submarine];
  let best: Unit | undefined;
  let bestPrio = 0;
  let bestDist = 0;
  for (const { unit, distSquared } of mg.nearbyUnits(
    sub.tile(),
    SUBMARINE.torpedoRange,
    types,
  )) {
    if (unit === sub || !unit.isActive() || skip.has(unit)) continue;
    if (!isEnemy(owner, unit.owner())) continue;
    const type = unit.type();
    if (type === UnitType.TradeShip) {
      const dest = unit.targetUnit()?.owner();
      if (dest !== undefined && (dest === owner || owner.isFriendly(dest))) {
        continue;
      }
    }
    const prio =
      type === UnitType.TransportShip ? 0 : type === UnitType.Submarine ? 1 : 2;
    if (
      best === undefined ||
      prio < bestPrio ||
      (prio === bestPrio && distSquared < bestDist)
    ) {
      best = unit;
      bestPrio = prio;
      bestDist = distSquared;
    }
  }
  return best;
}

/** The "sink trade" switch for all of a player's submarines. */
export class SubmarineModeExecution implements Execution {
  snapshot(): ExecRecord {
    return tspSnapshotUnsupported(this);
  }

  constructor(
    private player: Player,
    private sinkTrade: boolean,
  ) {}

  init(mg: Game, ticks: number): void {
    if (!mg.config().improvedTeams()) return;
    this.player.setSubmarinesSinkTrade(this.sinkTrade);
  }

  tick(ticks: number): void {}

  isActive(): boolean {
    return false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
