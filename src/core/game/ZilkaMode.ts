// TeamStats.Pro "Commanders & Buffs" (GameConfig.zilkaMode). Created by Zilka.
//
// 1. BUFF SITES (neutral buildings, capture the flag). From minute 5 they
//    appear on random land. A side captures a site by holding the site's
//    tile for ZILKA.captureHoldSec without a break; the holder keeps the buff
//    while it owns that tile. A site nobody captured within captureWindowSec
//    is gone; every site moves away siteLifeSec after it appeared and a new
//    one shows up somewhere else respawnSec later. Sites are not units, so
//    nukes cannot destroy them.
//      - Oil Refinery: x3 gold generation (the passive income).
//      - Mercenary Barracks: +0.5% troop regeneration (of the troop cap per
//        second) and +100k max troops.
//    From minute 20 THE STATE appears on the border of the two largest
//    players (every 20 minutes). Whoever captures it gets $10M at once and
//    for 5 minutes +250k max troops, x2 attack speed, x2 nuke speed and x2
//    vision in Fog of War.
//
// 2. COMMANDERS, picked in the spawn phase, for the whole game. Each has an
//    ultimate (unlock condition, 5 minute cooldown). Numbers in COMMANDERS.
//
// Everything that reads these rules (Config, AttackExecution, NukeExecution,
// ...) asks the helpers at the bottom of this file with the player's
// ZilkaView, so the client computes the same prices and caps.
import { UnitType } from "./Game";
import { TileRef } from "./GameMap";

export const enum Commander {
  None = 0,
  Warlord = 1,
  Banker = 2,
  Scientist = 3,
  Tank = 4,
  Pirate = 5,
}

export const COMMANDER_IDS = [
  Commander.Warlord,
  Commander.Banker,
  Commander.Scientist,
  Commander.Tank,
  Commander.Pirate,
] as const;

export const ZILKA = {
  // --- Buff sites ---
  /** First buff sites appear this many seconds after the spawn phase. */
  firstSiteSec: 5 * 60,
  /** A site moves away this long after it appeared. */
  siteLifeSec: 3 * 60,
  /** A site nobody captured in this time is gone. */
  captureWindowSec: 60,
  /** Holding the site tile this long (no break) captures it. */
  captureHoldSec: 10,
  /** A new site appears this long after the old one is gone. */
  respawnSec: 5 * 60,
  /** Sites of one kind: one per this many players, 1 to maxPerKind. */
  playersPerSite: 6,
  maxPerKind: 4,
  /** Sites keep at least this many tiles apart. */
  minSiteDistance: 40,
  /** Oil Refinery: multiplier of the passive gold income. */
  refineryGoldMult: 3,
  /** Mercenary Barracks: extra growth per second, in 1/10000 of the troop cap (0.5%). */
  barracksRegenBp: 50,
  // Troop numbers are internal units: the game shows troops / 10, so
  // 1_000_000 here is "+100k" on screen (like a city: 250_000 = 25k shown).
  barracksMaxTroops: 1_000_000,
  // --- The State ---
  stateFirstSec: 20 * 60,
  stateEverySec: 20 * 60,
  /** The State is harder to take: hold it this long. */
  stateCaptureHoldSec: 20,
  /** Gone when nobody captured it in this time. */
  stateWindowSec: 2 * 60,
  stateGold: 10_000_000,
  stateMaxTroops: 2_500_000,
  stateDurationSec: 5 * 60,
  stateAttackSpeedMult: 2,
  stateNukeSpeedMult: 2,
  stateVisionMult: 2,
  // --- Commanders ---
  ultimateCooldownSec: 5 * 60,
};

export const COMMANDERS = {
  warlord: {
    /** Troop cap per city level x1.6: 40k instead of 25k shown in game
     *  (was x2 = 50k; too strong in the first tests, Bane 12-15). */
    cityTroopsMult: 1.6,
    /** +0.25% of the cap per second (was 0.5%). */
    regenBp: 25,
    /** +10% attack speed. */
    attackSpeedPercent: 110,
    ultCityLevel: 5,
    /** 250k troops shown in game. */
    ultTroops: 2_500_000,
  },
  banker: {
    /** +50% from own trains and trade ships. */
    tradeTrainGoldPercent: 150,
    /** -50% building costs (structures, not ships or nukes). */
    buildingCostPercent: 50,
    /** +20% gold from conquering tribes, nations and players. */
    conquestGoldPercent: 120,
    ultLevel: 5,
    ultGold: 1_000_000,
    /** Interest after the ultimate: 2% of the gold every 10 s, up to 1M in total, until the cooldown ends. */
    interestBp: 200,
    interestEverySec: 10,
    interestMax: 1_000_000,
  },
  scientist: {
    nukeSpeedMult: 2,
    /** Buffed 12-15 (was the weakest): -40% nukes (was -25%), +25% blast (was +10%), -50% silos. */
    nukeCostPercent: 60,
    nukeSizePercent: 125,
    siloCostPercent: 50,
    /** Silo level 3 unlocks the ultimate (was 5). */
    ultSiloLevel: 3,
    /** Target cannot grow troops, receive troops or earn gold for this long (was 10 s). */
    freezeSec: 15,
  },
  tank: {
    /** Defense posts twice as strong. */
    defensePostMult: 2,
    /** Buffed 12-15: +10k shown in game per defense post (was +5k). */
    defensePostTroops: 100_000,
    /** Defense posts cost 50% less and cover 50% more ground. */
    defensePostCostPercent: 50,
    defensePostRangePercent: 150,
    /** 6 defense posts unlock the ultimate (was 10). */
    ultDefensePosts: 6,
    /** Attacks against the tank are half as fast while the ultimate lasts. */
    shieldSec: 60,
    /** 100k shown in game. */
    shieldTroops: 1_000_000,
  },
  pirate: {
    shipCost: 100_000,
    portCostPercent: 50,
    /** +50% gold from captured trade ships. */
    piracyGoldPercent: 150,
    /** Warship veterancy level that unlocks the built-in SAM. */
    ultWarshipLevel: 3,
    samRange: 70,
    /** Ticks between two shots of one warship (like a level 1 SAM). */
    samCooldownTicks: 90,
  },
};

export type ZilkaSiteKind = "refinery" | "barracks" | "state";

export interface ZilkaSite {
  id: number;
  kind: ZilkaSiteKind;
  tile: TileRef;
  x: number;
  y: number;
  /** smallID of the side holding the buff, 0 = nobody. */
  holder: number;
  /** smallID of the player capturing it now, 0 = nobody. */
  capturer: number;
  /** Capture progress in seconds. */
  progress: number;
  /** Seconds of holding needed. */
  need: number;
  spawnTick: number;
  /** Gone at this tick if nobody captured it by then. */
  captureByTick: number;
  /** Moves away at this tick. */
  expireTick: number;
}

/** Per player state, mirrored to the client. Replaced, never mutated. */
export interface ZilkaView {
  commander: Commander;
  /** Tick from which the ultimate can be used again (0 = never used). */
  ultReadyTick: number;
  /** The ultimate's unlock condition is met. */
  ultUnlocked: boolean;
  refinery: boolean;
  barracks: boolean;
  /** The State buff is on (ZilkaExecution turns it off at stateUntil). */
  stateOn: boolean;
  /** The State buff lasts until this tick. */
  stateUntil: number;
  /** Scientist ultimate on this player: frozen (until frozenUntil). */
  frozen: boolean;
  frozenUntil: number;
  /** Tank ultimate: attacks against this player are slower (until shieldUntil). */
  shieldOn: boolean;
  shieldUntil: number;
  /** Tank ultimate: troops that cannot be sent away (attacks, boats, donations). */
  lockedTroops: number;
  /** Banker ultimate: interest still to pay and until when. */
  interestLeft: number;
  interestUntil: number;
  /** Pirate: warships have a built-in SAM. */
  pirateSam: boolean;
}

export function emptyZilkaView(): ZilkaView {
  return {
    commander: Commander.None,
    ultReadyTick: 0,
    ultUnlocked: false,
    refinery: false,
    barracks: false,
    stateOn: false,
    stateUntil: 0,
    frozen: false,
    frozenUntil: 0,
    shieldOn: false,
    shieldUntil: 0,
    lockedTroops: 0,
    interestLeft: 0,
    interestUntil: 0,
    pirateSam: false,
  };
}

/** Anything with a zilka() view: engine players and client player views. */
export interface ZilkaHolder {
  zilka?(): ZilkaView | null;
}

export function zilkaOf(p: ZilkaHolder | null | undefined): ZilkaView | null {
  return p?.zilka?.() ?? null;
}

export function hasCommander(
  p: ZilkaHolder | null | undefined,
  c: Commander,
): boolean {
  return zilkaOf(p)?.commander === c;
}

export function stateActive(p: ZilkaHolder | null | undefined): boolean {
  return zilkaOf(p)?.stateOn === true;
}

export function isFrozen(p: ZilkaHolder | null | undefined): boolean {
  return zilkaOf(p)?.frozen === true;
}

/** Extra troop cap from buffs and commanders (cityLevels = sum of city levels). */
export function zilkaExtraMaxTroops(
  z: ZilkaView | null,
  cityLevels: number,
  cityTroops: number,
  defensePosts: number,
): number {
  if (z === null) return 0;
  let extra = 0;
  if (z.barracks) extra += ZILKA.barracksMaxTroops;
  if (z.stateOn) extra += ZILKA.stateMaxTroops;
  if (z.commander === Commander.Warlord) {
    extra += cityLevels * cityTroops * (COMMANDERS.warlord.cityTroopsMult - 1);
  }
  if (z.commander === Commander.Tank) {
    extra += defensePosts * COMMANDERS.tank.defensePostTroops;
  }
  return extra;
}

/** Extra growth per tick, in 1/10000 of the troop cap per second. */
export function zilkaRegenBp(z: ZilkaView | null): number {
  if (z === null) return 0;
  let bp = 0;
  if (z.barracks) bp += ZILKA.barracksRegenBp;
  if (z.commander === Commander.Warlord) bp += COMMANDERS.warlord.regenBp;
  return bp;
}

/** Attack speed multiplier in percent (100 = normal). */
export function zilkaAttackSpeedPercent(
  attacker: ZilkaView | null,
  defender: ZilkaView | null,
): number {
  let pct = 100;
  if (attacker !== null) {
    if (attacker.commander === Commander.Warlord) {
      pct = (pct * COMMANDERS.warlord.attackSpeedPercent) / 100;
    }
    if (attacker.stateOn) pct *= ZILKA.stateAttackSpeedMult;
  }
  if (defender !== null && defender.shieldOn) pct /= 2;
  return pct;
}

export function zilkaNukeSpeedMult(z: ZilkaView | null): number {
  if (z === null) return 1;
  let m = 1;
  if (z.commander === Commander.Scientist)
    m *= COMMANDERS.scientist.nukeSpeedMult;
  if (z.stateOn) m *= ZILKA.stateNukeSpeedMult;
  return m;
}

export function zilkaNukeSizePercent(z: ZilkaView | null): number {
  return z?.commander === Commander.Scientist
    ? COMMANDERS.scientist.nukeSizePercent
    : 100;
}

const STRUCTURES = new Set<UnitType>([
  UnitType.City,
  UnitType.Port,
  UnitType.Factory,
  UnitType.DefensePost,
  UnitType.SAMLauncher,
  UnitType.MissileSilo,
]);
const NUKES = new Set<UnitType>([
  UnitType.AtomBomb,
  UnitType.HydrogenBomb,
  UnitType.MIRV,
]);
const SHIPS = new Set<UnitType>([UnitType.Warship, UnitType.Submarine]);

/** Price of `type` for this player after commander discounts. */
export function zilkaCost(
  z: ZilkaView | null,
  type: UnitType,
  cost: bigint,
): bigint {
  if (z === null || cost <= 0n) return cost;
  switch (z.commander) {
    case Commander.Banker:
      if (STRUCTURES.has(type)) {
        return (cost * BigInt(COMMANDERS.banker.buildingCostPercent)) / 100n;
      }
      return cost;
    case Commander.Scientist:
      if (NUKES.has(type)) {
        return (cost * BigInt(COMMANDERS.scientist.nukeCostPercent)) / 100n;
      }
      if (type === UnitType.MissileSilo) {
        return (cost * BigInt(COMMANDERS.scientist.siloCostPercent)) / 100n;
      }
      return cost;
    case Commander.Tank:
      if (type === UnitType.DefensePost) {
        return (cost * BigInt(COMMANDERS.tank.defensePostCostPercent)) / 100n;
      }
      return cost;
    case Commander.Pirate:
      if (SHIPS.has(type)) return BigInt(COMMANDERS.pirate.shipCost);
      if (type === UnitType.Port) {
        return (cost * BigInt(COMMANDERS.pirate.portCostPercent)) / 100n;
      }
      return cost;
    default:
      return cost;
  }
}

/** Seconds left on the ultimate's cooldown (0 = ready). */
export function ultimateCooldownLeft(
  z: ZilkaView | null,
  tick: number,
): number {
  if (z === null || z.ultReadyTick <= tick) return 0;
  return Math.ceil((z.ultReadyTick - tick) / 10);
}

/** The Pirate's ultimate is passive (no button). */
export function ultimateIsPassive(c: Commander): boolean {
  return c === Commander.Pirate;
}

/** The Scientist's ultimate needs a target player. */
export function ultimateNeedsTarget(c: Commander): boolean {
  return c === Commander.Scientist;
}

export function commanderKey(c: Commander): string {
  switch (c) {
    case Commander.Warlord:
      return "warlord";
    case Commander.Banker:
      return "banker";
    case Commander.Scientist:
      return "scientist";
    case Commander.Tank:
      return "tank";
    case Commander.Pirate:
      return "pirate";
    default:
      return "none";
  }
}
