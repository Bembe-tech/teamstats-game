// TeamStats.Pro "Boss Mode" (GameConfig.bossMode).
//
// The lobby host is the boss: alone on one team (Red), everyone else, humans
// and nations, is the other team (Blue) and can send each other troops and
// gold. The boss starts on a much bigger region with extra troops and has the
// Self Economy rules (own ports trade with each other, every train stop pays
// 35k, no trade with anyone else).
//
// Boss power (percent, 100 = a normal player): the boss counts as that many
// normal players sharing its land and troops (troop cap and growth, see
// Config.maxTroops / troopIncreaseRate) and its gold is multiplied. It is the base power, which grows with the number of
// challengers that spawned, times a rubber band that BossExecution moves every
// few seconds: when the boss is clearly losing (its share of land and troops
// among boss + challengers is low) it gets a gentle buff, when it is clearly
// winning a gentle debuff, in between it drifts back to 100%.
//
// The game ends when the boss is dead (challengers win), when every
// challenger is dead (the boss wins), or with the normal land share win.

import { pow } from "../DetMath";
import { Difficulty, PlayerType } from "@openfront/engine-api/game/GameTypes";

export const BOSS_MODE = {
  /** Spawn radius of a normal player (getSpawnTiles). */
  normalSpawnRadius: 4,
  /** The boss's region is about (2 + challengers) normal regions... */
  spawnAreaBase: 2,
  /** ...up to this radius. */
  maxSpawnRadius: 18,
  /** Extra troops the boss gets on spawn, per challenger (a player starts with 25k). */
  startTroopsPerChallenger: 10_000,
  /**
   * Multiplayer: the boss picks its spawn first, in up to this many ticks
   * (20 s; a random spot if it does not), and cannot move it afterwards. The
   * challengers can spawn once the boss has landed; the spawn phase is this
   * much longer than normal.
   */
  bossPickTicks: 200,
  /** Start gold of every challenger (not the boss, not tribes). */
  challengerStartGold: 5_000_000,
  /** Gold multiplier of every challenger. */
  challengerGoldMultiplier: 2,
  /**
   * Base power: basePowerMultiplier * challengers^basePowerExponent +
   * basePowerBonus, at least basePowerMin. The boss with power m counts as
   * m/100 normal players that share its land and troops (Config.maxTroops,
   * Config.troopIncreaseRate), so 70 * challengers gives the boss about 70%
   * of the whole team's troop cap and growth (90% played too strong: one
   * player with one army beats a team that has to coordinate). Checked with tests/perf/fullgame/BossSim.ts.
   */
  basePowerMultiplier: 70,
  basePowerExponent: 1,
  basePowerBonus: 0,
  basePowerMin: 110,
  /** Upper limit of the base power (maps with dozens of nations). */
  basePowerMax: 6000,
  /**
   * Truce at the start in ticks (90 s): spawn immunity, humans cannot attack
   * humans, so the boss expands into free land first and its neighbours get
   * time to grow and send each other troops.
   */
  truceTicks: 900,
  /**
   * Share of the troops above the cap lost per tick (0.003 = 3% a second,
   * half gone in about 23 s). Normally troops above the cap are cut on the
   * next tick; in Boss Mode the team can pool donations on one player.
   */
  overCapDecay: 0.003,
  /** Rubber band check interval in ticks (10 s). */
  checkTicks: 100,
  /** Boss score (percent) below which the boss is "losing"... */
  lowScore: 35,
  /** ...and above which it is "winning". */
  highScore: 60,
  /** Rubber band change per check while losing/winning (percent points). */
  step: 4,
  /** Drift back towards 100 per check inside the band. */
  relax: 1,
  /** Rubber band limits (percent). */
  rubberMin: 60,
  rubberMax: 110,
};

/** Spawn radius of the boss for the given number of challengers. */
export function bossSpawnRadius(challengers: number): number {
  const n = Math.max(1, challengers);
  const r = Math.round(
    BOSS_MODE.normalSpawnRadius * Math.sqrt(BOSS_MODE.spawnAreaBase + n),
  );
  return Math.min(BOSS_MODE.maxSpawnRadius, r);
}

/**
 * How much one challenger counts for the boss's power: a human 1, a nation
 * by difficulty (nations have a smaller troop cap on Easy/Medium).
 */
export function challengerWeight(
  type: PlayerType,
  difficulty: Difficulty,
): number {
  if (type !== PlayerType.Nation) return 1;
  switch (difficulty) {
    case Difficulty.Easy:
      return 0.5;
    case Difficulty.Medium:
      return 0.75;
    case Difficulty.Impossible:
      return 1.25;
    default:
      return 1;
  }
}

/** Base boss power (percent) for the given (weighted) number of challengers. */
export function bossBasePower(challengers: number): number {
  const n = Math.max(1, challengers);
  const p =
    Math.round(
      BOSS_MODE.basePowerMultiplier * pow(n, BOSS_MODE.basePowerExponent),
    ) + BOSS_MODE.basePowerBonus;
  return Math.min(BOSS_MODE.basePowerMax, Math.max(BOSS_MODE.basePowerMin, p));
}

/** Total boss power (percent): base times the rubber band. */
export function bossPower(base: number, rubber: number): number {
  return Math.max(1, Math.floor((base * rubber) / 100));
}

/**
 * Boss score in percent: the boss's share of land (weight 2) and troops
 * (weight 1) among the boss and the living challengers.
 */
export function bossScore(
  bossLand: number,
  challengerLand: number,
  bossTroops: number,
  challengerTroops: number,
): number {
  const land =
    bossLand + challengerLand > 0
      ? (100 * bossLand) / (bossLand + challengerLand)
      : 50;
  const troops =
    bossTroops + challengerTroops > 0
      ? (100 * bossTroops) / (bossTroops + challengerTroops)
      : 50;
  return Math.floor((2 * land + troops) / 3);
}

/** Next rubber band value for the given score. */
export function nextRubber(rubber: number, score: number): number {
  let r = rubber;
  if (score < BOSS_MODE.lowScore) r += BOSS_MODE.step;
  else if (score > BOSS_MODE.highScore) r -= BOSS_MODE.step;
  else if (r > 100) r = Math.max(100, r - BOSS_MODE.relax);
  else if (r < 100) r = Math.min(100, r + BOSS_MODE.relax);
  return Math.max(BOSS_MODE.rubberMin, Math.min(BOSS_MODE.rubberMax, r));
}
