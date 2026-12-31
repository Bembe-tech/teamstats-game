import { TileRef } from "@openfront/engine-api/game/GameMap";
import { PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { Game, Player } from "../../game/Game";
import { ConstructionExecution } from "../ConstructionExecution";
import { NukeExecution } from "../NukeExecution";
import { randTerritoryTileArray } from "./NationUtils";
import { trainerPolicy } from "./TrainerPolicy";

/** Coarse cells the target search works on, in tiles */
const CELL = 10;
/** Only every so many cells a bomb's centre is tried */
const STEP = 2;
/** Cells a hydrogen bomb surely turns into fallout (inner radius 80, some of the ring to 100) */
const REACH = 9;
/** A bomb that takes less tribe land than this many cells is not worth its gold */
const MIN_CELLS = 60;

export interface SpeedrunPlan {
  stopShare: number; // no more cities once we own this share of the land: gold for the bombs
  finishShare: number; // from this share on, the army goes all out:
  finishHome: number; // only this share of the troop cap stays home
  freeShare: number; // most of the troops at home that go into free land at once
  silos: number;
  bombs: number;
  bombShare: number; // no more bombs from this share on: they would land after the win
  keepCost: number;
  keepSwap: boolean;
  homeEarly: number | null;
  homeMid: number | null;
  homeLate: number | null;
  finishFrom: number | null;
  keepPower: number; // how much many neighbors speak against surrounding a tribe (planBotAttacks)
}

/** The bot plays a solo speedrun (TrainerPolicy.speedrun), or null. */
export function speedrunPlan(
  game: Game,
  playerName?: string,
): SpeedrunPlan | null {
  const s = trainerPolicy(game, playerName)?.speedrun;
  if (s === undefined || s === null) return null;
  const num = (v: unknown, lo: number, hi: number, start: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.min(hi, Math.max(lo, v))
      : start;
  return {
    stopShare: num(s.stopShare, 0.05, 1, 0.35),
    finishShare: num(s.finishShare, 0.05, 1, 1),
    finishHome: num(s.finishHome, 0.02, 0.6, 0.33),
    freeShare: num(s.freeShare, 0.005, 1, 1),
    silos: Math.round(num(s.silos, 1, 6, 2)),
    bombs: Math.round(num(s.bombs, 0, 10, 4)),
    bombShare: num(s.bombShare, 0.05, 1, 1),
    keepPower: num(s.keepPower, 0, 4, 0),
    keepCost: num(s.keepCost, 0, 1, 0),
    keepSwap: num(s.keepSwap, 0, 1, 0) >= 0.5,
    homeEarly: num(s.homeEarly, 0, 0.8, 0) || null,
    homeMid: num(s.homeMid, 0, 0.8, 0) || null,
    homeLate: num(s.homeLate, 0, 0.8, 0) || null,
    finishFrom: num(s.finishFrom, 0, 1, 0) || null,
  };
}

/** Share of the troop cap that stays home before the last attack; `usual` where nothing else is set. */
export function speedrunReserve(
  plan: SpeedrunPlan,
  share: number,
  usual: number,
): number {
  const early = plan.homeEarly ?? usual;
  const mid = plan.homeMid ?? usual;
  const late = plan.homeLate ?? usual;
  const between = (from: number, a: number, to: number, b: number) =>
    a + (b - a) * Math.min(1, Math.max(0, (share - from) / (to - from)));
  const home =
    share < 0.1
      ? between(0.03, early, 0.1, mid)
      : between(0.1, mid, 0.25, late);
  const from = plan.finishFrom;
  return from !== null && share > from && from < plan.finishShare
    ? between(from, home, plan.finishShare, plan.finishHome)
    : home;
}

/** Our share of the land that counts for the win: all of it without fallout. */
export function speedrunShare(game: Game, player: Player): number {
  const open = game.numLandTiles() - game.numTilesWithFallout();
  return open <= 0 ? 1 : player.numTilesOwned() / open;
}

/**
 * Where a hydrogen bomb takes the most tribe land off the map and none of ours, far from us
 * first: the land next to us falls to our attacks anyway. `taken` are bombs on their way.
 */
export function speedrunTarget(
  game: Game,
  player: Player,
  taken: TileRef[],
): TileRef | null {
  const w = Math.ceil(game.width() / CELL);
  const h = Math.ceil(game.height() / CELL);
  const at = (cx: number, cy: number) =>
    game.ref(
      Math.min(game.width() - 1, cx * CELL + CELL / 2),
      Math.min(game.height() - 1, cy * CELL + CELL / 2),
    );
  // 1 tribe land, 2 ours, 0 the rest
  const cells = new Uint8Array(w * h);
  const us = player.smallID();
  const spread = REACH * CELL * 2;
  let ownX = 0;
  let ownY = 0;
  let own = 0;
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < w; cx++) {
      const tile = at(cx, cy);
      if (!game.isLand(tile) || !game.hasOwner(tile)) continue;
      const owner = game.owner(tile);
      if (!owner.isPlayer()) continue;
      if (owner.smallID() === us) {
        cells[cy * w + cx] = 2;
        ownX += cx;
        ownY += cy;
        own++;
      } else if (owner.type() === PlayerType.Bot) {
        cells[cy * w + cx] = 1;
      }
    }
  }
  if (own === 0) return null;
  const midX = Math.floor(ownX / own);
  const midY = Math.floor(ownY / own);
  const spots: { tile: TileRef; count: number; dist: number }[] = [];
  let most = 0;
  for (let cy = 0; cy < h; cy += STEP) {
    for (let cx = 0; cx < w; cx += STEP) {
      const tile = at(cx, cy);
      if (
        taken.some((t) => game.euclideanDistSquared(t, tile) < spread * spread)
      ) {
        continue;
      }
      let count = 0;
      let ours = false;
      for (let dy = -REACH - 1; dy <= REACH + 1 && !ours; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= h) continue;
        for (let dx = -REACH - 1; dx <= REACH + 1; dx++) {
          const x = cx + dx;
          if (x < 0 || x >= w) continue;
          const d = dx * dx + dy * dy;
          if (d > (REACH + 1) * (REACH + 1)) continue;
          const cell = cells[y * w + x];
          if (cell === 2) {
            ours = true;
            break;
          }
          if (cell === 1 && d <= REACH * REACH) count++;
        }
      }
      if (ours || count < MIN_CELLS) continue;
      if (count > most) most = count;
      const dx = cx - midX;
      const dy = cy - midY;
      spots.push({ tile, count, dist: dx * dx + dy * dy });
    }
  }
  let best: (typeof spots)[number] | null = null;
  for (const s of spots) {
    if (s.count * 10 < most * 8) continue;
    if (best === null || s.dist > best.dist) best = s;
  }
  return best?.tile ?? null;
}

/**
 * The end of a solo speedrun (Bembe, 2026-12-29): the win takes 80% of the land without
 * fallout, so the last gold goes into hydrogen bombs on the tribes farthest from us.
 */
export class SpeedrunFinish {
  private sent: TileRef[] = [];
  private silosAsked = 0;

  constructor(
    private random: PseudoRandom,
    private game: Game,
    private player: Player,
  ) {}

  /** Gold is kept for the bombs: no more cities. */
  saving(): boolean {
    const plan = speedrunPlan(this.game, this.player.name());
    if (plan === null || this.sent.length >= plan.bombs) return false;
    const share = speedrunShare(this.game, this.player);
    return share >= plan.stopShare && share < plan.bombShare;
  }

  /** Called once a second. */
  tick(): void {
    const plan = speedrunPlan(this.game, this.player.name());
    if (plan === null || !this.saving()) return;
    const cost = (type: UnitType) =>
      this.game.unitInfo(type).cost(this.game, this.player);
    const bomb = cost(UnitType.HydrogenBomb);
    const silos = this.player.units(UnitType.MissileSilo);
    // The first silo as soon as saving starts, so that it is up when the gold is there
    if (this.silosAsked < Math.min(plan.silos, plan.bombs)) {
      if (this.player.gold() < cost(UnitType.MissileSilo)) return;
      const target = speedrunTarget(this.game, this.player, this.sent);
      if (target === null) return;
      const tile = this.siloSpot(target);
      if (tile === null) return;
      this.silosAsked++;
      this.game.addExecution(
        new ConstructionExecution(this.player, UnitType.MissileSilo, tile),
      );
      return;
    }
    if (this.player.gold() < bomb) return;
    if (!silos.some((s) => !s.isUnderConstruction() && !s.isInCooldown()))
      return;
    const target = speedrunTarget(this.game, this.player, this.sent);
    if (
      target === null ||
      this.player.canBuild(UnitType.HydrogenBomb, target) === false
    ) {
      return;
    }
    this.sent.push(target);
    this.game.addExecution(
      new NukeExecution(UnitType.HydrogenBomb, this.player, target),
    );
  }

  /** The spot of ours nearest to the target: a shorter flight. */
  private siloSpot(target: TileRef): TileRef | null {
    let best: TileRef | null = null;
    let near = Infinity;
    for (const tile of randTerritoryTileArray(
      this.random,
      this.game,
      this.player,
      60,
    )) {
      const d = this.game.euclideanDistSquared(tile, target);
      if (d >= near) continue;
      if (this.player.canBuild(UnitType.MissileSilo, tile) === false) continue;
      near = d;
      best = tile;
    }
    return best;
  }
}
