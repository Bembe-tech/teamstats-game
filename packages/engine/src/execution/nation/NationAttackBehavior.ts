import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  Cell,
  Difficulty,
  GameMode,
  GameType,
  HumansVsNations,
  PlayerID,
  PlayerType,
  Relation,
  Structures,
  TerrainType,
  TerraNullius,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { TEST_LIMIT } from "@openfront/engine-lib/game/TestLimitMode";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { Versioned } from "@openfront/engine-lib/snapshot/SnapshotType";
import {
  assertNever,
  boundingBoxCenter,
  calculateBoundingBoxCenter,
} from "@openfront/engine-lib/Util";
import { CHEAPEST_TROOP_RATIO } from "../../configuration/EngineConfig";
import { Attack, Game, Player, Unit } from "../../game/Game";
import {
  boatsInUse,
  canBuildTransportShip,
  targetTransportTile,
} from "../../game/TransportShipUtils";
import { PathFinding } from "../../pathfinding/PathFinder";
import type {
  SnapshotReader,
  SnapshotWriter,
} from "../../snapshot/SnapshotContext";
import {
  canSendTroopTransport,
  troopTransportExecution,
} from "../AirTransport";
import { AttackExecution, INSTANT_CONQUEST_TILES } from "../AttackExecution";
import { BoatRetreatExecution } from "../BoatRetreatExecution";
import { DonateTroopsExecution } from "../DonateTroopExecution";
import { RetreatExecution } from "../RetreatExecution";
import { TransportShipExecution } from "../TransportShipExecution";
import { AiAttackBehavior, BoatRoute } from "../utils/AiAttackBehavior";
import { planBotAttacks, walledInBots } from "./BotAnnexation";
import { NationAllianceBehavior } from "./NationAllianceBehavior";
import {
  EMOJI_ASSIST_ACCEPT,
  EMOJI_ASSIST_RELATION_TOO_LOW,
  EMOJI_ASSIST_TARGET_ALLY,
  EMOJI_ASSIST_TARGET_ME,
  NationEmojiBehavior,
} from "./NationEmojiBehavior";
import {
  findJuiciestTarget,
  findRunawayLeader,
  isRivalOf,
  startsInTeamSpawnArea,
} from "./NationUtils";
import type { NationWarshipBehavior } from "./NationWarshipBehavior";
import { speedrunPlan, speedrunReserve, speedrunShare } from "./SpeedrunFinish";
import { tribesToCoast } from "./TrainerCoast";
import { findTrainerCut } from "./TrainerCut";
import { TribeRace } from "./TrainerDeny";
import {
  duoArmy,
  duoHelp,
  duoKeep,
  duoPartner,
  duoThreat,
  isTrainerDuo,
} from "./TrainerDuo";
import { trainerIslands } from "./TrainerIslands";
import { trainerNeck } from "./TrainerNeck";
import {
  TRAINER_RAID_EDGE,
  TRAINER_RING_BREAK,
  type TrainerAttackPlan,
  trainerAttackPlan,
  trainerBoatPlan,
  trainerNavy,
  trainerOpponentOf,
  trainerReachesTribes,
} from "./TrainerPolicy";
import { trainerShave } from "./TrainerShave";

// Reusable neighbor buffer for hot loops; the simulation is single-threaded.
const NEIGHBOR_SCRATCH: TileRef[] = [0, 0, 0, 0];

/** Most troops, as a share of ours at home, a bordering enemy may have for us to attack it below our troop ratios, keyed by difficulty */
const CRUSH_TARGET_TROOP_SHARE: Partial<Record<Difficulty, number>> = {
  [Difficulty.Medium]: 0.05,
  [Difficulty.Hard]: 0.1,
  [Difficulty.Impossible]: 0.15,
};

/** Such an attack sends this many times the most troops such an enemy may have */
const CRUSH_STACK = 2;

/** Seconds after spawn a bordering enemy may sit on its spawn without expanding before we take it, keyed by difficulty */
const IDLE_SPAWN_GRACE_SECONDS: Partial<Record<Difficulty, number>> = {
  [Difficulty.Medium]: 6,
  [Difficulty.Hard]: 4,
  [Difficulty.Impossible]: 2,
};

/** Seconds after spawn until which we watch for such enemies */
const IDLE_SPAWN_WATCH_SECONDS = 30;

/** Players already pressing a target that keep us from joining a crown, victim or rich-target attack on it */
const MAX_PILE_ON_ATTACKERS = 2;
/** Ticks into the game from which tribes that shut the opponent off count more */
const TRAINER_DENY_FROM = 1200;
// TRAINER.PRO defense (trainerDefend): home share kept when answering an attack, and the
// incoming share of our army from which our attacks on bots are called back.
const TRAINER_DEFEND_KEEP = 0.05;
// Share of our land border still on bots or free land below which an inland bot is about to be
// walled in and annexed (trainerBreakOut)
const TRAINER_RING_LAST = 0.35;
const TRAINER_RECALL_SHARE = 0.5;
// Share of our troop cap from which we press the opponent even without more troops than them
const TRAINER_FULL = 0.9;
// A strip of our land under twice this many tiles wide is one that gets cut
const TRAINER_NECK = 6;
// Gold from which the hydrogen bomb (5M) is a few seconds away (trainerHolds)
const TRAINER_HYDRO_CLOSE = 4_800_000n;
// and how long we wait for it: without tribes the last gold can take a minute, and the bot sat
// on a full army all that time (self-play, 2026-12-29)
const TRAINER_HOLD_TICKS = 100;

/** Share of a runaway leader's home troops our stack and the attacks already on it must reach for Hard & Impossible to go after it */
const CROWN_ATTACK_SHARE = 0.5;

/** Hydrogen bombs' worth of gold, and at least as much as ours, that makes a much smaller enemy worth conquering for it, keyed by difficulty */
const RICH_TARGET_HYDROS: Partial<Record<Difficulty, number>> = {
  [Difficulty.Hard]: 2,
  [Difficulty.Impossible]: 1,
};

/** Most troops and land, as a share of ours, a rich enemy may have for us to go after it */
const RICH_TARGET_SHARE = 0.5;

/** The island search gives up after this many nearest players: a blockaded nation planned a boat to every one */
const MAX_ISLAND_TARGETS = 20;

type Box = { min: Cell; max: Cell } | null | undefined;

// Fewest tiles between two boxes (unknown boxes count as touching)
function boxGap(a: Box, b: Box): number {
  if (!a || !b) return 0;
  const dx = Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x);
  const dy = Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y);
  return dx + dy;
}

/** A nation attacks for THE STATE when the holder has less than this share of its troops. */
export const NATION_STATE_RISK = 0.8;

export class NationAttackBehavior extends AiAttackBehavior {
  private botAttackTroopsSent: number = 0;
  // Our boat attacks (landed beachheads) already followed up by land, while they last
  private followedLandings: Attack[] = [];
  // Only set during a maybeAttack call: our land neighbors
  private landNeighbors: Set<Player> | null = null;

  constructor(
    random: PseudoRandom,
    game: Game,
    player: Player,
    triggerRatio: number,
    reserveRatio: number,
    expandRatio: number,
    private allianceBehavior: NationAllianceBehavior,
    private emojiBehavior: NationEmojiBehavior,
    private warshipBehavior: NationWarshipBehavior,
  ) {
    super(random, game, player, triggerRatio, reserveRatio, expandRatio);
  }

  snapshot(w: SnapshotWriter): Versioned {
    return this.writeRecord(w, this.botAttackTroopsSent, this.followedLandings);
  }

  /** Fills a prototype-only shell; only assigns (see README). */
  restoreSnapshot(
    raw: unknown,
    r: SnapshotReader,
    random: PseudoRandom,
    player: Player,
    allianceBehavior: NationAllianceBehavior,
    emojiBehavior: NationEmojiBehavior,
    warshipBehavior: NationWarshipBehavior,
  ): void {
    const s = this.restoreRecord(raw, r, random, player);
    this.allianceBehavior = allianceBehavior;
    this.emojiBehavior = emojiBehavior;
    this.warshipBehavior = warshipBehavior;
    // Only set during a maybeAttack call, so always null between ticks.
    this.landNeighbors = null;
    this.botAttackTroopsSent = s.botAttackTroopsSent;
    this.followedLandings = s.followedLandings.map((i) => r.attack(i));
    // TRAINER.PRO: games against our bot are never saved, so in a restored one
    // these are as they start.
    this.lastFarBoat = -Infinity;
    this.behindBoat = null;
    this.lastBehindBoat = -Infinity;
    this.islandBoat = null;
    this.seen = { coast: false, tick: -Infinity };
    this.lastShave = -Infinity;
    this.lastShaveLook = -Infinity;
    this.thinSpot = null;
    this.mend = null;
    this.lastIslandLook = -Infinity;
    this.noWay = new Map();
    this.hydros = new Map();
    this.contact = { tick: -Infinity, on: false };
    this.lastStrike = -Infinity;
    this.openingOver = false;
    this.holdSince = null;
    this.oppLastActive = 0;
    this.lastRingBreak = -Infinity;
    this.borderMix = null;
    this.stack = null;
    this.lastStack = -Infinity;
    this.pendingStack = null;
    this.landings = [];
    this.strikes = new Map();
    this.alarmed = new Set();
    this.failed = [];
    this.coastWay = null;
    this.sailing = new Map();
    this.sunk = [];
    this.blockade = null;
    this.bankBoats = new Map();
    this.race = null;
    this.neck = null;
    this.lastRaid = -Infinity;
    this.raid = null;
  }

  maybeAttack() {
    this.maybeFarBoat();
    this.maybeBehindBoat();
    this.maybeIslandBoat();
    const routes = new Map<Player, BoatRoute | null>();
    this.boatRoutes = routes;
    let landFront = false;
    try {
      this.chooseAttack();
      landFront = this.hasLandFront();
    } finally {
      this.landNeighbors = null;
      this.boatRoutes = null;
    }
    this.clearBlockedLane(routes, landFront);
  }

  /**
   * TRAINER.PRO opening, the way Franquito and Bane play it (their games on 2.03, 2026-12-29):
   * a small part of the army into free land every second. The bot sent all it had, took more
   * land in the first 20 seconds and had half their troops at 0:30, a third less land at 3:00.
   * Called every tick; true while it lasts, nothing else is attacked meanwhile.
   */
  trainerOpening(): boolean {
    const opening = trainerAttackPlan(this.game, this.player.name())?.opening;
    if (!opening || this.openingOver) return false;
    const now = this.game.ticks();
    const played = now - this.game.config().numSpawnPhaseTurns();
    if (
      played > 600 ||
      this.player.incomingAttacks().length > 0 ||
      !this.hasLandBorderWithTerraNullius()
    ) {
      this.openingOver = true;
      return false;
    }
    if (now % 10 === 0) {
      const troops = Math.floor(
        this.player.troops() *
          (played < opening.ticks ? opening.share : opening.late),
      );
      const free = this.game.terraNullius();
      this.send(new AttackExecution(troops, this.player, free.id()), troops);
    }
    if (played >= opening.tribes) this.trainerTribes();
    return true;
  }
  private openingOver = false;

  // TRAINER.PRO (Franquito's wins, 2026-12-29: a new tribe every second from 1:10 on, up to six
  // at once, while the bot looked at them once per decision, every 3 s): called every tick,
  // sends what is above the home share into tribes between the other decisions.
  trainerTribes(): void {
    const plan = trainerAttackPlan(this.game, this.player.name());
    if (plan === null || plan.tribeEvery === null) return;
    if (this.game.ticks() % plan.tribeEvery !== 0) return;
    // Under a big attack the army stays for the answer (retaliate)
    const incoming = this.player
      .incomingAttacks()
      .filter((a) => a.attacker().type() !== PlayerType.Bot)
      .reduce((sum, a) => sum + a.troops(), 0);
    if (incoming > this.player.troops() * 0.1) return;
    if (this.neighboringBots().length === 0) return;
    this.annexWalledInBots();
    this.attackBots();
  }

  // TRAINER.PRO: into bots, keep no more at home than homeShare of the cap. Training once drove
  // the reserve to 43%: the bot sat at 2/3 of its cap, grew at half the player's pace and
  // fell to one strike from twice its army.
  protected override botReserveRatio(target: Player | TerraNullius): number {
    const plan =
      target.isPlayer() && target.type() === PlayerType.Bot
        ? trainerAttackPlan(this.game, this.player.name())
        : null;
    if (plan === null) return this.reserveRatio;
    const speedrun = speedrunPlan(this.game, this.player.name());
    if (speedrun !== null) {
      const share = speedrunShare(this.game, this.player);
      return share >= speedrun.finishShare
        ? speedrun.finishHome
        : speedrunReserve(
            speedrun,
            share,
            Math.min(this.reserveRatio, plan.homeShare),
          );
    }
    // The plan follows the game: with a fifth less land than them a strike is what comes next,
    // so more of the army stays home
    if (plan.behindShare > 0 && this.trainerContact() && this.isBehind()) {
      return plan.behindShare;
    }
    if (plan.contactRatio !== null && this.trainerContact()) {
      // Bane (2026-12-29): "stayed too high on troops early". Enough against what they
      // have at home, never more than contactShare; the rest goes into tribes
      const army = isTrainerDuo(this.game)
        ? duoThreat(this.game, this.player)
        : (trainerOpponentOf(this.game, this.player)?.troops() ?? 0);
      const max = this.game.config().maxTroops(this.player);
      const share = (army * plan.contactRatio) / max;
      return Math.min(
        plan.contactShare ?? 0.6,
        Math.max(this.siloRace(plan) ?? plan.homeShare, share),
      );
    }
    if (plan.contactShare !== null && this.trainerContact()) {
      return plan.contactShare;
    }
    return Math.min(this.reserveRatio, this.siloRace(plan) ?? plan.homeShare);
  }

  private isBehind(): boolean {
    const opponent = trainerOpponentOf(this.game, this.player);
    return (
      opponent !== null &&
      this.player.numTilesOwned() < opponent.numTilesOwned() * 0.8
    );
  }

  // TRAINER.PRO (Bane, 2026-12-30): both sides keep shooting each other's silo. Whoever gets the gold
  // for the next one first wins that, so tribes are taken fast then, with a smaller army at home.
  private siloRace(plan: TrainerAttackPlan): number | null {
    if (
      plan.siloRace <= 0 ||
      this.player.units(UnitType.MissileSilo).length > 0 ||
      this.player.unitsConstructed(UnitType.MissileSilo) === 0
    ) {
      return null;
    }
    return Math.min(plan.homeShare, plan.siloRace);
  }

  // TRAINER.PRO: land away from the opponent is taken with a small army at home; next to them
  // that army is what they strike (self-play, 2026-12-29: the faster bot had more land at
  // 3:00 and still lost 5 of 6). Looked up once a second.
  private contact = { tick: -Infinity, on: false };
  private trainerContact(): boolean {
    const now = this.game.ticks();
    if (now - this.contact.tick >= 10) {
      const opponent = trainerOpponentOf(this.game, this.player);
      this.contact = {
        tick: now,
        on: isTrainerDuo(this.game)
          ? duoThreat(this.game, this.player) > 0
          : opponent !== null && this.player.sharesBorderWith(opponent),
      };
    }
    return this.contact.on;
  }

  // TRAINER.PRO (Franquito's wins, 2026-12-29): he stops eating tribes a few seconds before his
  // hydrogen bomb and follows it with his whole army. So do we, and we also keep ours home
  // while his is in the air.
  private trainerHolds(plan: TrainerAttackPlan): boolean {
    if (!plan.holdForHydro) return false;
    const opponent = trainerOpponentOf(this.game, this.player);
    if (opponent === null || !this.player.sharesBorderWith(opponent)) {
      return false;
    }
    if (
      this.player.units(UnitType.HydrogenBomb).length > 0 ||
      opponent.units(UnitType.HydrogenBomb).length > 0
    ) {
      return true;
    }
    if (
      this.player.gold() < TRAINER_HYDRO_CLOSE ||
      this.player.units(UnitType.MissileSilo).length === 0
    ) {
      this.holdSince = null;
      return false;
    }
    this.holdSince ??= this.game.ticks();
    return this.game.ticks() - this.holdSince < TRAINER_HOLD_TICKS;
  }
  private holdSince: number | null = null;

  // TRAINER.PRO: boat far across the map now and then to take bots
  // (or free land) there. Not snapshotted: after a restore the next boat just comes sooner.
  private lastFarBoat = -Infinity;
  private maybeFarBoat(): void {
    const plan = trainerBoatPlan(this.game, this.player.name());
    if (plan === null || this.player.type() !== PlayerType.Nation) return;
    const now = this.game.ticks();
    // Walled off from bots and free land: boat out three times as often
    const every = this.isCutOff() ? Math.round(plan.every / 3) : plan.every;
    if (now - this.lastFarBoat < every) return;
    if (this.bankNeedsBoats()) return;
    if (
      this.game.config().isUnitDisabled(UnitType.TransportShip) ||
      this.player.unitCount(UnitType.TransportShip) >=
        this.game.config().boatMaxNumber() ||
      this.findIncomingAttackPlayer() !== null
    ) {
      return;
    }
    const troops = Math.max(1, Math.floor(this.player.troops() * plan.ratio));
    // Also when nothing is found: try again next period
    this.lastFarBoat = plan.atOnce ? now - every + 10 : now;
    const noFallout = this.avoidsFallout();
    const found: { tile: TileRef; launch: TileRef; dist: number }[] = [];
    let checked = 0;
    for (let i = 0; i < 300 && checked < 12; i++) {
      const x = this.random.nextInt(0, this.game.width());
      const y = this.random.nextInt(0, this.game.height());
      if (!this.game.isValidCoord(x, y)) continue;
      const tile = this.game.ref(x, y);
      if (!this.game.isLand(tile) || this.game.isImpassable(tile)) continue;
      const owner = this.game.owner(tile);
      if (owner === this.player) continue;
      if (owner.isPlayer() && owner.type() !== PlayerType.Bot) continue;
      if (noFallout && this.game.hasFallout(tile)) continue;
      checked++;
      const launch = canBuildTransportShip(this.game, this.player, tile);
      if (launch === false) continue;
      const dist = this.game.manhattanDist(launch, tile);
      if (plan.hop && !this.newCoast(tile, owner)) continue;
      found.push({ tile, launch, dist });
    }
    found.sort((a, b) => (plan.hop ? a.dist - b.dist : b.dist - a.dist));
    const best = plan.safe
      ? this.openLane(found)
      : found.length > 0 &&
          this.sail(found[0].launch, found[0].tile).blocker === null
        ? found[0]
        : null;
    if (best === null) return;
    this.lastFarBoat = now;
    this.landings.push({ tile: best.tile, tick: now });
    this.game.addExecution(
      new TransportShipExecution(this.player, best.tile, troops),
    );
  }

  // Bane (2026-12-30): "sending 3 boats far away will stop you from banking". Cut off from the
  // tribes, one boat at a time looks for land, the others are the bank's.
  private bankNeedsBoats(): boolean {
    const bank =
      trainerAttackPlan(this.game, this.player.name())?.boatBank ?? 0;
    return (
      this.banksOnBoats(trainerOpponentOf(this.game, this.player), bank) &&
      this.player.unitCount(UnitType.TransportShip) >= 1
    );
  }

  // TRAINER.PRO (Bembe, 2026-12-30): boats sailed 1000+ tiles, some to the same place. With hop
  // they go to the nearest tribe we can't walk to, none within 80 tiles of a landing of the last
  // two minutes, so each lands a bit farther than the one before.
  private landings: { tile: TileRef; tick: number }[] = [];
  private newCoast(tile: TileRef, owner: Player | TerraNullius): boolean {
    if (owner.isPlayer() && this.player.sharesBorderWith(owner)) return false;
    const now = this.game.ticks();
    this.landings = this.landings.filter((l) => now - l.tick < 1200);
    return this.landings.every(
      (l) => this.game.manhattanDist(l.tile, tile) >= 80,
    );
  }

  // TRAINER.PRO (Bembe, 2026-10-14): top players send a boat far behind the enemy's lines
  // the moment they first touch them, to take the bots there before the enemy gets to them.
  // 1% of our troops; the beachhead then takes the bot it landed on (followUpLandings).
  // Not snapshotted, like far boats.
  private behindBoat: { exec: TransportShipExecution; tile: TileRef } | null =
    null;
  private lastBehindBoat = -Infinity;
  private maybeBehindBoat(): void {
    const plan = trainerBoatPlan(this.game, this.player.name());
    if (plan === null || this.player.type() !== PlayerType.Nation) return;
    const opponent = trainerOpponentOf(this.game, this.player);
    if (opponent === null) return;
    // Bembe (2026-12-29): already from the first coast on, the tribes behind them are
    // theirs otherwise by the time we meet
    if (!plan.early && !this.player.sharesBorderWith(opponent)) return;
    // Top players keep sending them, one every 15-30 s (Nvr_Kn: 2:29, 3:24, 3:36, 3:46,
    // 3:58, 4:27, ...), one at sea at a time
    if (this.behindBoat?.exec.isActive()) return;
    const now = this.game.ticks();
    if (now - this.lastBehindBoat < 200) return;
    if (this.bankNeedsBoats()) return;
    if (
      this.game.config().isUnitDisabled(UnitType.TransportShip) ||
      this.player.unitCount(UnitType.TransportShip) >=
        this.game.config().boatMaxNumber()
    ) {
      return;
    }
    const ours = this.player.spawnTile();
    const theirs = opponent.spawnTile();
    if (ours === undefined || theirs === undefined) return;
    // Also when nothing is found: try again later
    this.lastBehindBoat = plan.atOnce ? now - 200 + 20 : now;
    // Their side of the map: a bot's coast nearer their spawn than ours (inland bots
    // can't be boated to), the farther behind them the better
    let best: { tile: TileRef; score: number } | null = null;
    const found: { tile: TileRef; launch: TileRef; score: number }[] = [];
    let tried = 0;
    const all = this.game.players();
    const from = this.random.nextInt(0, Math.max(1, all.length));
    for (let i = 0; i < all.length && tried < 25; i++) {
      const bot = all[(from + i) % all.length];
      if (bot.type() !== PlayerType.Bot || !bot.isAlive()) continue;
      const home = bot.spawnTile();
      if (home === undefined) continue;
      if (
        this.game.manhattanDist(theirs, home) >=
        this.game.manhattanDist(ours, home)
      ) {
        continue;
      }
      tried++;
      const coast = targetTransportTile(this.game, this.player, home);
      if (coast === null) continue;
      let score =
        this.game.manhattanDist(ours, coast) -
        this.game.manhattanDist(theirs, coast);
      if (score <= 0) continue;
      if (plan.hop && !this.newCoast(coast, bot)) continue;
      if (!plan.hop && best !== null && score <= best.score) continue;
      const launch = canBuildTransportShip(this.game, this.player, coast);
      if (launch === false) continue;
      if (plan.hop) {
        score = -this.game.manhattanDist(launch, coast);
        if (plan.safe) found.push({ tile: coast, launch, score });
        if (best !== null && score <= best.score) continue;
      }
      best = { tile: coast, score };
    }
    if (plan.safe && plan.hop) {
      best = this.openLane(found.sort((a, b) => b.score - a.score));
    }
    if (best === null) return;
    this.lastBehindBoat = now;
    const exec = new TransportShipExecution(
      this.player,
      best.tile,
      Math.max(1, Math.floor(this.player.troops() / 100)),
    );
    this.landings.push({ tile: best.tile, tick: now });
    this.game.addExecution(exec);
    this.behindBoat = { exec, tile: best.tile };
  }

  // TRAINER.PRO (Bembe, 2026-12-30: "there are many such islands on Australia, our bot could take
  // them too"): one boat at a time to the nearest free island, with just the troops its land
  // costs. The last free boat stays for the tribes. Not snapshotted, like far boats.
  private islandBoat: TransportShipExecution | null = null;
  private lastIslandLook = -Infinity;
  private noWay = new Map<TileRef, number>(); // islands we can't reach, looked at again after a minute
  private maybeIslandBoat(): void {
    const plan = trainerBoatPlan(this.game, this.player.name());
    if (plan === null || plan.islands <= 0) return;
    if (this.player.type() !== PlayerType.Nation) return;
    const now = this.game.ticks();
    if (now - this.lastIslandLook < 50 || this.islandBoat?.isActive()) return;
    const config = this.game.config();
    if (
      now - config.numSpawnPhaseTurns() < plan.islands ||
      config.isUnitDisabled(UnitType.TransportShip) ||
      this.player.unitCount(UnitType.TransportShip) >=
        config.boatMaxNumber() - 1 ||
      speedrunPlan(this.game, this.player.name()) !== null ||
      this.bankNeedsBoats()
    ) {
      return;
    }
    this.lastIslandLook = now;
    const crossings: { tile: TileRef; dist: number; troops: number }[] = [];
    const launches = new Map<TileRef, TileRef>();
    // Only the ones near our coast are worth a look for a crossing
    const shores = [...this.player.borderTiles()].filter((t) =>
      this.game.isShore(t),
    );
    const step = Math.max(1, Math.floor(shores.length / 40));
    const near: { tile: TileRef; tiles: number; dist: number }[] = [];
    for (const { tiles, shore } of trainerIslands(this.game)) {
      const tile = shore.find(
        (t) =>
          this.game.isLand(t) &&
          !this.game.hasOwner(t) &&
          !this.game.hasFallout(t),
      );
      if (tile === undefined) continue;
      if (now - (this.noWay.get(tile) ?? -Infinity) < 600) continue;
      let dist = Infinity;
      for (let i = 0; i < shores.length; i += step) {
        dist = Math.min(dist, this.game.manhattanDist(shores[i], tile));
      }
      near.push({ tile, tiles, dist });
    }
    near.sort((a, b) => a.dist - b.dist);
    for (const { tile, tiles } of near.slice(0, 6)) {
      const launch = canBuildTransportShip(this.game, this.player, tile);
      if (launch === false) {
        this.noWay.set(tile, now);
        continue;
      }
      launches.set(tile, launch);
      crossings.push({
        tile,
        dist: this.game.manhattanDist(launch, tile),
        // Free land costs up to 24 raw a tile
        troops: Math.min(
          tiles * 25 + 500,
          Math.floor(this.player.troops() * plan.ratio * 2),
        ),
      });
    }
    crossings.sort((a, b) => a.dist - b.dist);
    const warships = this.hostileWarships();
    for (const { tile, troops } of crossings.slice(0, 4)) {
      const launch = launches.get(tile)!;
      if (this.sail(launch, tile, warships).blocker !== null) continue;
      if (this.passesWreck(launch, tile)) continue;
      const exec = new TransportShipExecution(
        this.player,
        tile,
        Math.max(1, troops),
      );
      this.game.addExecution(exec);
      this.islandBoat = exec;
      return;
    }
  }

  // TRAINER.PRO (Bembe's win over 2.12, aAsEzuffMp): 21 of 26 boats were sunk, all near the same
  // two warships. The first of these crossings that passes no warship in range and no spot where
  // a boat of ours went down in the last 90 s.
  private sailing = new Map<Unit, TileRef>();
  private sunk: { tile: TileRef; tick: number }[] = [];
  // Their warship that keeps our boats in, and when we last ran into it
  private blockade: { ship: Unit; tick: number } | null = null;
  private openLane<T extends { tile: TileRef; launch: TileRef }>(
    crossings: T[],
  ): T | null {
    const warships = this.hostileWarships();
    for (const c of crossings.slice(0, 5)) {
      const { blocker } = this.sail(c.launch, c.tile, warships);
      if (blocker !== null) {
        this.blockade = { ship: blocker, tick: this.game.ticks() };
        continue;
      }
      if (warships.length > 0 && this.passesWreck(c.launch, c.tile)) continue;
      return c;
    }
    return null;
  }
  private passesWreck(launch: TileRef, tile: TileRef): boolean {
    if (this.sunk.length === 0) return false;
    const landing = targetTransportTile(this.game, this.player, tile) ?? tile;
    const path = PathFinding.Water(this.game).findPath(launch, landing);
    return (path ?? [launch, landing]).some((t) =>
      this.sunk.some((s) => this.game.manhattanDist(s.tile, t) < 40),
    );
  }

  // TRAINER.PRO (Bembe, 2026-12-30: "the moment it touches water it has to send boats"): the first
  // one left 5-21 s after the first coast, as looks without a coast counted as boats too.
  private seen: { coast: boolean; tick: number } = {
    coast: false,
    tick: -Infinity,
  };
  private firstCoast(): void {
    const now = this.game.ticks();
    if (this.seen.coast || now - this.seen.tick < 5) return;
    this.seen.tick = now;
    for (const t of this.player.borderTiles()) {
      if (this.game.isOceanShore(t)) {
        this.seen.coast = true;
        this.lastFarBoat = -Infinity;
        this.lastBehindBoat = -Infinity;
        return;
      }
    }
  }

  /** Called every tick: notes sunk boats, turns those back that sail for contaminated land, breaks a blockade. */
  trainerSea(): void {
    const plan = trainerBoatPlan(this.game, this.player.name());
    if (plan === null) return;
    const now = this.game.ticks();
    if (plan.atOnce && !this.game.inSpawnPhase()) {
      this.firstCoast();
      if (this.seen.coast && now % 10 === 0) {
        this.maybeFarBoat();
        this.maybeBehindBoat();
      }
    }
    if (plan.safe) {
      for (const [boat, tile] of this.sailing) {
        if (boat.isActive()) continue;
        this.sailing.delete(boat);
        const by = boat.destroyer();
        if (!boat.wasDestroyedByEnemy() || by === undefined) continue;
        this.sunk.push({ tile, tick: now });
        let ship: Unit | null = null;
        let near = Infinity;
        for (const w of by.units(UnitType.Warship)) {
          const d = this.game.manhattanDist(w.tile(), tile);
          if (d < near) [ship, near] = [w, d];
        }
        if (ship !== null) this.blockade = { ship, tick: now };
      }
      this.sunk = this.sunk.filter((s) => now - s.tick < 900);
    }
    const noFallout = this.avoidsFallout();
    for (const boat of this.player.units(UnitType.TransportShip)) {
      if (plan.safe) this.sailing.set(boat, boat.tile());
      const target = boat.targetTile();
      if (
        noFallout &&
        target !== undefined &&
        this.game.hasFallout(target) &&
        !boat.transportShipState().isRetreating
      ) {
        this.game.addExecution(
          new BoatRetreatExecution(this.player, boat.id()),
        );
      }
    }
    if (noFallout) this.leaveFallout();
    if (
      now % 10 === 0 &&
      this.blockade !== null &&
      trainerNavy(this.game, this.player.name())
    ) {
      const { ship, tick } = this.blockade;
      if (!ship.isActive() || now - tick > 900) this.blockade = null;
      else this.warshipBehavior.trainerBreakBlockade(ship);
    }
  }

  // TRAINER.PRO (Bembe, 2026-12-30: "never take the contaminated land after a nuke, it is a terrible
  // waste of troops"): 40k troops went into 4263 such tiles in aAsEzuffMp, 9 a tile. An attack on
  // free land takes what lies next to it, so with contaminated land at our border none is sent, and
  // a running one goes home the moment it gets there (that costs nothing).
  private avoidsFallout(): boolean {
    return (
      trainerAttackPlan(this.game, this.player.name())?.noFallout === true &&
      speedrunPlan(this.game, this.player.name()) === null
    );
  }
  private leaveFallout(): void {
    if (this.game.numTilesWithFallout() === 0) return;
    for (const attack of this.player.outgoingAttacks()) {
      if (attack.target().isPlayer() || attack.retreating()) continue;
      for (const t of attack.borderTiles()) {
        if (!this.game.hasFallout(t)) continue;
        // The order counts from the next tick on; until then it would go on
        attack.orderRetreat();
        this.game.addExecution(new RetreatExecution(this.player, attack.id()));
        break;
      }
    }
  }

  // TRAINER.PRO (Bembe, 2026-10-14): when our hydrogen bomb lands on the opponent and kills
  // their troops there, attack them right away with nearly everything. Not snapshotted.
  private hydros = new Map<Unit, TileRef>();
  private trainerHydroFollowUp(opponent: Player): boolean {
    for (const u of this.player.units(UnitType.HydrogenBomb)) {
      const target = u.targetTile();
      if (target !== undefined && !this.hydros.has(u))
        this.hydros.set(u, target);
    }
    let landed = false;
    for (const [u, tile] of this.hydros) {
      if (u.isActive()) continue;
      this.hydros.delete(u);
      // Shot down by a SAM: no fallout where it was going
      if (this.game.hasFallout(tile)) landed = true;
    }
    if (!landed || !this.bordersByLand(opponent)) return false;
    // Into a bigger army it only empties our home for their answer (self-play, 2026-12-29:
    // 286k sent into 374k, then 276k came back at 47k)
    const plan = trainerAttackPlan(this.game, this.player.name());
    if (
      plan?.strike === true &&
      this.player.troops() < opponent.troops() * plan.hydroEdge
    ) {
      return false;
    }
    const keep =
      this.game.config().maxTroops(this.player) * this.expandRatio * 0.5;
    const troops = Math.floor(this.player.troops() - keep);
    if (troops <= 0) return false;
    this.game.addExecution(
      new AttackExecution(troops, this.player, opponent.id()),
    );
    return true;
  }

  // Called every tick. Hard & Impossible boats are beachheads: the moment one lands
  // (its attack starts at the landing tile), attack its target by land from there, once.
  // If someone else holds that coast by now, the tile just stays for later attacks.
  followUpLandings(): void {
    if (!this.landsBeachheads()) return;
    const attacks = this.player.outgoingAttacks();
    this.followedLandings = this.followedLandings.filter((a) =>
      attacks.includes(a),
    );
    for (const attack of attacks) {
      const landing = attack.sourceTile();
      if (landing === null || this.followedLandings.includes(attack)) continue;
      this.followedLandings.push(attack);
      const target = attack.target();
      // TRAINER.PRO: a punch at the opponent stays a punch, no follow-up along the border
      if (
        target.isPlayer() &&
        target.type() !== PlayerType.Bot &&
        trainerAttackPlan(this.game, this.player.name()) !== null
      ) {
        continue;
      }
      if (!this.holdsLandNextTo(target, landing)) continue;
      this.sendLandAttack(
        target,
        undefined,
        target.isPlayer() ? target : undefined,
      );
    }
  }

  private holdsLandNextTo(
    owner: Player | TerraNullius,
    tile: TileRef,
  ): boolean {
    const n = this.game.neighbors4(tile, this.nbuf);
    for (let i = 0; i < n; i++) {
      const t = this.nbuf[i];
      if (
        this.game.isLand(t) &&
        !this.game.isImpassable(t) &&
        this.game.owner(t) === owner
      ) {
        return true;
      }
    }
    return false;
  }

  private chooseAttack() {
    // Neighbor visit order matters here: the set's insertion order feeds the
    // stable troop-count sort below, so ties keep border-discovery order.
    const borderingPlayerSet = new Set<Player>();
    let borderHasNonNukedTerraNullius = false;
    const smallID = this.player.smallID();
    const visit = (t: number) => {
      if (!this.game.isLand(t) || this.game.isImpassable(t)) return;
      if (this.game.ownerID(t) === smallID) return;
      const owner = this.game.playerBySmallID(this.game.ownerID(t));
      if (owner.isPlayer()) borderingPlayerSet.add(owner);
      if (!this.game.hasOwner(t) && !this.game.hasFallout(t)) {
        borderHasNonNukedTerraNullius = true;
      }
    };
    // forEach, not for..of: TileSet.values() is a generator.
    this.player.borderTiles().forEach((t) => {
      this.game.forEachNeighbor(t, visit);
    });
    this.landNeighbors = new Set(borderingPlayerSet);
    const playerNeighbors = this.player.nearby();
    for (const n of playerNeighbors) {
      if (n.isPlayer()) borderingPlayerSet.add(n);
    }
    const borderingPlayers = [...borderingPlayerSet].sort(
      (a, b) => a.troops() - b.troops(),
    );
    const borderingFriends = borderingPlayers.filter(
      (o) => this.player?.isFriendly(o) === true,
    );
    const borderingEnemies = borderingPlayers.filter(
      (o) => this.player?.isFriendly(o) === false,
    );

    // Attack TerraNullius but not nuked territory (direct border or across a river)
    const hasNonNukedTerraNullius =
      borderHasNonNukedTerraNullius ||
      playerNeighbors.some((n) => !n.isPlayer());

    const trainer =
      this.player.type() === PlayerType.Nation
        ? trainerAttackPlan(this.game, this.player.name())
        : null;
    if (trainer !== null) {
      this.trainerChooseAttack(
        borderingEnemies,
        hasNonNukedTerraNullius,
        trainer,
      );
      return;
    }
    if (hasNonNukedTerraNullius) {
      if (this.sendAttack(this.game.terraNullius())) return;
    }

    const holdBoats = this.holdsBoatsUnderAttack();
    if (borderingEnemies.length === 0) {
      if (!holdBoats && this.random.chance(5)) {
        this.attackWithRandomBoat();
      }
    } else {
      if (!holdBoats && this.random.chance(10)) {
        this.attackWithRandomBoat(borderingEnemies);
        return;
      }

      this.allianceBehavior.maybeSendAllianceRequests(borderingEnemies);
    }

    this.attackBestTarget(borderingFriends, borderingEnemies);
  }

  // TRAINER.PRO, like pros in 1v1 (Bembe): answer attacks, then take free land and bots
  // first (those near the opponent first, to cut it off from them). The opponent only gets
  // the troops above the fastest-growth level, in small boats at its coast instead of
  // along the whole border; when we are walled off, boats land next to bots behind it.
  private trainerChooseAttack(
    enemies: Player[],
    freeLand: boolean,
    plan: TrainerAttackPlan,
  ): void {
    this.recallBank(plan);
    if (this.retaliate()) return;
    this.annexWalledInBots();
    // In a 2v2 both can be our neighbours: trainerOpponentOf picks the one to fight
    const opponent =
      (isTrainerDuo(this.game)
        ? undefined
        : enemies.find((e) => e.type() !== PlayerType.Bot)) ??
      trainerOpponentOf(this.game, this.player);
    if (opponent !== null && this.trainerHydroFollowUp(opponent)) return;
    if (opponent !== null) this.trainerShaves(opponent, plan);
    if (opponent !== null && this.trainerSnipe(opponent, plan)) return;
    if (opponent !== null && this.trainerBreakOut(opponent, plan)) return;
    if (opponent !== null && this.trainerBrace(opponent, plan)) {
      // Troops stay home, but top players never stop eating bots: what is above ~45% of
      // the cap still goes into bots
      const share =
        this.player.troops() / this.game.config().maxTroops(this.player);
      if (share > plan.homeShare + 0.13) this.attackBots();
      return;
    }
    if (freeLand && this.sendAttack(this.game.terraNullius())) return;
    // Far stronger: hit it with (nearly) everything, even with bots left (the bots used
    // to come first and the crush never fired: in mztdxHKv we sat on 2.6x their army)
    if (
      opponent !== null &&
      this.game.ticks() - this.game.config().numSpawnPhaseTurns() > 900 &&
      this.bordersByLand(opponent) &&
      // Against an army of nothing it sent 6k every 3 s for 40 s and never grew back
      (plan.spent <= 0 ||
        this.player.troops() >=
          this.game.config().maxTroops(this.player) * 0.12) &&
      this.player.troops() - duoKeep(this.game, this.player, opponent) >=
        duoArmy(this.game, this.player, opponent) *
          this.crushRatio(opponent, plan) *
          this.frontCost(opponent, plan) &&
      !this.player.outgoingAttacks().some((a) => a.target() === opponent)
    ) {
      const keep = Math.max(
        this.game.config().maxTroops(this.player) * this.expandRatio,
        duoKeep(this.game, this.player, opponent),
      );
      const troops = Math.floor(this.player.troops() - keep);
      if (troops > 0) {
        this.game.addExecution(
          new AttackExecution(troops, this.player, opponent.id()),
        );
        return;
      }
    }
    if (opponent !== null && this.trainerBoxedIn(opponent, plan)) return;
    if (this.attackBots()) return;
    if (opponent === null) return;
    // Bots first, always (Bembe and DougyJr, 2026-10-14): self-play taught the bot to poke
    // the opponent while bots were left, which works against itself but just feeds a
    // human. While we still border a bot, only the crush above touches the opponent.
    if (this.neighboringBots().length > 0) return;
    this.trainerBoatBank(opponent, plan);
    if (this.trainerStack(opponent, plan)) return;
    if (this.trainerRaid(opponent, plan)) return;
    const max = this.game.config().maxTroops(this.player);
    if (plan.strike) {
      this.trainerStrike(opponent, plan, max);
      return;
    }
    const spare = this.player.troops() - max * plan.growth;
    if (spare < max * 0.02) return;
    // Small attacks into a player who defends at once only burn our troops (Bembe,
    // 2026-10-13): press only with more troops than them, or while they are busy
    // attacking someone else with a big part of their army
    const busy =
      opponent.outgoingAttacks().reduce((sum, a) => sum + a.troops(), 0) >=
      opponent.troops() * 0.3;
    // The troop cap decides 1v1s (Bembe, 2026-10-13): take bots and land first, and
    // press the player only once our cap is at least theirs
    const capped = max < this.game.config().maxTroops(opponent);
    if (
      (this.player.troops() < opponent.troops() * plan.press || capped) &&
      !busy &&
      // At the cap nothing grows any more: two careful bots sat there for the last
      // five minutes of a compact game, so what is above the growth level goes in
      this.player.troops() < max * TRAINER_FULL
    ) {
      return;
    }
    // Defense posts make a land attack along the whole border expensive: land a short
    // hop away instead, so the boat is there before they can answer
    const posts = opponent.units(UnitType.DefensePost).length > 0;
    if (
      this.trainerPunches(
        opponent,
        spare,
        posts ? Math.max(plan.punch, 0.15) : plan.punch,
        !freeLand,
        posts ? "short" : "any",
      )
    ) {
      return;
    }
    if (this.bordersByLand(opponent)) {
      this.game.addExecution(
        new AttackExecution(Math.floor(spare), this.player, opponent.id()),
      );
    }
  }

  // TRAINER.PRO (Franquito, 2026-12-31: "when he was blocked he could have won by just push me with
  // a lot of troops"): walled off from every tribe, the bot sat on 325k against 196k for two
  // minutes, because of seven defense posts, while the player ate the rest of the map. Waiting
  // only helps the one who still grows.
  private trainerBoxedIn(opponent: Player, plan: TrainerAttackPlan): boolean {
    const now = this.game.ticks();
    if (
      plan.boxed <= 0 ||
      now - this.game.config().numSpawnPhaseTurns() < 900 ||
      now - this.lastStrike < 200 ||
      !this.bordersByLand(opponent) ||
      this.player.outgoingAttacks().some((a) => a.target() === opponent)
    ) {
      return false;
    }
    const max = this.game.config().maxTroops(this.player);
    const home = this.player.troops();
    this.failed = this.failed.filter((t) => now - t < 900);
    const need = plan.boxed + plan.failCare * this.failed.length;
    if (home < max * 0.3 || home < opponent.troops() * need) return false;
    if (
      trainerReachesTribes(this.game, this.player) ||
      !trainerReachesTribes(this.game, opponent)
    )
      return false;
    this.lastStrike = now;
    this.game.addExecution(
      new AttackExecution(
        Math.floor(
          home - Math.max(max * 0.1, opponent.troops() * plan.strikeKeep),
        ),
        this.player,
        opponent.id(),
      ),
    );
    return true;
  }

  // One big attack instead of a small one every 3 s: against Bane and Bembe (2026-12-29) the bot
  // threw 15-40k at a time into armies of 150-250k, lost them all and had nothing left when
  // the strike came.
  private lastStrike = -Infinity;
  private trainerStrike(
    opponent: Player,
    plan: TrainerAttackPlan,
    max: number,
  ): void {
    const now = this.game.ticks();
    if (now - this.lastStrike < 200 || !this.bordersByLand(opponent)) return;
    // What landed from the boat bank fights along
    const landed =
      plan.boatBank > 0
        ? this.player
            .outgoingAttacks()
            .filter((a) => a.target() === opponent && a.sourceTile() !== null)
            .reduce((sum, a) => sum + a.troops(), 0)
        : 0;
    const home = this.player.troops();
    const other = duoKeep(this.game, this.player, opponent);
    const ours = home + landed - other;
    const theirs = duoArmy(this.game, this.player, opponent);
    const full = ours >= max * TRAINER_FULL && ours >= theirs * plan.fullEdge;
    const cost = this.frontCost(opponent, plan);
    if (ours < theirs * plan.press * cost && !(full && cost < 1.5)) return;
    // Mortality and Franquito (2026-12-31): three strikes into an even army left 60-70k at home,
    // and all of theirs came back at once
    const troops = Math.floor(
      home - Math.max(max * 0.1, theirs * plan.strikeKeep, other),
    );
    if (troops <= 0) return;
    this.lastStrike = now;
    this.game.addExecution(
      new AttackExecution(troops, this.player, opponent.id()),
    );
  }

  // TRAINER.PRO: what decided three of the bot's four losses on 2026-12-30. Where a small attack
  // along the border cuts land of theirs off, it goes in; where one of theirs could do that to us,
  // it goes in as well: the border moves a few tiles their way and the strip is no longer thin.
  private lastShave = -Infinity;
  private lastShaveLook = -Infinity;
  private thinSpot: TileRef | null = null;
  private trainerShaves(opponent: Player, plan: TrainerAttackPlan): void {
    const now = this.game.ticks();
    if (!plan.shave || now - this.lastShaveLook < 30) return;
    this.lastShaveLook = now;
    this.thinSpot = null;
    if (!this.player.sharesBorderWith(opponent)) return;
    const own = this.player.numTilesOwned();
    const risk = trainerShave(this.game, opponent, this.player, 8);
    const danger = risk?.tiles ?? 0;
    if (danger > 0) this.thinSpot = risk!.neck;
    if (
      now - this.lastShave < 80 ||
      this.player.outgoingAttacks().some((a) => a.target() === opponent)
    ) {
      return;
    }
    const chance = trainerShave(this.game, this.player, opponent, 5);
    if (chance === null) return;
    const gain = chance.tiles + chance.buildings * 4000;
    // Mortality (2027-01-01): at 0:49 a third of the army went out for 1.9k tiles that nobody was
    // after, and the land it could have bought went to the opponent
    const guarded =
      danger >= own * plan.shaveRisk ||
      !trainerReachesTribes(this.game, this.player)
        ? danger
        : 0;
    const worth = Math.max(gain, guarded);
    if (worth < Math.max(1500, own * 0.02)) return;
    const need =
      chance.eaten *
      this.tileLoss(opponent) *
      this.frontCost(opponent, plan) *
      1.5;
    // Tribes cost 20-30 (raw) a tile; the land it eats is ours too
    const home = this.player.troops();
    if (need > (worth + chance.eaten) * 40 || need > home * 0.35) return;
    this.lastShave = now;
    this.game.addExecution(
      new AttackExecution(Math.ceil(need), this.player, opponent.id()),
    );
  }

  /** Troops a small attack of ours loses per tile of this player's land. */
  private tileLoss(target: Player): number {
    let loss = 0;
    for (const terrain of [TerrainType.Plains, TerrainType.Highland]) {
      loss += this.game.config().attackLogic({
        terrain,
        attackTroops: Math.max(1, this.player.troops() * 0.1),
        attacker: {
          type: this.player.type(),
          numTiles: this.player.numTilesOwned(),
        },
        defender: {
          type: target.type(),
          numTiles: target.numTilesOwned(),
          troops: target.troops(),
          isTraitor: target.isTraitor(),
          isDisconnectedTeammate: false,
        },
        defenderHasDefensePost: false,
        falloutRatio: null,
        borderSize: 1,
      }).attackerTroopLoss;
    }
    return loss / 2;
  }

  // Gold sniping (Bembe, 2026-10-13): only the attack that takes a bot under 100 tiles gets
  // all its gold. When the opponent is eating a bot next to us and it is down to
  // snipeTiles, we jump in with one strong attack (big attacks take tiles faster) to grab
  // the last ones first.
  private trainerSnipe(opponent: Player, plan: TrainerAttackPlan): boolean {
    if (plan.snipeTiles <= 0) return false;
    const max = this.game.config().maxTroops(this.player);
    let sent = false;
    for (const attack of opponent.outgoingAttacks()) {
      const bot = attack.target();
      if (!bot.isPlayer() || bot.type() !== PlayerType.Bot) continue;
      if (bot.numTilesOwned() > plan.snipeTiles || bot.gold() <= 0n) continue;
      if (!this.player.sharesBorderWith(bot)) continue;
      if (this.player.outgoingAttacks().some((a) => a.target() === bot)) {
        continue;
      }
      // At least as strong as their attack, and well above what the bot still has
      const want = Math.max(attack.troops(), bot.troops() * 3, max * 0.05);
      const troops = Math.floor(
        Math.min(want, this.player.troops() - max * this.reserveRatio),
      );
      if (troops < bot.troops() * 1.5 + 1) continue;
      this.game.addExecution(
        new AttackExecution(troops, this.player, bot.id()),
      );
      sent = true;
    }
    return sent;
  }

  // Bracing (Bembe, 2026-10-13): a strong player who stops attacking for braceTicks is
  // saving up for one big strike at us (0.7-3M troops in his and Kris's wins). Then we
  // start nothing new and keep our army home, until it matches theirs.
  private oppLastActive = 0;
  private trainerBrace(opponent: Player, plan: TrainerAttackPlan): boolean {
    const now = this.game.ticks();
    if (
      opponent.outgoingAttacks().length > 0 ||
      opponent.units(UnitType.TransportShip).length > 0
    ) {
      this.oppLastActive = now;
      return false;
    }
    if (plan.braceTicks <= 0 || now - this.oppLastActive < plan.braceTicks) {
      return false;
    }
    if (!this.bordersByLand(opponent)) return false;
    return this.player.troops() < opponent.troops();
  }

  // Being walled in (Bembe, 2026-10-13): when the opponent holds most of our land border
  // and only a little still touches bots / free land, break through to the bots that are
  // left right away, with everything above the reserve. Fully walled in = annexed.
  private lastRingBreak = -Infinity;
  private borderMix: {
    tick: number;
    open: number;
    bots: Map<Player, number>;
    shore: boolean;
  } | null = null;
  private trainerBreakOut(opponent: Player, plan: TrainerAttackPlan): boolean {
    const now = this.game.ticks();
    if (this.borderMix === null || now - this.borderMix.tick >= 30) {
      this.borderMix = { tick: now, ...this.measureBorder(opponent) };
    }
    const { open, bots, shore } = this.borderMix;
    if (open >= plan.breakOut) return false;
    const max = this.game.config().maxTroops(this.player);
    // Inland and walled in (Jr_Bambi's win mztdxHKv, 2026-10-15): eating the bots that are
    // left only closes the ring, and once the opponent is our only neighbour the engine
    // hands it all our land and troops (we lost 1.3M troops that way, twice their army).
    // Without a coast of our own, break through the opponent while we can.
    // Nearly closed (Bembe's win 4ui2Nwwo, 2026-11-01: 98% of our border on him, then the
    // last bot fell and we were annexed with 1M troops): annexation costs everything, so we
    // break through then whatever their army, and a small attack already on them no longer
    // blocks it (a 3k poke did there).
    // One such strike per 30 s: thrown again at every decision it kept the army at 5% while
    // theirs grew 10x (ghost of 4ui2Nwwo)
    const closing = open < TRAINER_RING_LAST;
    const trapped = closing && now - this.lastRingBreak >= 300;
    if (
      !shore &&
      this.bordersByLand(opponent) &&
      (trapped ||
        this.player.troops() >= opponent.troops() * TRAINER_RING_BREAK)
    ) {
      const keep = trapped ? TRAINER_DEFEND_KEEP : this.expandRatio;
      const troops = Math.floor(this.player.troops() - max * keep);
      const sending = this.player
        .outgoingAttacks()
        .filter((a) => a.target() === opponent)
        .reduce((sum, a) => sum + a.troops(), 0);
      if (troops > 0 && sending < troops * 0.5) {
        if (trapped) this.lastRingBreak = now;
        this.game.addExecution(
          new AttackExecution(troops, this.player, opponent.id()),
        );
        return true;
      }
    }
    // Eating the last bots around us only closes the ring
    if (bots.size === 0 || (closing && !shore)) return false;
    const targets = [...bots.entries()]
      .filter(([b]) => b.isAlive())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([b]) => b);
    let sent = false;
    for (const bot of targets) {
      if (this.player.outgoingAttacks().some((a) => a.target() === bot)) {
        continue;
      }
      const troops = Math.floor(
        (this.player.troops() - max * this.reserveRatio) / targets.length,
      );
      if (troops < bot.troops() + 1) continue;
      this.game.addExecution(
        new AttackExecution(troops, this.player, bot.id()),
      );
      sent = true;
    }
    return sent;
  }

  /**
   * Our land border: the share of border tiles that touch a bot or free land rather
   * than the opponent (1 when the opponent isn't a neighbour), and per bot how many.
   */
  private measureBorder(opponent: Player): {
    open: number;
    bots: Map<Player, number>;
    shore: boolean;
  } {
    const map = this.game.map();
    const nbuf = this.nbuf;
    const bots = new Map<Player, number>();
    const duo = isTrainerDuo(this.game);
    let open = 0;
    let shut = 0;
    let shore = false;
    for (const t of this.player.borderTiles()) {
      if (map.isOceanShore(t)) shore = true;
      const n = map.neighbors4(t, nbuf);
      let toOpen = false;
      let toOpponent = false;
      for (let i = 0; i < n; i++) {
        const nb = nbuf[i];
        if (!map.isLand(nb) || map.isImpassable(nb)) continue;
        if (!map.hasOwner(nb)) {
          toOpen = true;
          continue;
        }
        const owner = this.game.owner(nb);
        if (owner === this.player || !owner.isPlayer()) continue;
        if (owner === opponent || (duo && this.isEnemyPlayer(owner)))
          toOpponent = true;
        else if (owner.type() === PlayerType.Bot) {
          toOpen = true;
          bots.set(owner, (bots.get(owner) ?? 0) + 1);
        }
      }
      if (toOpen) open++;
      else if (toOpponent) shut++;
    }
    return {
      open: open + shut === 0 ? 1 : open / (open + shut),
      bots,
      shore,
    };
  }

  // Boat stacking (Bembe, 2026-10-13): troops on boats don't count against our troop cap,
  // so near the cap we send up to 3 boats of `stack.ratio` of our troops on a long trip at
  // the opponent and let the army at home grow back each time. Then we attack them with
  // nearly everything and turn the boats around: they bring their troops home (minus the
  // 25% a retreat costs), so we are not left empty. Not snapshotted, like the raids.
  private stack: { boats: number[]; since: number } | null = null;
  private lastStack = -Infinity;
  private trainerStack(opponent: Player, plan: TrainerAttackPlan): boolean {
    if (plan.stackEvery === null) return false;
    const now = this.game.ticks();
    const max = this.game.config().maxTroops(this.player);
    if (this.stack !== null && this.stack.boats.length === 0) {
      // The first boat never got on the water (no route): give up this time
      if (now - this.stack.since > 30) {
        this.stack = null;
        this.pendingStack = null;
        this.lastStack = now;
        return false;
      }
      return true;
    }
    if (this.stack !== null) {
      const boats = this.player
        .units(UnitType.TransportShip)
        .filter(
          (u) =>
            this.stack!.boats.includes(u.id()) &&
            !u.transportShipState().isRetreating,
        );
      const landing = boats.some((u) => {
        const to = u.targetTile();
        return to !== undefined && this.game.manhattanDist(u.tile(), to) < 25;
      });
      const full = this.stack.boats.length >= 3;
      if (
        boats.length === 0 ||
        landing ||
        (full && this.player.troops() >= max * 0.8) ||
        now - this.stack.since > 900 ||
        this.findIncomingAttackPlayer() !== null
      ) {
        // Release: everything at them, the boats home
        const keep = max * this.expandRatio;
        const troops = Math.floor(this.player.troops() - keep);
        if (troops > 0 && this.bordersByLand(opponent)) {
          this.game.addExecution(
            new AttackExecution(troops, this.player, opponent.id()),
          );
        }
        for (const u of boats) {
          this.game.addExecution(new BoatRetreatExecution(this.player, u.id()));
        }
        this.stack = null;
        this.lastStack = now;
        return true;
      }
      if (!full && this.player.troops() >= max * 0.8) {
        this.sendStackBoat(opponent, plan.stackRatio);
      }
      return true;
    }
    if (
      now - this.lastStack < plan.stackEvery ||
      this.player.troops() < max * 0.8 ||
      !this.bordersByLand(opponent) ||
      this.findIncomingAttackPlayer() !== null ||
      this.game.config().boatMaxNumber() -
        this.player.unitCount(UnitType.TransportShip) <
        3
    ) {
      return false;
    }
    this.stack = { boats: [], since: now };
    if (!this.sendStackBoat(opponent, plan.stackRatio)) {
      this.stack = null;
      this.lastStack = now;
      return false;
    }
    return true;
  }

  private sendStackBoat(opponent: Player, ratio: number): boolean {
    if (this.stack === null) return false;
    const landing = this.trainerPunchTile(opponent, false, "long");
    if (landing === null) return false;
    const before = new Set(
      this.player.units(UnitType.TransportShip).map((u) => u.id()),
    );
    const exec = new TransportShipExecution(
      this.player,
      landing,
      Math.floor(this.player.troops() * ratio),
    );
    this.game.addExecution(exec);
    this.pendingStack = before;
    return true;
  }

  // The boat id is known a tick after the execution starts: picked up then
  private pendingStack: Set<number> | null = null;
  /** Called every tick: notes the id of a stacked boat once it is on the water. */
  noteStackBoats(): void {
    if (this.pendingStack === null || this.stack === null) return;
    for (const u of this.player.units(UnitType.TransportShip)) {
      if (
        !this.pendingStack.has(u.id()) &&
        !this.stack.boats.includes(u.id())
      ) {
        this.stack.boats.push(u.id());
        this.pendingStack = null;
        return;
      }
    }
  }

  // A fast raid: 90% of our troops in along the border (big attacks move faster), pulled
  // back raidTicks later by endTrainerRaid. Not snapshotted, like the far boats.
  private lastRaid = -Infinity;
  private raid: { target: Player; until: number } | null = null;
  private trainerRaid(opponent: Player, plan: TrainerAttackPlan): boolean {
    if (plan.raidEvery === null || this.raid !== null) return false;
    const now = this.game.ticks();
    if (now - this.lastRaid < plan.raidEvery) return false;
    if (
      !this.bordersByLand(opponent) ||
      this.findIncomingAttackPlayer() !== null
    )
      return false;
    const max = this.game.config().maxTroops(this.player);
    if (this.player.troops() < max * plan.growth) return false;
    // A human answers a raid with an attack of his own, which cancels ours troop for troop,
    // then strikes our empty land (oJigeZzD: 2.0M raid into 1.4M + 0.6M out at bots, his
    // 1.5M counter left 133k of it, his 1.3M strike took 34k tiles). Raid only well above
    // his whole army, troops out at bots included, and keep half of it home.
    const army =
      opponent.troops() +
      opponent.outgoingAttacks().reduce((sum, a) => sum + a.troops(), 0);
    if (this.player.troops() < army * TRAINER_RAID_EDGE) return false;
    const troops = Math.floor(
      Math.min(this.player.troops() * 0.9, this.player.troops() - army * 0.5),
    );
    this.lastRaid = now;
    this.raid = { target: opponent, until: now + plan.raidTicks };
    this.game.addExecution(
      new AttackExecution(troops, this.player, opponent.id()),
    );
    return true;
  }

  /** Called every tick: pulls a raid back once its time is up. */
  // TRAINER.PRO (Bane, 2026-12-30: "it needs to learn translating a winning position into a win"): in
  // aFLVU8HNmx the bot had 609k land to 484k and 455k troops to 285k, waited for twice the army and lost.
  // With a quarter more land than them the strike comes at leadCrush.
  private crushRatio(opponent: Player, plan: TrainerAttackPlan): number {
    return plan.leadCrush > 0 &&
      this.player.numTilesOwned() >= opponent.numTilesOwned() * 1.25
      ? Math.min(plan.crush, plan.leadCrush)
      : plan.crush;
  }

  // TRAINER.PRO (Bane, 2026-12-30: "it has to understand that defense posts are op"): their land next to
  // ours that lies under a defense post or fallout costs 3-5 times the troops. How many times
  // more of an army an all-in needs there: 1 when none of the front does.
  // An all-in called back shows what that front costs: the next one waits for a bigger army
  // (five of them went into the same ten posts in aAsEzuffMp).
  private failed: number[] = [];
  private frontCost(opponent: Player, plan: TrainerAttackPlan): number {
    const now = this.game.ticks();
    this.failed = this.failed.filter((t) => now - t < 900);
    const again = 1 + plan.failCare * this.failed.length;
    if (plan.postCare <= 0) return again;
    const range = this.game.config().defensePostRange();
    let front = 0;
    let hard = 0;
    opponent.borderTiles().forEach((t) => {
      if (
        !this.game.neighbors(t).some((n) => this.game.owner(n) === this.player)
      ) {
        return;
      }
      front++;
      if (
        this.game.hasFallout(t) ||
        this.game.hasUnitNearby(t, range, UnitType.DefensePost, opponent.id())
      ) {
        hard++;
      }
    });
    return front === 0 ? again : again + (plan.postCare * hard) / front;
  }

  // TRAINER.PRO (Bane, 2026-12-30: "when fullsending it has to pull out at some point"): in ao1cb26bxa
  // 139k went in and took 5k tiles, 250 troops a tile, down to the last man. Good strikes
  // pay 8-30. Two bad seconds in a row and what is left comes home (a retreat costs 25%). The
  // first second does not count: the attack is still cancelling theirs out.
  private strikes = new Map<
    string,
    {
      troops: number;
      land: number;
      bad: number;
      first: boolean;
      sent: number; // the most it had
    }
  >();
  trainerPullOut(): void {
    if (this.game.ticks() % 5 !== 0) return;
    const plan = trainerAttackPlan(this.game, this.player.name());
    const pay = plan?.pullOut ?? 0;
    if (plan === null || pay <= 0) return;
    // Against people (aAsEzuffMp) an attack lost 50k a second and came home with a fifth: with
    // pullFast it is looked at twice a second, and two dear looks in a row are enough
    const fast = plan.pullFast > 0;
    if (!fast && this.game.ticks() % 10 !== 0) return;
    const min = this.game.config().maxTroops(this.player) * 0.03;
    const running = new Set<string>();
    for (const attack of this.player.outgoingAttacks()) {
      const target = attack.target();
      if (
        !target.isPlayer() ||
        target.type() === PlayerType.Bot ||
        attack.retreating() ||
        attack.troops() < min
      ) {
        continue;
      }
      const id = attack.id();
      const troops = attack.troops();
      const land = target.numTilesOwned();
      running.add(id);
      const last = this.strikes.get(id);
      if (last === undefined) {
        this.strikes.set(id, {
          troops,
          land,
          bad: 0,
          first: true,
          sent: troops,
        });
        continue;
      }
      const lost = last.troops - troops;
      const taken = Math.max(1, last.land - land);
      // So much at once is their own attack that ours met and cancelled out, not the land
      const met = fast && lost > last.troops * 0.4;
      const bad = !last.first && !met && lost > 0 && lost > taken * pay;
      const dear = fast && lost > taken * pay * plan.pullFast;
      const count = bad ? last.bad + (dear ? 2 : 1) : 0;
      const sent = Math.max(last.sent, troops);
      this.strikes.set(id, { troops, land, bad: count, first: false, sent });
      const left = target.troops();
      // A small attack that cuts land off (trainerShaves) runs its course
      if (plan.shave && sent < left * 0.4) continue;
      // Kris (2026-12-30): "not retreating attacks so it ends up low". In a33FtXJP4w 309k took
      // 167k tiles and were gone, Kris still had 195k, we 22k at home: 132k tiles went back
      if (
        plan.spent > 0 &&
        !last.first &&
        troops < left * plan.spent &&
        this.player.troops() < left * 0.6
      ) {
        this.failed.push(this.game.ticks());
        this.game.addExecution(new RetreatExecution(this.player, id));
        continue;
      }
      // Hardly anyone left over there: finish it
      if (count >= (fast ? 4 : 2) && target.troops() > troops * 0.4) {
        this.failed.push(this.game.ticks());
        this.game.addExecution(new RetreatExecution(this.player, id));
      }
    }
    for (const id of this.strikes.keys()) {
      if (!running.has(id)) this.strikes.delete(id);
    }
  }

  endTrainerRaid(): void {
    if (this.raid === null || this.game.ticks() < this.raid.until) return;
    for (const attack of this.player.outgoingAttacks()) {
      if (
        attack.target() === this.raid.target &&
        attack.sourceTile() === null &&
        !attack.retreating()
      ) {
        this.game.addExecution(new RetreatExecution(this.player, attack.id()));
      }
    }
    this.raid = null;
  }

  // TRAINER.PRO (Bane, 2026-12-30), "boat banks": cut off from the tribes and past the fastest growth, a
  // country hardly grows any more. What is above it goes on boats at the opponent's far coast: at
  // sea it does not slow the growth, and it all lands behind them as one more front.
  private bankBoats = new Map<number, number>(); // boat -> tick first seen
  private banksOnBoats(opponent: Player | null, bank: number): boolean {
    // Only to finish a game we lead: in an even one those troops were missed at home (self-play)
    return (
      bank > 0 &&
      opponent !== null &&
      this.player.numTilesOwned() >= opponent.numTilesOwned() * 1.15 &&
      this.neighboringBots().length === 0
    );
  }
  private trainerBoatBank(opponent: Player, plan: TrainerAttackPlan): void {
    if (
      !this.banksOnBoats(opponent, plan.boatBank) ||
      this.game.config().isUnitDisabled(UnitType.TransportShip) ||
      this.findIncomingAttackPlayer() !== null ||
      this.player.unitCount(UnitType.TransportShip) >=
        this.game.config().boatMaxNumber()
    ) {
      return;
    }
    const max = this.game.config().maxTroops(this.player);
    const home = this.player.troops();
    if (home < max * (plan.boatBank + 0.05)) return;
    // Never fewer at home than what they could send
    const spare = home - Math.max(max * plan.boatBank, opponent.troops());
    if (spare < max * 0.05) return;
    const landing = this.trainerPunchTile(opponent, false, "long");
    if (landing === null) return;
    this.game.addExecution(
      new TransportShipExecution(this.player, landing, Math.floor(spare)),
    );
  }

  // Attacked with more than half of what is at home: boats that only just left turn back
  private recallBank(plan: TrainerAttackPlan): void {
    if (plan.boatBank <= 0) return;
    const now = this.game.ticks();
    const big = this.game.config().maxTroops(this.player) * 0.04;
    const boats = this.player
      .units(UnitType.TransportShip)
      .filter((u) => u.troops() >= big);
    const seen = new Map<number, number>();
    for (const u of boats) {
      seen.set(u.id(), this.bankBoats.get(u.id()) ?? now);
    }
    this.bankBoats = seen;
    const incoming = this.player
      .incomingAttacks()
      .filter((a) => a.attacker().type() !== PlayerType.Bot)
      .reduce((sum, a) => sum + a.troops(), 0);
    if (incoming < this.player.troops() * 0.5) return;
    for (const u of boats) {
      if (u.transportShipState().isRetreating) continue;
      if (now - seen.get(u.id())! > 80) continue;
      this.game.addExecution(new BoatRetreatExecution(this.player, u.id()));
    }
  }

  // Boats of `punch` of our troops at the opponent's coast, while `spare` lasts (max 3 now)
  private trainerPunches(
    opponent: Player,
    spare: number,
    punch: number,
    walledOff: boolean,
    prefer: "short" | "long" | "any" = "any",
  ): boolean {
    if (this.game.config().isUnitDisabled(UnitType.TransportShip)) return false;
    const per = Math.max(1, Math.floor(this.player.troops() * punch));
    let free =
      this.game.config().boatMaxNumber() -
      this.player.unitCount(UnitType.TransportShip);
    let budget = spare;
    let sent = 0;
    while (sent < 3 && free > 0 && budget >= per) {
      const landing = this.trainerPunchTile(opponent, walledOff, prefer);
      if (landing === null) break;
      this.game.addExecution(
        new TransportShipExecution(this.player, landing, per),
      );
      budget -= per;
      free--;
      sent++;
    }
    return sent > 0;
  }

  // A coast tile of the opponent we can boat to safely. Walled off: one next to a bot or
  // free land if any, so the landing breaks through to them. "short": the shortest trip of
  // those sampled (lands before they can react, Bembe 2026-10-13); "long": the longest
  // (stacked boats stay out of the troop cap for longer).
  private trainerPunchTile(
    opponent: Player,
    walledOff: boolean,
    prefer: "short" | "long" | "any" = "any",
  ): TileRef | null {
    const shore: TileRef[] = [];
    opponent.borderTiles().forEach((t) => {
      if (this.game.isShore(t)) shore.push(t);
    });
    if (shore.length === 0) return null;
    let best: TileRef | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < 16; i++) {
      const tile = this.random.randElement(shore);
      const launch = canBuildTransportShip(this.game, this.player, tile);
      if (launch === false || this.sail(launch, tile).blocker !== null) {
        continue;
      }
      const near = !walledOff || this.nearBotOrFreeLand(tile);
      if (prefer === "any" && near) return tile;
      const dist = this.game.manhattanDist(launch, tile);
      const score =
        (near ? 1e6 : 0) +
        (prefer === "short" ? -dist : prefer === "long" ? dist : 0);
      if (score > bestScore) {
        bestScore = score;
        best = tile;
      }
    }
    return best;
  }

  private nearBotOrFreeLand(tile: TileRef): boolean {
    const x = this.game.x(tile);
    const y = this.game.y(tile);
    for (let dx = -8; dx <= 8; dx += 4) {
      for (let dy = -8; dy <= 8; dy += 4) {
        if (!this.game.isValidCoord(x + dx, y + dy)) continue;
        const t = this.game.ref(x + dx, y + dy);
        if (!this.game.isLand(t) || this.game.isImpassable(t)) continue;
        const owner = this.game.owner(t);
        if (!owner.isPlayer() || owner.type() === PlayerType.Bot) return true;
      }
    }
    return false;
  }

  // No bot and no free land next to us by land
  private isCutOff(): boolean {
    return (
      this.neighboringBots().length === 0 &&
      !this.hasLandBorderWithTerraNullius()
    );
  }

  private attackWithRandomBoat(borderingEnemies: Player[] = []) {
    if (this.player === null) throw new Error("not initialized");

    if (this.game.config().isUnitDisabled(UnitType.TransportShip)) {
      return;
    }

    // Check if we've already sent out the maximum number of transport ships
    if (boatsInUse(this.player) >= this.game.config().boatMaxNumber()) {
      return;
    }

    // Check if we have any shore tiles to launch from
    const shore = this.shoreTiles(this.player);
    if (shore.length === 0) {
      return;
    }

    const src = this.random.randElement(shore);

    // First look for high-interest targets (unowned or bot-owned). Mainly relevant for earlygame
    let found = this.findRandomBoatTarget(src, borderingEnemies, true);
    if (found === null) {
      // None found? Then look for players
      found = this.findRandomBoatTarget(src, borderingEnemies, false);
      if (found === null) {
        return;
      }
    }
    const { tile: dst, launch } = found;
    if (this.sail(launch, dst).blocker !== null) return;

    const owner = this.game.owner(dst);
    if (this.landsBeachheads()) {
      this.sendBeachhead(owner, dst);
      return;
    }
    const cap = owner.isPlayer()
      ? this.troopSendCap()
      : this.expansionTroopCap();
    const troops = Math.min(this.homeTroops() / 5, cap);
    if (troops < 1) return;

    // Hard & Impossible: don't attack if we'd send less than 20% of target's troops
    if (owner.isPlayer() && this.isAttackTooWeak(troops, owner)) {
      return;
    }

    const sent = this.boatTroops(dst, troops);
    this.send(troopTransportExecution(this.game, this.player, dst, sent), sent);
  }

  private findRandomBoatTarget(
    tile: TileRef,
    borderingEnemies: Player[],
    highInterestOnly: boolean = false,
  ): { tile: TileRef; launch: TileRef } | null {
    if (this.player === null) throw new Error("not initialized");
    const x = this.game.x(tile);
    const y = this.game.y(tile);
    const unreachablePlayers = new Set<PlayerID>();
    for (let i = 0; i < 500; i++) {
      const randX = this.random.nextInt(x - 150, x + 150);
      const randY = this.random.nextInt(y - 150, y + 150);
      if (!this.game.isValidCoord(randX, randY)) {
        continue;
      }
      const randTile = this.game.ref(randX, randY);
      if (!this.game.isLand(randTile)) {
        continue;
      }
      if (this.game.isImpassable(randTile)) {
        continue;
      }
      if (this.game.hasFallout(randTile) && this.avoidsFallout()) continue;
      const owner = this.game.owner(randTile);
      if (owner === this.player) {
        continue;
      }
      // Skip players we already know are unreachable (Performance optimization)
      if (owner.isPlayer() && unreachablePlayers.has(owner.id())) {
        continue;
      }
      // Don't send boats to players with which we share a border, that usually looks stupid
      if (owner.isPlayer() && borderingEnemies.includes(owner)) {
        continue;
      }
      // Don't spam boats into players which are stronger than us (FFA only)
      if (
        this.isFFA() &&
        owner.isPlayer() &&
        owner.troops() > this.player.troops()
      ) {
        continue;
      }

      let matchesCriteria: boolean;
      if (highInterestOnly) {
        // High-interest targeting: prioritize unowned tiles or tiles owned by bots
        matchesCriteria = !owner.isPlayer() || owner.type() === PlayerType.Bot;
      } else {
        // Normal targeting: return unowned tiles or tiles owned by non-friendly players
        matchesCriteria = !owner.isPlayer() || !owner.isFriendly(this.player);
      }
      if (!matchesCriteria) {
        continue;
      }

      // Validate that we can actually build a transport ship to this target
      const launch = canSendTroopTransport(this.game, this.player, randTile);
      if (launch === false) {
        if (owner.isPlayer()) {
          unreachablePlayers.add(owner.id());
        }
        continue;
      }

      return { tile: randTile, launch };
    }
    return null;
  }

  // attackBestTarget is called with borderingFriends and borderingEnemies sorted by troops (ascending)
  private attackBestTarget(
    borderingFriends: Player[],
    borderingEnemies: Player[],
  ) {
    const { difficulty } = this.game.config().gameConfig();

    // Hard & Impossible: answer attacks right away, even below the reserve and trigger ratios
    if (
      (difficulty === Difficulty.Hard ||
        difficulty === Difficulty.Impossible) &&
      this.retaliate()
    ) {
      return;
    }

    // A walled-in bot costs next to nothing to annex, so don't save up for it
    this.annexWalledInBots();

    // Attack bots before the ratio checks when they hold structures, which we need back,
    // and with high starting gold, as those checks count the troops of cities built in a rush
    if (
      this.hasNeighboringBotWithStructures() ||
      (this.expandsPastCityTroops() && this.hasTriggerRatioTroops(true))
    ) {
      if (this.attackBots()) return;
    }

    // Save up troops until we reach the reserve ratio; a neighbor with next to no troops is free land anyway
    if (!this.hasReserveRatioTroops()) {
      this.crushWeakNeighbor(borderingEnemies);
      return;
    }

    // Medium: answer attacks without saving up to the trigger ratio first
    if (difficulty === Difficulty.Medium && this.retaliate()) return;

    // Maybe save up troops until we reach the trigger ratio
    if (!this.hasTriggerRatioTroops() && !this.random.chance(10)) {
      this.crushWeakNeighbor(borderingEnemies);
      return;
    }

    // Get attack strategies in priority order based on difficulty
    const strategies = this.getAttackStrategies(
      borderingFriends,
      borderingEnemies,
    );

    for (const strategy of strategies) {
      if (strategy()) return;
    }
  }

  private getAttackStrategies(
    borderingFriends: Player[],
    borderingEnemies: Player[],
  ): Array<() => boolean> {
    const { difficulty } = this.game.config().gameConfig();

    // Target groups, tried in order and each sorted by troops (ascending). Hard & Impossible
    // without a land front weigh every enemy within boat range across the water alongside
    // the bordering ones; Impossible with a land front turns to them once it finds nothing there.
    let groups: Player[][] | null = null;
    const targetGroups = (): Player[][] => {
      if (groups !== null) return groups;
      const byTroops = (a: Player, b: Player) => a.troops() - b.troops();
      const landFront = borderingEnemies.some((enemy) =>
        this.bordersByLand(enemy),
      );
      if (difficulty === Difficulty.Impossible && landFront) {
        groups = [
          borderingEnemies,
          this.overseasTargets(borderingEnemies).sort(byTroops),
        ];
      } else if (
        (difficulty === Difficulty.Hard ||
          difficulty === Difficulty.Impossible) &&
        !landFront
      ) {
        groups = [
          [...borderingEnemies, ...this.overseasTargets(borderingEnemies)].sort(
            byTroops,
          ),
        ];
      } else {
        groups = [borderingEnemies];
      }
      return groups;
    };

    // What `find` picks among the targets we can reach right now, from the first group
    // where it picks anything (Easy doesn't check). Only its picks get a boat route planned.
    const pick = (
      find: (enemies: Player[]) => Player | null,
    ): Player | null => {
      // Test Limit: hundreds of targets across the water; give up after a few
      let tries = this.game.config().testLimit()
        ? TEST_LIMIT.nationReachTries
        : Infinity;
      for (const group of targetGroups()) {
        let pool = group;
        for (;;) {
          const target = find(pool);
          if (target === null) break;
          if (difficulty === Difficulty.Easy || this.canReach(target)) {
            return target;
          }
          if (--tries <= 0) return null;
          pool = pool.filter((enemy) => enemy !== target);
        }
      }
      return null;
    };

    // Define all strategies as functions that return true if they attacked
    const retaliate = (): boolean => this.retaliate();

    const bots = (): boolean => this.attackBots();

    const assist = (): boolean => this.assistAllies();

    const traitor = (): boolean => {
      const traitor = pick((enemies) => this.findTraitor(enemies));
      if (traitor) {
        return this.sendAttack(traitor);
      }
      return false;
    };

    const afk = (): boolean => {
      // Groups are sorted by troops (ascending), so the first match is the weakest afk enemy
      const afk = pick(
        (enemies) =>
          enemies.find(
            (enemy) =>
              enemy.isDisconnected() &&
              (!this.isFFA() || enemy.troops() < this.player.troops() * 3),
          ) ?? null,
      );
      if (afk) {
        return this.sendAttack(afk);
      }
      return false;
    };

    const betray = (): boolean =>
      this.maybeBetrayAndAttack(borderingFriends, borderingEnemies);

    const nuked = (): boolean => {
      if (this.isBorderingNukedTerritory()) {
        return this.sendAttack(this.game.terraNullius());
      }
      return false;
    };

    const victim = (): boolean => {
      const victim = pick((enemies) => this.findVictim(enemies));
      if (victim) {
        return this.sendAttack(victim);
      }
      return false;
    };

    const juicy = (): boolean => {
      const target = pick((enemies) => this.findJuicyTarget(enemies));
      return target !== null ? this.sendAttack(target) : false;
    };

    const rich = (): boolean => {
      const target = this.findRichTarget(borderingEnemies);
      return target !== null ? this.sendAttack(target) : false;
    };

    const hated = (): boolean => {
      for (const relation of this.player.allRelationsSorted()) {
        if (relation.relation !== Relation.Hostile) continue;
        const other = relation.player;
        if (this.player.isFriendly(other)) continue;
        if (this.isFFA() && other.troops() > this.player.troops() * 3) continue;
        if (difficulty !== Difficulty.Easy && !this.canReach(other)) continue;
        return this.sendAttack(other);
      }
      return false;
    };

    const veryWeak = (): boolean => {
      const veryWeak = pick((enemies) => this.findVeryWeakEnemy(enemies));
      if (veryWeak) {
        return this.sendAttack(veryWeak);
      }
      return false;
    };

    const weakest = (): boolean => {
      // Groups are sorted by troops (ascending), so the first match is the weakest.
      // In FFA, don't attack if they have more troops than us
      const weakest = pick(
        (enemies) =>
          enemies.find(
            (enemy) => !this.isFFA() || enemy.troops() < this.player.troops(),
          ) ?? null,
      );
      return weakest !== null ? this.sendAttack(weakest) : false;
    };

    const island = (): boolean => {
      if (pick((enemies) => enemies[0] ?? null) === null) {
        const enemy = this.findNearestIslandEnemy();
        if (enemy) {
          return this.sendAttack(enemy);
        }
      }
      return false;
    };

    const donate = (): boolean => this.donateTroops();

    const buffSite = (): boolean => {
      const target = this.findBuffSiteTarget(borderingEnemies);
      return target !== null ? this.sendAttack(target) : false;
    };

    const crown = (): boolean => {
      const leader = this.findCrownTarget(borderingEnemies);
      return (
        leader !== null &&
        this.shouldAttack(leader) &&
        this.sendCrownAttack(leader)
      );
    };

    // Return strategies in order based on difficulty
    // Easy nations get the dumbest order, impossible nations get the smartest order
    // Medium and up retaliate in attackBestTarget, ahead of the ratio checks
    switch (difficulty) {
      case Difficulty.Easy:
        // So dumb, they cant even find islanders
        // prettier-ignore
        return [nuked, bots, retaliate, assist, buffSite, betray, hated, weakest];
      case Difficulty.Medium:
        // prettier-ignore
        return [bots, buffSite, nuked, assist, betray, hated, afk, traitor, crown, weakest, island, donate];
      case Difficulty.Hard:
        // Strong veryWeak and juicy strats after the distracting hated strat, to make the nations weaker than impossible
        // prettier-ignore
        return [buffSite, bots, assist, betray, nuked, traitor, afk, hated, veryWeak, rich, juicy, victim, crown, weakest, island, donate];
      case Difficulty.Impossible:
        // prettier-ignore
        return [buffSite, bots, veryWeak, betray, assist, victim, crown, traitor, rich, juicy, afk, nuked, hated, weakest, island, donate];
      default:
        assertNever(difficulty);
    }
  }

  /**
   * TeamStats.Pro Buffs (Zilka 12-21/22 "make nations more intelligent"): the
   * weakest enemy that keeps us from an active buff site we do not hold:
   * a bordering one with land in the site's zone (contested), or whoever owns
   * the site's tile itself, also across the water (sendAttack takes a boat).
   * Only enemies weaker than us; a site of THE STATE is worth more risk.
   */
  private findBuffSiteTarget(borderingEnemies: Player[]): Player | null {
    const sites = this.player.zilkaSites();
    if (sites === null) return null;
    const me = this.player.smallID();
    const enemies = new Set(borderingEnemies);
    const ours = this.player.troops();
    let best: Player | null = null;
    const consider = (owner: Player, worth: number) => {
      if (owner === this.player || this.player.isFriendly(owner)) return;
      if (owner.troops() * worth >= ours) return;
      if (best === null || owner.troops() < best.troops()) best = owner;
    };
    for (const site of sites) {
      if (!site.active || site.holder === me) continue;
      const worth = site.kind === "state" ? NATION_STATE_RISK : 1;
      const owner = this.game.owner(site.tile);
      if (owner.isPlayer()) consider(owner, worth);
      const r = site.radius;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const x = site.x + dx;
          const y = site.y + dy;
          if (!this.game.isValidCoord(x, y)) continue;
          const o = this.game.owner(this.game.ref(x, y));
          if (o.isPlayer() && enemies.has(o)) consider(o, worth);
        }
      }
    }
    return best;
  }

  private hasNeighboringBotWithStructures(): boolean {
    return this.player
      .nearby()
      .some(
        (n) =>
          n.isPlayer() &&
          n.type() === PlayerType.Bot &&
          !this.player.isFriendly(n) &&
          n.units().some((u) => Structures.has(u.type())),
      );
  }

  private hasReserveRatioTroops(): boolean {
    const maxTroops = this.game.config().troopCap(this.player);
    const ratio = this.homeTroops() / maxTroops;
    return ratio >= this.reserveRatio;
  }

  private retaliate(): boolean {
    const attacker = this.findIncomingAttackPlayer();
    if (attacker === null) return false;
    const { difficulty } = this.game.config().gameConfig();
    if (
      (difficulty === Difficulty.Hard ||
        difficulty === Difficulty.Impossible) &&
      (this.isFFA() || isTrainerDuo(this.game)) &&
      this.player.sharesBorderWith(attacker)
    ) {
      return this.sendRetaliation(attacker);
    }
    return this.sendAttack(attacker, true);
  }

  // Hard & Impossible keep their troops home while under attack, Medium only sometimes
  private holdsBoatsUnderAttack(): boolean {
    if (this.findIncomingAttackPlayer() === null) return false;
    const { difficulty } = this.game.config().gameConfig();
    switch (difficulty) {
      case Difficulty.Easy:
        return false;
      case Difficulty.Medium:
        return this.random.chance(2);
      case Difficulty.Hard:
      case Difficulty.Impossible:
        return true;
      default:
        assertNever(difficulty);
    }
  }

  // Cancels the attacker's incoming troops. If we can also match its home army
  // while keeping back what troopSendCap wants for every other neighbor, pushes
  // into its land with at least that much (the attacker isn't a threat then,
  // its army is busy with us). Otherwise only cancels, as far as the reserve allows.
  // Never dips below the expand ratio: troop growth nearly stops near zero.
  private sendRetaliation(attacker: Player, answer?: number): boolean {
    let incoming = 0;
    for (const attack of this.player.incomingAttacks()) {
      if (attack.attacker() === attacker) incoming += attack.troops();
    }
    let pressing = 0;
    for (const attack of this.player.outgoingAttacks()) {
      if (attack.target() === attacker) pressing += attack.troops();
    }
    if (
      this.player.type() === PlayerType.Nation &&
      trainerAttackPlan(this.game, this.player.name())?.defend === true
    ) {
      return this.trainerDefend(attacker, incoming, pressing, answer);
    }
    const troops = this.homeTroops();
    const maxTroops = this.game.config().troopCap(this.player);
    const spare = Math.min(
      troops - maxTroops * this.expandRatio,
      this.neighborTroopCap(attacker),
    );
    const aboveReserve = troops - maxTroops * this.reserveRatio;
    const counter = incoming + Math.max(0, attacker.troops() - pressing);
    const send =
      spare >= counter
        ? Math.max(counter, Math.min(aboveReserve, spare))
        : Math.min(incoming, Math.max(spare, aboveReserve));
    return this.sendLandAttack(attacker, () => send, attacker);
  }

  // TRAINER.PRO (Bloodrite, aRPvwwkv1e, 2027-01-01): 728k came at 595k at home, and the bot, which
  // decides every 4 s, answered when 390k tiles were gone. Called every tick: looks every `alarm`
  // ticks for an attack our army can't hold and answers it once. One it can hold breaks on it:
  // answered at once, those left the bot with less land. Not in 2v2: there the partner sends
  // troops for it (trainerHelpPartner). Not snapshotted, like the strikes.
  trainerAlarm(): void {
    if (isTrainerDuo(this.game)) return;
    const plan = trainerAttackPlan(this.game, this.player.name());
    if (plan === null || !plan.defend || plan.alarm === null) return;
    if (this.game.ticks() % plan.alarm !== 0) return;
    const incoming = this.player
      .incomingAttacks()
      .filter((a) => a.attacker().type() !== PlayerType.Bot && !a.retreating());
    const seen = new Set(incoming.map((a) => a.id()));
    for (const id of this.alarmed) if (!seen.has(id)) this.alarmed.delete(id);
    for (const attack of incoming) {
      if (this.alarmed.has(attack.id())) continue;
      if (attack.troops() < this.player.troops() * plan.alarmAt) continue;
      this.alarmed.add(attack.id());
      if (this.player.sharesBorderWith(attack.attacker())) {
        this.sendRetaliation(attack.attacker(), plan.alarmPart);
      }
      return;
    }
  }
  private alarmed = new Set<string>();

  // TRAINER.PRO (27 replays of games humans won, 2026-11-01): humans throw nearly their
  // whole army at the bot, often with less than the bot has at home, and leave their own
  // land empty. Our reserve ratio (63% of the cap on Australia, more than the bot ever
  // has) let the bot answer with a few % and it fell within a minute. Now like a player:
  // with a big attack coming our attacks on bots come home, our army cancels theirs, and
  // when we have more than that plus their home army, everything goes into their land.
  private trainerDefend(
    attacker: Player,
    incoming: number,
    pressing: number,
    answer?: number,
  ): boolean {
    const need = incoming - pressing;
    if (need <= 0) return false;
    const troops = this.player.troops();
    if (incoming >= troops * TRAINER_RECALL_SHARE) {
      for (const attack of this.player.outgoingAttacks()) {
        const target = attack.target();
        if (
          target.isPlayer() &&
          target.type() === PlayerType.Bot &&
          !attack.retreating()
        ) {
          attack.orderRetreat();
          // Brings the troops home: without it they stood there for the rest of the game
          this.game.addExecution(
            new RetreatExecution(this.player, attack.id()),
          );
        }
      }
    }
    const max = this.game.config().maxTroops(this.player);
    const spare = troops - max * TRAINER_DEFEND_KEEP;
    if (spare < 1) return false;
    // Kris's bait (aH22p3QdNc, 2026-12-30): 36k in, our whole 206k went back into his 191k at
    // home, took little and left us with 30k. Far more than they keep, or only stop it.
    const plan = trainerAttackPlan(this.game, this.player.name());
    // Mortality, Bloodrite and Miho Nishizumi (2027-01-01): all of theirs in, called back after 3 s.
    // Our whole army met it one for one and was gone, and the land fell all the same; kept at home
    // it held as much land and was three times as big after it
    const part =
      answer ?? (incoming >= troops * 0.5 ? (plan?.defendPart ?? 1) : 1);
    const send =
      spare >= need + attacker.troops() * (plan?.defendEdge ?? 1)
        ? spare
        : Math.min(spare, need * 1.1) * part;
    if (send < 1) return true;
    this.game.addExecution(
      new AttackExecution(Math.floor(send), this.player, attacker.id()),
    );
    return true;
  }

  /** Troops a strike on target could send now: above the reserve, and within troopSendCap without target. */
  strikeTroops(target: Player): number {
    const maxTroops = this.game.config().troopCap(this.player);
    return Math.min(
      this.homeTroops() - maxTroops * this.reserveRatio,
      this.troopSendCap(target),
    );
  }

  /** Attacks a player our nuke just hit, while its troops are down. Skips the trigger ratio. */
  strike(target: Player): boolean {
    if (
      this.player.isFriendly(target) ||
      !this.player.sharesBorderWith(target)
    ) {
      return false;
    }
    return this.sendLandAttack(target, undefined, target);
  }

  // A bordering runaway leader, if we are one of its rivals: smaller
  // neighbors keep to their own game. Hard & Impossible always consider it,
  // and sendCrownAttack decides whether our stack, plus the troops already
  // attacking it, is worth it. Medium only joins attacks already under way.
  // Nobody joins once two others press it.
  private findCrownTarget(borderingEnemies: Player[]): Player | null {
    const leader = findRunawayLeader(this.game);
    if (
      leader === null ||
      !borderingEnemies.includes(leader) ||
      !this.player.sharesBorderWith(leader) ||
      !isRivalOf(this.game, this.player, leader) ||
      this.isPiledOn(leader)
    ) {
      return null;
    }
    const { difficulty } = this.game.config().gameConfig();
    if (
      difficulty === Difficulty.Hard ||
      difficulty === Difficulty.Impossible
    ) {
      return leader;
    }
    return this.incomingTroops(leader) >= leader.troops() * 0.1 ? leader : null;
  }

  // Hard & Impossible only once our stack and the attacks already on the
  // leader make half its home army, even while we are under attack ourselves
  private sendCrownAttack(leader: Player): boolean {
    const { difficulty } = this.game.config().gameConfig();
    if (
      difficulty !== Difficulty.Hard &&
      difficulty !== Difficulty.Impossible
    ) {
      return this.sendLandAttack(leader, undefined, leader);
    }
    return this.sendLandAttack(
      leader,
      (reserveTroops) => {
        const stack = Math.min(
          this.homeTroops() - reserveTroops,
          this.troopSendCap(leader),
        );
        const pressure = stack + this.incomingTroops(leader);
        return pressure >= leader.troops() * CROWN_ATTACK_SHARE ? stack : 0;
      },
      leader,
    );
  }

  private incomingTroops(target: Player): number {
    return target.incomingAttacks().reduce((sum, a) => sum + a.troops(), 0);
  }

  // Whether enough others already press target, counter-attacks included
  private isPiledOn(target: Player): boolean {
    const attackers = new Set<Player>();
    for (const attack of target.incomingAttacks()) {
      const attacker = attack.attacker();
      if (attacker === this.player || attacker.type() === PlayerType.Bot) {
        continue;
      }
      attackers.add(attacker);
    }
    return attackers.size >= MAX_PILE_ON_ATTACKERS;
  }

  // Sort neighboring bots by density (troops / tiles) and attempt to attack many of them (Parallel attacks)
  // sendAttack will do nothing if we don't have enough reserve troops left
  // Bots that own structures are prioritized as targets (they might have stolen our structures and they will delete them!)
  // Hard & Impossible order them to wall in other bots instead (see planBotAttacks)
  /** TeamStats.Pro strong nations: attack the nearest enemy across water. */
  attackNearestIslandEnemy(): boolean {
    const enemy = this.findNearestIslandEnemy();
    return enemy !== null && this.sendAttack(enemy);
  }

  /** TeamStats.Pro strong nations: clear bots on the border (true if any troops went out). */
  attackBotsPublic(): boolean {
    return this.attackBots();
  }

  private attackBots(): boolean {
    this.botAttackTroopsSent = 0;
    const holds = trainerAttackPlan(this.game, this.player.name());
    if (holds !== null && this.trainerHolds(holds)) return false;
    let bots = this.neighboringBots();
    // In a 2v2 the partner's tribes are the partner's: twice the troops at one tribe were wasted
    const partner = duoPartner(this.game, this.player);
    if (partner !== null && bots.length > 0) {
      const attacks = (p: Player, bot: Player) =>
        p.outgoingAttacks().some((a) => a.target() === bot);
      bots = bots.filter(
        (b) => attacks(this.player, b) || !attacks(partner, b),
      );
      if (bots.length === 0) return false;
    }
    // TRAINER.PRO: a tribe that took a city used to be left alone until we had rebuilt one
    // cheaper; tribes now tear a taken city down within ~10 s (Bembe lost his opponent's
    // city that way, 2026-11-01), so it is taken back at once (ranked first below).
    if (bots.length === 0) {
      if (this.hasLandFront()) return false;
      return this.overseasBots().some(
        (bot) => this.canReach(bot) && this.sendAttack(bot),
      );
    }

    let ordered: Player[];
    if (this.annexesBots()) {
      const learned = trainerAttackPlan(this.game, this.player.name());
      const land = learned?.tribeLand ?? 0;
      ordered = planBotAttacks(
        this.game,
        this.player,
        bots,
        learned?.lookahead ?? 0,
        land > 0 ? (bot) => this.botLandLoss(bot) * land : undefined,
        learned?.tribeWall,
        speedrunPlan(this.game, this.player.name()) ?? undefined,
        this.extraLand(learned),
      );
    } else {
      const density = (p: Player) => p.troops() / p.numTilesOwned();
      ordered = bots.slice().sort((a, b) => density(a) - density(b));
    }
    const ownsStructures = (p: Player) =>
      p.units().some((u) => Structures.has(u.type()));
    // TRAINER.PRO: bots we already wrap around (half their border or more) come first, so
    // our land stays round and the border with the opponent short; the pull toward bots it
    // borders is learned. Within a group the order above stays (most land per troop first):
    // ranking by the exact wrap share put a big cheap bot we only touch, like one reached
    // by boat, last for good (Bembe, 2026-10-13).
    const opponent = trainerOpponentOf(this.game, this.player);
    const plan = trainerAttackPlan(this.game, this.player.name());
    // Inland (no coast of our own): bots on the coast or the map edge come first, a way out the
    // opponent can't wall shut (Bembe's win 4ui2Nwwo, 2026-11-01: a centre spawn got ringed and
    // annexed at 3:07 with 1M troops)
    const map = this.game.map();
    const inland =
      plan !== null && this.borderMix !== null && !this.borderMix.shore;
    const outward = (p: Player) => {
      let out = false;
      p.borderTiles().forEach((t) => {
        if (!out && (map.isOceanShore(t) || map.isOnEdgeOfMap(t))) out = true;
      });
      return out;
    };
    // Being ringed (Bembe, 2026-11-01: "the bot grew instead of cutting me off"): once the
    // opponent holds 40% of an inland bot's border, the bots it borders come first, so its
    // ring stays open and it is the one cut off from bots
    const ringing = inland && this.borderMix!.open < 0.6;
    const ranks = new Map<Player, number>();
    // Most land for the troops and nothing else (landFirst), unless we are being ringed: 12%
    // more land at 3:00 (self-play 2026-12-29)
    const landFirst = plan !== null && plan.landFirst && !ringing;
    for (const p of ordered) {
      if (landFirst) break;
      ranks.set(
        p,
        (plan !== null && p.units(UnitType.City).length > 0 ? 8 : 0) +
          (inland && outward(p) ? 4 : 0) +
          Number(ownsStructures(p)) * 2 +
          (plan === null
            ? Number(opponent !== null && opponent.sharesBorderWith(p))
            : Number(this.wrapShare(p) >= 0.5) +
              (opponent !== null && opponent.sharesBorderWith(p)
                ? ringing
                  ? Math.max(plan.cutoff, 3)
                  : plan.cutoff
                : 0)),
      );
    }
    const rank = (p: Player) => ranks.get(p) ?? 0;
    const mend = this.tribesAtNeck(plan);
    const sortedBots = ordered.sort(
      (a, b) => Number(mend.has(b)) - Number(mend.has(a)) || rank(b) - rank(a),
    );
    const reducedBots = sortedBots.slice(0, this.getBotAttackMaxParallelism());

    for (const bot of reducedBots) {
      this.sendAttack(bot);
    }

    // Only short-circuit the rest of the targeting pipeline if we actually
    // allocated some troops to bot attacks. Hard & Impossible only top up
    // running attacks, so those count as well.
    return (
      this.botAttackTroopsSent > 0 ||
      (this.annexesBots() &&
        this.player
          .outgoingAttacks()
          .some((attack) => reducedBots.some((bot) => bot === attack.target())))
    );
  }

  // TRAINER.PRO (Bembe, 2026-12-30: "it did not get to the water fast enough to sail around me"): he
  // stood at the sea after 1:08, the bot after 1:50.
  private coastWay: { tick: number; tribes: Set<Player> } | null = null;
  private coastLand(weight: number): ((bot: Player) => number) | undefined {
    if (weight <= 0 || speedrunPlan(this.game, this.player.name()) !== null) {
      return undefined;
    }
    const now = this.game.ticks();
    // Once at the sea, a look every 10 s is enough
    const every = this.coastWay?.tribes.size === 0 ? 100 : 20;
    if (this.coastWay === null || now - this.coastWay.tick >= every) {
      this.coastWay = {
        tick: now,
        tribes: tribesToCoast(this.game, this.player),
      };
    }
    const { tribes } = this.coastWay;
    if (tribes.size === 0) return undefined;
    return (bot) => (tribes.has(bot) ? bot.numTilesOwned() * weight : 0);
  }

  // TRAINER.PRO: what each tribe is worth for cutting the opponent off. The map of the tribes is
  // drawn again every 3 s.
  private race: { tick: number; race: TribeRace } | null = null;
  private denyLand(weight: number): ((bot: Player) => number) | undefined {
    const opponent =
      weight > 0 ? trainerOpponentOf(this.game, this.player) : null;
    if (opponent === null) return undefined;
    const now = this.game.ticks();
    // Growing comes first: from the start on, it cost a tenth of the land at 2:00 (self-play)
    if (now - this.game.config().numSpawnPhaseTurns() < TRAINER_DENY_FROM) {
      return undefined;
    }
    if (this.race === null || now - this.race.tick >= 30) {
      this.race = {
        tick: now,
        race: new TribeRace(this.game, this.player, opponent),
      };
    }
    const { race } = this.race;
    // At most `weight` times its own land, or it goes for dear tribes and falls behind itself
    return (bot) => bot.numTilesOwned() * race.contested(bot) * weight;
  }

  // TRAINER.PRO (Bembe, 2026-12-30: "beware of narrow strips, one atom bomb and a small attack and
  // it is all annexed"). A tribe we hardly touch and they do would hang on such a strip: worth
  // less. One next to the spot where a bomb would cut the most of our land off makes it wide:
  // worth more.
  private neck: { tick: number; tile: TileRef | null } | null = null;
  private extraLand(
    plan: TrainerAttackPlan | null,
  ): ((bot: Player) => number) | undefined {
    const coast = this.coastLand(plan?.coast ?? 0);
    const race = this.denyLand(plan?.deny ?? 0);
    const deny =
      coast !== undefined && race !== undefined
        ? (bot: Player) => coast(bot) + race(bot)
        : (coast ?? race);
    const wide = plan?.wide ?? 0;
    const opponent =
      wide > 0 ? trainerOpponentOf(this.game, this.player) : null;
    if (opponent === null) return deny;
    const now = this.game.ticks();
    if (this.neck === null || now - this.neck.tick >= 50) {
      const radius = this.game.config().nukeMagnitudes(UnitType.AtomBomb).inner;
      const cut = this.player.sharesBorderWith(opponent)
        ? findTrainerCut(this.game, opponent, this.player, radius, () => true)
        : null;
      this.neck = { tick: now, tile: this.thinSpot ?? cut?.tile ?? null };
    }
    const { tile } = this.neck;
    return (bot) => {
      let land = deny?.(bot) ?? 0;
      const own = bot.numTilesOwned();
      if (opponent.sharesBorderWith(bot) && this.wrapShare(bot) < 0.12) {
        land -= own * 0.5 * Math.min(1, wide);
      }
      const box = bot.largestClusterBoundingBox;
      if (tile !== null && box) {
        const x = this.game.x(tile);
        const y = this.game.y(tile);
        const dx = Math.max(box.min.x - x, x - box.max.x, 0);
        const dy = Math.max(box.min.y - y, y - box.max.y, 0);
        if (dx + dy < 30) land += own * wide;
      }
      return land;
    };
  }

  // TRAINER.PRO (Bembe, 2027-01-01: "cut off and annexed by a tribe"): the tribes along a thin
  // strip that a good part of our land hangs on. Not snapshotted, like `neck`.
  private mend: { tick: number; tribes: Set<Player> } | null = null;
  private tribesAtNeck(plan: TrainerAttackPlan | null): Set<Player> {
    if (plan === null || plan.mend <= 0) return new Set();
    const now = this.game.ticks();
    if (this.mend === null || now - this.mend.tick >= 30) {
      const neck = trainerNeck(this.game, this.player, TRAINER_NECK);
      const hangs =
        neck !== null &&
        neck.tiles >= this.player.numTilesOwned() * plan.mend &&
        neck.tiles >= 1000;
      this.mend = { tick: now, tribes: new Set(hangs ? neck.tribes : []) };
    }
    return this.mend.tribes;
  }

  /** Share of the bot's border tiles that touch our land (0..1). */
  private wrapShare(bot: Player): number {
    const border = bot.borderTiles();
    let total = 0;
    let ours = 0;
    for (const t of border) {
      total++;
      if (
        this.game.neighbors(t).some((n) => this.game.owner(n) === this.player)
      ) {
        ours++;
      }
    }
    return total === 0 ? 0 : ours / total;
  }

  private neighboringBots(): Player[] {
    return this.player
      .nearby()
      .filter(
        (n): n is Player =>
          n.isPlayer() &&
          this.player.isFriendly(n) === false &&
          n.type() === PlayerType.Bot,
      );
  }

  // The 3 nearest bots within boat range (not on Easy), skipping those our boats already sail to
  private overseasBots(): Player[] {
    if (
      this.game.config().gameConfig().difficulty === Difficulty.Easy ||
      this.game.config().isUnitDisabled(UnitType.TransportShip) ||
      boatsInUse(this.player) >= this.game.config().boatMaxNumber()
    ) {
      return [];
    }
    const boarded = this.boatTargets();
    const range = this.maxBoatRoute();
    const ours = this.player.largestClusterBoundingBox;
    const candidates: { bot: Player; gap: number }[] = [];
    for (const p of this.game.players()) {
      if (
        p.type() !== PlayerType.Bot ||
        this.player.isFriendly(p) ||
        boarded.has(p)
      ) {
        continue;
      }
      const gap = boxGap(ours, p.largestClusterBoundingBox);
      if (gap <= range) candidates.push({ bot: p, gap });
    }
    candidates.sort((a, b) => a.gap - b.gap);
    return candidates.slice(0, 3).map((c) => c.bot);
  }

  // Whoever owns the tiles our boats sail to
  private boatTargets(): Set<Player | TerraNullius> {
    const targets = new Set<Player | TerraNullius>();
    for (const boat of this.player.units(UnitType.TransportShip)) {
      const dst = boat.targetTile();
      if (dst !== undefined) targets.add(this.game.owner(dst));
    }
    return targets;
  }

  private hasLandFront(): boolean {
    for (const neighbor of this.landNeighbors ?? []) {
      if (!this.player.isFriendly(neighbor)) return true;
    }
    return false;
  }

  // Hard & Impossible take bots in an order that walls others in, annexing them for free
  private annexesBots(): boolean {
    const { difficulty } = this.game.config().gameConfig();
    return (
      difficulty === Difficulty.Hard || difficulty === Difficulty.Impossible
    );
  }

  // The engine only checks a bot for annexation when its land changes,
  // so a 1% attack makes it hand over a bot only we border
  private annexWalledInBots(): void {
    if (!this.annexesBots()) return;
    const bots = this.neighboringBots();
    if (bots.length === 0) return;
    // Most of it is lost before the bot is handed over, so a speedrun sends far less
    const part =
      trainerAttackPlan(this.game, this.player.name())?.annexPart ?? 100;
    const troops = Math.floor(this.homeTroops() / part);
    if (troops < 1) return;
    for (const bot of walledInBots(this.game, this.player, bots)) {
      this.send(new AttackExecution(troops, this.player, bot.id()), troops);
    }
  }

  private getBotAttackMaxParallelism(): number {
    // TRAINER.PRO (feedback from strong players): early on, take one bot, then one more
    // every botRamp ticks, for the gold, instead of spreading over many at once. One bot
    // for 3 minutes was too slow (Kris, 2026-10-13: "plays too safe"; he takes 2-5 bots at
    // once from minute 2)
    const trainerPlan = trainerAttackPlan(this.game, this.player.name());
    if (trainerPlan !== null) {
      const played =
        this.game.ticks() - this.game.config().numSpawnPhaseTurns();
      const ramp = 1 + Math.floor(Math.max(0, played) / trainerPlan.botRamp);
      // Troops piling up above homeShare open more bots at once: a bot that sat at
      // 50-60% of its cap ended minute 3 with half the land.
      const share =
        this.player.troops() / this.game.config().maxTroops(this.player);
      const surplus = Math.max(
        0,
        Math.floor((share - trainerPlan.homeShare) / 0.06),
      );
      if (ramp < 6) return Math.min(6, ramp + surplus);
    }
    const { difficulty } = this.game.config().gameConfig();
    switch (difficulty) {
      case Difficulty.Easy:
        return 1;
      case Difficulty.Medium:
        return this.random.chance(2) ? 1 : 2;
      case Difficulty.Hard:
        return 3;
      // On impossible difficulty, attack as much bots as possible in parallel
      case Difficulty.Impossible: {
        return 100;
      }
      default:
        assertNever(difficulty);
    }
  }

  private assistAllies(): boolean {
    if (this.game.config().disableAlliances()) return false;

    for (const ally of this.player.allies()) {
      if (ally.targets().length === 0) continue;
      if (this.player.relation(ally) < Relation.Friendly) {
        this.emojiBehavior.sendEmoji(ally, EMOJI_ASSIST_RELATION_TOO_LOW);
        continue;
      }
      for (const target of ally.targets()) {
        if (target === this.player) {
          this.emojiBehavior.sendEmoji(ally, EMOJI_ASSIST_TARGET_ME);
          continue;
        }
        if (this.player.isFriendly(target)) {
          this.emojiBehavior.sendEmoji(ally, EMOJI_ASSIST_TARGET_ALLY);
          continue;
        }
        if (!this.sendAttack(target)) continue;
        this.player.updateRelation(ally, -20);
        this.emojiBehavior.sendEmoji(ally, EMOJI_ASSIST_ACCEPT);
        return true;
      }
    }
    return false;
  }

  // Find a traitor who isn't significantly stronger than us
  private findTraitor(enemies: Player[]): Player | null {
    if (this.game.config().disableAlliances()) return null;

    // enemies is already sorted by troops (ascending), so first match is weakest traitor
    return (
      enemies.find(
        (enemy) =>
          enemy.isTraitor() &&
          (!this.isFFA() || enemy.troops() < this.player.troops() * 1.2),
      ) ?? null
    );
  }

  private maybeBetrayAndAttack(
    borderingFriends: Player[],
    borderingEnemies: Player[],
  ): boolean {
    if (this.game.config().disableAlliances()) return false;

    if (borderingFriends.length > 0) {
      // Computed once here, not per friend below - it doesn't depend on which one.
      const juiciestAlly =
        this.allianceBehavior.findJuiciestAlly(borderingFriends);
      for (const friend of borderingFriends) {
        if (
          this.allianceBehavior.maybeBetray(
            friend,
            juiciestAlly,
            borderingFriends,
            borderingEnemies,
          )
        ) {
          return this.sendAttack(friend, true);
        }
      }
    }
    return false;
  }

  private isBorderingNukedTerritory(): boolean {
    if (this.game.config().isUnitDisabled(UnitType.MissileSilo)) {
      return false;
    }

    // Boolean result, so neighbor order doesn't matter; a reused scratch
    // buffer keeps this allocation-free and allows early exit.
    const nbuf = NEIGHBOR_SCRATCH;
    for (const tile of this.player.borderTiles()) {
      const n = this.game.neighbors4(tile, nbuf);
      for (let i = 0; i < n; i++) {
        const neighbor = nbuf[i];
        if (
          this.game.isLand(neighbor) &&
          !this.game.hasOwner(neighbor) &&
          this.game.hasFallout(neighbor)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  // Find someone who isn't significantly stronger than us and is under big attack from others (50%+ of their troops incoming),
  // in FFA only while fewer than two others press it
  private findVictim(enemies: Player[]): Player | null {
    // enemies is already sorted by troops (ascending), so first match is weakest victim
    return (
      enemies.find((enemy) => {
        if (this.isFFA() && enemy.troops() > this.player.troops() * 1.2) {
          return false;
        }

        const totalIncomingTroops = enemy
          .incomingAttacks()
          .reduce((sum, attack) => sum + attack.troops(), 0);

        return (
          totalIncomingTroops > enemy.troops() * 0.5 &&
          !(this.isFFA() && this.isPiledOn(enemy))
        );
      }) ?? null
    );
  }

  // Find very weak (less than 15% of their maxTroops) enemies
  // which also don't have significantly more troops than us (to target MIRVed players)
  private findVeryWeakEnemy(enemies: Player[]): Player | null {
    const veryWeakEnemies = enemies.filter((enemy) => {
      const enemyMaxTroops = this.game.config().maxTroops(enemy);
      return (
        enemy.troops() < enemyMaxTroops * 0.15 &&
        (!this.isFFA() || enemy.troops() < this.player.troops() * 1.2)
      );
    });

    // enemies is already sorted by troops (ascending), so first match is weakest very weak enemy
    return veryWeakEnemies.length > 0 ? veryWeakEnemies[0] : null;
  }

  // Juiciest enemy (Hard & Impossible only) we could plausibly beat (troops <= 75% of ours)
  private findJuicyTarget(enemies: Player[]): Player | null {
    const candidates = enemies.filter(
      (enemy) => enemy.troops() <= this.player.troops() * 0.75,
    );
    return findJuiciestTarget(this.game, candidates);
  }

  // The richest much smaller enemy in reach holding more gold than us and a few hydrogen bombs' worth (Hard & Impossible)
  private findRichTarget(borderingEnemies: Player[]): Player | null {
    const { difficulty } = this.game.config().gameConfig();
    const hydros = RICH_TARGET_HYDROS[difficulty];
    if (hydros === undefined) return null;
    const hydroCost = this.game
      .unitInfo(UnitType.HydrogenBomb)
      .cost(this.game, this.player);
    const ourGold = this.player.gold();
    const minGold = hydroCost * BigInt(hydros);
    const minTargetGold = ourGold > minGold ? ourGold : minGold;
    const maxTroops = this.player.troops() * RICH_TARGET_SHARE;
    const maxTiles = this.player.numTilesOwned() * RICH_TARGET_SHARE;
    const range = this.maxBoatRoute();
    const ours = this.player.largestClusterBoundingBox;
    let boarded: Set<Player | TerraNullius> | null = null;
    const candidates = this.game.players().filter((p) => {
      if (
        p === this.player ||
        p.type() === PlayerType.Bot ||
        this.player.isFriendly(p) ||
        p.gold() < minTargetGold ||
        p.troops() > maxTroops ||
        p.numTilesOwned() > maxTiles ||
        (this.isFFA() && this.isPiledOn(p))
      ) {
        return false;
      }
      if (this.bordersByLand(p)) return true;
      if (
        !borderingEnemies.includes(p) &&
        boxGap(ours, p.largestClusterBoundingBox) > range
      ) {
        return false;
      }
      // One boat at a time: it lands as a beachhead or attack of its own
      boarded ??= this.boatTargets();
      return !boarded.has(p);
    });
    candidates.sort((a, b) =>
      a.gold() < b.gold() ? 1 : a.gold() > b.gold() ? -1 : 0,
    );
    return candidates.find((p) => this.canReach(p)) ?? null;
  }

  private findNearestIslandEnemy(): Player | null {
    if (this.game.config().isUnitDisabled(UnitType.TransportShip)) {
      return null;
    }

    // Check if we've already sent out the maximum number of transport ships
    if (boatsInUse(this.player) >= this.game.config().boatMaxNumber()) {
      return null;
    }

    // Check if we have any shore tiles to launch from
    const hasShore = Array.from(this.player.borderTiles()).some((t) =>
      this.game.isShore(t),
    );
    if (!hasShore) return null;

    const filteredPlayers = this.game.players().filter((p) => {
      if (p === this.player) return false;
      if (this.player.isFriendly(p)) return false;
      // In FFA, don't spam boats into players with more troops
      return !this.isFFA() || p.troops() < this.player.troops();
    });

    if (filteredPlayers.length === 0) return null;

    const playerCenter = this.getPlayerCenter(this.player);

    const sortedPlayers = filteredPlayers
      .map((filteredPlayer) => {
        const filteredPlayerCenter = this.getPlayerCenter(filteredPlayer);

        const playerCenterTile = this.game.ref(playerCenter.x, playerCenter.y);
        const filteredPlayerCenterTile = this.game.ref(
          filteredPlayerCenter.x,
          filteredPlayerCenter.y,
        );

        const distance = this.game.manhattanDist(
          playerCenterTile,
          filteredPlayerCenterTile,
        );
        return { player: filteredPlayer, distance };
      })
      .sort((a, b) => a.distance - b.distance); // Sort by distance (ascending)

    // Try the nearest players in order of distance until we find reachable candidates.
    // Beachhead boats sail any distance, even past a warship: nothing nearer is left to attack.
    const reachablePlayers: Player[] = [];
    for (const entry of sortedPlayers.slice(0, MAX_ISLAND_TARGETS)) {
      const reachable = this.landsBeachheads()
        ? this.bordersByLand(entry.player) ||
          this.boatRoute(entry.player) !== null
        : this.canReach(entry.player);
      if (reachable) {
        reachablePlayers.push(entry.player);
        // We only need up to 2 reachable candidates
        if (reachablePlayers.length >= 2) break;
      }
    }

    if (reachablePlayers.length === 0) return null;

    // 33% chance to pick the second-nearest player if available
    if (reachablePlayers.length >= 2 && this.random.chance(3)) {
      return reachablePlayers[1];
    }

    return reachablePlayers[0];
  }

  // In team games, nations should be willing to attack/boat into stronger
  // enemies - they can rely on teammates to donate. In FFA, going after
  // someone significantly stronger is usually a losing proposition.
  private isEnemyPlayer(p: Player): boolean {
    return p.type() !== PlayerType.Bot && !this.player.isFriendly(p);
  }

  /** 2v2 (Bembe, 2027-01-01): troops for the partner while it is being overrun. Called every tick. */
  trainerHelpPartner(): void {
    if (this.game.ticks() % 10 !== 0) return;
    const partner = duoPartner(this.game, this.player);
    if (partner === null) return;
    const troops = duoHelp(this.game, this.player);
    if (troops <= 0) return;
    this.game.addExecution(
      new DonateTroopsExecution(this.player, partner.id(), troops),
    );
  }

  private isFFA(): boolean {
    return this.game.config().gameConfig().gameMode === GameMode.FFA;
  }

  private getPlayerCenter(player: Player) {
    if (player.largestClusterBoundingBox) {
      return boundingBoxCenter(player.largestClusterBoundingBox);
    }
    return calculateBoundingBoxCenter(this.game, player.borderTiles());
  }

  forceSendAttack(target: Player | TerraNullius) {
    this.game.addExecution(
      new AttackExecution(
        this.player.troops() / 2,
        this.player,
        target.isPlayer() ? target.id() : this.game.terraNullius().id(),
      ),
    );
  }

  override shouldAttack(other: Player | TerraNullius): boolean {
    if (
      // Always attack Terra Nullius, non-humans and traitors
      other.isPlayer() === false ||
      other.type() !== PlayerType.Human ||
      other.isTraitor() ||
      // Always attack in an HvN game
      this.game.config().gameConfig().playerTeams === HumansVsNations
    ) {
      return true;
    }

    // Prevent attacking of humans on lower difficulties
    const { difficulty } = this.game.config().gameConfig();
    if (difficulty === Difficulty.Easy && this.random.nextInt(0, 4) !== 0) {
      return false;
    }
    if (difficulty === Difficulty.Medium && this.random.chance(4)) {
      return false;
    }
    return true;
  }

  // Bot attacks don't count as threats
  protected override ignoresAttacksFrom(attacker: Player): boolean {
    return attacker.type() === PlayerType.Bot;
  }

  protected override bordersFallout(): boolean {
    return this.isBorderingNukedTerritory();
  }

  /**
   * For Hard & Impossible nations in FFA: returns true if `troops` is less
   * than 20% of the target's troop count, meaning the attack is too weak to
   * be worthwhile.  Team games are exempt.
   */
  private isAttackTooWeak(troops: number, target: Player): boolean {
    if (this.game.config().gameConfig().gameMode === GameMode.Team)
      return false;
    // Nations under attack may retaliate freely
    if (this.player.incomingAttacks().length > 0) return false;
    const { difficulty } = this.game.config().gameConfig();
    return (
      (difficulty === Difficulty.Hard ||
        difficulty === Difficulty.Impossible) &&
      troops < target.troops() * 0.2
    );
  }

  /**
   * For Hard & Impossible nations in FFA: computes the max troops this nation
   * can send in an attack without letting its troop count drop below a
   * fraction of its strongest non-allied neighbor's troop count (Hard: 75%,
   * Impossible: 90%). Allied players and bot neighbors are not considered
   * threats. Team games are entirely exempt. Returns Infinity when
   * no cap applies.
   *
   * Nations under attack may retaliate with at least the total incoming
   * attack troops, even if that exceeds the neighbor-based cap. `ignore` is
   * left out of the neighbor threat (the player being retaliated against).
   */
  private troopSendCap(ignore?: Player): number {
    let cap = this.neighborTroopCap(ignore);

    // Nations under attack may retaliate with at least the incoming troops
    const incoming = this.player.incomingAttacks();
    if (incoming.length > 0) {
      const totalIncoming = incoming.reduce((sum, a) => sum + a.troops(), 0);
      cap = Math.max(cap, totalIncoming);
    }

    return cap;
  }

  // troopSendCap() without the allowance for nations under attack
  private neighborTroopCap(ignore?: Player): number {
    if (this.game.config().gameConfig().gameMode === GameMode.Team)
      return Infinity;

    const { difficulty } = this.game.config().gameConfig();
    let retainFraction: number;
    switch (difficulty) {
      case Difficulty.Hard:
        retainFraction = 0.75;
        break;
      case Difficulty.Impossible:
        retainFraction = 0.9;
        break;
      default:
        return Infinity;
    }

    let maxNeighborTroops = 0;
    for (const n of this.player.nearby()) {
      if (
        n.isPlayer() &&
        n !== ignore &&
        !this.player.isFriendly(n) &&
        n.type() !== PlayerType.Bot &&
        n.troops() > maxNeighborTroops
      ) {
        maxNeighborTroops = n.troops();
      }
    }

    if (maxNeighborTroops === 0) return Infinity;
    const minRetained = Math.ceil(maxNeighborTroops * retainFraction);
    return Math.max(0, this.homeTroops() - minRetained);
  }

  // Our PlayerExecution ticks after us and cuts troops above max back first
  protected override troopsAtInit(): number {
    return Math.min(
      this.player.troops(),
      this.game.config().troopCap(this.player),
    );
  }

  // Like troopSendCap(), but floored above 0 — TerraNullius can't fight back, so it's throttled, not frozen.
  protected override expansionTroopCap(): number {
    const cap = this.troopSendCap();
    if (cap > 0) return cap;
    return Math.ceil(this.homeTroops() * 0.05);
  }

  // A few free tiles late in a speedrun kept nearly the whole army busy for up to 12 seconds
  private freeLandCap(): number {
    const speedrun = speedrunPlan(this.game, this.player.name());
    return speedrun === null
      ? Infinity
      : Math.floor(this.player.troops() * speedrun.freeShare);
  }

  // `opponent` is a player we take on on purpose (retaliation, runaway leader):
  // it doesn't count toward troopSendCap's threats, and troops already
  // attacking it count toward the too-weak check
  protected override calculateAttackTroops(
    target: Player | TerraNullius,
    nonBotTroops: (reserveTroops: number) => number,
    opponent?: Player,
  ): number | null {
    if (
      !target.isPlayer() &&
      this.avoidsFallout() &&
      this.isBorderingNukedTerritory()
    ) {
      return null;
    }
    const reserveTroops = this.reserveTroops(target);

    let troops;
    const isBotAttack = target.isPlayer() && target.type() === PlayerType.Bot;
    if (isBotAttack) {
      troops = this.calculateBotAttackTroops(
        target,
        Math.min(
          this.player.troops() - this.botAttackTroopsSent,
          this.homeTroops(),
        ) - reserveTroops,
      );
    } else {
      troops = nonBotTroops(reserveTroops);
    }

    // Hard & Impossible: don't drop below neighbor troop threshold (also applies to TerraNullius/fallout).
    troops = Math.min(
      troops,
      target.isPlayer()
        ? this.troopSendCap(opponent)
        : Math.min(this.expansionTroopCap(), this.freeLandCap()),
    );

    if (troops < 1) {
      return null;
    }

    // Hard & Impossible: don't attack if we'd send less than 20% of target's troops
    const pileOn =
      target.isPlayer() && target === opponent
        ? this.incomingTroops(target)
        : 0;
    if (target.isPlayer() && this.isAttackTooWeak(troops + pileOn, target)) {
      return null;
    }

    if (target.isPlayer()) {
      this.emojiBehavior.maybeSendAttackEmoji(target);
    }

    // Only count troops that will actually be sent, post-cap.
    if (isBotAttack) {
      this.botAttackTroopsSent += troops;
    }

    return troops;
  }

  // A beachhead boat is cheap enough to risk past a warship, one at a time
  protected override sendBoatAttack(target: Player): boolean {
    if (!this.landsBeachheads()) return super.sendBoatAttack(target);
    const route = this.boatRoute(target);
    if (route === null) return false;
    if (
      route.blocker !== null &&
      this.player.unitCount(UnitType.TransportShip) > 0
    ) {
      return false;
    }
    return this.sendBeachhead(target, route.landing);
  }

  protected override sendExpansionBoat(tile: TileRef): boolean {
    if (this.landsBeachheads()) {
      return this.sendBeachhead(this.game.terraNullius(), tile);
    }
    return super.sendExpansionBoat(tile);
  }

  // Hard & Impossible boat a tiny force and attack by land as soon as it lands
  private landsBeachheads(): boolean {
    const { difficulty } = this.game.config().gameConfig();
    return (
      difficulty === Difficulty.Hard || difficulty === Difficulty.Impossible
    );
  }

  // A 1% boat, if the land attack following its landing would be worth making now
  private sendBeachhead(
    target: Player | TerraNullius,
    landing: TileRef,
  ): boolean {
    const troops = this.calculateAttackTroops(
      target,
      (targetTroops) => this.homeTroops() - targetTroops,
      target.isPlayer() ? target : undefined,
    );
    if (troops === null) return false;
    const boatTroops = Math.max(1, Math.floor(this.homeTroops() / 100));
    // Only the boat leaves now: the land attack is budgeted once it lands
    if (target.isPlayer() && target.type() === PlayerType.Bot) {
      this.botAttackTroopsSent += boatTroops - troops;
    }
    this.send(
      troopTransportExecution(this.game, this.player, landing, boatTroops),
      boatTroops,
    );
    return true;
  }

  /** Attacks the weakest bordering enemy we vastly outnumber and aren't attacking yet; enemies come sorted by troops. */
  private crushWeakNeighbor(borderingEnemies: Player[]): boolean {
    const share =
      CRUSH_TARGET_TROOP_SHARE[this.game.config().gameConfig().difficulty];
    if (share === undefined) return false;
    const maxTargetTroops = this.homeTroops() * share;
    const attacking = new Set(
      this.player.outgoingAttacks().map((a) => a.target()),
    );
    for (const enemy of borderingEnemies) {
      if (enemy.troops() > maxTargetTroops) return false;
      if (
        enemy.type() === PlayerType.Bot ||
        attacking.has(enemy) ||
        !this.bordersByLand(enemy) ||
        !this.shouldAttack(enemy)
      ) {
        continue;
      }
      return this.sendLandAttack(enemy, () => maxTargetTroops * CRUSH_STACK);
    }
    return false;
  }

  /** Team games: takes a bordering enemy still idle on its spawn past the grace, which a small stack conquers whole (INSTANT_CONQUEST_TILES). */
  strikeIdleSpawn(): boolean {
    const { difficulty, gameMode } = this.game.config().gameConfig();
    const grace = IDLE_SPAWN_GRACE_SECONDS[difficulty];
    if (grace === undefined || gameMode !== GameMode.Team) return false;
    const elapsed = this.game.elapsedGameSeconds();
    if (elapsed < grace || elapsed > IDLE_SPAWN_WATCH_SECONDS) return false;
    for (const target of this.game.players()) {
      if (
        target === this.player ||
        target.type() === PlayerType.Bot ||
        target.numTilesOwned() >= INSTANT_CONQUEST_TILES ||
        this.player.isFriendly(target) ||
        // Expanding into free land, or attacking us, which our attack would only cancel out
        target
          .outgoingAttacks()
          .some((a) => !a.target().isPlayer() || a.target() === this.player) ||
        this.player.outgoingAttacks().some((a) => a.target() === target) ||
        !target.sharesBorderWith(this.player)
      ) {
        continue;
      }
      return this.sendLandAttack(
        target,
        () => Math.max(1, Math.floor(this.homeTroops() / 100)),
        target,
      );
    }
    return false;
  }

  private bordersByLand(target: Player): boolean {
    return (
      this.landNeighbors?.has(target) ?? this.player.sharesBorderWith(target)
    );
  }

  // By land, or by a boat that passes no hostile warship and isn't sailing too far
  private canReach(target: Player): boolean {
    if (this.bordersByLand(target)) return true;
    const route = this.boatRoute(target);
    return (
      route !== null &&
      route.blocker === null &&
      route.length <= this.maxBoatRoute()
    );
  }

  // Tiles a boat sails from launch to the shore at target, and the hostile warship that sinks it.
  // A warship fires once the boat comes in range; the shell covers 3 tiles a tick (the boat 1),
  // so a boat landing before the shell can catch it is safe.
  // Easy doesn't look, Medium checks both shores, Hard & Impossible pathfind.
  protected override sail(
    launch: TileRef,
    target: TileRef,
    warships: Unit[] = this.hostileWarships(),
  ): { length: number; blocker: Unit | null } {
    const landing =
      targetTransportTile(this.game, this.player, target) ?? target;
    const direct = this.game.manhattanDist(launch, landing);
    const { difficulty } = this.game.config().gameConfig();
    if (difficulty === Difficulty.Easy) {
      return { length: direct, blocker: null };
    }

    const path =
      difficulty === Difficulty.Medium || direct <= 20
        ? null
        : PathFinding.Water(this.game).findPath(launch, landing);
    const length = path?.length ?? direct;
    return {
      length,
      blocker: this.blockerOn(
        path ?? [launch, landing],
        length,
        path !== null,
        warships,
      ),
    };
  }

  // The hostile warship that sinks a boat sailing route, length tiles long
  private blockerOn(
    route: TileRef[],
    length: number,
    pathed: boolean,
    warships: Unit[],
  ): Unit | null {
    // Without a path, assume the warship can fire as soon as we launch
    const sailed = (i: number) => (pathed ? i : 0);

    const range = this.dangerRange();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const t of route) {
      minX = Math.min(minX, this.game.x(t));
      maxX = Math.max(maxX, this.game.x(t));
      minY = Math.min(minY, this.game.y(t));
      maxY = Math.max(maxY, this.game.y(t));
    }
    for (const w of warships) {
      const wx = this.game.x(w.tile());
      const wy = this.game.y(w.tile());
      if (
        wx < minX - range ||
        wx > maxX + range ||
        wy < minY - range ||
        wy > maxY + range
      ) {
        continue;
      }
      for (let i = 0; i < route.length; i++) {
        if (
          this.game.euclideanDistSquared(w.tile(), route[i]) >
          range * range
        ) {
          continue;
        }
        // Shell and boat close in by at most 4 tiles a tick; 10 tiles spare for its reaction
        const ticksLeft = length - sailed(i);
        if (4 * ticksLeft >= this.game.manhattanDist(w.tile(), route[i]) - 10) {
          return w;
        }
        break;
      }
    }
    return null;
  }

  // Medium sails the straight line from launch to landing, so a blocked launch is cheap to
  // spot. A nation blockaded in port checked each of its shores by pathfinding, for every
  // overseas enemy on every attack decision. Hard & Impossible pathfind the crossing, and
  // clear what blocks it, so they look for the launch.
  protected override everyLaunchBlocked(
    landing: TileRef,
    warships: Unit[],
  ): boolean {
    if (
      warships.length === 0 ||
      this.game.config().gameConfig().difficulty !== Difficulty.Medium
    ) {
      return false;
    }
    const dst = targetTransportTile(this.game, this.player, landing);
    if (dst === null) return false;
    const component = this.game.getWaterComponent(dst);
    if (component === null) return false;
    // The shores closestShoreByWater launches from
    for (const t of this.player.borderTiles()) {
      if (
        !this.game.isShore(t) ||
        !this.game.isLand(t) ||
        this.game.getWaterComponent(t) !== component
      ) {
        continue;
      }
      const direct = this.game.manhattanDist(t, dst);
      if (this.blockerOn([t, dst], direct, false, warships) === null) {
        return false;
      }
    }
    return true;
  }

  // Hard & Impossible don't sail further than this to attack someone
  private maxBoatRoute(): number {
    const { difficulty } = this.game.config().gameConfig();
    switch (difficulty) {
      case Difficulty.Easy:
      case Difficulty.Medium:
        return Infinity;
      case Difficulty.Hard:
        return 300;
      case Difficulty.Impossible:
        return 500;
      default:
        assertNever(difficulty);
    }
  }

  // Enemies across the water (not bordering us) whose main territory is within boat range
  // of ours; whether a boat really gets there is left to canReach
  private overseasTargets(borderingEnemies: Player[]): Player[] {
    if (boatsInUse(this.player) >= this.game.config().boatMaxNumber()) {
      return [];
    }
    const range = this.maxBoatRoute();
    const ours = this.player.largestClusterBoundingBox;
    return this.game
      .players()
      .filter(
        (p) =>
          p !== this.player &&
          p.type() !== PlayerType.Bot &&
          !this.player.isFriendly(p) &&
          !borderingEnemies.includes(p) &&
          (!this.isFFA() || p.troops() < this.player.troops()) &&
          boxGap(ours, p.largestClusterBoundingBox) <= range,
      );
  }

  // Hard & Impossible send warships at whatever blocks the juiciest target they couldn't reach.
  // Without a land front any distance counts: the sea is the only way to attack.
  private clearBlockedLane(
    routes: Map<Player, BoatRoute | null>,
    landFront: boolean,
  ): void {
    const { difficulty } = this.game.config().gameConfig();
    if (
      difficulty !== Difficulty.Hard &&
      difficulty !== Difficulty.Impossible
    ) {
      return;
    }
    const maxRoute = this.maxBoatRoute();
    const blocked = new Map<Player, Unit>();
    for (const [target, route] of routes) {
      if (
        route?.blocker &&
        (!landFront || route.length <= maxRoute) &&
        (!this.isFFA() || target.troops() < this.player.troops())
      ) {
        blocked.set(target, route.blocker);
      }
    }
    const target = findJuiciestTarget(this.game, [...blocked.keys()]);
    if (target !== null) {
      this.warshipBehavior.clearSeaLane(blocked.get(target)!);
    }
  }

  private calculateBotAttackTroops(target: Player, maxTroops: number): number {
    const { difficulty } = this.game.config().gameConfig();
    switch (difficulty) {
      case Difficulty.Easy:
        return maxTroops;
      case Difficulty.Medium: {
        let troops = target.troops() * 4;

        // Don't send more troops than maxTroops (Keep reserve)
        if (troops > maxTroops) {
          // If we haven't enough troops left to do a big enough bot attack, skip it
          if (maxTroops < target.troops() * 2) {
            troops = 0;
          } else {
            troops = maxTroops;
          }
        }
        return troops;
      }
      case Difficulty.Hard:
      case Difficulty.Impossible: {
        // TRAINER.PRO troop saving (Bembe, 2026-11-01), off by default: start at 95% of what the
        // bot needs and top up in 10% steps up to 115%. Measured: 29k tiles at 2 min instead of
        // 37k (75%/15% steps: 26k), under-stacked attacks lose more per tile
        if (
          this.player.type() === PlayerType.Nation &&
          trainerAttackPlan(this.game, this.player.name())?.trickle === true
        ) {
          const need = this.botAttackTroopsNeeded(target);
          const stack = this.ourStackAgainst(target);
          const want =
            stack === 0
              ? need * 0.95
              : Math.min(need * 0.1, need * 1.15 - stack);
          return want > 0 && want <= maxTroops ? want : 0;
        }
        const plan =
          this.player.type() === PlayerType.Nation
            ? trainerAttackPlan(this.game, this.player.name())
            : null;
        const ratio = plan?.tribeRatio ?? null;
        if (ratio !== null) {
          // TRAINER.PRO (Franquito, 2026-12-29): every tribe gets 1.66x its troops
          const stack = this.ourStackAgainst(target);
          // Every addition starts the attack over: topped up each second it took tribes at
          // half the human's pace (their games on 2.03, 2026-12-29)
          if (
            stack > 0 &&
            plan!.tribeTopUp > 0 &&
            stack >= target.troops() * plan!.tribeTopUp
          ) {
            return 0;
          }
          const need =
            plan!.tribeNeed > 0
              ? this.botLandLoss(target) * plan!.tribeNeed
              : 0;
          let want = Math.max(target.troops() * ratio, need) - stack;
          // Bane (2026-12-30), "bot banks": troops in an attack don't count for the growth, and a
          // tribe costs a bigger stack no more. What is above the fastest growth waits there.
          if (plan!.bank > 0 && stack <= 0) {
            const max = this.game.config().maxTroops(this.player);
            const spare = this.player.troops() - max * plan!.bank;
            want = Math.max(want, Math.min(spare, maxTroops));
          }
          return want >= 1 && want <= maxTroops ? want : 0;
        }
        // Top up what already attacks the bot, or wait until we can send it all
        const troops =
          this.botAttackTroopsNeeded(target) * 1.3 -
          this.ourStackAgainst(target);
        return troops <= maxTroops ? troops : 0;
      }
      default:
        assertNever(difficulty);
    }
  }

  // Keeps the attack at its cheapest loss rate until the bot collapses below 100 tiles
  private botAttackTroopsNeeded(bot: Player): number {
    const stack = Math.max(1, bot.troops() / CHEAPEST_TROOP_RATIO);
    const tiles = Math.max(0, bot.numTilesOwned() - 100);
    return Math.max(stack, tiles * this.botTileLoss(bot, stack));
  }

  // Troops lost on all of the bot's land, at the cheapest loss rate
  private botLandLoss(bot: Player): number {
    const stack = Math.max(1, bot.troops() / CHEAPEST_TROOP_RATIO);
    return bot.numTilesOwned() * this.botTileLoss(bot, stack);
  }

  // Troops lost per tile at that stack: Impossible reads the terrain on a 6x6 grid
  // over the bot's land, Hard assumes highland
  private botTileLoss(bot: Player, stack: number): number {
    const terrains: TerrainType[] = [];
    const box = bot.largestClusterBoundingBox;
    const { difficulty } = this.game.config().gameConfig();
    if (difficulty === Difficulty.Impossible && box) {
      const width = box.max.x - box.min.x + 1;
      const height = box.max.y - box.min.y + 1;
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 6; j++) {
          const tile = this.game.ref(
            box.min.x + Math.floor(((2 * i + 1) * width) / 12),
            box.min.y + Math.floor(((2 * j + 1) * height) / 12),
          );
          if (this.game.ownerID(tile) === bot.smallID()) {
            terrains.push(this.game.terrainType(tile));
          }
        }
      }
    }
    if (terrains.length === 0) terrains.push(TerrainType.Highland);
    let loss = 0;
    for (const terrain of terrains) {
      loss += this.game.config().attackLogic({
        terrain,
        attackTroops: stack,
        attacker: {
          type: this.player.type(),
          numTiles: this.player.numTilesOwned(),
        },
        defender: {
          type: bot.type(),
          numTiles: bot.numTilesOwned(),
          troops: bot.troops(),
          isTraitor: bot.isTraitor(),
          isDisconnectedTeammate: false,
        },
        defenderHasDefensePost: false,
        falloutRatio: null,
        borderSize: 1,
      }).attackerTroopLoss;
    }
    return loss / terrains.length;
  }

  // Land attacks on the same target merge, so these troops join the next one we send,
  // while the target's attacks on us cancel out against it
  private ourStackAgainst(target: Player): number {
    let troops = 0;
    for (const attack of this.player.outgoingAttacks()) {
      if (attack.target() === target && attack.sourceTile() === null) {
        troops += attack.troops();
      }
    }
    for (const attack of this.player.incomingAttacks()) {
      if (attack.attacker() === target) troops -= attack.troops();
    }
    return troops;
  }

  private donateTroops(): boolean {
    // Only donate in team games
    if (this.game.config().gameConfig().gameMode !== GameMode.Team) {
      return false;
    }

    // Don't donate in public games (To balance HvN), except where teams start apart in their own spawn areas
    if (
      this.game.config().gameConfig().gameType === GameType.Public &&
      !startsInTeamSpawnArea(this.game, this.player)
    ) {
      return false;
    }

    // Check if donating troops is allowed
    if (this.game.config().donateTroops() === false) {
      return false;
    }

    // Skip donating based on difficulty
    const { difficulty } = this.game.config().gameConfig();
    switch (difficulty) {
      case Difficulty.Easy:
        // Easy nations don't donate
        return false;
      case Difficulty.Medium:
        // Medium nations donate 25% of the time
        if (!this.random.chance(4)) {
          return false;
        }
        break;
      case Difficulty.Hard:
        // Hard nations donate 50% of the time
        if (!this.random.chance(2)) {
          return false;
        }
        break;
      case Difficulty.Impossible:
        // Impossible nations always try to donate
        break;
      default:
        assertNever(difficulty);
    }

    // Find teammates who are currently in combat
    const teammates = this.game
      .players()
      .filter((p) => this.player.isOnSameTeam(p))
      .filter(
        (p) => p.incomingAttacks().length > 0 || p.outgoingAttacks().length > 0,
      );

    if (teammates.length === 0) {
      return false;
    }

    // Find teammate with lowest troop percentage (troops / maxTroops)
    const teammatesWithTroopPercentage = teammates
      .map((teammate) => {
        const maxTroops = this.game.config().troopCap(teammate);
        const troopPercentage = teammate.troops() / Math.max(maxTroops, 1);
        return { teammate, troopPercentage };
      })
      .sort((a, b) => a.troopPercentage - b.troopPercentage);

    // Try to donate to teammates in order of lowest troop percentage
    let selectedTeammate: Player | null = null;
    for (const entry of teammatesWithTroopPercentage) {
      if (this.player.canDonateTroops(entry.teammate)) {
        selectedTeammate = entry.teammate;
        break;
      }
    }

    if (selectedTeammate === null) {
      return false;
    }

    // Donate a portion of our troops (keeping reserve)
    const maxTroops = this.game.config().troopCap(this.player);
    const troopsToKeep = maxTroops * this.reserveRatio;
    const availableTroops = this.homeTroops() - troopsToKeep;

    if (availableTroops < 1) {
      return false;
    }

    this.send(
      new DonateTroopsExecution(
        this.player,
        selectedTeammate.id(),
        availableTroops,
      ),
      availableTroops,
    );

    return true;
  }
}
