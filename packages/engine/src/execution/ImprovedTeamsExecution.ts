import type { ExecRecord } from "../snapshot/SnapshotContext";
import { tspSnapshotUnsupported } from "./TspSnapshot";
// TeamStats.Pro "Improved Teams" (GameConfig.improvedTeams, game/ImprovedTeams.ts):
// when the spawn phase ends, every player and nation that spawned gets a free
// city on its spawn (pirates excepted) (or the nearest own tile where a city fits).
import { Execution, Game, Player } from "../game/Game";
import { PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import { IMPROVED_TEAMS, isPirate } from "../game/ImprovedTeams";
import { CityExecution } from "./CityExecution";

export class ImprovedTeamsExecution implements Execution {
  snapshot(): ExecRecord {
    return tspSnapshotUnsupported(this);
  }

  private active = true;
  private mg!: Game;

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    if (mg.config().isUnitDisabled(UnitType.City)) this.active = false;
  }

  tick(ticks: number): void {
    if (this.mg.inSpawnPhase()) return;
    for (const p of this.mg.allPlayers()) {
      if (p.type() === PlayerType.Bot) continue;
      // pirates get a port and warships instead (nation/PirateBehavior.ts)
      if (isPirate(this.mg, p)) continue;
      if (!p.isAlive() || !p.hasSpawned()) continue;
      for (let i = 0; i < IMPROVED_TEAMS.startCities; i++) {
        this.giveCity(p);
      }
    }
    this.active = false;
  }

  /** A free city: the gold it costs is added first, so the next city costs as usual after one. */
  private giveCity(p: Player): void {
    // canBuild also checks the price, so the gold goes in first
    const cost = this.mg.unitInfo(UnitType.City).cost(this.mg, p);
    p.addGold(cost);
    const tile = this.cityTile(p);
    if (tile === null) {
      p.removeGold(cost);
      return;
    }
    const city = p.buildUnit(UnitType.City, tile, {});
    this.mg.addExecution(new CityExecution(city));
  }

  private cityTile(p: Player): TileRef | null {
    const spawn = p.spawnTile();
    if (spawn !== undefined) {
      const t = p.canBuild(UnitType.City, spawn);
      if (t !== false) return t;
    }
    // Fallback: any own tile where a city fits, closest to the spawn first.
    let best: TileRef | null = null;
    let bestDist = Infinity;
    for (const t of p.tiles()) {
      const d = spawn === undefined ? 0 : this.mg.manhattanDist(t, spawn);
      if (d >= bestDist) continue;
      const ok = p.canBuild(UnitType.City, t);
      if (ok === false) continue;
      best = ok;
      bestDist = d;
      if (d === 0) break;
    }
    return best;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }
}
