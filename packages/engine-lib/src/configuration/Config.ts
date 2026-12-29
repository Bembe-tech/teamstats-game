import {
  Difficulty,
  GameMode,
  GameType,
  Gold,
  PlayerType,
  Tick,
  UnitInfo,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PlayerLike } from "@openfront/engine-api/game/ReadViews";
import { GameConfig } from "@openfront/engine-api/Schemas";
import { pow } from "../DetMath";
import { BOSS_MODE } from "../game/BossMode";
import { DoomsdayClockSpeed } from "../game/DoomsdayClock";
import {
  improvedTeamsOverCapDrain,
  SUBMARINE,
} from "../game/ImprovedTeamsRules";
import { THRONE_DEFAULTS } from "../game/Throne";
import {
  ZilkaHolder,
  ZilkaView,
  commanderBuilding,
  zilkaExtraMaxTroops,
  zilkaOf,
  zilkaRegenBp,
  ZILKA,
} from "../game/ZilkaMode";
import { RADAR } from "../game/Radar";
import { WORKFORCE } from "../game/WorkforceRules";
import { assertNever } from "../Util";

/** Gold every player but the tribes gets each tick. */
export const PASSIVE_GOLD_PER_TICK = 100;

export interface NukeMagnitude {
  inner: number;
  outer: number;
}

const DEFAULT_SPAWN_IMMUNITY_TICKS = 5 * 10;

/** SAM launcher construction duration in ticks (non-instant-build). */
export const SAM_CONSTRUCTION_TICKS = 30 * 10;

// Doomsday Clock tunables (anti-stall). Off unless enabled in GameConfig.
// Times in seconds. The required map share rises in waves (levels + times in
// DoomsdayClock.ts, chosen by `speed`). A side caught below the bar gets a
// warnSeconds cooldown ("Danger, decay in Xs"), then troops bleed DOWN TO A
// FLOOR (drainFloorPercent of max), not to zero: the warn (30s) + the linear
// drain (~90s from full troops, sooner with fewer troops or a shrinking
// territory) make ~2 minutes from caught to the floor. A doomed side is crippled
// to 5% of max, not eliminated, so a brief dip below the bar is recoverable (the
// drain stops the moment it climbs back); the rising bar still guarantees a
// finish by squeezing territory and leaving the doomed side easy to conquer.
const DOOMSDAY_CLOCK_DEFAULTS = {
  enabled: false,
  speed: "normal" as DoomsdayClockSpeed,
  warnSeconds: 30, // cooldown (the flashing danger cue) before decay begins
  drainStartPercent: 2, // starts bleeding at once (already beats troop income)
  drainMaxPercent: 5,
  drainRampSeconds: 90, // ramps LINEARLY to the max over this long
  drainFloorPercent: 5, // drain settles here: crippled to 5% of max, never wiped
  // The floor decays start -> drainFloorPercent over floorDecaySeconds, leaving
  // one comeback window with a usable army. It must not be permanent: maxTroops is
  // sublinear (~100k at one tile), so a fixed 40% is ~40k troops on a single tile.
  floorStartPercent: 40,
  floorDecaySeconds: 90,
  // TERRITORY ROT — the finisher, since the drain never kills. rotDeathSeconds is
  // a DEADLINE, not a rate: the territory is gone this long after the skull
  // appeared, whatever it holds. 0 disables rot. Timeline:
  //
  //   0s    skull blinks, warn countdown
  //   30s   skull steady, troops draining              (warnSeconds)
  //   120s  floor at 5%, territory rotting, skull RED  (warn + floorDecay)
  //   150s  nothing left, eliminated                   (rotDeathSeconds)
  rotDeathSeconds: 150,
  // Grainy opening: pinholes across this share of the territory before the holes
  // grow together. Held to a third of the rot window, so shortening the window
  // shortens this too: at 20s the speckle WAS the death rather than its opening.
  rotGrainSeconds: 10,
  rotSpecklePercent: 15,
  // Warships bleed on their OWN gentler start + a STEEP (convex) ramp to a much
  // higher ceiling. A ship caught when its side is first doomed lasts about as
  // long as troops (the low start + no income ≈ the troop net rate), but the rate
  // curves up sharply (warshipDrainCurveExponent), so once a side has been under
  // the clock the full ramp, ships drop to the same floor in ~2s (50%/s), not
  // sunk. Ships only.
  warshipDrainStartPercent: 1,
  warshipDrainMaxPercent: 50,
  warshipDrainCurveExponent: 8, // >1 = convex: stays gentle early, then spikes
};

// Share of the land a side must hold to win, in every game mode.
const PERCENT_TILES_OWNED_TO_WIN = 80;

// Overtime tunables (anti-stalemate). Off unless enabled in GameConfig.
// After startMinutes the percentage of tiles required to win falls from the
// base by dropPercentPerMinute, with no floor: the bar keeps sinking until the
// leading side crosses it, so a stalled game always ends. Only `enabled` and
// `startMinutes` are wire-configurable.
const OVERTIME_DEFAULTS = {
  enabled: false,
  startMinutes: 30,
  dropPercentPerMinute: 2,
};

export class Config {
  private unitInfoCache = new Map<UnitType, UnitInfo>();
  constructor(
    protected _gameConfig: GameConfig,
    private _isReplay: boolean,
    public readonly listed: boolean = false,
    private _spectator: boolean = false,
  ) {
    // TeamStats.Pro Boss Mode: always two teams (boss vs everyone else) and
    // teammates can send each other troops and gold
    if (_gameConfig.bossMode) {
      this._gameConfig = {
        ..._gameConfig,
        gameMode: GameMode.Team,
        playerTeams: 2,
        donateGold: true,
        donateTroops: true,
        // A truce at the start (spawn immunity): the boss cannot kill its
        // neighbours in the first minute and nobody can rush the boss
        spawnImmunityDuration: Math.max(
          _gameConfig.spawnImmunityDuration ?? 0,
          BOSS_MODE.truceTicks,
        ),
        // No MIRVs against (or from) the boss
        disabledUnits: [
          ...(_gameConfig.disabledUnits ?? []).filter(
            (u) => u !== UnitType.MIRV,
          ),
          UnitType.MIRV,
        ],
      };
    }
    // TeamStats.Pro Improved Teams: always two teams, each on its own side of
    // the map, teammates can share troops and gold. Impossible makes the smart
    // team bots use their full tactics and build ports/factories (their troop
    // stats stay Hard, see nationStatDifficulty)
    if (_gameConfig.improvedTeams) {
      this._gameConfig = {
        ...this._gameConfig,
        gameMode: GameMode.Team,
        playerTeams: 2,
        donateGold: true,
        donateTroops: true,
        difficulty: Difficulty.Impossible,
      };
    }
  }

  isReplay(): boolean {
    return this._isReplay;
  }

  /** True when the player joined the lobby as a spectator (watch-only). */
  isIntentionalSpectator(): boolean {
    return this._spectator;
  }

  traitorDefenseDebuff(): number {
    return 0.5;
  }
  traitorDuration(): number {
    return 30 * 10; // 30 seconds
  }

  // Doomsday Clock config, resolved against defaults. One read per tick.
  doomsdayClockConfig(): typeof DOOMSDAY_CLOCK_DEFAULTS {
    const c = this._gameConfig.doomsdayClock;
    const d = DOOMSDAY_CLOCK_DEFAULTS;
    return {
      enabled: c?.enabled ?? d.enabled,
      speed: c?.speed ?? d.speed,
      // Drain/warn tuning is internal (not wire-configurable): always defaults.
      warnSeconds: d.warnSeconds,
      drainStartPercent: d.drainStartPercent,
      drainMaxPercent: d.drainMaxPercent,
      drainRampSeconds: d.drainRampSeconds,
      drainFloorPercent: d.drainFloorPercent,
      floorStartPercent: d.floorStartPercent,
      floorDecaySeconds: d.floorDecaySeconds,
      rotDeathSeconds: d.rotDeathSeconds,
      rotGrainSeconds: d.rotGrainSeconds,
      rotSpecklePercent: d.rotSpecklePercent,
      warshipDrainStartPercent: d.warshipDrainStartPercent,
      warshipDrainMaxPercent: d.warshipDrainMaxPercent,
      warshipDrainCurveExponent: d.warshipDrainCurveExponent,
    };
  }
  // Overtime config, resolved against defaults.
  overtimeConfig(): typeof OVERTIME_DEFAULTS {
    const c = this._gameConfig.overtime;
    const d = OVERTIME_DEFAULTS;
    return {
      enabled: c?.enabled ?? d.enabled,
      startMinutes: c?.startMinutes ?? d.startMinutes,
      // The drop rate is internal (not wire-configurable): always the default.
      dropPercentPerMinute: d.dropPercentPerMinute,
    };
  }
  spawnImmunityDuration(): Tick {
    return (
      this._gameConfig.spawnImmunityDuration ?? DEFAULT_SPAWN_IMMUNITY_TICKS
    );
  }
  nationSpawnImmunityDuration(): Tick {
    return DEFAULT_SPAWN_IMMUNITY_TICKS;
  }
  hasExtendedSpawnImmunity(): boolean {
    return this.spawnImmunityDuration() > DEFAULT_SPAWN_IMMUNITY_TICKS;
  }

  gameConfig(): GameConfig {
    return this._gameConfig;
  }

  cityTroopIncrease(): number {
    return 250_000;
  }
  msPerTick(): number {
    return 100;
  }
  SAMCooldown(): number {
    return 90;
  }
  SiloCooldown(): number {
    return 90;
  }

  defensePostRange(): number {
    return 30;
  }

  isUnitDisabled(unitType: UnitType): boolean {
    // Submarines exist only in the Improved Teams mode
    if (unitType === UnitType.Submarine && !this.improvedTeams()) return true;
    // The radar looks through the fog: no fog, no radar
    // (with Commanders on, the Saboteur builds radars without fog too, see
    // PlayerImpl.canBuildUnitType)
    if (
      unitType === UnitType.Radar &&
      !this.fogOfWar() &&
      !this.commandersMode()
    ) {
      return true;
    }
    return this._gameConfig.disabledUnits?.includes(unitType) ?? false;
  }
  instantBuild(): boolean {
    return this._gameConfig.instantBuild;
  }
  disableAlliances(): boolean {
    // TeamStats.Pro Boss Mode: two fixed sides, no alliances
    if (this.bossMode()) return true;
    // customAllianceDuration === 0 disables alliances (the "custom alliances"
    // control at 0). The legacy boolean is still honored for older configs.
    return (
      this._gameConfig.customAllianceDuration === 0 ||
      (this._gameConfig.disableAlliances ?? false)
    );
  }
  kingOfTheHill(): boolean {
    return this._gameConfig.kingOfTheHill ?? false;
  }
  /**
   * Optional time limit of a King of the Hill game in minutes: the normal
   * Game length option (maxTimerValue; the lobby recommends 30). The old
   * kingOfTheHillMinutes field still wins when an older config carries it.
   * null = no limit: the game ends with the normal win, crown time is just
   * shown.
   */
  kingOfTheHillMinutes(): number | null {
    const own = this._gameConfig.kingOfTheHillMinutes;
    if (own !== undefined && own !== null && own > 0) return own;
    const m = this._gameConfig.maxTimerValue;
    return m !== undefined && m !== null && m > 0 ? m : null;
  }
  /** King of the Hill 2: the powered throne (game/Throne.ts). */
  kingOfTheHill2(): boolean {
    return this._gameConfig.kingOfTheHill2 ?? false;
  }
  /** Reign minutes a side needs to win (default THRONE_DEFAULTS.reignMinutes). */
  kingOfTheHill2Minutes(): number {
    const m = this._gameConfig.kingOfTheHill2Minutes;
    return m !== undefined && m !== null && m > 0
      ? m
      : THRONE_DEFAULTS.reignMinutes;
  }
  /** Garrison share of the side's army needed to power the throne (%). */
  kingOfTheHill2ArmyShare(): number {
    const s = this._gameConfig.kingOfTheHill2ArmyShare;
    return s !== undefined && s !== null && s > 0
      ? s
      : THRONE_DEFAULTS.armySharePercent;
  }
  /** Troops and Workers: the old OpenFront population split (game/Workforce.ts). */
  troopsAndWorkers(): boolean {
    return this._gameConfig.troopsAndWorkers ?? false;
  }
  /**
   * The most troops the player can have: the cap, or in Troops and Workers
   * the troop share of it (the rest of the population are workers).
   */
  troopCap(player: PlayerLike): number {
    const max = this.maxTroops(player);
    return this.troopsAndWorkers()
      ? (max * player.targetTroopPercent()) / 100
      : max;
  }
  homeEconomy(): boolean {
    return this._gameConfig.homeEconomy ?? false;
  }
  /** TeamStats.Pro Improved Teams (game/ImprovedTeams.ts). */
  improvedTeams(): boolean {
    return this._gameConfig.improvedTeams ?? false;
  }
  /** TeamStats.Pro Commanders & Buffs, created by Zilka (game/ZilkaMode.ts). */
  zilkaMode(): boolean {
    return this.commandersMode() || this.buffsMode();
  }
  /** Commanders and their ultimates (one half of Commanders & Buffs). */
  commandersMode(): boolean {
    return (
      this._gameConfig.zilkaMode === true ||
      this._gameConfig.commanders === true
    );
  }
  /** Buff sites and THE STATE (the other half of Commanders & Buffs). */
  buffsMode(): boolean {
    return (
      this._gameConfig.zilkaMode === true || this._gameConfig.buffSites === true
    );
  }
  /** Commanders & Buffs view of a player (null outside the mode). */
  protected zv(player: PlayerLike): ZilkaView | null {
    if (!this.zilkaMode()) return null;
    return zilkaOf(player as ZilkaHolder);
  }
  /** TeamStats.Pro TeamStats Test Limit (game/TestLimitMode.ts). */
  testLimit(): boolean {
    // Single player or a private lobby (never public games)
    return (
      (this._gameConfig.testLimit ?? false) &&
      this._gameConfig.gameType !== GameType.Public
    );
  }
  /** TeamStats.Pro Boss Mode (game/BossMode.ts). */
  bossMode(): boolean {
    return this._gameConfig.bossMode ?? false;
  }
  /**
   * Self Economy rules for this player: everyone with the Self Economy mode,
   * only the boss in Boss Mode.
   */
  selfEconomy(player: PlayerLike): boolean {
    return this.homeEconomy() || (this.bossMode() && player.bossPower() > 0);
  }
  /** Boss Mode: the boss's multiplier on troop cap, growth and gold (1 for everyone else). */
  bossMultiplier(player: PlayerLike): number {
    if (!this.bossMode()) return 1;
    const p = player.bossPower();
    return p > 0 ? p / 100 : 1;
  }
  fogOfWar(): boolean {
    return this._gameConfig.fogOfWar ?? false;
  }
  /** TeamStats.Pro "OpenFront 4D" (see game/TimeWarp.ts). */
  timeWarp(): boolean {
    return this._gameConfig.timeWarp ?? false;
  }
  /** TeamStats.Pro "Select Silo mode" (see game/SiloSelect.ts). */
  selectSilo(): boolean {
    return this._gameConfig.selectSilo ?? false;
  }
  /** TeamStats.Pro "Airports and Planes" (see game/Airports.ts). */
  airports(): boolean {
    return this._gameConfig.airports ?? false;
  }
  /**
   * Difficulty used for nation troop stats (start troops, cap, growth).
   * TeamStats.Pro Humans vs Strong Nations: the nations play with Impossible
   * tactics but have the same troops as humans (Hard), unless the host gives
   * them the Impossible bonus too (strongNationsBonus).
   */
  nationStatDifficulty(): Difficulty {
    const g = this._gameConfig;
    // Improved Teams: smart team bots get the same troops as humans
    if (g.improvedTeams === true) return Difficulty.Hard;
    // 1v1 Trainer: Impossible tactics with the same troops as the player (ranked 1v1 rules)
    if (g.trainerBotName !== undefined) return Difficulty.Hard;
    if (g.strongNations === true) {
      return g.strongNationsBonus === true
        ? Difficulty.Impossible
        : Difficulty.Hard;
    }
    return g.difficulty;
  }
  isRandomSpawn(): boolean {
    return this._gameConfig.randomSpawn;
  }
  infiniteTroops(): boolean {
    return this._gameConfig.infiniteTroops;
  }
  donateTroops(): boolean {
    return this._gameConfig.donateTroops;
  }
  trainStationMaxRange(): number {
    return 110;
  }

  unitInfo(type: UnitType): UnitInfo {
    const cached = this.unitInfoCache.get(type);
    if (cached !== undefined) {
      return cached;
    }

    let info: UnitInfo;
    switch (type) {
      case UnitType.Warship:
        // Commanders & Buffs: Pirate warships can be upgraded (level 3 = SAM);
        // PlayerImpl.canUpgradeUnitType keeps it to Pirates
        info = this.zilkaMode()
          ? { maxHealth: 1000, upgradable: true }
          : { maxHealth: 1000 };
        break;
      case UnitType.Submarine:
        info = { maxHealth: SUBMARINE.maxHealth };
        break;
      case UnitType.Shell:
        info = { damage: 250 };
        break;
      case UnitType.Port:
        info = {
          constructionDuration: this.instantBuild() ? 0 : 5 * 10,
          upgradable: true,
        };
        break;
      case UnitType.MissileSilo:
        info = {
          constructionDuration: this.instantBuild() ? 0 : 10 * 10,
          upgradable: true,
        };
        break;
      case UnitType.DefensePost:
        info = { constructionDuration: this.instantBuild() ? 0 : 5 * 10 };
        break;
      case UnitType.SAMLauncher:
        info = {
          constructionDuration: this.instantBuild()
            ? 0
            : SAM_CONSTRUCTION_TICKS,
          upgradable: true,
        };
        break;
      case UnitType.Radar:
        info = {
          constructionDuration: this.instantBuild()
            ? 0
            : RADAR.constructionTicks,
          upgradable: true,
        };
        break;
      case UnitType.City:
      case UnitType.Factory:
        info = {
          constructionDuration: this.instantBuild() ? 0 : 2 * 10,
          upgradable: true,
        };
        break;
      case UnitType.TransportShip:
      case UnitType.SAMMissile:
      case UnitType.AtomBomb:
      case UnitType.HydrogenBomb:
      case UnitType.MIRV:
      case UnitType.MIRVWarhead:
      case UnitType.TradeShip:
      case UnitType.Train:
        info = {};
        break;
      default:
        assertNever(type);
    }

    this.unitInfoCache.set(type, info);
    return info;
  }

  private hasInfiniteTroopsFor(player: PlayerLike): boolean {
    if (this.infiniteTroops()) return true;
    return (
      (this._gameConfig.hostCheats?.infiniteTroops ?? false) &&
      player.isLobbyCreator()
    );
  }
  deletionMarkDuration(): Tick {
    return 30 * 10;
  }

  deleteUnitCooldown(): Tick {
    return 30 * 10;
  }
  allianceRequestDuration(): Tick {
    return 20 * 10;
  }
  allianceDuration(): Tick {
    // Host can set a custom alliance duration in minutes (1-15); 0 disables
    // alliances (see disableAlliances). Falls back to the 5 minute default.
    const m = this._gameConfig.customAllianceDuration;
    if (typeof m === "number" && m > 0) return m * 60 * 10;
    return 300 * 10; // 5 minutes.
  }

  // The win bar in tenths of a percent (800 = 80.0%). Integer math, so the
  // sim's check is exact; a host can set the base to any tenth (see
  // GameConfig.winThresholdTenths).
  percentageTilesOwnedToWinTenths(elapsedGameSeconds: number): number {
    const base =
      this._gameConfig.winThresholdTenths ?? PERCENT_TILES_OWNED_TO_WIN * 10;
    const sd = this.overtimeConfig();
    if (!sd.enabled) {
      return base;
    }
    // Whole seconds only: elapsedGameSeconds is ticks/10 and can carry a
    // fractional part. The bar moves in WHOLE percentage points (one step
    // every 60/dropPercentPerMinute seconds), so the HUD shows exactly the
    // integer the sim checks — and integer math is trivially deterministic.
    const secondsPastStart =
      Math.floor(elapsedGameSeconds) - sd.startMinutes * 60;
    if (secondsPastStart <= 0) {
      return base;
    }
    return Math.max(
      0,
      base - Math.floor((secondsPastStart * sd.dropPercentPerMinute) / 60) * 10,
    );
  }

  // The same bar as a percentage, for display (80, or 75.5 for a custom one).
  percentageTilesOwnedToWin(elapsedGameSeconds: number): number {
    return this.percentageTilesOwnedToWinTenths(elapsedGameSeconds) / 10;
  }
  armyLimitWarningThreshold(): number {
    return 0.8;
  }
  numSpawnPhaseTurns(): number {
    if (this._gameConfig.gameType === GameType.Singleplayer) {
      return 100;
    }
    // TeamStats.Pro Boss Mode: the boss picks its spawn first (BOSS_MODE.bossPickTicks)
    const bossPick = this.bossMode() ? BOSS_MODE.bossPickTicks : 0;
    if (this.isRandomSpawn()) {
      return 150 + bossPick;
    }
    return 200 + bossPick;
  }

  maxTroops(player: PlayerLike): number {
    const base = this.troopCapWith(player, true);
    const z = this.zv(player);
    if (z === null) return base;
    // TeamStats.Pro Commanders & Buffs: barracks, The State, Warlord cities, Tank posts
    const cities = player
      .units(UnitType.City)
      .filter((u) => !u.isUnderConstruction())
      .reduce((a, c) => a + c.level(), 0);
    const building = commanderBuilding(z.commander);
    const buildings =
      building === null
        ? 0
        : player.units(building).filter((u) => !u.isUnderConstruction()).length;
    return (
      base + zilkaExtraMaxTroops(z, cities, this.cityTroopIncrease(), buildings)
    );
  }

  /** maxTroops without what cities add */
  maxTroopsWithoutCities(player: PlayerLike): number {
    return this.troopCapWith(player, false);
  }

  /**
   * TeamStats.Pro Boss Mode: the boss (multiplier m) counts as m normal
   * players that share its land, so its cap is m * cap(land / m), not
   * m * cap(land): a big boss region must not be multiplied twice.
   */
  private troopCapWith(player: PlayerLike, withCities: boolean): number {
    const m = this.bossMultiplier(player);
    const cityTroops = withCities
      ? player
          .units(UnitType.City)
          .filter((u) => !u.isUnderConstruction())
          .map((city) => city.level())
          .reduce((a, b) => a + b, 0) * this.cityTroopIncrease()
      : 0;
    const maxTroops =
      player.type() === PlayerType.Human && this.hasInfiniteTroopsFor(player)
        ? 1_000_000_000 * m
        : 2 * m * (pow(player.numTilesOwned() / m, 0.6) * 1000 + 50000) +
          cityTroops;

    // The tutorial's nation and tribe never spend troops on attacks: at their
    // usual cap they'd bank more than a new player could beat.
    if (this._gameConfig.tutorial && player.type() !== PlayerType.Human) {
      return maxTroops * 0.1;
    }

    if (player.type() === PlayerType.Bot) {
      return maxTroops / 3;
    }

    if (player.type() === PlayerType.Human) {
      return maxTroops;
    }

    switch (this.nationStatDifficulty()) {
      case Difficulty.Easy:
        return maxTroops * 0.5;
      case Difficulty.Medium:
        return maxTroops * 0.75;
      case Difficulty.Hard:
        return maxTroops * 1; // Like humans
      case Difficulty.Impossible:
        return maxTroops * 1.25;
      default:
        throw new Error("unknown difficulty");
    }
  }

  troopIncreaseRate(player: PlayerLike): number {
    const max = this.maxTroops(player);

    // TeamStats.Pro Troops and Workers: the whole population (troops +
    // workers) grows and fills the cap; PlayerExecution splits the growth by
    // the troop ratio
    const pop = this.troopsAndWorkers()
      ? player.troops() + player.workers()
      : player.troops();

    // Boss Mode: troops above the cap (donations from the team) fade slowly
    // instead of being cut to the cap on the next tick, so the team can pool
    // an army on one player and strike the boss with it
    if (this.bossMode() && !this.troopsAndWorkers() && pop > max) {
      return -Math.max(1, Math.floor((pop - max) * BOSS_MODE.overCapDecay));
    }

    // Improved Teams: troops received above the cap are kept and drain slowly
    // back to the cap (no growth meanwhile)
    if (this.improvedTeams() && !this.troopsAndWorkers() && pop > max) {
      return -improvedTeamsOverCapDrain(pop - max, this.msPerTick());
    }

    // Boss Mode: the boss (multiplier m) grows like m normal players that
    // share its troops: m * (10 + (pop/m)^0.73 / 4). Multiplying the whole
    // growth by m would count the boss's big army twice (m^1.73).
    const m = this.bossMultiplier(player);
    let toAdd = 10 * m + (pow(pop, 0.73) / 4) * (m === 1 ? 1 : pow(m, 0.27));

    // King of the Hill 2: the throne garrison still fills the population cap,
    // so parking troops there does not speed up growth
    const garrison = player.throneGarrison();
    const ratio =
      garrison > 0 ? Math.max(0, 1 - (pop + garrison) / max) : 1 - pop / max;
    toAdd *= ratio;

    if (player.type() === PlayerType.Bot) {
      toAdd *= 0.5;
    }

    if (player.type() === PlayerType.Nation) {
      switch (this.nationStatDifficulty()) {
        case Difficulty.Easy:
          toAdd *= 0.9;
          break;
        case Difficulty.Medium:
          toAdd *= 0.95;
          break;
        case Difficulty.Hard:
          toAdd *= 1; // Like humans
          break;
        case Difficulty.Impossible:
          toAdd *= 1.05;
          break;
        default:
          throw new Error("unknown difficulty");
      }
    }

    // Commanders & Buffs: Mercenary Barracks / Warlord grow +0.5% of the cap a second
    const z = this.zv(player);
    if (z !== null) {
      if (z.frozen) return 0;
      const bp = zilkaRegenBp(z);
      if (bp > 0 && pop < max) toAdd += (max * bp) / 100_000;
    }

    return Math.min(pop + toAdd, max) - pop;
  }

  nukeMagnitudes(unitType: UnitType): NukeMagnitude {
    switch (unitType) {
      case UnitType.MIRVWarhead:
        return { inner: 12, outer: 18 };
      case UnitType.AtomBomb:
        // The onboarding tutorial's nukes hurt without wiping out a new
        // player's small territory.
        if (this._gameConfig.tutorial) return { inner: 8, outer: 16 };
        return { inner: 12, outer: 30 };
      case UnitType.HydrogenBomb:
        return { inner: 80, outer: 100 };
    }
    throw new Error(`Unknown nuke type: ${unitType}`);
  }

  nukeSpeed(unitType: UnitType): number {
    switch (unitType) {
      case UnitType.AtomBomb:
      case UnitType.HydrogenBomb:
        return 10;
      case UnitType.MIRV:
        return 15;
      case UnitType.MIRVWarhead:
        return 22;
    }
    throw new Error(`Unknown nuke type: ${unitType}`);
  }

  // Weighted tiles of a player's territory (inner circle 1, outer ring 0.5)
  // a nuke must cover before it breaks the alliance.
  nukeAllianceBreakThreshold(unitType: UnitType): number {
    return unitType === UnitType.HydrogenBomb ? 1000 : 150;
  }

  samRange(level: number): number {
    // rational growth function (level 1 = 70, level 5 just above hydro range, asymptotically approaches 150)
    return this.maxSamRange() - 480 / (level + 5);
  }

  maxSamRange(): number {
    return 150;
  }

  structureMinDist(): number {
    return 15;
  }

  /** Max-health boost per veterancy level, as an integer percent of base max
   *  health. Integer-only to keep the engine deterministic (no float constants). */
  warshipVeterancyHealthBonus(): number {
    return 20;
  }

  allianceExtensionPromptOffset(): number {
    return 300; // 30 seconds before expiration
  }

  protected goldMultiplierFor(player: PlayerLike): number {
    const base = this._gameConfig.goldMultiplier ?? 1;
    const hc = this._gameConfig.hostCheats;
    if (hc?.goldMultiplier && player.isLobbyCreator()) {
      return hc.goldMultiplier;
    }
    // TeamStats.Pro Boss Mode: the challengers earn double gold
    if (
      this.bossMode() &&
      player.bossPower() === 0 &&
      player.type() !== PlayerType.Bot
    ) {
      return base * BOSS_MODE.challengerGoldMultiplier;
    }
    return base * this.bossMultiplier(player);
  }

  goldAdditionRate(player: PlayerLike): Gold {
    const multiplier = this.goldMultiplierFor(player);
    // TeamStats.Pro Commanders & Buffs: Oil Refinery triples the passive income
    const refinery = this.zv(player)?.refinery ? ZILKA.refineryGoldMult : 1;
    if (this.troopsAndWorkers()) {
      // TeamStats.Pro Troops and Workers (old OpenFront): workers make the
      // gold, no flat income; an Oil Refinery adds what it does elsewhere
      const fromWorkers =
        WORKFORCE.goldFactor * pow(player.workers(), WORKFORCE.goldExponent);
      const extra = PASSIVE_GOLD_PER_TICK * (refinery - 1);
      return BigInt(Math.floor((fromWorkers + extra) * multiplier));
    }
    const baseRate =
      player.type() === PlayerType.Bot ? 50 : PASSIVE_GOLD_PER_TICK;
    return BigInt(Math.floor(baseRate * multiplier * refinery));
  }
}
