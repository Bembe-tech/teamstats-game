import { TileRef } from "@openfront/engine-api/game/GameMap";
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import { Game, Player } from "../../game/Game";

/**
 * TRAINER.PRO (Bane and Bembe, 2026-12-30: good players first take the tribes that cut the
 * opponent off from more land, and leave the ones only they can reach for later). The tribes as
 * a graph: who touches whom. A tribe belongs to whoever has fewer tribes to take on the way to it.
 */
export class TribeRace {
  private readonly tribes: Player[] = [];
  private readonly land: number[] = [];
  private readonly next: Set<number>[] = [];
  private readonly index = new Map<Player, number>();
  private readonly ours: number[];
  private readonly theirs: number[];

  constructor(game: Game, us: Player, opponent: Player) {
    const bySmallID = new Map<number, number>();
    for (const p of game.players()) {
      if (p.type() !== PlayerType.Bot || !p.isAlive()) continue;
      bySmallID.set(p.smallID(), this.tribes.length);
      this.index.set(p, this.tribes.length);
      this.tribes.push(p);
      this.land.push(p.numTilesOwned());
      this.next.push(new Set());
    }
    const map = game.map();
    const nbuf: TileRef[] = [0, 0, 0, 0];
    const nextToUs: number[] = [];
    const nextToThem: number[] = [];
    this.tribes.forEach((tribe, i) => {
      let us1 = false;
      let them1 = false;
      tribe.borderTiles().forEach((tile) => {
        const n = map.neighbors4(tile, nbuf);
        for (let k = 0; k < n; k++) {
          const id = map.ownerID(nbuf[k]);
          if (id === us.smallID()) us1 = true;
          else if (id === opponent.smallID()) them1 = true;
          else {
            const j = bySmallID.get(id);
            if (j !== undefined && j !== i) this.next[i].add(j);
          }
        }
      });
      if (us1) nextToUs.push(i);
      if (them1) nextToThem.push(i);
    });
    this.ours = this.steps(nextToUs);
    this.theirs = this.steps(nextToThem);
  }

  // Tribes to take until each one is reached, itself included; Infinity where there is no way
  private steps(from: number[]): number[] {
    const steps = new Array<number>(this.tribes.length).fill(Infinity);
    for (const i of from) steps[i] = 1;
    const queue = [...from];
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      for (const j of this.next[i]) {
        if (steps[j] !== Infinity) continue;
        steps[j] = steps[i] + 1;
        queue.push(j);
      }
    }
    return steps;
  }

  /** The land that becomes ours in the race once we hold this tribe: what it takes from them. */
  gain(tribe: Player): number {
    const at = this.index.get(tribe);
    if (at === undefined) return 0;
    const share = (ours: number, theirs: number) =>
      theirs === Infinity || ours < theirs ? 1 : ours === theirs ? 0.5 : 0;
    const after = this.steps([at]);
    let gain = 0;
    for (let i = 0; i < this.tribes.length; i++) {
      if (this.theirs[i] === Infinity) continue;
      // Holding it, its neighbours are one step away
      const ours = Math.min(this.ours[i], Math.max(0, after[i] - 1));
      if (ours === this.ours[i]) continue;
      gain +=
        this.land[i] *
        (share(ours, this.theirs[i]) - share(this.ours[i], this.theirs[i]));
    }
    return gain;
  }

  /**
   * How much this tribe is worth taking before the opponent does, 0..1: half when they are at most one
   * tribe away from it, the rest by the land behind it that it shuts them off from. Nothing for
   * tribes only we can reach: those can wait.
   */
  contested(tribe: Player): number {
    const at = this.index.get(tribe);
    if (at === undefined || this.theirs[at] > 2) return 0;
    return 0.5 + 0.5 * Math.min(1, this.gain(tribe) / (4 * this.land[at] + 1));
  }
}
