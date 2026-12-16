import type { ExecRecord } from "../snapshot/SnapshotContext";
import { tspSnapshotUnsupported } from "./TspSnapshot";
// TeamStats.Pro "Commanders & Buffs" (GameConfig.zilkaMode), created by Zilka.
// Runs the buff sites (Oil Refinery, Mercenary Barracks, The State), the
// commander timers (ultimate unlocks, cooldowns, freeze, shield, interest),
// the Pirate's warship SAM and the nations' commanders. Rules: game/ZilkaMode.ts.
import { Execution, Game, Player, Unit } from "../game/Game";
import { MessageType, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  COMMANDERS,
  COMMANDER_IDS,
  Commander,
  ZILKA,
  ZilkaSite,
  ZilkaSiteKind,
  ZilkaView,
  emptyZilkaView,
  ultimateIsPassive,
} from "@openfront/engine-lib/game/ZilkaMode";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { simpleHash } from "@openfront/engine-lib/Util";
import { SAMMissileExecution } from "./SAMMissileExecution";

const TICKS_PER_SEC = 10;
const NUKE_TYPES = [
  UnitType.AtomBomb,
  UnitType.HydrogenBomb,
  UnitType.MIRVWarhead,
] as const;

interface Slot {
  kind: ZilkaSiteKind;
  nextSpawnTick: number;
  site: ZilkaSite | null;
}

/** Replace a player's view with changes (never mutate: the update diff compares references). */
export function patchZilka(p: Player, patch: Partial<ZilkaView>): ZilkaView {
  const old = p.zilka() ?? emptyZilkaView();
  let changed = false;
  for (const k of Object.keys(patch) as (keyof ZilkaView)[]) {
    if (old[k] !== patch[k]) {
      changed = true;
      break;
    }
  }
  if (!changed && p.zilka() !== null) return old;
  const next = { ...old, ...patch };
  p.setZilka(next);
  return next;
}

/** Ultimate unlock condition of the player's commander. */
export function ultimateUnlocked(p: Player, c: Commander): boolean {
  const maxLevel = (...types: UnitType[]) => {
    let best = 0;
    for (const u of p.units(...(types as [UnitType]))) {
      if (u.isUnderConstruction()) continue;
      if (u.level() > best) best = u.level();
    }
    return best;
  };
  switch (c) {
    case Commander.Warlord:
      return maxLevel(UnitType.City) >= COMMANDERS.warlord.ultCityLevel;
    case Commander.Banker:
      return (
        maxLevel(UnitType.Port, UnitType.Factory) >= COMMANDERS.banker.ultLevel
      );
    case Commander.Scientist:
      return (
        maxLevel(UnitType.MissileSilo) >= COMMANDERS.scientist.ultSiloLevel
      );
    case Commander.Tank:
      return (
        p.units(UnitType.DefensePost).filter((u) => !u.isUnderConstruction())
          .length >= COMMANDERS.tank.ultDefensePosts
      );
    case Commander.Pirate:
      return p
        .units(UnitType.Warship)
        .some((u) => u.veterancy() >= COMMANDERS.pirate.ultWarshipLevel);
    default:
      return false;
  }
}

/**
 * Uses the player's ultimate. Returns false when it is not allowed (locked,
 * on cooldown, passive, bad target).
 */
export function useUltimate(
  mg: Game,
  p: Player,
  target: Player | null,
): boolean {
  if (!mg.config().zilkaMode() || mg.inSpawnPhase() || !p.isAlive()) {
    return false;
  }
  const z = p.zilka();
  if (z === null || z.commander === Commander.None) return false;
  if (ultimateIsPassive(z.commander)) return false;
  const now = mg.ticks();
  if (!z.ultUnlocked || z.ultReadyTick > now) return false;
  const ready = now + ZILKA.ultimateCooldownSec * TICKS_PER_SEC;
  switch (z.commander) {
    case Commander.Warlord:
      p.addTroops(COMMANDERS.warlord.ultTroops);
      patchZilka(p, { ultReadyTick: ready });
      return true;
    case Commander.Banker:
      p.addGold(BigInt(COMMANDERS.banker.ultGold));
      patchZilka(p, {
        ultReadyTick: ready,
        interestLeft: COMMANDERS.banker.interestMax,
        interestUntil: ready,
      });
      return true;
    case Commander.Scientist: {
      if (
        target === null ||
        target === p ||
        !target.isAlive() ||
        target.type() === PlayerType.Bot ||
        p.isFriendly(target)
      ) {
        return false;
      }
      patchZilka(target, {
        frozen: true,
        frozenUntil: now + COMMANDERS.scientist.freezeSec * TICKS_PER_SEC,
      });
      patchZilka(p, { ultReadyTick: ready });
      return true;
    }
    case Commander.Tank:
      patchZilka(p, {
        ultReadyTick: ready,
        shieldOn: true,
        shieldUntil: now + COMMANDERS.tank.shieldSec * TICKS_PER_SEC,
        lockedTroops: COMMANDERS.tank.shieldTroops,
      });
      return true;
    default:
      return false;
  }
}

export class ZilkaExecution implements Execution {
  snapshot(): ExecRecord {
    return tspSnapshotUnsupported(this);
  }

  private active = true;
  private mg!: Game;
  private started = false;
  private startTick = 0;
  private random: PseudoRandom | null = null;
  private slots: Slot[] = [];
  private nextStateTick = 0;
  private nextSiteId = 1;
  private sites: ZilkaSite[] = [];
  /** Pirate warship SAM: unit id -> tick it can shoot again. */
  private samReady = new Map<number, number>();

  init(mg: Game): void {
    this.mg = mg;
    if (!mg.config().zilkaMode()) this.active = false;
  }

  tick(ticks: number): void {
    const mg = this.mg;
    if (mg.inSpawnPhase()) {
      // Show the commander picker state from the start
      for (const p of mg.players()) {
        if (p.type() !== PlayerType.Bot && p.zilka() === null) {
          p.setZilka(emptyZilkaView());
        }
      }
      return;
    }
    if (!this.started) this.start(ticks);

    this.expireTimers(ticks);
    this.pirateSams(ticks);
    if ((ticks - this.startTick) % TICKS_PER_SEC !== 0) return;
    this.updateSites(ticks);
    this.updatePlayers(ticks);
  }

  private start(ticks: number): void {
    const mg = this.mg;
    this.started = true;
    this.startTick = ticks;
    const players = mg
      .players()
      .filter((p) => p.type() !== PlayerType.Bot && p.isAlive());
    this.random = new PseudoRandom(
      simpleHash(players.map((p) => p.id()).join(",")) + mg.map().width(),
    );
    // Nations get a random commander, humans keep what they picked
    for (const p of mg.players()) {
      if (p.type() === PlayerType.Bot) continue;
      if (p.zilka() === null) p.setZilka(emptyZilkaView());
      if (
        p.type() === PlayerType.Nation &&
        p.zilka()!.commander === Commander.None
      ) {
        const c = COMMANDER_IDS[this.random.nextInt(0, COMMANDER_IDS.length)];
        patchZilka(p, { commander: c });
      }
    }
    const perKind = Math.max(
      1,
      Math.min(
        ZILKA.maxPerKind,
        Math.round(players.length / ZILKA.playersPerSite),
      ),
    );
    const first = ticks + ZILKA.firstSiteSec * TICKS_PER_SEC;
    for (const kind of ["refinery", "barracks"] as const) {
      for (let i = 0; i < perKind; i++) {
        this.slots.push({ kind, nextSpawnTick: first, site: null });
      }
    }
    this.nextStateTick = ticks + ZILKA.stateFirstSec * TICKS_PER_SEC;
  }

  // ---------------------------------------------------------------- sites

  private updateSites(ticks: number): void {
    let changed = false;
    for (const slot of this.slots) {
      if (slot.site === null) {
        if (ticks < slot.nextSpawnTick) continue;
        const tile = this.pickSiteTile();
        if (tile === null) {
          slot.nextSpawnTick = ticks + 30 * TICKS_PER_SEC;
          continue;
        }
        slot.site = this.newSite(slot.kind, tile, ticks);
        changed = true;
        continue;
      }
      const before = slot.site;
      const after = this.stepSite(before, ticks);
      if (after !== before) {
        changed = true;
        slot.site = after;
        if (after === null) {
          slot.nextSpawnTick = ticks + ZILKA.respawnSec * TICKS_PER_SEC;
        }
      }
    }
    // The State
    const state = this.sites.find((s) => s.kind === "state") ?? null;
    let stateSite = state;
    if (stateSite === null && ticks >= this.nextStateTick) {
      const tile = this.pickStateTile();
      if (tile !== null) {
        stateSite = this.newSite("state", tile, ticks);
        changed = true;
      }
      this.nextStateTick = ticks + ZILKA.stateEverySec * TICKS_PER_SEC;
    } else if (stateSite !== null) {
      const after = this.stepSite(stateSite, ticks);
      if (after !== stateSite) {
        changed = true;
        stateSite = after;
      }
    }
    if (!changed) return;
    const sites: ZilkaSite[] = [];
    for (const slot of this.slots)
      if (slot.site !== null) sites.push(slot.site);
    if (stateSite !== null) sites.push(stateSite);
    this.sites = sites;
    for (const p of this.mg.players()) {
      if (p.type() !== PlayerType.Bot) p.setZilkaSites(sites);
    }
  }

  private newSite(
    kind: ZilkaSiteKind,
    tile: TileRef,
    ticks: number,
  ): ZilkaSite {
    const map = this.mg.map();
    const isState = kind === "state";
    return {
      id: this.nextSiteId++,
      kind,
      tile,
      x: map.x(tile),
      y: map.y(tile),
      holder: 0,
      capturer: 0,
      progress: 0,
      need: isState ? ZILKA.stateCaptureHoldSec : ZILKA.captureHoldSec,
      spawnTick: ticks,
      captureByTick:
        ticks +
        (isState ? ZILKA.stateWindowSec : ZILKA.captureWindowSec) *
          TICKS_PER_SEC,
      expireTick: isState
        ? ticks + ZILKA.stateWindowSec * TICKS_PER_SEC
        : ticks + ZILKA.siteLifeSec * TICKS_PER_SEC,
    };
  }

  /** One second of a site. Returns the same object when nothing changed, null when it is gone. */
  private stepSite(site: ZilkaSite, ticks: number): ZilkaSite | null {
    const everCaptured = site.holder !== 0 || site.captureByTick === 0;
    if (ticks >= site.expireTick) return null;
    if (!everCaptured && ticks >= site.captureByTick) return null;

    const owner = this.mg.owner(site.tile);
    const ownerId =
      owner.isPlayer() && owner.type() !== PlayerType.Bot ? owner.smallID() : 0;
    let { holder, capturer, progress, captureByTick } = site;
    if (holder !== 0 && ownerId === holder) return site;
    if (holder !== 0) holder = 0; // lost the flag
    if (ownerId === 0) {
      capturer = 0;
      progress = 0;
    } else if (capturer === ownerId) {
      progress++;
    } else {
      capturer = ownerId;
      progress = 1;
    }
    if (ownerId !== 0 && progress >= site.need) {
      holder = ownerId;
      capturer = 0;
      progress = 0;
      captureByTick = 0; // captured once: lives until expireTick
      if (site.kind === "state") {
        this.grantState(owner as Player, ticks);
        return null;
      }
    }
    if (
      holder === site.holder &&
      capturer === site.capturer &&
      progress === site.progress &&
      captureByTick === site.captureByTick
    ) {
      return site;
    }
    return { ...site, holder, capturer, progress, captureByTick };
  }

  private grantState(p: Player, ticks: number): void {
    p.addGold(BigInt(ZILKA.stateGold));
    patchZilka(p, {
      stateOn: true,
      stateUntil: ticks + ZILKA.stateDurationSec * TICKS_PER_SEC,
    });
    this.mg.displayMessage(
      "events_display.zilka_state_captured",
      MessageType.CAPTURED_ENEMY_UNIT,
      p.id(),
      BigInt(ZILKA.stateGold),
    );
  }

  private farFromSites(tile: TileRef): boolean {
    const map = this.mg.map();
    const x = map.x(tile);
    const y = map.y(tile);
    const min2 = ZILKA.minSiteDistance * ZILKA.minSiteDistance;
    for (const slot of this.slots) {
      const s = slot.site;
      if (s === null) continue;
      const dx = s.x - x;
      const dy = s.y - y;
      if (dx * dx + dy * dy < min2) return false;
    }
    for (const s of this.sites) {
      const dx = s.x - x;
      const dy = s.y - y;
      if (dx * dx + dy * dy < min2) return false;
    }
    return true;
  }

  /**
   * A random land tile, best on a border between two players (contested),
   * then on free or tribe land, else anywhere.
   */
  private pickSiteTile(): TileRef | null {
    const mg = this.mg;
    const map = mg.map();
    const rand = this.random!;
    const w = map.width();
    const h = map.height();
    let free: TileRef | null = null;
    let any: TileRef | null = null;
    const nb: TileRef[] = [];
    for (let i = 0; i < 400; i++) {
      const t = map.ref(rand.nextInt(0, w), rand.nextInt(0, h));
      if (!map.isLand(t) || map.isImpassable(t)) continue;
      if (!this.farFromSites(t)) continue;
      const owner = map.ownerID(t);
      const ownerPlayer = owner === 0 ? null : mg.playerBySmallID(owner);
      const isPlayerLand =
        ownerPlayer !== null &&
        ownerPlayer.isPlayer() &&
        ownerPlayer.type() !== PlayerType.Bot;
      if (!isPlayerLand) {
        free ??= t;
        continue;
      }
      any ??= t;
      nb.length = 0;
      for (const n of map.neighbors(t)) nb.push(n);
      for (const n of nb) {
        const o = map.ownerID(n);
        if (o !== 0 && o !== owner && map.isLand(n)) return t;
      }
    }
    return free ?? any;
  }

  /** On the border of the two largest players. */
  private pickStateTile(): TileRef | null {
    const mg = this.mg;
    const ranked = mg
      .players()
      .filter((p) => p.type() !== PlayerType.Bot && p.isAlive())
      .sort(
        (a, b) =>
          b.numTilesOwned() - a.numTilesOwned() || a.smallID() - b.smallID(),
      );
    if (ranked.length === 0) return null;
    const first = ranked[0];
    const second = ranked[1] ?? null;
    const map = mg.map();
    const border: TileRef[] = [];
    if (second !== null) {
      const sid = second.smallID();
      for (const t of first.borderTiles()) {
        if (!map.isLand(t)) continue;
        for (const n of map.neighbors(t)) {
          if (map.ownerID(n) === sid) {
            border.push(t);
            break;
          }
        }
      }
      if (border.length > 0) {
        border.sort((a, b) => a - b);
        return border[Math.floor(border.length / 2)];
      }
      // Not neighbours: the first's border tile closest to the second
      const target = second.spawnTile() ?? null;
      let best: TileRef | null = null;
      let bestD = Infinity;
      if (target !== null) {
        for (const t of first.borderTiles()) {
          if (!map.isLand(t)) continue;
          const d = mg.manhattanDist(t, target);
          if (d < bestD) {
            bestD = d;
            best = t;
          }
        }
      }
      if (best !== null) return best;
    }
    for (const t of first.borderTiles()) if (map.isLand(t)) return t;
    return null;
  }

  // -------------------------------------------------------------- players

  private updatePlayers(ticks: number): void {
    const refinery = new Set<number>();
    const barracks = new Set<number>();
    for (const s of this.sites) {
      if (s.holder === 0) continue;
      if (s.kind === "refinery") refinery.add(s.holder);
      if (s.kind === "barracks") barracks.add(s.holder);
    }
    const interestEvery = COMMANDERS.banker.interestEverySec;
    const payInterest =
      ((ticks - this.startTick) / TICKS_PER_SEC) % interestEvery === 0;
    for (const p of this.mg.players()) {
      const z = p.zilka();
      if (z === null) continue;
      const id = p.smallID();
      const alive = p.isAlive();
      // Once unlocked the ultimate stays unlocked, also when the building is
      // destroyed later (Zilka 12-15)
      const unlocked =
        z.ultUnlocked || (alive && ultimateUnlocked(p, z.commander));
      const patch: Partial<ZilkaView> = {
        refinery: alive && refinery.has(id),
        barracks: alive && barracks.has(id),
        ultUnlocked: unlocked,
        pirateSam: z.commander === Commander.Pirate && unlocked,
      };
      // Banker interest
      if (
        payInterest &&
        z.interestLeft > 0 &&
        ticks < z.interestUntil &&
        alive
      ) {
        const gold = p.gold();
        let pay = (gold * BigInt(COMMANDERS.banker.interestBp)) / 10_000n;
        if (pay > BigInt(z.interestLeft)) pay = BigInt(z.interestLeft);
        if (pay > 0n) {
          p.addGold(pay);
          patch.interestLeft = z.interestLeft - Number(pay);
        }
      } else if (z.interestLeft > 0 && ticks >= z.interestUntil) {
        patch.interestLeft = 0;
      }
      patchZilka(p, patch);
      if (p.type() === PlayerType.Nation && alive) this.nationUltimate(p);
    }
  }

  /** Nations fire their ultimate as soon as it is ready. */
  private nationUltimate(p: Player): void {
    const z = p.zilka();
    if (z === null || !z.ultUnlocked || z.ultReadyTick > this.mg.ticks()) {
      return;
    }
    if (ultimateIsPassive(z.commander)) return;
    let target: Player | null = null;
    if (z.commander === Commander.Scientist) {
      // The biggest enemy
      for (const o of this.mg.players()) {
        if (o === p || !o.isAlive() || o.type() === PlayerType.Bot) continue;
        if (p.isFriendly(o)) continue;
        if (target === null || o.numTilesOwned() > target.numTilesOwned()) {
          target = o;
        }
      }
      if (target === null) return;
    }
    useUltimate(this.mg, p, target);
  }

  private expireTimers(ticks: number): void {
    for (const p of this.mg.players()) {
      const z = p.zilka();
      if (z === null) continue;
      const patch: Partial<ZilkaView> = {};
      if (z.stateOn && ticks >= z.stateUntil) patch.stateOn = false;
      if (z.frozen && ticks >= z.frozenUntil) patch.frozen = false;
      if (z.shieldOn && ticks >= z.shieldUntil) {
        patch.shieldOn = false;
        patch.lockedTroops = 0;
      }
      if (Object.keys(patch).length > 0) patchZilka(p, patch);
    }
  }

  // ---------------------------------------------------- Pirate warship SAM

  private pirateSams(ticks: number): void {
    const mg = this.mg;
    if (
      mg.unitCount(UnitType.AtomBomb) === 0 &&
      mg.unitCount(UnitType.HydrogenBomb) === 0 &&
      mg.unitCount(UnitType.MIRVWarhead) === 0
    ) {
      return;
    }
    const range = COMMANDERS.pirate.samRange;
    for (const p of mg.players()) {
      if (p.zilka()?.pirateSam !== true || !p.isAlive()) continue;
      for (const ship of p.units(UnitType.Warship)) {
        if ((this.samReady.get(ship.id()) ?? 0) > ticks) continue;
        const target = this.samTarget(p, ship, range);
        if (target === null) continue;
        const aim = target.targetTile();
        if (aim === undefined) continue;
        target.setTargetedBySAM(true);
        this.samReady.set(
          ship.id(),
          ticks + COMMANDERS.pirate.samCooldownTicks,
        );
        mg.addExecution(
          new SAMMissileExecution(ship.tile(), p, ship, target, aim),
        );
      }
    }
  }

  private samTarget(p: Player, ship: Unit, range: number): Unit | null {
    const mg = this.mg;
    const near = mg.nearbyUnits(
      ship.tile(),
      range * 3,
      NUKE_TYPES,
      ({ unit }) => {
        const u = unit as Unit;
        return (
          !u.targetedBySAM() && u.owner() !== p && !p.isFriendly(u.owner())
        );
      },
    );
    let best: Unit | null = null;
    let bestD = Infinity;
    for (const { unit } of near) {
      const dst = unit.targetTile();
      if (dst === undefined) continue;
      const d = mg.euclideanDistSquared(dst, ship.tile());
      if (d > range * range) continue;
      if (d < bestD) {
        bestD = d;
        best = unit;
      }
    }
    return best;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }
}
