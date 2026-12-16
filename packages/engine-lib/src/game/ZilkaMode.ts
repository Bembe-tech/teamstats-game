// TeamStats.Pro "Commanders & Buffs" (GameConfig.zilkaMode). Created by Zilka.
//
// 1. BUFF SITES (neutral buildings, capture the flag). The first wave is on
//    the map from the start of the spawn phase (gray, not active yet) so
//    players can spawn near them, but nobody may spawn closer than
//    ZILKA.spawnBanRadius. firstSiteSec after the spawn phase a site turns
//    active for siteLifeSec. A side captures it by holding the site's tile
//    for captureHoldSec; the holder keeps the buff while it owns that tile.
//    CONTESTED: while two sides that are not friends own land inside the
//    site's zone (ZILKA.siteRadius), nobody gets the buff and capturing
//    pauses. When an active site ends, the next one of its kind appears at
//    once somewhere else (gray) and turns active respawnSec later. Sites are
//    not units, so nukes cannot destroy them.
//      - Oil Refinery: x3 gold generation (the passive income).
//      - Mercenary Barracks: +0.25% troop regeneration (of the troop cap per
//        second) and +100k max troops.
//    From minute 20 THE STATE appears on the border of the two largest
//    players (every 20 minutes). Whoever captures it gets $10M at once and
//    for 5 minutes +250k max troops, +50% attack speed, x2 nuke speed and x2
//    vision in Fog of War.
//
// 2. COMMANDERS, picked in the spawn phase, for the whole game. Each has an
//    ultimate (unlock condition, 5 minute cooldown). Numbers in COMMANDERS.
//
// Everything that reads these rules (Config, AttackExecution, NukeExecution,
// ...) asks the helpers at the bottom of this file with the player's
// ZilkaView, so the client computes the same prices and caps.
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import type {
  SpawnArea,
  TeamGameSpawnAreas,
} from "@openfront/engine-api/game/GameTypes";
import type {
  ZilkaSiteKind,
  ZilkaSite,
  ZilkaView,
} from "@openfront/engine-api/game/TspViews";
export type {
  ZilkaSiteKind,
  ZilkaSite,
  ZilkaView,
} from "@openfront/engine-api/game/TspViews";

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
  /** The first wave (shown from the spawn phase) turns active this many seconds after the spawn phase. */
  firstSiteSec: 5 * 60,
  /** A site is active this long, then moves away. */
  siteLifeSec: 3 * 60,
  /** Zone of a site in tiles: two enemies with land inside = contested. */
  siteRadius: 8,
  /** Nobody may spawn with any tile closer than this to a site. */
  spawnBanRadius: 30,
  /** Holding the site tile this long (no break) captures it. */
  captureHoldSec: 10,
  /** The next site appears (gray) right away and turns active this long after the old one ended. */
  respawnSec: 5 * 60,
  /** Sites of one kind: one per this many players, 1 to maxPerKind. */
  playersPerSite: 6,
  maxPerKind: 4,
  /** Sites keep at least this many tiles apart. */
  minSiteDistance: 40,
  /** Oil Refinery: multiplier of the passive gold income. */
  refineryGoldMult: 3,
  /** Mercenary Barracks: extra growth per second, in 1/10000 of the troop cap (0.25%, was 0.5% before 12-16). */
  barracksRegenBp: 25,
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
  /** Zilka 12-16: everyone is warned this long before it appears (shown gray on the map). */
  stateWarnSec: 60,
  stateGold: 10_000_000,
  stateMaxTroops: 2_500_000,
  stateDurationSec: 5 * 60,
  /** +50% attack speed (was x2; Zilka 12-16 "x2 -> x0.5"). */
  stateAttackSpeedMult: 1.5,
  stateNukeSpeedMult: 2,
  stateVisionMult: 2,
  // --- Commanders ---
  ultimateCooldownSec: 5 * 60,
};

export const COMMANDERS = {
  warlord: {
    /** Troop cap per city level x1.4: 35k instead of 25k shown in game
     *  (Zilka 12-16; was x2 = 50k, then x1.6 = 40k). */
    cityTroopsMult: 1.4,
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
    /** Buffed 12-15 (was the weakest): -40% nukes (was -25%), +25% blast (was +10%), -50% silos.
     *  The blast bonus counts for atom bombs, hydrogen bombs and MIRV warheads. */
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
    /** +10k shown in game per defense post (Zilka's 5k + 5k buff). */
    defensePostTroops: 100_000,
    /** Defense posts cost 50% less and cover twice the ground (Zilka 12-16, was +50%). */
    defensePostCostPercent: 50,
    defensePostRangePercent: 200,
    /** Defense posts join the rail network like cities (a factory in range). */
    defensePostRail: true,
    /** Passive ultimate from 10 defense posts: attacks against the tank are x2 slower. */
    ultDefensePosts: 10,
    ultAttackSlowPercent: 50,
  },
  pirate: {
    /** Warships and submarines cost this (Zilka 12-16, was 100k). */
    shipCost: 150_000,
    portCostPercent: 50,
    /** +50% gold from captured trade ships. */
    piracyGoldPercent: 150,
    /** A level 5 port unlocks the built-in warship SAM (was warship level 3 before 12-16). */
    ultPortLevel: 5,
    samRange: 70,
    /** Ticks between two shots of one warship (like a level 1 SAM). */
    samCooldownTicks: 90,
  },
};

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
  // Tank passive ultimate (10 defense posts): attacks against it x2 slower
  if (
    defender !== null &&
    defender.commander === Commander.Tank &&
    defender.ultUnlocked
  ) {
    pct = (pct * COMMANDERS.tank.ultAttackSlowPercent) / 100;
  }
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

/** The Pirate's and the Tank's ultimates are passive (no button). */
export function ultimateIsPassive(c: Commander): boolean {
  return c === Commander.Pirate || c === Commander.Tank;
}

/** No-spawn radius around buff sites (smaller on small maps). */
export function zilkaSpawnBanRadius(
  mapWidth: number,
  mapHeight: number,
): number {
  return Math.max(
    ZILKA.siteRadius + 2,
    Math.min(
      ZILKA.spawnBanRadius,
      Math.floor(Math.min(mapWidth, mapHeight) / 8),
    ),
  );
}

/** Inside the zone of a site? (euclidean, tile coordinates) */
export function inSiteRadius(
  site: { x: number; y: number },
  x: number,
  y: number,
  radius: number,
): boolean {
  const dx = site.x - x;
  const dy = site.y - y;
  return dx * dx + dy * dy <= radius * radius;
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

/**
 * Dedicated team spawns (soothxng / Bembe 12-16, Zilka mode only): every team
 * starts in its own part of the map, like in Age of Empires, so with Fog of
 * War you know in which corner the enemies are but not where exactly.
 * 2 teams: left and right third; 3-4: the four quarters (opposite corners
 * first); 5-8: the outer cells of a 3x3 grid. More teams: none.
 * Maps with their own spawn areas for that team count keep them.
 */
export function zilkaTeamSpawnAreas(
  width: number,
  height: number,
  numTeams: number,
): SpawnArea[] | undefined {
  const cell = (cx: number, cy: number, n: number): SpawnArea => {
    const x0 = Math.floor((cx * width) / n);
    const y0 = Math.floor((cy * height) / n);
    const x1 = Math.floor(((cx + 1) * width) / n);
    const y1 = Math.floor(((cy + 1) * height) / n);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  };
  if (numTeams === 2) {
    const w = Math.floor(width / 3);
    return [
      { x: 0, y: 0, width: w, height },
      { x: width - w, y: 0, width: w, height },
    ];
  }
  if (numTeams === 3 || numTeams === 4) {
    // top-left, bottom-right, top-right, bottom-left
    const order: [number, number][] = [
      [0, 0],
      [1, 1],
      [1, 0],
      [0, 1],
    ];
    return order.slice(0, numTeams).map(([x, y]) => cell(x, y, 2));
  }
  if (numTeams >= 5 && numTeams <= 8) {
    const order: [number, number][] = [
      [0, 0],
      [2, 2],
      [2, 0],
      [0, 2],
      [1, 0],
      [1, 2],
      [0, 1],
      [2, 1],
    ];
    return order.slice(0, numTeams).map(([x, y]) => cell(x, y, 3));
  }
  return undefined;
}

/** The map's own team spawn areas, plus ours for the team count when the map has none. */
export function withZilkaSpawnAreas(
  areas: TeamGameSpawnAreas | undefined,
  width: number,
  height: number,
  numTeams: number,
): TeamGameSpawnAreas | undefined {
  if ((areas?.[String(numTeams)]?.length ?? 0) >= numTeams) return areas;
  const own = zilkaTeamSpawnAreas(width, height, numTeams);
  if (own === undefined) return areas;
  return { ...(areas ?? {}), [String(numTeams)]: own };
}
