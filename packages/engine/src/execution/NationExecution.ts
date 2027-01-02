import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  Difficulty,
  GameMode,
  Nation,
  PlayerID,
  PlayerType,
  Relation,
  TerrainType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameID } from "@openfront/engine-api/Schemas";
import { TEST_LIMIT } from "@openfront/engine-lib/game/TestLimitMode";
import { echoBlock } from "@openfront/engine-lib/game/TimeWarp";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import {
  VersionedSchema,
  zFinite,
  zInt,
  zNum,
  zPlayerRef,
  zRandom,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { assertNever, simpleHash } from "@openfront/engine-lib/Util";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { isPirate } from "../game/ImprovedTeams";
import {
  NationSchema,
  nationData,
  newCell,
  readPlayerInfo,
} from "../snapshot/CommonSchemas";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { NationAllianceBehavior } from "./nation/NationAllianceBehavior";
import { NationAttackBehavior } from "./nation/NationAttackBehavior";
import { NationEmojiBehavior } from "./nation/NationEmojiBehavior";
import { NationMIRVBehavior } from "./nation/NationMIRVBehavior";
import { NationNukeBehavior } from "./nation/NationNukeBehavior";
import { NationStructureBehavior } from "./nation/NationStructureBehavior";
import { NationWarshipBehavior } from "./nation/NationWarshipBehavior";
import { PirateBehavior } from "./nation/PirateBehavior";
import { SpeedrunFinish, speedrunPlan } from "./nation/SpeedrunFinish";
import {
  isStrongNation,
  STRONG_AI,
  strongAttackRate,
  StrongNationBehavior,
} from "./nation/StrongNationBehavior";
import { duoSeat, duoSpawns, isTrainerDuo } from "./nation/TrainerDuo";
import {
  isTrainerGame,
  learnedAttackRate,
  learnedRatio,
  TRAINER_HYDRO_GOLD,
  trainerPolicy,
  nearestFreeLand,
  trainerSpawnDense,
  trainerSpawnReply,
  trainerSpawnRoom,
  trainerSiloWar,
} from "./nation/TrainerPolicy";
import { tutorialCollapse } from "./nation/TutorialCollapse";
import { tutorialSilo, tutorialWarship } from "./nation/TutorialSilo";
import { SpawnExecution } from "./SpawnExecution";
import { TimeEchoExecution } from "./TimeEchoExecution";
import { tspSnapshotUnsupported } from "./TspSnapshot";
import { getSpawnTiles } from "./Util";

// TeamStats.Pro OpenFront 4D: a nation echoes once it lost this share of its
// land within the last NATION_ECHO_LOOKBACK_S seconds (and had at least
// NATION_ECHO_MIN_LAND tiles before).
const NATION_ECHO_LOOKBACK_S = 8;
const NATION_ECHO_LOSS_SHARE = 0.2;
const NATION_ECHO_MIN_LAND = 400;

// TRAINER.PRO spawn choice (trainerBestSpawn): how much a spawn far from the ocean and one near
// the human cost, against the tribes' land per troop around it
const TRAINER_SPAWN_SEA_WEIGHT = 2;
const TRAINER_SPAWN_HUMAN_WEIGHT = 3;
// The spawn of 2026-12-29 (Bembe: in the middle; Franquito: with plains to grow fast): how much
// a full circle of plains and the distance to the middle of the map's land count
const TRAINER_SPAWN_PLAINS_WEIGHT = 4;
const TRAINER_SPAWN_MIDDLE_WEIGHT = 4;
// The spawn by land: a third of the map's short side from the middle divides its score by 6.5
const TRAINER_SPAWN_FAR = 50;

export class NationExecution implements Execution {
  private active = true;
  private random: PseudoRandom;
  private behaviorsInitialized = false;
  private spawnExecAdded = false;
  // TRAINER.PRO: tick our SpawnExecution was queued. It can find its tile taken by then
  // (another spawn landed there the same tick) and give up: then we pick again.
  private spawnExecTick: number | null = null;
  // TRAINER.PRO: the human spawn tile our spot was picked against (we move when theirs does)
  private pickedAgainst: TileRef | undefined = undefined;
  // 2v2: the first bot's spawn that ours was picked beside
  private pickedBeside: TileRef | undefined = undefined;
  private emojiBehavior!: NationEmojiBehavior;
  private mirvBehavior!: NationMIRVBehavior;
  private attackBehavior!: NationAttackBehavior;
  private allianceBehavior!: NationAllianceBehavior;
  private warshipBehavior!: NationWarshipBehavior;
  private nukeBehavior!: NationNukeBehavior;
  private structureBehavior!: NationStructureBehavior;
  private strongBehavior: StrongNationBehavior | null = null;
  // Improved Teams: the nation is a pirate and runs only this behaviour
  private pirateBehavior: PirateBehavior | null = null;
  private mg: Game;
  private player: Player | null = null;

  private attackRate: number;
  private attackTick: number;
  private triggerRatio: number;
  private reserveRatio: number;
  private expandRatio: number;

  private embargoMalusApplied = new Set<PlayerID>();

  constructor(
    private gameID: GameID,
    private nation: Nation, // Nation contains PlayerInfo with PlayerType.Nation
  ) {
    this.random = new PseudoRandom(
      simpleHash(nation.playerInfo.id) + simpleHash(gameID),
    );
    this.triggerRatio = this.random.nextInt(50, 60) / 100;
    this.reserveRatio = this.random.nextInt(30, 40) / 100;
    this.expandRatio = this.random.nextInt(10, 20) / 100;
  }

  playerID(): string {
    return this.nation.playerInfo.id;
  }

  isInitialized(): boolean {
    return this.mg !== undefined;
  }

  refreshDifficulty(): void {
    if (!this.mg) return;
    this.attackRate = this.getAttackRate();
    this.attackTick = this.random.nextInt(0, this.attackRate);
  }

  currentAttackRate(): number {
    return this.attackRate;
  }

  currentAttackTick(): number {
    return this.attackTick;
  }

  init(mg: Game) {
    this.mg = mg;
    this.attackRate = this.getAttackRate();
    // TRAINER.PRO: trained numbers replace the random ones.
    const learned = trainerPolicy(mg, this.nation.playerInfo.name)?.attack;
    if (learned) {
      this.triggerRatio =
        learnedRatio(learned.triggerRatio) ?? this.triggerRatio;
      this.reserveRatio =
        learnedRatio(learned.reserveRatio) ?? this.reserveRatio;
      this.expandRatio = learnedRatio(learned.expandRatio) ?? this.expandRatio;
      const rate = learnedAttackRate(learned.attackRate);
      if (rate !== undefined) {
        // Difficulty still sets the reaction speed around the learned pace.
        const speed = { Easy: 1.6, Medium: 1.2, Hard: 1, Impossible: 0.8 }[
          mg.config().gameConfig().difficulty
        ];
        this.attackRate = Math.max(10, Math.round(rate * speed));
      }
    }
    this.attackTick = this.random.nextInt(0, this.attackRate);

    if (!this.mg.hasPlayer(this.nation.playerInfo.id)) {
      this.player = this.mg.addPlayer(this.nation.playerInfo);
    } else {
      this.player = this.mg.player(this.nation.playerInfo.id);
    }
  }

  // Regular decisions made (TeamStats Test Limit thins some of them out)
  private decisions = 0;

  // Land samples once a second for the Time Echo decision (oldest first)
  private readonly landSamples: number[] = [];

  private maybeTimeEcho(ticks: number): void {
    const p = this.player!;
    const land = p.numTilesOwned();
    this.landSamples.push(land);
    if (this.landSamples.length > NATION_ECHO_LOOKBACK_S + 1) {
      this.landSamples.shift();
    }
    const before = this.landSamples[0];
    if (before < NATION_ECHO_MIN_LAND) return;
    if (land > before * (1 - NATION_ECHO_LOSS_SHARE)) return;
    const block = echoBlock(
      true,
      p.isAlive(),
      this.mg.inSpawnPhase(),
      Math.floor(this.mg.elapsedGameSeconds() * 10),
      ticks,
      { used: p.echoUses(), readyTick: p.echoReadyTick() },
      p.gold(),
    );
    if (block !== "ok") return;
    this.mg.addExecution(new TimeEchoExecution(p));
    this.landSamples.length = 0;
  }

  private getAttackRate(): number {
    // TeamStats Test Limit: nations think less often (game/TestLimitMode.ts)
    const rate = this.baseAttackRate();
    return this.mg.config().testLimit()
      ? rate * TEST_LIMIT.nationRateMult
      : rate;
  }

  private baseAttackRate(): number {
    const { difficulty } = this.mg.config().gameConfig();
    switch (difficulty) {
      case Difficulty.Easy:
        return this.random.nextInt(65, 100); // Slower reactions
      case Difficulty.Medium:
        return this.random.nextInt(55, 70);
      case Difficulty.Hard:
        return this.random.nextInt(45, 60);
      case Difficulty.Impossible:
        return this.random.nextInt(30, 50); // Faster reactions
      default:
        assertNever(difficulty);
    }
  }

  tick(ticks: number) {
    const testLimit = this.mg.config().testLimit();
    // Ship tracking
    if (
      (!testLimit ||
        ticks % TEST_LIMIT.shipTrackingEvery ===
          this.attackTick % TEST_LIMIT.shipTrackingEvery) &&
      this.behaviorsInitialized &&
      this.pirateBehavior === null &&
      this.player !== null &&
      this.player.isAlive() &&
      this.mg.config().gameConfig().difficulty !== Difficulty.Easy &&
      !this.mg.config().gameConfig().tutorial &&
      this.player.unitsConstructed(UnitType.Port) &&
      !this.mg.config().isUnitDisabled(UnitType.Warship)
    ) {
      this.warshipBehavior.trackShipsAndRetaliate();
    }

    if (this.player === null) {
      return;
    }

    // TRAINER.PRO (Bembe, 2026-11-01): the bot spawns after the human, at the spot that suits
    // it best against theirs (trainerBestSpawn), and moves at once whenever they move theirs
    // during the spawn phase. If the phase is already over, it spawns right after it.
    if (this.waitsForHuman()) {
      if (this.mg.inSpawnPhase()) {
        const theirs = this.spawnRival()?.spawnTile();
        if (theirs === undefined && !this.spawnsFirst()) return;
        // The second of two bots (2v2) also moves when the first one came too close, or waits for it
        const partner = this.duoPartnerSpawn();
        if (partner === "soon") return;
        if (
          theirs !== undefined &&
          theirs === this.pickedAgainst &&
          partner === this.pickedBeside
        )
          return;
        // Self-play: one pick, the two bots would chase each other
        if (this.player.hasSpawned() && !this.humanPlays()) return;
        if (
          this.spawnExecAdded &&
          !this.player.hasSpawned() &&
          !this.spawnFailed(ticks)
        )
          return;
        const tile = this.trainerBestSpawn();
        if (tile === null) return;
        this.pickedAgainst = theirs;
        this.pickedBeside = partner;
        this.mg.addExecution(
          new SpawnExecution(this.gameID, this.nation.playerInfo, tile),
        );
        this.spawnExecAdded = true;
        this.spawnExecTick = ticks;
        return;
      }
      if (!this.spawnExecAdded && !this.player.hasSpawned()) {
        const tile = this.trainerBestSpawn();
        this.mg.addExecution(
          new SpawnExecution(
            this.gameID,
            this.nation.playerInfo,
            tile ?? undefined,
          ),
        );
        this.spawnExecAdded = true;
        this.spawnExecTick = ticks;
        return;
      }
    }

    if (this.mg.inSpawnPhase()) {
      if (this.player.hasSpawned()) {
        // Already on the map — periodically re-spawn so the nation
        // visibly hops to different locations during the spawn phase.
        if (ticks % this.attackRate !== this.attackTick) {
          return;
        }
      } else if (this.spawnExecAdded) {
        // First SpawnExecution already queued, wait for it to land.
        if (!isTrainerGame(this.mg) || !this.spawnFailed(ticks)) return;
        this.spawnExecAdded = false;
      }
      // Place nations without a spawn cell (Dynamically created for HumansVsNations) randomly by SpawnExecution
      if (this.nation.spawnCell === undefined) {
        this.mg.addExecution(
          new SpawnExecution(this.gameID, this.nation.playerInfo),
        );
        this.spawnExecAdded = true;
        return;
      }

      // If team spawn areas are configured and the nation's spawn cell
      // is outside its team's area, spawn randomly within the area instead.
      const team = this.player.team();
      if (team !== null) {
        const area = this.mg.teamSpawnArea(team);
        if (area !== undefined) {
          const cell = this.nation.spawnCell;
          const inArea =
            cell.x >= area.x &&
            cell.x < area.x + area.width &&
            cell.y >= area.y &&
            cell.y < area.y + area.height;
          if (!inArea) {
            this.mg.addExecution(
              new SpawnExecution(this.gameID, this.nation.playerInfo),
            );
            this.spawnExecAdded = true;
            return;
          }
        }
      }

      // Select a tile near the position defined in the map manifest
      let rl = this.randomSpawnLand();
      if (rl === null && !this.player.hasSpawned()) {
        // The map's spot lies in water, rock or on taken land: look further
        // out, then take any free land, so that every nation gets to play.
        rl = this.randomSpawnLand(60) ?? this.randomSpawnLand(150);
        if (rl === null) {
          this.mg.addExecution(
            new SpawnExecution(this.gameID, this.nation.playerInfo),
          );
          this.spawnExecAdded = true;
          return;
        }
      }
      if (rl === null) return;

      this.mg.addExecution(
        new SpawnExecution(this.gameID, this.nation.playerInfo, rl),
      );
      this.spawnExecAdded = true;
      if (isTrainerGame(this.mg)) this.spawnExecTick = ticks;
      return;
    }

    // Spawn phase already ended but our SpawnExecution hasn't fired yet — wait.
    if (this.spawnExecAdded && !this.player.hasSpawned()) {
      // TRAINER.PRO: it failed and the phase is over: without this the bot never showed up
      // (1 in ~300 self-play games). A spawn anywhere free instead.
      if (isTrainerGame(this.mg) && this.spawnFailed(ticks)) {
        this.mg.addExecution(
          new SpawnExecution(this.gameID, this.nation.playerInfo),
        );
        this.spawnExecTick = null;
      }
      return;
    }

    if (!this.player.isAlive()) {
      //removeOnDeath is called from nation's PlayerExecution
      this.active = false;
      return;
    }

    if (!this.behaviorsInitialized) {
      this.initializeBehaviors();
      // Pirates take their whole island instead (PirateBehavior.takeIsland)
      if (
        this.pirateBehavior === null &&
        !this.attackBehavior.trainerOpening()
      ) {
        this.attackBehavior.forceSendAttack(this.mg.terraNullius());
      }
      return;
    }

    // The tutorial's nations only grow into free land, and the one on the
    // player's island nukes them from its silo (TutorialSilo): no attacks,
    // boats, alliances or other structures. Each falls once the player has
    // taken most of it (TutorialCollapse).
    if (this.mg.config().gameConfig().tutorial) {
      tutorialCollapse(this.mg, this.player);
      if (!this.player.isAlive()) return;
      const attackTick = ticks % this.attackRate === this.attackTick;
      if (attackTick) this.attackBehavior.expandIntoFreeLand();
      tutorialSilo(this.mg, this.player, attackTick);
      tutorialWarship(this.mg, this.player, ticks);
      return;
    }

    // TeamStats.Pro Improved Teams: pirates have their own behaviour
    if (this.pirateBehavior !== null) {
      this.pirateBehavior.tick(ticks);
      return;
    }

    // TeamStats.Pro OpenFront 4D: a nation losing land fast uses its Time Echo
    if (this.mg.config().timeWarp() && ticks % 10 === this.attackTick % 10) {
      this.maybeTimeEcho(ticks);
    }
    if (this.attackBehavior.trainerOpening()) return;
    if (ticks % 10 === this.attackTick % 10) this.speedrun()?.tick();

    // TRAINER.PRO: keep a silo while the opponent has one (to nuke it) or once we
    // can afford the hydrogen bomb; a silo they destroy gets rebuilt. It also goes up
    // early, with siloCities cities: one built only after theirs loses the race to nuke
    // the other silo first (Bembe, 2026-10-13, after Kris's 4 atom bombs).
    const opponent = this.nukeBehavior.trainerOpponent();
    const siloCities = Math.round(
      Math.min(
        10,
        Math.max(
          1,
          trainerPolicy(this.mg, this.nation.playerInfo.name)?.structures
            ?.siloCities ?? 3,
        ),
      ),
    );
    if (
      opponent !== null &&
      (opponent.units(UnitType.MissileSilo).length > 0 ||
        this.player.gold() >= TRAINER_HYDRO_GOLD ||
        this.player.unitsOwned(UnitType.City) >= siloCities)
    ) {
      this.structureBehavior.buildSiloIfMissing();
    }

    this.attackBehavior.followUpLandings();
    this.attackBehavior.endTrainerRaid();
    this.attackBehavior.trainerPullOut();
    this.attackBehavior.trainerAlarm();
    this.attackBehavior.trainerSea();
    this.attackBehavior.trainerHelpPartner();
    if (ticks % this.attackRate !== this.attackTick) {
      this.attackBehavior.trainerTribes();
      // A silo of theirs gets its bomb within a second, before it fires at ours
      if (
        ticks % 10 === this.attackTick % 10 &&
        trainerSiloWar(this.mg, this.nation.playerInfo.name)
      ) {
        this.nukeBehavior.maybeSendNuke();
      }
    }
    this.attackBehavior.noteStackBoats();
    this.attackBehavior.strikeIdleSpawn();
    this.nukeBehavior.followUpStrikes();
    this.nukeBehavior.followCuts();
    this.structureBehavior.upgradeSamsAgainstHydros();

    if (ticks % this.attackRate !== this.attackTick) {
      // Call handleStructures twice between regular attack ticks (at 1/3 and 2/3 of the interval)
      // Otherwise it is possible that we earn more gold than we can spend
      // The alternative is placing multiple structures in handleStructures, but that causes problems
      if (this.player.isAlive()) {
        const offset = ticks % this.attackRate;
        const oneThird =
          (this.attackTick + Math.floor(this.attackRate / 3)) % this.attackRate;
        const twoThirds =
          (this.attackTick + Math.floor((this.attackRate * 2) / 3)) %
          this.attackRate;
        if (
          (offset === oneThird || offset === twoThirds) &&
          this.strongBehavior?.savingForNuke() !== true &&
          this.speedrun()?.saving() !== true
        ) {
          this.structureBehavior.handleStructures();
        }
      }
      return;
    }

    // TeamStats Test Limit: no casual emojis or MIRV plans, and the embargo
    // bookkeeping (a loop over every player) only on every Nth decision
    this.decisions++;
    const embargoTurn =
      !testLimit || this.decisions % TEST_LIMIT.embargoEvery === 0;
    if (!testLimit || TEST_LIMIT.nationEmojis) {
      this.emojiBehavior.maybeSendCasualEmoji();
    }
    if (embargoTurn) this.updateRelationsFromEmbargos();
    this.allianceBehavior.handleAllianceRequests();
    this.allianceBehavior.handleAllianceExtensionRequests();
    if (!testLimit || TEST_LIMIT.nationMirvs) {
      this.mirvBehavior.considerMIRV();
    }
    // Strong nations: the nuke fund bomber saves its gold for the H-bomb
    if (this.strongBehavior?.savingForNuke() !== true) {
      if (this.speedrun()?.saving() !== true)
        this.structureBehavior.handleStructures();
      this.warshipBehavior.maybeSpawnWarship();
    }
    if (embargoTurn) this.handleEmbargoesToHostileNations();
    if (this.strongBehavior !== null) {
      this.strongBehavior.tick();
    } else {
      this.attackBehavior.maybeAttack();
    }
    this.warshipBehavior.counterWarshipInfestation();
    if (this.strongBehavior !== null && STRONG_AI.samTricks > 0) {
      this.nukeBehavior.strongNukes(this.strongBehavior.focus());
    } else {
      this.nukeBehavior.maybeSendNuke();
    }
  }

  // Not snapshotted, like all of the trainer bot's state
  private speedrunFinish: SpeedrunFinish | null = null;
  private speedrun(): SpeedrunFinish | null {
    if (speedrunPlan(this.mg, this.nation.playerInfo.name) === null)
      return null;
    this.speedrunFinish ??= new SpeedrunFinish(
      this.random,
      this.mg,
      this.player!,
    );
    return this.speedrunFinish;
  }

  private initializeBehaviors(): void {
    if (this.player === null) throw new Error("Player not initialized");

    this.emojiBehavior = new NationEmojiBehavior(
      this.random,
      this.mg,
      this.player,
    );
    this.structureBehavior = new NationStructureBehavior(
      this.random,
      this.mg,
      this.player,
    );
    this.mirvBehavior = new NationMIRVBehavior(
      this.random,
      this.mg,
      this.player,
      this.emojiBehavior,
    );
    this.allianceBehavior = new NationAllianceBehavior(
      this.random,
      this.mg,
      this.player,
      this.emojiBehavior,
    );
    this.warshipBehavior = new NationWarshipBehavior(
      this.random,
      this.mg,
      this.player,
      this.emojiBehavior,
      this.structureBehavior,
    );
    this.attackBehavior = new NationAttackBehavior(
      this.random,
      this.mg,
      this.player,
      this.triggerRatio,
      this.reserveRatio,
      this.expandRatio,
      this.allianceBehavior,
      this.emojiBehavior,
      this.warshipBehavior,
    );
    this.nukeBehavior = new NationNukeBehavior(
      this.random,
      this.mg,
      this.player,
      this.attackBehavior,
      this.emojiBehavior,
      this.structureBehavior,
    );
    if (isPirate(this.mg, this.player)) {
      this.pirateBehavior = new PirateBehavior(
        this.mg,
        this.player,
        this.attackTick,
      );
    } else if (isStrongNation(this.mg, this.player)) {
      this.strongBehavior = new StrongNationBehavior(
        this.random,
        this.mg,
        this.player,
        this.attackBehavior,
      );
      this.attackRate = strongAttackRate(this.random);
      this.attackTick = this.random.nextInt(0, this.attackRate);
    }
    this.behaviorsInitialized = true;
  }

  /** A TRAINER.PRO game with a human opponent: we spawn after them. */
  private waitsForHuman(): boolean {
    return (
      isTrainerGame(this.mg) && (this.humanPlays() || this.spawnsInTheMiddle())
    );
  }

  private humanPlays(): boolean {
    return this.mg.allPlayers().some((p) => p.type() === PlayerType.Human);
  }

  /** Whose spawn ours is picked against: the human, in self-play the other bot. */
  private spawnRival(): Player | undefined {
    const all = this.mg.allPlayers();
    if (isTrainerDuo(this.mg)) {
      // 2v2: one bot beside each of them, the second beside the first while there is only one
      const humans = all
        .filter((p) => p.type() === PlayerType.Human)
        .sort((a, b) => a.smallID() - b.smallID());
      const seat = duoSeat(this.mg, this.nation.playerInfo.id);
      const rival = humans[seat] ?? humans[0];
      if (rival !== undefined) return rival;
      return all.find(
        (p) =>
          p.type() === PlayerType.Nation &&
          this.player !== null &&
          p !== this.player &&
          !this.player.isOnSameTeam(p),
      );
    }
    return (
      all.find((p) => p.type() === PlayerType.Human) ??
      all.find((p) => p.type() === PlayerType.Nation && p !== this.player)
    );
  }

  /** The first bot's spawn for the second one in a 2v2; "soon" while it is about to pick. */
  private duoPartnerSpawn(): TileRef | "soon" | undefined {
    if (!isTrainerDuo(this.mg) || !this.humanPlays()) return undefined;
    if (duoSeat(this.mg, this.nation.playerInfo.id) === 0) return undefined;
    const { partner } = this.duoSpawnsToAvoid();
    if (partner !== undefined) return partner;
    const first = this.mg
      .allPlayers()
      .filter((p) => p.type() === PlayerType.Human)
      .sort((a, b) => a.smallID() - b.smallID())[0];
    return first?.hasSpawned() ? "soon" : undefined;
  }

  private duoSpawnsToAvoid() {
    return duoSpawns(this.mg, this.nation.playerInfo.id, this.spawnRival());
  }

  /** In a 2v2: too close to the other opponent or to the partner. */
  private crowded(tile: TileRef, reach: number): boolean {
    if (!isTrainerDuo(this.mg)) return false;
    const { enemies, partner } = this.duoSpawnsToAvoid();
    const within = (t: TileRef, d: number) =>
      this.mg.euclideanDistSquared(tile, t) < d * d;
    return (
      enemies.some((e) => within(e, reach * 1.3)) ||
      (partner !== undefined &&
        duoSeat(this.mg, this.nation.playerInfo.id) > 0 &&
        within(partner, reach * 2))
    );
  }

  /** Self-play: the game's first nation picks its spawn without waiting. */
  private spawnsFirst(): boolean {
    return (
      !this.humanPlays() &&
      this.mg.nations()[0]?.playerInfo.id === this.nation.playerInfo.id
    );
  }

  /** The new spawn choice is on (the policy's spawn, 1). */
  private spawnsInTheMiddle(): boolean {
    return (
      isTrainerGame(this.mg) &&
      (trainerPolicy(this.mg, this.nation.playerInfo.name)?.spawn ?? 0) >= 0.5
    );
  }

  /** The spawn by land (the policy's spawn, 2), see landOverRival. */
  private spawnsByLand(): boolean {
    return (
      (trainerPolicy(this.mg, this.nation.playerInfo.name)?.spawn ?? 0) >= 1.5
    );
  }

  /** The map's land on a coarse grid, worth more the faster it is taken. */
  private landGrid(): { x: number; y: number; worth: number }[] {
    const mg = this.mg;
    const step = Math.max(
      2,
      Math.round(Math.min(mg.width(), mg.height()) / 60),
    );
    const cells: { x: number; y: number; worth: number }[] = [];
    for (let y = 0; y < mg.height(); y += step) {
      for (let x = 0; x < mg.width(); x += step) {
        const t = mg.ref(x, y);
        if (!mg.isLand(t) || mg.isImpassable(t)) continue;
        const terrain = mg.terrainType(t);
        const worth =
          terrain === TerrainType.Plains
            ? 1
            : terrain === TerrainType.Highland
              ? 0.6
              : 0.3;
        cells.push({ x, y, worth });
      }
    }
    return cells;
  }

  /**
   * The land we would reach before the rival, near land first. Every human took the middle of
   * Australia (2026-12-29) and the bot went far north of them: this puts it next to them, on
   * the side with more land.
   */
  private landOverRival(
    c: TileRef,
    rival: TileRef | undefined,
    grid: { x: number; y: number; worth: number }[],
    near: number,
  ): number {
    const cx = this.mg.x(c);
    const cy = this.mg.y(c);
    const rx = rival === undefined ? 0 : this.mg.x(rival);
    const ry = rival === undefined ? 0 : this.mg.y(rival);
    let sum = 0;
    for (const { x, y, worth } of grid) {
      const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (
        rival !== undefined &&
        (x - rx) * (x - rx) + (y - ry) * (y - ry) <= d
      ) {
        continue;
      }
      sum += worth / (1 + d / (near * near));
    }
    return sum;
  }

  /** The middle of the map's land, on a coarse grid. */
  private landMiddle(): { x: number; y: number } {
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let y = 0; y < this.mg.height(); y += 10) {
      for (let x = 0; x < this.mg.width(); x += 10) {
        const t = this.mg.ref(x, y);
        if (!this.mg.isLand(t) || this.mg.isImpassable(t)) continue;
        sx += x;
        sy += y;
        n++;
      }
    }
    return n === 0
      ? { x: this.mg.width() / 2, y: this.mg.height() / 2 }
      : { x: sx / n, y: sy / n };
  }

  /** Share of the square around the tile that is plains (0..1; water and mountains count as none). */
  private plainsAround(tile: TileRef, radius: number): number {
    const cx = this.mg.x(tile);
    const cy = this.mg.y(tile);
    const step = Math.max(1, Math.round(radius / 8));
    let plains = 0;
    let all = 0;
    for (let y = cy - radius; y <= cy + radius; y += step) {
      for (let x = cx - radius; x <= cx + radius; x += step) {
        all++;
        if (!this.mg.isValidCoord(x, y)) continue;
        const t = this.mg.ref(x, y);
        if (
          this.mg.isLand(t) &&
          this.mg.terrainType(t) === TerrainType.Plains
        ) {
          plains++;
        }
      }
    }
    return plains / all;
  }

  /**
   * TRAINER.PRO: where to spawn once the human has. Candidates: a spread
   * of free land. Each scores the tribes within reach by land per troop
   * (cheap land, quick to wall in and annex), wants the ocean within reach (an inland
   * spawn got ringed and annexed by Bembe, 2026-11-01) and stays away from the human.
   */
  private trainerBestSpawn(): TileRef | null {
    const spot = this.trainerSpawnSpot();
    const radius = trainerSpawnDense(this.mg, this.nation.playerInfo.name);
    return spot === null || radius <= 0 ? spot : this.densestNear(spot, radius);
  }

  // Bane (2026-12-30): "when spawning bot density is a big factor that can lead to a faster or a slower
  // silo". The spot within `radius` with the most cheap tribes around, on plains.
  private densestNear(spot: TileRef, radius: number): TileRef {
    const mg = this.mg;
    const reach =
      Math.max(40, Math.round(Math.min(mg.width(), mg.height()) / 12)) * 1.5;
    const tribes = mg
      .allPlayers()
      .filter((p) => p.type() === PlayerType.Bot && p.isAlive())
      .map((p) => ({
        tile: p.spawnTile(),
        worth: p.numTilesOwned() / Math.max(1, p.troops()),
      }));
    const human = this.spawnRival()?.spawnTile();
    const away = (t: TileRef) =>
      human === undefined ? Infinity : mg.euclideanDistSquared(t, human);
    const score = (t: TileRef) => {
      let cheap = 0;
      for (const { tile, worth } of tribes) {
        if (tile === undefined) continue;
        const d = Math.sqrt(mg.euclideanDistSquared(t, tile));
        if (d < reach) cheap += worth * (1 - d / reach);
      }
      const plains = this.plainsAround(t, Math.round(reach / 1.5));
      return cheap * plains * plains;
    };
    const step = Math.max(6, Math.round(radius / 5));
    let best = spot;
    let bestScore = score(spot);
    for (let dy = -radius; dy <= radius; dy += step) {
      for (let dx = -radius; dx <= radius; dx += step) {
        const x = mg.x(spot) + Math.round(dx);
        const y = mg.y(spot) + Math.round(dy);
        if (dx * dx + dy * dy > radius * radius || !mg.isValidCoord(x, y)) {
          continue;
        }
        const t = mg.ref(x, y);
        if (!mg.isLand(t) || mg.hasOwner(t) || mg.isImpassable(t)) continue;
        // Not closer to them than the spot is
        if (away(t) < away(spot)) continue;
        if (this.crowded(t, reach / 1.5)) continue;
        if (getSpawnTiles(mg, t, false).length < 10) continue;
        const s = score(t);
        if (s > bestScore) {
          best = t;
          bestScore = s;
        }
      }
    }
    return best;
  }

  private trainerSpawnSpot(): TileRef | null {
    const mg = this.mg;
    // Where the simulations went best (scripts/trainer/spawns.ts)
    const humanTile = this.spawnRival()?.spawnTile();
    const start = trainerSpawnReply(mg, humanTile, this.nation.playerInfo.name);
    if (start !== null) {
      const tile = nearestFreeLand(mg, start);
      const near = Math.round(Math.min(mg.width(), mg.height()) / 12);
      if (tile !== null && !this.crowded(tile, near)) return tile;
    }
    const tribes = mg
      .allPlayers()
      .filter(
        (p) =>
          p.type() === PlayerType.Bot &&
          p.isAlive() &&
          p.spawnTile() !== undefined,
      );
    const candidates: TileRef[] = [];
    for (let i = 0; i < 300; i++) {
      candidates.push(
        mg.ref(
          this.random.nextInt(0, mg.width()),
          this.random.nextInt(0, mg.height()),
        ),
      );
    }
    // Ocean shore, sampled on a coarse grid, to measure how far the sea is
    const shore: TileRef[] = [];
    for (let y = 0; y < mg.height(); y += 6) {
      for (let x = 0; x < mg.width(); x += 6) {
        const t = mg.ref(x, y);
        if (mg.isLand(t) && mg.isOceanShore(t)) shore.push(t);
      }
    }
    const reach = Math.max(
      40,
      Math.round(Math.min(mg.width(), mg.height()) / 12),
    );
    const middle = this.spawnsInTheMiddle() ? this.landMiddle() : null;
    const grid = this.spawnsByLand() ? this.landGrid() : null;
    const room = trainerSpawnRoom(mg, this.nation.playerInfo.name);
    let best: TileRef | null = null;
    let bestScore = -Infinity;
    for (const c of candidates) {
      if (!mg.isLand(c) || mg.hasOwner(c) || mg.isImpassable(c)) continue;
      if (this.crowded(c, reach)) continue;
      if (getSpawnTiles(mg, c, false).length < 10) continue;
      let land = 0;
      for (const b of tribes) {
        const d = Math.sqrt(mg.euclideanDistSquared(c, b.spawnTile()!));
        if (d <= reach * 2)
          land +=
            (b.numTilesOwned() / Math.max(1, b.troops())) *
            (1 - d / (reach * 2));
      }
      if (grid !== null) {
        // Not in their face: closer than this both sides grow slowly (their recorded games, 2026-12-29)
        if (
          humanTile !== undefined &&
          Math.sqrt(mg.euclideanDistSquared(c, humanTile)) < reach * room
        ) {
          continue;
        }
        // Plains first: spawning on slower ground cost a quarter of the land at 1:30 (self-play)
        const plains = this.plainsAround(c, reach);
        // And not far from the middle, where everybody plays: out there they cut us off
        const dx = (mg.x(c) - middle!.x) / Math.min(mg.width(), mg.height());
        const dy = (mg.y(c) - middle!.y) / Math.min(mg.width(), mg.height());
        const score =
          (plains *
            plains *
            plains *
            this.landOverRival(c, humanTile, grid, reach * 2)) /
          (1 + (dx * dx + dy * dy) * TRAINER_SPAWN_FAR);
        if (score > bestScore) {
          bestScore = score;
          best = c;
        }
        continue;
      }
      if (middle !== null) {
        const off =
          Math.sqrt(
            (mg.x(c) - middle.x) * (mg.x(c) - middle.x) +
              (mg.y(c) - middle.y) * (mg.y(c) - middle.y),
          ) / Math.min(mg.width(), mg.height());
        const near =
          humanTile === undefined
            ? 0
            : Math.max(
                0,
                reach * 3 - Math.sqrt(mg.euclideanDistSquared(c, humanTile)),
              ) / reach;
        const score =
          this.plainsAround(c, reach) * TRAINER_SPAWN_PLAINS_WEIGHT -
          off * TRAINER_SPAWN_MIDDLE_WEIGHT -
          near * TRAINER_SPAWN_HUMAN_WEIGHT;
        if (score > bestScore) {
          bestScore = score;
          best = c;
        }
        continue;
      }
      let sea = Infinity;
      for (const t of shore) sea = Math.min(sea, mg.manhattanDist(c, t));
      const toHuman =
        humanTile === undefined
          ? Infinity
          : Math.sqrt(mg.euclideanDistSquared(c, humanTile));
      const score =
        land -
        (sea > reach ? (sea - reach) / reach : 0) * TRAINER_SPAWN_SEA_WEIGHT -
        (toHuman < reach * 2 ? (reach * 2 - toHuman) / reach : 0) *
          TRAINER_SPAWN_HUMAN_WEIGHT;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  /** Our queued SpawnExecution ran (it runs the next tick) and we are still not on the map. */
  private spawnFailed(ticks: number): boolean {
    return (
      this.spawnExecTick !== null &&
      ticks - this.spawnExecTick >= 3 &&
      this.player !== null &&
      !this.player.hasSpawned()
    );
  }

  private randomSpawnLand(delta = 25): TileRef | null {
    if (this.nation.spawnCell === undefined) throw new Error("not initialized");

    let tries = 0;
    while (tries < 50) {
      tries++;
      const cell = this.nation.spawnCell;
      const x = this.random.nextInt(cell.x - delta, cell.x + delta);
      const y = this.random.nextInt(cell.y - delta, cell.y + delta);
      if (!this.mg.isValidCoord(x, y)) {
        continue;
      }
      const tile = this.mg.ref(x, y);
      if (
        this.mg.isLand(tile) &&
        !this.mg.hasOwner(tile) &&
        !this.mg.isImpassable(tile)
      ) {
        if (
          this.mg.terrainType(tile) === TerrainType.Mountain &&
          this.random.chance(2)
        ) {
          continue;
        }
        return tile;
      }
    }
    return null;
  }

  private updateRelationsFromEmbargos() {
    const player = this.player;
    if (player === null) return;
    const others = this.mg.players().filter((p) => p.id() !== player.id());

    others.forEach((other: Player) => {
      const embargoMalus = -20;
      if (
        other.hasManualEmbargoAgainst(player) &&
        !this.embargoMalusApplied.has(other.id())
      ) {
        player.updateRelation(other, embargoMalus);
        this.embargoMalusApplied.add(other.id());
      } else if (
        !other.hasManualEmbargoAgainst(player) &&
        this.embargoMalusApplied.has(other.id())
      ) {
        player.updateRelation(other, -embargoMalus);
        this.embargoMalusApplied.delete(other.id());
      }
    });
  }

  private handleEmbargoesToHostileNations() {
    const player = this.player;
    if (player === null) return;
    const others = this.mg.players().filter((p) => p.id() !== player.id());
    const difficulty = this.mg.config().gameConfig().difficulty;
    const isHigherDifficulty =
      difficulty === Difficulty.Hard || difficulty === Difficulty.Impossible;
    const teamGame = this.mg.config().gameConfig().gameMode === GameMode.Team;

    others.forEach((other: Player) => {
      // In team games on higher difficulties, refuse to trade with anyone
      // not on this nation's team.
      if (
        teamGame &&
        isHigherDifficulty &&
        other.type() !== PlayerType.Bot &&
        !player.isOnSameTeam(other)
      ) {
        if (!player.hasEmbargoAgainst(other)) {
          player.addEmbargo(other, false);
        }
        return;
      }

      /* When player is hostile starts embargo. Do not stop until neutral again */
      if (
        player.relation(other) <= Relation.Hostile &&
        !player.hasEmbargoAgainst(other) &&
        !player.isOnSameTeam(other)
      ) {
        player.addEmbargo(other, false);
      } else if (
        player.relation(other) >= Relation.Neutral &&
        player.hasEmbargoAgainst(other) &&
        difficulty !== Difficulty.Hard &&
        difficulty !== Difficulty.Impossible
      ) {
        player.stopEmbargo(other);
      } else if (
        player.relation(other) >= Relation.Friendly &&
        player.hasEmbargoAgainst(other) &&
        difficulty !== Difficulty.Impossible
      ) {
        player.stopEmbargo(other);
      }
    });
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    // TeamStats.Pro strong nations / pirates / the 1v1 Trainer bot keep state that is not saved.
    if (
      this.strongBehavior !== null ||
      this.pirateBehavior !== null ||
      (this.mg !== undefined && isTrainerGame(this.mg))
    ) {
      return tspSnapshotUnsupported(this);
    }
    // The nation is normally one of the game's own; store it by index so
    // identity survives. Dynamically created nations are stored inline.
    const nationIndex = w.game.nations().indexOf(this.nation);
    return NationExecutionSnapshot.write({
      active: this.active,
      gameID: this.gameID,
      nationIndex: nationIndex === -1 ? null : nationIndex,
      nation: nationIndex === -1 ? nationData(this.nation) : null,
      random: w.random(this.random),
      initialized: this.mg !== undefined,
      player: w.playerOrNull(this.player),
      attackRate: this.attackRate ?? null,
      attackTick: this.attackTick ?? null,
      triggerRatio: this.triggerRatio,
      reserveRatio: this.reserveRatio,
      expandRatio: this.expandRatio,
      embargoMalusApplied: [...this.embargoMalusApplied],
      spawnExecAdded: this.spawnExecAdded,
      landSamples: [...this.landSamples],
      decisions: this.decisions,
      behaviors: this.behaviorsInitialized
        ? {
            emoji: this.emojiBehavior.snapshot(w),
            mirv: this.mirvBehavior.snapshot(w),
            alliance: this.allianceBehavior.snapshot(w),
            warship: this.warshipBehavior.snapshot(w),
            attack: this.attackBehavior.snapshot(w),
            nuke: this.nukeBehavior.snapshot(w),
            structure: this.structureBehavior.snapshot(w),
          }
        : null,
    });
  }

  restoreSnapshot(s: NationState, r: SnapshotReader): void {
    this.speedrunFinish = null;
    this.active = s.active;
    this.gameID = s.gameID;
    if (s.nationIndex !== null) {
      this.nation = r.game.nations()[s.nationIndex];
    } else if (s.nation !== null) {
      const cell = s.nation.spawnCell;
      this.nation = new Nation(
        cell === null ? undefined : newCell(cell),
        readPlayerInfo(s.nation.playerInfo, r),
      );
    }
    // One PRNG shared with every behavior, as in a live game.
    const random = r.random(s.random);
    this.random = random;
    if (s.initialized) this.mg = r.game;
    this.player = r.playerOrNull(s.player);
    if (s.attackRate !== null) this.attackRate = s.attackRate;
    if (s.attackTick !== null) this.attackTick = s.attackTick;
    this.triggerRatio = s.triggerRatio;
    this.reserveRatio = s.reserveRatio;
    this.expandRatio = s.expandRatio;
    this.embargoMalusApplied = new Set(s.embargoMalusApplied);
    this.spawnExecAdded = s.spawnExecAdded;
    this.strongBehavior = null;
    this.pirateBehavior = null;
    this.spawnExecTick = null;
    this.pickedAgainst = undefined;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this as any).landSamples = [...(s.landSamples ?? [])];
    this.decisions = s.decisions ?? 0;
    this.behaviorsInitialized = s.behaviors !== null;
    const b = s.behaviors;
    const player = this.player;
    if (b === null || player === null) return;
    const shell = <T extends object>(cls: { prototype: T }): T =>
      Object.create(cls.prototype) as T;
    const emoji = shell(NationEmojiBehavior);
    const mirv = shell(NationMIRVBehavior);
    const alliance = shell(NationAllianceBehavior);
    const warship = shell(NationWarshipBehavior);
    const attack = shell(NationAttackBehavior);
    const nuke = shell(NationNukeBehavior);
    const structure = shell(NationStructureBehavior);
    emoji.restoreSnapshot(b.emoji, r, random, player);
    mirv.restoreSnapshot(b.mirv, r, random, player, emoji);
    alliance.restoreSnapshot(b.alliance, r, random, player, emoji);
    warship.restoreSnapshot(b.warship, r, random, player, emoji, structure);
    attack.restoreSnapshot(
      b.attack,
      r,
      random,
      player,
      alliance,
      emoji,
      warship,
    );
    nuke.restoreSnapshot(b.nuke, r, random, player, attack, emoji, structure);
    structure.restoreSnapshot(b.structure, r, random, player);
    this.emojiBehavior = emoji;
    this.mirvBehavior = mirv;
    this.allianceBehavior = alliance;
    this.warshipBehavior = warship;
    this.attackBehavior = attack;
    this.nukeBehavior = nuke;
    this.structureBehavior = structure;
  }
}

// Each behavior is its own versioned record, so its layout can change
// without bumping this one.
const NationStateSchema = z.object({
  active: z.boolean(),
  gameID: z.string(),
  nationIndex: z.number().int().nonnegative().nullable(),
  nation: NationSchema.nullable(),
  random: zRandom(),
  initialized: z.boolean(),
  player: zPlayerRef().nullable(),
  attackRate: zNum().nullable(),
  attackTick: zNum().nullable(),
  triggerRatio: zFinite(),
  reserveRatio: zFinite(),
  expandRatio: zFinite(),
  embargoMalusApplied: z.array(z.string()),
  spawnExecAdded: z.boolean(),
  behaviors: z
    .object({
      emoji: VersionedSchema,
      mirv: VersionedSchema,
      alliance: VersionedSchema,
      warship: VersionedSchema,
      attack: VersionedSchema,
      nuke: VersionedSchema,
      structure: VersionedSchema,
    })
    .nullable(),
  /** TeamStats.Pro OpenFront 4D: land per second for nation echoes. */
  landSamples: z.array(zInt()).optional(),
  /** TeamStats.Pro Test Limit: regular decisions made. */
  decisions: zInt().optional(),
});
type NationState = z.infer<typeof NationStateSchema>;

export const NationExecutionSnapshot = execSnapshotType({
  name: "Nation",
  version: 1,
  schema: NationStateSchema,
  cls: () => NationExecution,
});
