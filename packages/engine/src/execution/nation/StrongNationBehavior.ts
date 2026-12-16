// TeamStats.Pro "Strong nations" (Humans vs strong AI).
//
// The normal nation AI plays every nation for itself: each one picks its own
// target, keeps its own reserve and rarely helps a teammate. Strong nations
// play as a team, like a good human squad:
//  - one shared focus target per team (the enemy that is weakest against the
//    team troops on its border), every nation on that front hits it together;
//  - troops are kept near the fastest-growth share of the cap (about 42%) and
//    only the surplus is sent, in big attacks instead of many small ones;
//  - nations without an enemy border (backline) feed their troops and gold to
//    the teammates fighting the focus target;
//  - a nation under attack counter-attacks the attacker when it can.
// Expansion into free land, bot clearing, boats, buildings, nukes and
// warships stay with the normal nation AI (Impossible-style ordering).
//
// Every number is in STRONG_AI so the sim (tests/perf/fullgame/StrongSim.ts)
// can tune it.

import { Game, Player } from "../../game/Game";
import { GameMode, PlayerType, Team, UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import { IMPROVED_TEAMS } from "../../game/ImprovedTeams";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { AttackExecution } from "../AttackExecution";
import { ConstructionExecution } from "../ConstructionExecution";
import { DonateGoldExecution } from "../DonateGoldExecution";
import { DonateTroopsExecution } from "../DonateTroopExecution";
import { MoveWarshipExecution } from "../MoveWarshipExecution";
import { NationAttackBehavior } from "./NationAttackBehavior";
import { randTerritoryTileArray } from "./NationUtils";

export const STRONG_AI = {
  /** Decision interval of a strong nation in ticks (Impossible: 30-50). */
  attackRateMin: 25,
  attackRateMax: 35,
  /** Attack a player once troops reach this share of the cap... */
  attackTrigger: 0.6,
  /** ...and keep this share at home (near the fastest-growth point). */
  attackKeep: 0.32,
  /** Free land: expand while troops are above this share... */
  expandTrigger: 0.3,
  /** ...keeping this share. */
  expandKeep: 0.2,
  /** Focus target re-pick interval (ticks). */
  focusTicks: 50,
  /** Keep the current focus unless another target scores this much better. */
  focusStickiness: 1.5,
  /** Also hit a non-focus enemy on our border when it has less than this share of our troops. */
  opportunistShare: 0.52,
  /** Counter-attack an attacker when our troops exceed this share of the incoming troops. */
  counterShare: 0.9,
  /** Backline: donate troops above this share of the cap... */
  donateTrigger: 0.56,
  /** ...down to this share. */
  donateKeep: 0.27,
  /** Backline: donate gold above this amount to the poorest front teammate. */
  goldDonateAbove: 2_000_000,
  /** Share of the gold above goldDonateAbove that is donated. */
  goldDonateShare: 0.5,
  /** Donations fill the receiver up to this share of its cap. */
  donateFillTo: 0.95,
  /** Whether bots are cleared before attacking players. */
  botsFirst: 1,
  /**
   * Nuke fund (Bembe's trick): the whole team pools its gold on one nation
   * (the bomber) so it can build a missile silo and fire a Hydrogen Bomb.
   * Starts after this many minutes...
   */
  nukeFundStartMin: 5,
  /** ...when the team's gold covers this share of silo + H-bomb. */
  nukeFundTrigger: 0.8,
  /** Gold each donor keeps for itself. */
  nukeFundKeep: 150_000,
  /** Pause after a launch before the next fund (ticks, 60 s). */
  nukeFundCooldown: 600,
  /** 0 turns the nuke fund off (sim). */
  nukeFund: 1,
  /** 0 turns SAM sniping and atom-then-hydrogen combos off (sim). */
  samTricks: 1,
  /**
   * Trade raiding (Bembe's trick): warships parked where most enemy trade
   * ships sail, so they capture them. Checked every this many ticks...
   */
  raidTicks: 100,
  /** ...one warship per this many enemy trade ships (at least 1)... */
  raidShipsPerWarship: 12,
  /** ...at most this many per nation. */
  raidMaxWarships: 3,
  /** Only build when gold is above this many warship costs. */
  raidGoldFactor: 1.5,
  /** 0 turns trade raiding off (sim). */
  raid: 1,
  /**
   * Frontliner (how JR plays: in 289 JR team games the top attacker sent 63%
   * of the clan's attack troops, 9x its own peak army, took 65% of the
   * enemy attacks and ended with the most land; the others built the ports
   * and fed it). One nation per team attacks, the others send it troops.
   * 0 = off.
   */
  frontliner: 1,
  /** The frontliner attacks from this share of its cap... */
  frontTrigger: 0.5,
  /** ...and keeps this share at home. */
  frontKeep: 0.28,
  /**
   * 1: teammates on the front only feed the frontliner (pure JR style);
   * 0: they keep fighting the focus, only the backline feeds the frontliner.
   */
  pureFrontliner: 0,
  /** Non-frontliners only attack enemies weaker than this share of their troops. */
  supportOpportunistShare: 0.3,
  /** Far / risky boats carry this share of the troops (Bembe: 1%). */
  farBoatShare: 0.01,
  /** Boats sailing farther than this (tiles) count as far. */
  farBoatDistance: 120,
};

let strongOverride: ((p: Player) => boolean) | null = null;

/** Sim hook: decide per player which nations use the strong AI. */
export function setStrongNationOverride(
  f: ((p: Player) => boolean) | null,
): void {
  strongOverride = f;
}

/** True when this nation plays with the strong team AI. */
export function isStrongNation(game: Game, player: Player): boolean {
  if (player.type() !== PlayerType.Nation) return false;
  if (strongOverride !== null) return strongOverride(player);
  // Improved Teams: the smart team bots play with the strong team AI
  if (player.info().teamBot) return true;
  return game.config().gameConfig().strongNations === true;
}

/** Shared state of one team of strong nations. */
class TeamBrain {
  focus: Player | null = null;
  private lastPick = -1_000_000;

  constructor(
    private game: Game,
    private team: Team,
  ) {}

  members(): Player[] {
    return this.game
      .players()
      .filter(
        (p) =>
          p.isAlive() && p.team() === this.team && p.type() !== PlayerType.Bot,
      );
  }

  enemies(): Player[] {
    return this.game
      .players()
      .filter(
        (p) =>
          p.isAlive() &&
          p.type() !== PlayerType.Bot &&
          p.team() !== this.team &&
          p.team() !== null,
      );
  }

  /** The nation all others feed with troops (see STRONG_AI.frontliner). */
  frontliner: Player | null = null;

  private updateFrontliner(): void {
    if (STRONG_AI.frontliner <= 0) {
      this.frontliner = null;
      return;
    }
    const enemies = this.enemies();
    const onFront = this.members().filter(
      (m) =>
        m.type() === PlayerType.Nation &&
        isStrongNation(this.game, m) &&
        enemies.some((e) => m.sharesBorderWith(e)),
    );
    const cur = this.frontliner;
    if (cur !== null && cur.isAlive() && onFront.includes(cur)) return;
    // The strongest nation on the focus front, else on any front
    const focus = this.focus;
    const onFocus = onFront.filter(
      (m) => focus !== null && m.sharesBorderWith(focus),
    );
    const pool = onFocus.length > 0 ? onFocus : onFront;
    this.frontliner =
      pool.length === 0
        ? null
        : pool.reduce((a, m) =>
            m.troops() + m.numTilesOwned() * 10 >
            a.troops() + a.numTilesOwned() * 10
              ? m
              : a,
          );
  }

  /** True when some member has a land border with an enemy. */
  hasLandFront(): boolean {
    const enemies = this.enemies();
    return this.members().some((m) =>
      enemies.some((e) => m.sharesBorderWith(e)),
    );
  }

  /** Our troops on the border of `enemy` divided by its troops. */
  private score(enemy: Player, members: Player[]): number {
    let ours = 0;
    for (const m of members) {
      if (m.sharesBorderWith(enemy)) ours += m.troops();
    }
    if (ours === 0) return 0;
    // Prefer small, thin enemies: they die fast and their land feeds us
    const density = enemy.troops() / Math.max(1, enemy.numTilesOwned());
    return ours / (enemy.troops() + 1) / (1 + density / 50);
  }

  /** The nation the team pools its gold on (nuke fund), null when off. */
  bomber: Player | null = null;
  private lastLaunch = -1_000_000;

  private cost(type: UnitType, p: Player): number {
    return Number(this.game.unitInfo(type).cost(this.game, p));
  }

  /** Gold the bomber still needs for a silo (if it has none) and an H-bomb. */
  fundNeed(p: Player): number {
    const silo =
      p.units(UnitType.MissileSilo).length > 0
        ? 0
        : this.cost(UnitType.MissileSilo, p);
    return silo + this.cost(UnitType.HydrogenBomb, p);
  }

  private updateFund(): void {
    const config = this.game.config();
    if (
      STRONG_AI.nukeFund <= 0 ||
      config.isUnitDisabled(UnitType.MissileSilo) ||
      config.isUnitDisabled(UnitType.HydrogenBomb) ||
      this.game.elapsedGameSeconds() < STRONG_AI.nukeFundStartMin * 60
    ) {
      this.bomber = null;
      return;
    }
    // A Hydrogen Bomb of ours in the air: fund done, pause
    const b = this.bomber;
    if (b !== null && b.units(UnitType.HydrogenBomb).length > 0) {
      this.lastLaunch = this.game.ticks();
      this.bomber = null;
      return;
    }
    if (this.game.ticks() - this.lastLaunch < STRONG_AI.nukeFundCooldown) {
      this.bomber = null;
      return;
    }
    const nations = this.members().filter(
      (m) => m.type() === PlayerType.Nation && isStrongNation(this.game, m),
    );
    if (nations.length === 0) {
      this.bomber = null;
      return;
    }
    // Keep the bomber while it lives; else the richest nation with a silo,
    // else the richest one
    let bomber = b !== null && b.isAlive() && nations.includes(b) ? b : null;
    if (bomber === null) {
      const withSilo = nations.filter(
        (n) => n.units(UnitType.MissileSilo).length > 0,
      );
      const pool = withSilo.length > 0 ? withSilo : nations;
      bomber = pool.reduce((a, n) => (n.gold() > a.gold() ? n : a));
    }
    const teamGold = nations.reduce((a, n) => a + Number(n.gold()), 0);
    const active =
      this.bomber !== null ||
      teamGold >= this.fundNeed(bomber) * STRONG_AI.nukeFundTrigger;
    this.bomber = active ? bomber : null;
  }

  update(): void {
    const ticks = this.game.ticks();
    if (ticks - this.lastPick < STRONG_AI.focusTicks) return;
    this.lastPick = ticks;
    this.updateFund();
    this.pickFocus();
    this.updateFrontliner();
  }

  private pickFocus(): void {
    const members = this.members();
    const enemies = this.enemies();
    let best: Player | null = null;
    let bestScore = 0;
    for (const e of enemies) {
      const s = this.score(e, members);
      if (s > bestScore) {
        bestScore = s;
        best = e;
      }
    }
    const cur = this.focus;
    if (cur !== null && cur.isAlive() && best !== null && best !== cur) {
      const curScore = this.score(cur, members);
      if (curScore > 0 && bestScore < curScore * STRONG_AI.focusStickiness) {
        return;
      }
    }
    this.focus = best;
  }
}

const brains = new WeakMap<Game, Map<Team, TeamBrain>>();

function brainFor(game: Game, team: Team): TeamBrain {
  let m = brains.get(game);
  if (m === undefined) {
    m = new Map();
    brains.set(game, m);
  }
  let b = m.get(team);
  if (b === undefined) {
    b = new TeamBrain(game, team);
    m.set(team, b);
  }
  return b;
}

export function strongAttackRate(random: PseudoRandom): number {
  return random.nextInt(STRONG_AI.attackRateMin, STRONG_AI.attackRateMax);
}

export class StrongNationBehavior {
  private brain: TeamBrain | null = null;

  constructor(
    private random: PseudoRandom,
    private game: Game,
    private player: Player,
    private ai: NationAttackBehavior,
  ) {
    ai.farBoatShare = STRONG_AI.farBoatShare;
    ai.farBoatDistance = STRONG_AI.farBoatDistance;
  }

  private cap(): number {
    return Math.max(1, this.game.config().troopCap(this.player));
  }

  private ratio(): number {
    return this.player.troops() / this.cap();
  }

  /** Troops above `keep` share of the cap. */
  private surplus(keep: number): number {
    return Math.floor(this.player.troops() - this.cap() * keep);
  }

  private attack(target: Player, troops: number): boolean {
    if (troops < 1) return false;
    if (!this.player.sharesBorderWith(target)) return false;
    this.game.addExecution(
      new AttackExecution(troops, this.player, target.id()),
    );
    return true;
  }

  /** One decision, replacing AiAttackBehavior.maybeAttack. */
  tick(): void {
    const team = this.player.team();
    if (
      team === null ||
      this.game.config().gameConfig().gameMode !== GameMode.Team
    ) {
      this.ai.maybeAttack();
      return;
    }
    const brain = brainFor(this.game, team);
    brain.update();
    this.brain = brain;
    this.nukeFund(brain);
    this.raidTrade(brain);

    const enemiesOnBorder = brain
      .enemies()
      .filter((e) => this.player.sharesBorderWith(e))
      .sort((a, b) => a.troops() - b.troops());

    // 1. Counter-attack the biggest attacker when we can match it
    if (this.counterAttack()) return;

    // 2. Free land: keep expanding
    const tn = this.game.terraNullius();
    if (
      this.ratio() >= STRONG_AI.expandTrigger &&
      this.hasFreeLand() &&
      this.ai.sendAttack(tn)
    ) {
      // sendAttack(TN) uses the nation's own expand ratio; fine early on
      return;
    }

    // 3. Bots on our border
    if (STRONG_AI.botsFirst > 0 && enemiesOnBorder.length === 0) {
      if (this.ai.attackBotsPublic()) return;
    }

    // 4a. Frontliner: attacks the focus and everyone else on its border,
    // fed by the team
    const frontliner = brain.frontliner;
    if (frontliner === this.player && enemiesOnBorder.length > 0) {
      if (this.ratio() < STRONG_AI.frontTrigger) return;
      let troops = this.surplus(STRONG_AI.frontKeep);
      const focus = brain.focus;
      const targets = enemiesOnBorder
        .slice()
        .sort((a, b) => (a === focus ? -1 : b === focus ? 1 : 0));
      // Most troops to the first target, the rest to the next weakest
      for (let i = 0; i < targets.length && troops > 0; i++) {
        const t = targets[i];
        const send =
          i === targets.length - 1 ? troops : Math.floor(troops * 0.7);
        if (this.attack(t, send)) troops -= send;
      }
      return;
    }

    // 4b. Support on the front while a frontliner fights: only very weak
    // enemies, otherwise feed the frontliner
    if (
      STRONG_AI.pureFrontliner > 0 &&
      frontliner !== null &&
      frontliner !== this.player &&
      frontliner.isAlive() &&
      enemiesOnBorder.length > 0
    ) {
      const weak = enemiesOnBorder[0];
      if (
        this.ratio() >= STRONG_AI.attackTrigger &&
        weak.troops() <
          this.player.troops() * STRONG_AI.supportOpportunistShare &&
        this.attack(weak, this.surplus(STRONG_AI.attackKeep))
      ) {
        return;
      }
      this.donateToFront(brain);
      return;
    }

    // 4. Focus target / opportunities on our front
    if (enemiesOnBorder.length > 0) {
      if (this.ratio() < STRONG_AI.attackTrigger) {
        // Still clear bots with spare troops while saving up
        if (STRONG_AI.botsFirst > 0 && this.ratio() > STRONG_AI.attackKeep) {
          this.ai.attackBotsPublic();
        }
        return;
      }
      const troops = this.surplus(STRONG_AI.attackKeep);
      const focus = brain.focus;
      if (focus !== null && enemiesOnBorder.includes(focus)) {
        if (this.attack(focus, troops)) return;
      }
      const weak = enemiesOnBorder[0];
      if (weak.troops() < this.player.troops() * STRONG_AI.opportunistShare) {
        if (this.attack(weak, troops)) return;
      }
      // Focus is elsewhere: hit the enemy on our border that is closest to
      // being the focus (the weakest one) to pin its troops
      if (focus === null || !focus.isAlive()) {
        if (this.attack(weak, troops)) return;
      }
      // Otherwise no attack without a reason (Bembe): help the teammates
      // on the focus front with troops
      this.donateToFront(brain);
      return;
    }

    // 5. Backline: no enemy on our border. No far boats, no random wars
    // (Bembe): bots around us were taken above, now feed the teammates who
    // fight or still take bots and free land
    if (this.donateToFront(brain) || this.donateToGrowers(brain)) {
      this.donateGoldToFront(brain);
      return;
    }
    this.donateGoldToFront(brain);
    // Only when nobody in the team has a land border with an enemy (island
    // maps) boats go out, to the nearest enemy
    if (this.ratio() >= STRONG_AI.attackTrigger && !brain.hasLandFront()) {
      this.ai.attackNearestIslandEnemy();
    }
  }

  /** Backline donation to teammates that still take bots or free land. */
  private donateToGrowers(brain: TeamBrain): boolean {
    if (this.game.config().donateTroops() === false) return false;
    if (this.ratio() < STRONG_AI.donateTrigger) return false;
    const to = brain
      .members()
      .filter(
        (m) =>
          m !== this.player &&
          this.player.canDonateTroops(m) &&
          m.outgoingAttacks().length > 0,
      )
      .sort(
        (a, b) =>
          a.troops() / Math.max(1, this.game.config().troopCap(a)) -
          b.troops() / Math.max(1, this.game.config().troopCap(b)),
      )[0];
    if (to === undefined) return false;
    // Never more than the receiver can hold: troops above the cap are lost
    // (Improved Teams: kept and drained slowly, so up to cap + 50%)
    const room = this.donateRoom(to);
    const troops = Math.floor(
      Math.min(this.surplus(STRONG_AI.donateKeep), room),
    );
    if (troops < 1) return false;
    this.game.addExecution(
      new DonateTroopsExecution(this.player, to.id(), troops),
    );
    return true;
  }

  /** A land border with free, not nuked land (fallout and water do not count). */
  private hasFreeLand(): boolean {
    const map = this.game.map();
    const nbuf = this.nbuf;
    for (const border of this.player.borderTiles()) {
      const n = map.neighbors4(border, nbuf);
      for (let i = 0; i < n; i++) {
        const t = nbuf[i];
        if (
          map.isLand(t) &&
          !map.isImpassable(t) &&
          !map.hasOwner(t) &&
          !map.hasFallout(t)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  private readonly nbuf: number[] = [0, 0, 0, 0];

  private counterAttack(): boolean {
    let biggest = 0;
    let attacker: Player | null = null;
    for (const a of this.player.incomingAttacks()) {
      const p = a.attacker();
      if (p.type() === PlayerType.Bot || this.player.isFriendly(p)) continue;
      if (a.troops() > biggest) {
        biggest = a.troops();
        attacker = p;
      }
    }
    if (attacker === null) return false;
    if (this.player.troops() < biggest * STRONG_AI.counterShare) return false;
    // Already hitting back
    if (this.player.outgoingAttacks().some((a) => a.target() === attacker)) {
      return false;
    }
    const troops = Math.min(
      this.surplus(STRONG_AI.expandKeep),
      Math.max(biggest, this.surplus(STRONG_AI.attackKeep)),
    );
    if (troops < this.cap() * 0.05) return false;
    return this.attack(attacker, troops);
  }

  /** Teammates on the front, the ones fighting the focus first. */
  private frontTeammates(brain: TeamBrain): Player[] {
    const focus = brain.focus;
    const enemies = brain.enemies();
    return brain
      .members()
      .filter(
        (m) =>
          m !== this.player &&
          this.player.canDonateTroops(m) &&
          enemies.some((e) => m.sharesBorderWith(e)),
      )
      .map((m) => {
        if (m === brain.frontliner) return { m, k: -1 };
        const onFocus = focus !== null && m.sharesBorderWith(focus) ? 0 : 1;
        const r = m.troops() / Math.max(1, this.game.config().troopCap(m));
        return { m, k: onFocus * 10 + r };
      })
      .sort((a, b) => a.k - b.k)
      .map((x) => x.m);
  }

  private donateToFront(brain: TeamBrain): boolean {
    if (this.game.config().donateTroops() === false) return false;
    if (this.ratio() < STRONG_AI.donateTrigger) return false;
    const to = this.frontTeammates(brain)[0];
    if (to === undefined) return false;
    // Never more than the receiver can hold: troops above the cap are lost
    // (Improved Teams: kept and drained slowly, so up to cap + 50%)
    const room = this.donateRoom(to);
    const troops = Math.floor(
      Math.min(this.surplus(STRONG_AI.donateKeep), room),
    );
    if (troops < 1) return false;
    this.game.addExecution(
      new DonateTroopsExecution(this.player, to.id(), troops),
    );
    return true;
  }

  private lastRaid = -1_000_000;

  /**
   * Trade raiding: find the sea spot with the most enemy trade ships and
   * send warships there (they capture trade ships that pass in range).
   */
  private raidTrade(brain: TeamBrain): void {
    const config = this.game.config();
    if (
      STRONG_AI.raid <= 0 ||
      config.isUnitDisabled(UnitType.Warship) ||
      config.airports()
    ) {
      return;
    }
    const ticks = this.game.ticks();
    if (ticks - this.lastRaid < STRONG_AI.raidTicks) return;
    this.lastRaid = ticks;
    if (this.player.units(UnitType.Port).length === 0) return;

    const enemyShips = this.game
      .units(UnitType.TradeShip)
      .filter(
        (u) =>
          u.isActive() &&
          !this.player.isOnSameTeam(u.owner()) &&
          !this.player.isFriendly(u.owner()) &&
          u.owner().type() !== PlayerType.Bot,
      );
    if (enemyShips.length === 0) return;

    // Hotspot: the enemy trade ship with the most others within patrol range
    const range2 = config.warshipPatrolRange() ** 2;
    const sample =
      enemyShips.length > 40
        ? Array.from(
            { length: 40 },
            () => enemyShips[this.random.nextInt(0, enemyShips.length)],
          )
        : enemyShips;
    let hot: TileRef | null = null;
    let hotCount = 0;
    for (const a of sample) {
      let n = 0;
      for (const b of enemyShips) {
        if (this.game.euclideanDistSquared(a.tile(), b.tile()) <= range2) n++;
      }
      if (n > hotCount) {
        hotCount = n;
        hot = a.tile();
      }
    }
    if (hot === null) return;

    const warships = this.player.units(UnitType.Warship);
    const want = Math.min(
      STRONG_AI.raidMaxWarships,
      Math.max(
        1,
        Math.floor(enemyShips.length / STRONG_AI.raidShipsPerWarship),
      ),
    );
    const cost = Number(
      this.game.unitInfo(UnitType.Warship).cost(this.game, this.player),
    );
    if (
      warships.length < want &&
      brain.bomber !== this.player &&
      Number(this.player.gold()) >= cost * STRONG_AI.raidGoldFactor &&
      this.player.canBuild(UnitType.Warship, hot) !== false
    ) {
      this.game.addExecution(
        new ConstructionExecution(this.player, UnitType.Warship, hot),
      );
      return;
    }
    // Move an idle warship that patrols far from the hotspot
    const idle = warships.find(
      (w) =>
        w.targetUnit() === undefined &&
        this.game.euclideanDistSquared(
          w.warshipState().patrolTile ?? w.tile(),
          hot!,
        ) > range2,
    );
    if (idle !== undefined) {
      this.game.addExecution(
        new MoveWarshipExecution(this.player, [idle.id()], hot),
      );
    }
  }

  /** Troops `to` can usefully take now. */
  private donateRoom(to: Player): number {
    const fill = this.game.config().improvedTeams()
      ? IMPROVED_TEAMS.botDonateFillTo
      : STRONG_AI.donateFillTo;
    return this.game.config().troopCap(to) * fill - to.troops();
  }

  /** The team's focus target (for the nukes). */
  focus(): Player | null {
    return this.brain?.focus ?? null;
  }

  /** True while this nation is the bomber: it saves its gold for the H-bomb. */
  savingForNuke(): boolean {
    return this.brain !== null && this.brain.bomber === this.player;
  }

  /** Nuke fund: donors send their gold to the bomber, the bomber builds a silo. */
  private nukeFund(brain: TeamBrain): void {
    const bomber = brain.bomber;
    if (bomber === null) return;
    if (bomber === this.player) {
      if (
        this.player.units(UnitType.MissileSilo).length === 0 &&
        Number(this.player.gold()) >=
          Number(
            this.game
              .unitInfo(UnitType.MissileSilo)
              .cost(this.game, this.player),
          )
      ) {
        const tile = this.safeSiloTile(brain);
        if (tile !== null) {
          this.game.addExecution(
            new ConstructionExecution(this.player, UnitType.MissileSilo, tile),
          );
        }
      }
      return;
    }
    if (this.game.config().donateGold() === false) return;
    if (!this.player.canDonateGold(bomber)) return;
    const missing = brain.fundNeed(bomber) - Number(bomber.gold());
    if (missing <= 0) return;
    const spare = Number(this.player.gold()) - STRONG_AI.nukeFundKeep;
    const amount = Math.floor(Math.min(spare, missing));
    if (amount < 10_000) return;
    this.game.addExecution(
      new DonateGoldExecution(this.player, bomber.id(), amount),
    );
  }

  /** A buildable silo tile far from every enemy (sampled). */
  private safeSiloTile(brain: TeamBrain): TileRef | null {
    const map = this.game.map();
    const enemyPoints: number[][] = [];
    for (const e of brain.enemies()) {
      for (const t of randTerritoryTileArray(this.random, this.game, e, 6)) {
        enemyPoints.push([map.x(t), map.y(t)]);
      }
    }
    let best: TileRef | null = null;
    let bestDist = -1;
    for (const t of randTerritoryTileArray(
      this.random,
      this.game,
      this.player,
      30,
    )) {
      if (this.player.canBuild(UnitType.MissileSilo, t) === false) continue;
      let d = Infinity;
      for (const [x, y] of enemyPoints) {
        const dx = map.x(t) - x;
        const dy = map.y(t) - y;
        d = Math.min(d, dx * dx + dy * dy);
      }
      if (d > bestDist) {
        bestDist = d;
        best = t;
      }
    }
    return best;
  }

  private donateGoldToFront(brain: TeamBrain): void {
    if (this.game.config().donateGold() === false) return;
    // The nuke fund has the gold
    if (brain.bomber !== null) return;
    const gold = Number(this.player.gold());
    if (gold < STRONG_AI.goldDonateAbove * 2) return;
    const to = this.frontTeammates(brain).find((m) =>
      this.player.canDonateGold(m),
    );
    if (to === undefined) return;
    const amount = Math.floor(
      (gold - STRONG_AI.goldDonateAbove) * STRONG_AI.goldDonateShare,
    );
    if (amount < 1) return;
    this.game.addExecution(
      new DonateGoldExecution(this.player, to.id(), amount),
    );
  }
}
