// TeamStats.Pro "Commanders & Buffs". Created by Zilka. Two lobby modes since
// 12-19: GameConfig.buffSites (part 1) and GameConfig.commanders (part 2); the
// old GameConfig.zilkaMode switches both on.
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
//    From minute 20 THE STATE appears on the second largest player's land,
//    close to the largest (every 20 minutes). Whoever captures it gets $10M at once and
//    for 5 minutes +250k max troops, +50% attack speed, x2 nuke speed and x2
//    vision in Fog of War.
//
// 2. COMMANDERS, picked in the spawn phase, for the whole game. Each has an
//    ultimate (unlock condition, 5 minute cooldown). Numbers in COMMANDERS.
//
// Everything that reads these rules (Config, AttackExecution, NukeExecution,
// ...) asks the helpers at the bottom of this file with the player's
// ZilkaView, so the client computes the same prices and caps.
import type { GameMap, TileRef } from "@openfront/engine-api/game/GameMap";
import {
  Difficulty,
  TerrainType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import type {
  SpawnArea,
  TeamGameSpawnAreas,
} from "@openfront/engine-api/game/GameTypes";
import type {
  ZilkaSiteKind,
  ZilkaSite,
  ZilkaView,
} from "@openfront/engine-api/game/TspViews";
import { RADAR } from "./Radar";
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
  Saboteur = 6,
}

export const COMMANDER_IDS = [
  Commander.Warlord,
  Commander.Banker,
  Commander.Scientist,
  Commander.Tank,
  Commander.Pirate,
  Commander.Saboteur,
] as const;

/** Every commander: nations build radars for the Saboteur too (Zilka 12-21). */
export const NATION_COMMANDER_IDS = COMMANDER_IDS;

/**
 * The mode's own nations (Bembe 12-21): in a Commanders or Buffs game the
 * first nations carry these names, and with nations on there are always at
 * least this many.
 */
export const ZILKA_NATION_NAMES = [
  "Banenane",
  "Killka",
  "Bebebeben",
  "Krizz",
  "mmsfun",
  "Flyra",
  "Waterdan",
  "Srewis",
  "Franjoinito",
  "Mazibazi",
  "SaaS",
] as const;

/** The nations' difficulty the lobby advises and picks for the mode (Bembe 12-22). */
export const ZILKA_DIFFICULTY = Difficulty.Hard;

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
    /** 100k troops shown in game (Zilka 12-19, was 250k). */
    ultTroops: 1_000_000,
  },
  banker: {
    /** +50% from own trains and trade ships. */
    tradeTrainGoldPercent: 150,
    /** -50% on cities, ports and factories. Not on SAMs, silos, defense
     *  posts and radars (Zilka 12-19), ships or nukes. */
    buildingCostPercent: 50,
    /** +20% gold from conquering tribes, nations and players. */
    conquestGoldPercent: 120,
    ultLevel: 5,
    /** Passive ultimate (Zilka 12-21; was 1M gold and interest): the Banker's
     *  ports and factories send 10% more trade ships and trains... */
    ultSpawnPercent: 110,
    /** ...and those are 50% faster. */
    ultSpeedPercent: 150,
  },
  scientist: {
    /** Zilka 12-19: was x2. */
    /** Zilka 12-22: x1, no faster nukes any more (was x4, before x2). */
    nukeSpeedMult: 1,
    /** Buffed 12-15 (was the weakest): -40% nukes (was -25%), +25% blast (was +10%), -50% silos.
     *  The blast bonus counts for atom bombs, hydrogen bombs and MIRV warheads. */
    nukeCostPercent: 60,
    nukeSizePercent: 125,
    siloCostPercent: 50,
    /** SAMs half price (Zilka 12-19). */
    samCostPercent: 50,
    /** +10k max troops shown in game per missile silo (Zilka 12-21). */
    siloTroops: 100_000,
    /** SAMs also protect the land around them like a defense post, over 50%
     *  more range than a post (Zilka 12-21). */
    samPostRangePercent: 150,
    /** Silo level 3 unlocks the passive ultimate: all the Scientist's nukes are
     *  water nukes (Zilka 12-21; the stun went to the Saboteur). */
    ultSiloLevel: 3,
    /** The ultimate: SAMs of this level and lower ignore the Scientist's nukes. */
    ultSamProofLevel: 1,
  },
  tank: {
    /** Defense posts twice as strong. */
    defensePostMult: 2,
    /** +5k max troops shown in game per defense post (Zilka 12-21, was 10k). */
    defensePostTroops: 50_000,
    /** Defense posts cover twice the ground (12-16, was +50%), at the normal price since 12-19. */
    defensePostRangePercent: 200,
    /** Passive ultimate from 10 defense posts: attacks against the tank
     *  take x1.5 as long, "50% slower" (Zilka 12-19 "x2 -> x0.5"). */
    ultDefensePosts: 10,
    /** Zilka 12-22: 20% slower (was 50%). */
    ultAttackTimePercent: 120,
  },
  pirate: {
    /** Warships, submarines and warship upgrades in steps (Bembe 12-23):
     *  shipStep at each price, then the last price for every further one.
     *  Counted like the normal price: ships the Pirate owns now. */
    shipCosts: [250_000, 500_000, 750_000],
    shipStep: 3,
    portCostPercent: 50,
    /** Ports are built twice as fast (Bembe 12-23). */
    portBuildPercent: 50,
    /** +50% gold from captured trade ships. */
    piracyGoldPercent: 150,
    /** A level 5 port unlocks the built-in warship SAM (was warship level 3 before 12-16). */
    ultPortLevel: 5,
    samRange: 70,
    /** Only warships upgraded to this level carry the SAM; Pirate warships
     *  start at level 1 and upgrade like a city, each level at the current
     *  ship price (Bembe 12-16). */
    samShipLevel: 3,
    /** Ticks between two shots of one warship (like a level 1 SAM). */
    samCooldownTicks: 90,
  },
  /** Zilka 12-21. */
  saboteur: {
    /** Radars cost half (1.5M), the upgrade too. */
    radarCostPercent: 50,
    /** +35k max troops shown in game per radar. */
    radarTroops: 350_000,
    /** Radars protect the land around them like a defense post, over 50% more
     *  range than a post. */
    radarPostRangePercent: 150,
    /** A radar shows the whole map from this level (others: RADAR.fullMapLevel). */
    /** One level before everyone else (Zilka 12-22: others need level 3). */
    radarFullMapLevel: 2,
    /** A radar of this level unlocks the ultimate. */
    ultRadarLevel: 2,
    /** The debuffed player grows no troops and neither sends nor gets troops
     *  or gold for this long. */
    freezeSec: 3,
  },
};

/** The building that gives this commander troops and joins the railway
 *  (a factory in range) like a city, null for the others. */
export function commanderBuilding(c: number | undefined): UnitType | null {
  switch (c) {
    case Commander.Tank:
      return UnitType.DefensePost;
    case Commander.Scientist:
      return UnitType.MissileSilo;
    case Commander.Saboteur:
      return UnitType.Radar;
    default:
      return null;
  }
}

/** Buildings that can be stations only because of a commander. */
export const COMMANDER_STATIONS: readonly UnitType[] = [
  UnitType.DefensePost,
  UnitType.MissileSilo,
  UnitType.Radar,
];

/**
 * How far a building of this commander protects the land around it like a
 * defense post does, in tiles; 0 = it does not. `base` is the normal post's
 * range.
 */
export function commanderPostRange(
  c: number | undefined,
  type: UnitType,
  base: number,
): number {
  let percent = 0;
  if (type === UnitType.DefensePost) {
    percent =
      c === Commander.Tank ? COMMANDERS.tank.defensePostRangePercent : 100;
  } else if (type === UnitType.SAMLauncher && c === Commander.Scientist) {
    percent = COMMANDERS.scientist.samPostRangePercent;
  } else if (type === UnitType.Radar && c === Commander.Saboteur) {
    percent = COMMANDERS.saboteur.radarPostRangePercent;
  }
  return Math.round((base * percent) / 100);
}

/** The Banker's passive ultimate is on. */
export function bankerTradeBoost(z: ZilkaView | null): boolean {
  return z !== null && z.commander === Commander.Banker && z.ultUnlocked;
}

/**
 * The Scientist's passive ultimate (Zilka 12-22, was water nukes): SAMs up to
 * this level do not shoot at their nukes.
 */
export function scientistSamProofLevel(z: ZilkaView | null): number {
  return z !== null && z.commander === Commander.Scientist && z.ultUnlocked
    ? COMMANDERS.scientist.ultSamProofLevel
    : 0;
}

/** Whether a SAM of this level shoots at a nuke of an owner with this view. */
export function samShootsAtNuke(
  samLevel: number,
  nukeOwner: ZilkaView | null,
): boolean {
  return samLevel > scientistSamProofLevel(nukeOwner);
}

/** From which level a radar shows its owner the whole map. */
export function radarFullMapLevel(z: ZilkaView | null): number {
  return z?.commander === Commander.Saboteur
    ? COMMANDERS.saboteur.radarFullMapLevel
    : RADAR.fullMapLevel;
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
    pirateSam: false,
    sendCooldowns: [],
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
  /** Finished buildings of the commander's own kind (commanderBuilding). */
  buildings: number,
): number {
  if (z === null) return 0;
  let extra = 0;
  if (z.barracks) extra += ZILKA.barracksMaxTroops;
  if (z.stateOn) extra += ZILKA.stateMaxTroops;
  if (z.commander === Commander.Warlord) {
    extra += cityLevels * cityTroops * (COMMANDERS.warlord.cityTroopsMult - 1);
  }
  if (z.commander === Commander.Tank) {
    extra += buildings * COMMANDERS.tank.defensePostTroops;
  }
  if (z.commander === Commander.Scientist) {
    extra += buildings * COMMANDERS.scientist.siloTroops;
  }
  if (z.commander === Commander.Saboteur) {
    extra += buildings * COMMANDERS.saboteur.radarTroops;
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
  // Tank passive ultimate (10 defense posts): attacks against it take longer
  if (
    defender !== null &&
    defender.commander === Commander.Tank &&
    defender.ultUnlocked
  ) {
    pct = (pct * 100) / COMMANDERS.tank.ultAttackTimePercent;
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

/** What the Banker builds at a discount. */
const BANKER_BUILDINGS = new Set<UnitType>([
  UnitType.City,
  UnitType.Port,
  UnitType.Factory,
]);
const NUKES = new Set<UnitType>([
  UnitType.AtomBomb,
  UnitType.HydrogenBomb,
  UnitType.MIRV,
]);
const SHIPS = new Set<UnitType>([UnitType.Warship, UnitType.Submarine]);

/** Pirate warship upgrades (Bembe 12-23): health and shell damage per level above 1. */
export const WARSHIP_LEVEL_BONUS_PERCENT = 25;

/** A warship's health and damage in percent of a level 1 ship. */
export function warshipLevelPercent(level: number): number {
  return 100 + WARSHIP_LEVEL_BONUS_PERCENT * Math.max(0, level - 1);
}

/** The Pirate's price for one more ship when it owns `owned` of them. */
export function pirateShipCost(owned: number): number {
  const { shipCosts, shipStep } = COMMANDERS.pirate;
  const step = Math.min(
    Math.floor(Math.max(0, owned) / shipStep),
    shipCosts.length - 1,
  );
  return shipCosts[step];
}

/** Construction ticks of `type` for this player (the Pirate's ports: half). */
export function zilkaBuildTicks(
  z: ZilkaView | null,
  type: UnitType,
  ticks: number,
): number {
  if (z?.commander === Commander.Pirate && type === UnitType.Port) {
    return Math.ceil((ticks * COMMANDERS.pirate.portBuildPercent) / 100);
  }
  return ticks;
}

/** Price of `type` for this player after commander discounts. */
export function zilkaCost(
  z: ZilkaView | null,
  type: UnitType,
  cost: bigint,
  /** Units of this kind owned (the Pirate's ship price steps). */
  owned = 0,
): bigint {
  if (z === null || cost <= 0n) return cost;
  switch (z.commander) {
    case Commander.Banker:
      if (BANKER_BUILDINGS.has(type)) {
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
      if (type === UnitType.SAMLauncher) {
        return (cost * BigInt(COMMANDERS.scientist.samCostPercent)) / 100n;
      }
      return cost;
    case Commander.Saboteur:
      if (type === UnitType.Radar) {
        return (cost * BigInt(COMMANDERS.saboteur.radarCostPercent)) / 100n;
      }
      return cost;
    case Commander.Pirate:
      if (SHIPS.has(type)) return BigInt(pirateShipCost(owned));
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

/** Only the Warlord and the Saboteur fire theirs, the others are passive (no button). */
export function ultimateIsPassive(c: Commander): boolean {
  return (
    c !== Commander.None && c !== Commander.Warlord && c !== Commander.Saboteur
  );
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

/** The Saboteur's ultimate needs a target player. */
export function ultimateNeedsTarget(c: Commander): boolean {
  return c === Commander.Saboteur;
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
    case Commander.Saboteur:
      return "saboteur";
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

// ---------------------------------------------------------- spawn slots

/**
 * Zilka 12-16 (like Command & Conquer / Age of Empires): numbered start
 * points, picked in the lobby (1..N, or "?" = a random free one). Players
 * with a slot start there when the game starts; everyone else picks on the
 * map as usual. In team games a slot replaces the team's spawn area.
 */
export const ZILKA_SPAWN_SLOTS = 16;
/** Lobby value for "?" (a random free slot). */
export const ZILKA_RANDOM_SLOT = 0;

export interface ZilkaSpawnSlot {
  /** 1-based number shown in the lobby. */
  n: number;
  x: number;
  y: number;
  /** Team games: index of the team spawn area the point is in, else -1. */
  area: number;
}

const slotCache = new WeakMap<GameMap, Map<string, ZilkaSpawnSlot[]>>();

type Pt = { x: number; y: number };

/** Farthest point sampling: k points of the pool, as far apart as possible. */
function spreadPoints(pool: Pt[], k: number, cx: number, cy: number): Pt[] {
  const picked: Pt[] = [];
  if (pool.length === 0 || k <= 0) return picked;
  // Start with the point farthest from the given centre (a corner start)
  let best = 0;
  let bestD = -1;
  pool.forEach((c, i) => {
    const d = (c.x - cx) ** 2 + (c.y - cy) ** 2;
    if (d > bestD) {
      bestD = d;
      best = i;
    }
  });
  picked.push(pool[best]);
  const minD = pool.map(
    (c) => (c.x - pool[best].x) ** 2 + (c.y - pool[best].y) ** 2,
  );
  while (picked.length < Math.min(k, pool.length)) {
    let far = -1;
    let farD = 0;
    for (let i = 0; i < pool.length; i++) {
      if (minD[i] > farD) {
        farD = minD[i];
        far = i;
      }
    }
    if (far < 0) break;
    const c = pool[far];
    picked.push(c);
    for (let i = 0; i < pool.length; i++) {
      const d = (pool[i].x - c.x) ** 2 + (pool[i].y - c.y) ** 2;
      if (d < minD[i]) minD[i] = d;
    }
  }
  return picked;
}

/** Clockwise order around (cx, cy) from the top-left, exact arithmetic. */
function clockwise(points: Pt[], cx: number, cy: number, w: number, h: number) {
  // Pseudo-angle (monotonic with the real one), y down so growing =
  // clockwise; 2.5 is the top-left direction.
  const angle = (p: Pt) => {
    const x = (p.x - cx) / w;
    const y = (p.y - cy) / h;
    if (x === 0 && y === 0) return 0;
    const d =
      y >= 0
        ? x >= 0
          ? y / (x + y)
          : 1 - x / (-x + y)
        : x < 0
          ? 2 - y / (-x - y)
          : 3 + x / (x - y);
    return (d - 2.5 + 4) % 4;
  };
  return points
    .slice()
    .sort((a, b) => angle(a) - angle(b) || a.x - b.x || a.y - b.y);
}

/**
 * The map's start points: spread as far apart as possible over solid land
 * (farthest point sampling on a grid). Pure function of the terrain (and the
 * team areas), so the lobby preview and the engine agree.
 *  - No areas: 8 points over the whole map, numbered clockwise from the
 *    top-left.
 *  - Team games (areas = the team spawn areas, 2-8 teams): each team gets
 *    8 / teams points inside its own area, numbered team by team (2 teams:
 *    1-4 for the first team, 5-8 for the second).
 */
export function zilkaSpawnSlots(
  map: GameMap,
  areas?: readonly SpawnArea[],
): ZilkaSpawnSlot[] {
  const useAreas =
    areas !== undefined && areas.length >= 2 && areas.length <= 8;
  const key = useAreas
    ? areas.map((a) => `${a.x},${a.y},${a.width},${a.height}`).join(";")
    : "";
  let byKey = slotCache.get(map);
  const cached = byKey?.get(key);
  if (cached !== undefined) return cached;
  const w = map.width();
  const h = map.height();
  const step = Math.max(3, Math.round(Math.min(w, h) / 45));
  const margin = Math.max(step, Math.round(Math.min(w, h) * 0.04));
  // Good start land: plains or highland (no mountains, rocks or water)
  const good = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    const t = map.ref(x, y);
    if (!map.isLand(t) || map.isImpassable(t)) return false;
    const tt = map.terrainType(t);
    return tt === TerrainType.Plains || tt === TerrainType.Highland;
  };
  // Polar rows (the World map's Antarctica, Greenland's north) only if a
  // map has nothing else
  const polar = Math.round(h * 0.1);
  const cand: {
    x: number;
    y: number;
    score: number;
    wide: number;
    pole: boolean;
  }[] = [];
  for (let y = margin; y < h - margin; y += step) {
    for (let x = margin; x < w - margin; x += step) {
      if (!good(x, y)) continue;
      // How solid the land right around it is (25 samples, 1 step around)
      let score = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          if (
            good(
              x + Math.round((dx * step) / 2),
              y + Math.round((dy * step) / 2),
            )
          )
            score++;
      // How much land there is further out (a big landmass, not an islet
      // or a thin coast): 49 samples, 3 grid steps around
      let wide = 0;
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++)
          if (good(x + dx * step, y + dy * step)) wide++;
      cand.push({ x, y, score, wide, pole: y < polar || y >= h - polar });
    }
  }
  const solid = (list: typeof cand, k: number) => {
    const tries: ((c: (typeof cand)[number]) => boolean)[] = [
      (c) => !c.pole && c.score >= 22 && c.wide >= 34,
      (c) => !c.pole && c.score >= 18 && c.wide >= 26,
      (c) => c.score >= 18 && c.wide >= 26,
      (c) => c.score >= 14,
      () => true,
    ];
    for (const ok of tries) {
      const pool = list.filter(ok);
      if (pool.length >= k * 3 || ok === tries[tries.length - 1]) {
        return pool.length >= k ? pool : list;
      }
    }
    return list;
  };
  const slots: ZilkaSpawnSlot[] = [];
  if (useAreas) {
    const k = Math.floor(ZILKA_SPAWN_SLOTS / areas.length);
    areas.forEach((a, i) => {
      const inside = cand.filter(
        (c) =>
          c.x >= a.x &&
          c.x < a.x + a.width &&
          c.y >= a.y &&
          c.y < a.y + a.height,
      );
      const acx = a.x + a.width / 2;
      const acy = a.y + a.height / 2;
      // Start from the area's corner farthest from the map centre
      const picked = spreadPoints(solid(inside, k), k, w - acx, h - acy);
      for (const p of clockwise(picked, acx, acy, a.width, a.height)) {
        slots.push({ n: slots.length + 1, x: p.x, y: p.y, area: i });
      }
    });
  } else {
    const picked = spreadPoints(
      solid(cand, ZILKA_SPAWN_SLOTS),
      ZILKA_SPAWN_SLOTS,
      w / 2,
      h / 2,
    );
    for (const p of clockwise(picked, w / 2, h / 2, w, h)) {
      slots.push({ n: slots.length + 1, x: p.x, y: p.y, area: -1 });
    }
  }
  if (byKey === undefined) {
    byKey = new Map();
    slotCache.set(map, byKey);
  }
  byKey.set(key, slots);
  return slots;
}

/**
 * Who starts where: fixed picks first (a number taken twice goes to the
 * first one listed), then "?" players get random free slots, in clientID
 * order, from the given random source. clientID -> slot number.
 */
export function assignZilkaSpawnSlots(
  picks: readonly { clientID: string; slot: number }[],
  slotCount: number,
  nextInt: (min: number, max: number) => number,
  // Team games: only the points on the player's own side
  allowed: (clientID: string, n: number) => boolean = () => true,
): Map<string, number> {
  const out = new Map<string, number>();
  const used = new Set<number>();
  for (const p of picks) {
    if (out.has(p.clientID) || p.slot === ZILKA_RANDOM_SLOT) continue;
    if (p.slot < 1 || p.slot > slotCount || used.has(p.slot)) continue;
    if (!allowed(p.clientID, p.slot)) continue;
    out.set(p.clientID, p.slot);
    used.add(p.slot);
  }
  const randoms = [
    ...new Set(
      picks
        .filter((p) => p.slot === ZILKA_RANDOM_SLOT && !out.has(p.clientID))
        .map((p) => p.clientID),
    ),
  ].sort();
  for (const id of randoms) {
    const free: number[] = [];
    for (let n = 1; n <= slotCount; n++)
      if (!used.has(n) && allowed(id, n)) free.push(n);
    if (free.length === 0) continue;
    const n = free[nextInt(0, free.length)];
    out.set(id, n);
    used.add(n);
  }
  return out;
}
