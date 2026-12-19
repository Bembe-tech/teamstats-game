import type { ExecRecord } from "../snapshot/SnapshotContext";
import { tspSnapshotUnsupported } from "./TspSnapshot";
// TeamStats.Pro "Commanders & Buffs" (created by Zilka): the player's own
// orders. zilka_commander picks the commander (any time in the spawn phase,
// once afterwards if none was picked); zilka_ultimate fires the ultimate
// (the Scientist names a target player).
import { Execution, Game, Player } from "../game/Game";
import { PlayerID } from "@openfront/engine-api/game/GameTypes";
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import { COMMANDER_IDS, Commander } from "@openfront/engine-lib/game/ZilkaMode";
import { patchZilka, useUltimate } from "./ZilkaExecution";

export function pickCommander(mg: Game, p: Player, c: number): boolean {
  if (!mg.config().commandersMode() || p.type() === PlayerType.Bot) return false;
  if (!(COMMANDER_IDS as readonly number[]).includes(c)) return false;
  const current = p.zilka()?.commander ?? Commander.None;
  if (!mg.inSpawnPhase() && current !== Commander.None) return false;
  patchZilka(p, { commander: c as Commander });
  return true;
}

export class ZilkaCommanderExecution implements Execution {
  snapshot(): ExecRecord {
    return tspSnapshotUnsupported(this);
  }

  private active = true;
  constructor(
    private player: Player,
    private commander: number,
  ) {}

  init(mg: Game): void {
    pickCommander(mg, this.player, this.commander);
    this.active = false;
  }

  tick(): void {}

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }
}

export class ZilkaUltimateExecution implements Execution {
  snapshot(): ExecRecord {
    return tspSnapshotUnsupported(this);
  }

  private active = true;
  private mg: Game | null = null;
  constructor(
    private player: Player,
    private target: PlayerID | null,
  ) {}

  init(mg: Game): void {
    this.mg = mg;
  }

  tick(): void {
    const mg = this.mg!;
    let target: Player | null = null;
    if (this.target !== null && mg.hasPlayer(this.target)) {
      target = mg.player(this.target);
    }
    useUltimate(mg, this.player, target);
    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
