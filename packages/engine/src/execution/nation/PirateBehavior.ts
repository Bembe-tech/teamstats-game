// TeamStats.Pro "Improved Teams" pirates (game/ImprovedTeams.ts PIRATES).
// Replaces the normal nation AI for nations in that mode: the pirate gets a
// free port with two warships and a treasury that grows every minute. It takes its
// whole island at the start and never grows, never attacks players first and builds nothing, so the gold stays in the
// treasury for whoever conquers it. Players that attack any pirate are marked
// for a while: pirates on their border strike back and pirate warships go
// after their boats (WarshipExecution).
import { Game, Player } from "../../game/Game";
import { PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  isPirate,
  isPirateEnemy,
  markPirateEnemy,
  PIRATES,
} from "../../game/ImprovedTeams";
import { AttackExecution } from "../AttackExecution";
import { PortExecution } from "../PortExecution";
import { WarshipExecution } from "../WarshipExecution";

/** Ticks per minute (10 ticks a second). */
const MINUTE = 600;

export class PirateBehavior {
  private treasuryGiven = false;
  private fleetGiven = false;
  private startTick = -1;

  constructor(
    private readonly game: Game,
    private readonly player: Player,
    private readonly offset: number,
  ) {}

  tick(ticks: number): void {
    const p = this.player;
    if (!this.treasuryGiven) {
      this.takeIsland();
      p.addGold(BigInt(PIRATES.startTreasury));
      this.treasuryGiven = true;
      this.startTick = ticks;
    } else if ((ticks - this.startTick) % MINUTE === 0) {
      p.addGold(BigInt(PIRATES.treasuryPerMinute));
    }

    // Port and warships: tried every second until there is a shore to build on
    if (!this.fleetGiven && ticks % 10 === this.offset % 10) {
      this.fleetGiven = this.giveFleet();
    }

    this.markAttackers();

    if (ticks % 20 !== this.offset % 20) return;
    this.retaliate();
  }

  /** The pirate takes its whole island at once and never grows afterwards. */
  private takeIsland(): void {
    const p = this.player;
    const game = this.game;
    const start = p.spawnTile() ?? p.tiles().values().next().value;
    if (start === undefined) return;
    const seen = new Set<TileRef>([start]);
    const queue: TileRef[] = [start];
    for (let i = 0; i < queue.length; i++) {
      const t = queue[i];
      if (!game.hasOwner(t)) p.conquer(t);
      if (p.numTilesOwned() >= PIRATES.maxIslandTiles) break;
      for (const n of game.neighbors(t)) {
        if (seen.has(n)) continue;
        seen.add(n);
        if (!game.isLand(n) || game.isImpassable(n)) continue;
        if (game.hasOwner(n) && game.owner(n) !== p) continue;
        queue.push(n);
      }
    }
  }

  /** Everyone attacking a pirate (not tribes) is marked for all pirates. */
  private markAttackers(): void {
    for (const a of this.player.incomingAttacks()) {
      const attacker = a.attacker();
      if (attacker.type() === PlayerType.Bot) continue;
      if (isPirate(this.game, attacker)) continue;
      markPirateEnemy(this.game, attacker);
    }
  }

  /** Strike back at a marked neighbour, one attack per target at a time. */
  private retaliate(): boolean {
    const p = this.player;
    let target: Player | null = null;
    for (const n of p.nearby()) {
      if (!n.isPlayer()) continue;
      if (p.isFriendly(n) || !isPirateEnemy(this.game, n)) continue;
      if (!p.canAttackPlayer(n)) continue;
      if (target === null || n.troops() < target.troops()) target = n;
    }
    if (target === null) return false;
    const t = target;
    if (p.outgoingAttacks().some((a) => a.target() === t)) return true;
    const troops = Math.floor(p.troops() * PIRATES.retaliateShare);
    if (troops < 1) return false;
    this.game.addExecution(new AttackExecution(troops, p, t.id()));
    return true;
  }

  /** Free port on the shore and the free warships next to it. */
  private giveFleet(): boolean {
    const p = this.player;
    const game = this.game;
    if (game.config().isUnitDisabled(UnitType.Port)) return true;
    let port = p.units(UnitType.Port)[0];
    if (port === undefined) {
      const cost = game.unitInfo(UnitType.Port).cost(game, p);
      p.addGold(cost);
      const tile = this.portTile();
      if (tile === null) {
        p.removeGold(cost);
        return false;
      }
      port = p.buildUnit(UnitType.Port, tile, {});
      game.addExecution(new PortExecution(port));
    }
    if (game.config().isUnitDisabled(UnitType.Warship)) return true;
    const sea = game.neighbors(port.tile()).find((t) => game.isWater(t));
    if (sea === undefined) return true;
    for (let i = 0; i < PIRATES.startWarships; i++) {
      const cost = game.unitInfo(UnitType.Warship).cost(game, p);
      p.addGold(cost);
      const spawn = p.canBuild(UnitType.Warship, sea);
      if (spawn === false) {
        p.removeGold(cost);
        continue;
      }
      const ship = p.buildUnit(UnitType.Warship, spawn, {
        patrolTile: sea,
      });
      game.addExecution(new WarshipExecution(ship));
    }
    return true;
  }

  private portTile(): TileRef | null {
    const p = this.player;
    const spawn = p.spawnTile();
    let best: TileRef | null = null;
    let bestDist = Infinity;
    for (const t of p.borderTiles()) {
      if (!this.game.isShore(t)) continue;
      const d = spawn === undefined ? 0 : this.game.manhattanDist(t, spawn);
      if (d >= bestDist) continue;
      const ok = p.canBuild(UnitType.Port, t);
      if (ok === false) continue;
      best = ok;
      bestDist = d;
    }
    return best;
  }
}
