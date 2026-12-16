import type { ExecRecord } from "../snapshot/SnapshotContext";
import { tspSnapshotUnsupported } from "./TspSnapshot";
// TeamStats.Pro "Boss Mode" (GameConfig.bossMode, see game/BossMode.ts).
// After the spawn phase: sets the boss's power from the challengers that
// spawned and gives the boss its extra start troops; every 10 s moves the
// rubber band (gentle buff while the boss is losing, debuff while it is
// winning); ends the game when the boss or every challenger is dead.
import {
  BOSS_MODE,
  bossBasePower,
  bossPower,
  bossScore,
  challengerWeight,
  nextRubber,
} from "@openfront/engine-lib/game/BossMode";
import { Execution, Game, Player } from "../game/Game";
import { ColoredTeams, GameType, MessageType, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { GameID } from "@openfront/engine-api/Schemas";
import { SpawnExecution } from "./SpawnExecution";

export class BossExecution implements Execution {
  snapshot(): ExecRecord {
    return tspSnapshotUnsupported(this);
  }

  private active = true;
  private mg!: Game;
  private boss: Player | null = null;
  private started = false;
  private base = 100;
  private rubber = 100;
  private landed = false;
  private autoSpawned = false;

  init(mg: Game, ticks: number) {
    this.mg = mg;
    const id = mg.bossID();
    this.boss = id !== null && mg.hasPlayer(id) ? mg.player(id) : null;
    if (this.boss === null) this.active = false;
  }

  /** Current rubber band (percent), for tests and simulations. */
  rubberBand(): number {
    return this.rubber;
  }

  private challengers(): Player[] {
    return this.mg
      .allPlayers()
      .filter(
        (p) =>
          p !== this.boss &&
          p.type() !== PlayerType.Bot &&
          p.team() === ColoredTeams.Blue,
      );
  }

  /**
   * Spawn phase (multiplayer): tell everyone when the boss has landed, and
   * put the boss on a random spot if it has not picked one in time.
   */
  private spawnPhaseTick() {
    const boss = this.boss!;
    if (this.mg.config().gameConfig().gameType === GameType.Singleplayer) {
      return;
    }
    if (!this.landed && boss.hasSpawned()) {
      this.landed = true;
      this.mg.displayMessage(
        "events_display.boss_landed",
        MessageType.CHAT,
        null,
        undefined,
        { name: boss.displayName() },
        undefined,
        boss.id(),
      );
      return;
    }
    if (
      !this.landed &&
      !this.autoSpawned &&
      this.mg.ticks() >= BOSS_MODE.bossPickTicks
    ) {
      this.autoSpawned = true;
      this.mg.addExecution(
        new SpawnExecution("bossspawn" as GameID, boss.info()),
      );
    }
  }

  tick(ticks: number) {
    const boss = this.boss!;
    if (this.mg.inSpawnPhase()) {
      this.spawnPhaseTick();
      return;
    }
    if (!this.started) {
      this.started = true;
      const difficulty = this.mg.config().gameConfig().difficulty;
      const spawned = this.challengers()
        .filter((p) => p.hasSpawned())
        .reduce((s, p) => s + challengerWeight(p.type(), difficulty), 0);
      this.base = bossBasePower(Math.max(1, spawned));
      boss.setBossPower(bossPower(this.base, this.rubber));
      if (boss.hasSpawned()) {
        boss.addTroops(
          Math.floor(BOSS_MODE.startTroopsPerChallenger * Math.max(1, spawned)),
        );
      }
      return;
    }
    if (ticks % BOSS_MODE.checkTicks !== 0) return;
    if (this.mg.getWinner() !== null) {
      this.active = false;
      return;
    }

    const alive = this.challengers().filter((p) => p.isAlive());
    if (!boss.isAlive()) {
      this.mg.setWinner(ColoredTeams.Blue, this.mg.stats().stats());
      this.active = false;
      return;
    }
    if (alive.length === 0) {
      this.mg.setWinner(ColoredTeams.Red, this.mg.stats().stats());
      this.active = false;
      return;
    }

    let land = 0;
    let troops = 0;
    for (const p of alive) {
      land += p.numTilesOwned();
      troops += p.troops();
    }
    const score = bossScore(boss.numTilesOwned(), land, boss.troops(), troops);
    const prev = this.rubber;
    this.rubber = nextRubber(this.rubber, score);
    boss.setBossPower(bossPower(this.base, this.rubber));

    // Tell everyone when the boss crosses into a buff or a debuff
    const side = (r: number) => (r > 100 ? 1 : r < 100 ? -1 : 0);
    if (side(this.rubber) !== side(prev) && side(this.rubber) !== 0) {
      this.mg.displayMessage(
        this.rubber > 100
          ? "events_display.boss_buffed"
          : "events_display.boss_debuffed",
        MessageType.CHAT,
        null,
        undefined,
        { name: boss.displayName(), power: boss.bossPower() },
      );
    }
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }
}
