// TeamStats.Pro "Commanders & Buffs" (created by Zilka): rule hooks used by
// the executions (attacks, nukes, conquest, piracy). Numbers in ZilkaMode.ts.
import { Game, Player } from "./Game";
import { PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  COMMANDERS,
  Commander,
  ZilkaSite,
  ZilkaView,
  inSiteRadius,
  zilkaSpawnBanRadius,
  zilkaAttackSpeedPercent,
  zilkaNukeSizePercent,
  zilkaNukeSpeedMult,
} from "@openfront/engine-lib/game/ZilkaMode";

function view(p: Player | null): ZilkaView | null {
  return p === null ? null : (p.zilka?.() ?? null);
}

/**
 * Attack cost (tick fraction) and attacker loss multipliers. A cost below 1
 * means a faster attack.
 */
export function zilkaAttackAdjust(
  attacker: Player,
  defender: Player | null,
  defenderHasDefensePost: boolean,
): { costMult: number; lossMult: number } {
  const a = view(attacker);
  const d = view(defender);
  let costMult = 100 / zilkaAttackSpeedPercent(a, d);
  let lossMult = 1;
  // Tank: its defense posts are twice as strong (slower and bloodier to take)
  if (defenderHasDefensePost && d?.commander === Commander.Tank) {
    costMult *= COMMANDERS.tank.defensePostMult;
    lossMult *= COMMANDERS.tank.defensePostMult;
  }
  return { costMult, lossMult };
}

/** Old Tank ultimate (timed shield troops); 0 since the 12-16 passive ultimate. */
export function zilkaShieldTroops(p: Player): number {
  const z = p.zilka?.() ?? null;
  return z !== null && z.shieldOn ? z.lockedTroops : 0;
}

export function zilkaNukeSpeed(mg: Game, owner: Player, speed: number): number {
  if (!mg.config().zilkaMode()) return speed;
  return Math.round(speed * zilkaNukeSpeedMult(owner.zilka?.() ?? null));
}

/** Nuke blast radii of this owner (Scientist: +10%). */
export function zilkaNukeMagnitude(
  mg: Game,
  owner: Player,
  type: UnitType,
): { inner: number; outer: number } {
  const m = mg.config().nukeMagnitudes(type);
  if (!mg.config().zilkaMode()) return m;
  const pct = zilkaNukeSizePercent(owner.zilka?.() ?? null);
  if (pct === 100) return m;
  return {
    inner: Math.round((m.inner * pct) / 100),
    outer: Math.round((m.outer * pct) / 100),
  };
}

/** Banker: +20% gold from conquest. */
export function zilkaConquestGold(conqueror: Player, gold: bigint): bigint {
  if (conqueror.zilka?.()?.commander !== Commander.Banker) return gold;
  return (gold * BigInt(COMMANDERS.banker.conquestGoldPercent)) / 100n;
}

/** Pirate: +50% gold from captured trade ships. */
export function zilkaPiracyGold(pirate: Player, gold: bigint): bigint {
  if (pirate.zilka?.()?.commander !== Commander.Pirate) return gold;
  return (gold * BigInt(COMMANDERS.pirate.piracyGoldPercent)) / 100n;
}

/** Scientist ultimate: a frozen player receives no troops and no gold. */
export function zilkaFrozen(p: Player): boolean {
  return p.zilka?.()?.frozen === true;
}

/** Tank: its defense posts cover 50% more ground. */
export function zilkaDefensePostRange(defender: Player, range: number): number {
  if (defender.zilka?.()?.commander !== Commander.Tank) return range;
  return Math.round((range * COMMANDERS.tank.defensePostRangePercent) / 100);
}

// ------------------------------------------------------------ spawn ban
// The buff sites of each running game (set by ZilkaExecution). Both the
// server and every client run the same engine, so this stays deterministic.
const SITES = new WeakMap<Game, readonly ZilkaSite[]>();

/** Players who start on a lobby start point (Zilka 12-16): PlayerID -> slot. */
const SLOT_PLAYERS = new WeakMap<Game, Map<string, number>>();

export function setZilkaSlotPlayers(mg: Game, players: Map<string, number>) {
  SLOT_PLAYERS.set(mg, players);
}

/** The lobby start point the player starts on, else null. */
export function zilkaSlotOf(mg: Game, playerID: string): number | null {
  return SLOT_PLAYERS.get(mg)?.get(playerID) ?? null;
}

export function setZilkaSpawnSites(mg: Game, sites: readonly ZilkaSite[]) {
  SITES.set(mg, sites);
}

/**
 * Commanders & Buffs: nobody spawns with a tile closer than
 * ZILKA.spawnBanRadius to a buff site (tribes may, they are just land).
 */
export function zilkaSpawnBlocked(
  mg: Game,
  type: PlayerType,
  tiles: readonly TileRef[],
): boolean {
  if (!mg.config().zilkaMode() || type === PlayerType.Bot) return false;
  const sites = SITES.get(mg);
  if (sites === undefined || sites.length === 0) return false;
  const r = zilkaSpawnBanRadius(mg.width(), mg.height());
  for (const t of tiles) {
    const x = mg.x(t);
    const y = mg.y(t);
    for (const s of sites) {
      if (s.kind !== "state" && inSiteRadius(s, x, y, r)) return true;
    }
  }
  return false;
}
