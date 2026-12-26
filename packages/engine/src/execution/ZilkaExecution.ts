import type { ExecRecord } from "../snapshot/SnapshotContext";
import { tspSnapshotUnsupported } from "./TspSnapshot";
// TeamStats.Pro "Commanders & Buffs" (GameConfig.zilkaMode), created by Zilka.
// Runs the buff sites (Oil Refinery, Mercenary Barracks, The State), the
// commander timers (ultimate unlocks, cooldowns, debuff, shield),
// the Pirate's warship SAM and the nations' commanders. Rules: game/ZilkaMode.ts.
import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  MessageType,
  PlayerType,
  TerrainType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameID } from "@openfront/engine-api/Schemas";
import {
  COMMANDERS,
  COMMANDER_IDS,
  Commander,
  ZILKA,
  ZilkaSite,
  ZilkaSiteKind,
  ZilkaView,
  emptyZilkaView,
  NATION_COMMANDER_IDS,
  commanderBuilding,
  ultimateIsPassive,
  ultimateNeedsTarget,
  assignZilkaSpawnSlots,
  zilkaSpawnBanRadius,
  zilkaSpawnSlots,
} from "@openfront/engine-lib/game/ZilkaMode";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { simpleHash } from "@openfront/engine-lib/Util";
import { Execution, Game, Player, Unit } from "../game/Game";
import {
  setZilkaSlotPlayers,
  setZilkaSpawnSites,
  zilkaSlotOf,
} from "../game/ZilkaRules";
import { SAMMissileExecution } from "./SAMMissileExecution";
import { SpawnExecution } from "./SpawnExecution";
import { TrainStationExecution } from "./TrainStationExecution";

const TICKS_PER_SEC = 10;
const NUKE_TYPES = [
  UnitType.AtomBomb,
  UnitType.HydrogenBomb,
  UnitType.MIRVWarhead,
] as const;

interface Slot {
  kind: ZilkaSiteKind;
  site: ZilkaSite | null;
  /** No free spot last time: try again at this tick. */
  retryTick: number;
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
      return maxLevel(UnitType.Port) >= COMMANDERS.pirate.ultPortLevel;
    case Commander.Saboteur:
      return maxLevel(UnitType.Radar) >= COMMANDERS.saboteur.ultRadarLevel;
    default:
      return false;
  }
}

/** Share of its max troops under which a nation Warlord calls its reinforcements. */
export const NATION_WARLORD_LOW_TROOPS = 0.5;

/** Who a nation Saboteur freezes (see nationUltimate). */
export function nationSabotageTarget(mg: Game, p: Player): Player | null {
  const enemy = (o: Player) =>
    o !== p && o.isAlive() && o.type() !== PlayerType.Bot && !p.isFriendly(o);
  let best: Player | null = null;
  let most = 0;
  for (const a of p.incomingAttacks()) {
    const o = a.attacker();
    if (enemy(o) && a.troops() > most) {
      most = a.troops();
      best = o;
    }
  }
  if (best !== null) return best;
  for (const a of p.outgoingAttacks()) {
    const t = a.target();
    if (t.isPlayer() && enemy(t) && a.troops() > most) {
      most = a.troops();
      best = t;
    }
  }
  if (best !== null) return best;
  const near = p.nearby().filter((n): n is Player => n.isPlayer() && enemy(n));
  const pool = near.length > 0 ? near : mg.players().filter(enemy);
  for (const o of pool) {
    if (best === null || o.troops() > best.troops()) best = o;
  }
  return best;
}

/**
 * Uses the player's ultimate. Returns false when it is not allowed (locked,
 * on cooldown, passive, bad target, no room for the Warlord's troops).
 */
export function useUltimate(
  mg: Game,
  p: Player,
  target: Player | null,
): boolean {
  if (!mg.config().commandersMode() || mg.inSpawnPhase() || !p.isAlive()) {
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
      // Troops over the maximum are gone a tick later (Improved Teams lets
      // them go slowly), so a full army would waste the ultimate
      if (
        !mg.config().improvedTeams() &&
        mg.config().maxTroops(p) - p.troops() < COMMANDERS.warlord.ultTroops / 2
      ) {
        if (p.type() === PlayerType.Human) {
          mg.displayMessage(
            "events_display.zilka_army_full",
            MessageType.ATTACK_FAILED,
            p.id(),
          );
        }
        return false;
      }
      p.addTroops(COMMANDERS.warlord.ultTroops);
      patchZilka(p, { ultReadyTick: ready });
      return true;
    case Commander.Saboteur: {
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
        frozenUntil: now + COMMANDERS.saboteur.freezeSec * TICKS_PER_SEC,
      });
      patchZilka(p, { ultReadyTick: ready });
      const secs = COMMANDERS.saboteur.freezeSec;
      mg.displayMessage(
        "events_display.zilka_stunned",
        MessageType.ATTACK_REQUEST,
        p.id(),
        undefined,
        { name: target.displayName(), secs },
      );
      mg.displayMessage(
        "events_display.zilka_stunned_by",
        MessageType.ATTACK_REQUEST,
        target.id(),
        undefined,
        { name: p.displayName(), secs },
      );
      return true;
    }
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
  private published = false;
  private startTick = 0;
  private random: PseudoRandom | null = null;
  private slots: Slot[] = [];
  private nextStateTick = 0;
  private nextSiteId = 1;
  private sites: ZilkaSite[] = [];
  /** Land tiles of each site's zone (contest check), by site id. */
  private zones = new Map<number, TileRef[]>();
  /** Pirate warship SAM: unit id -> tick it can shoot again. */
  private samReady = new Map<number, number>();
  /** Lobby start points in use this game (Zilka 12-16); sites keep away. */
  private startPoints: { n: number; x: number; y: number }[] = [];
  /** PlayerID -> start point tile, spawned on the first spawn-phase tick. */
  private slotSpawns = new Map<string, TileRef>();

  init(mg: Game): void {
    this.mg = mg;
    if (!mg.config().zilkaMode()) {
      this.active = false;
      return;
    }
    this.planStartPoints();
    if (mg.config().buffsMode()) this.firstWave(mg.ticks());
  }

  /**
   * Zilka 12-16: numbered start points picked in the lobby (1-16, "?" =
   * random). Who starts where is fixed here, before the buff sites are
   * chosen, so no site lands next to a start point.
   */
  private planStartPoints(): void {
    const mg = this.mg;
    const picks = mg.config().gameConfig().zilkaSpawnSlots ?? [];
    if (picks.length === 0 || mg.config().isRandomSpawn()) return;
    const humans = new Map<string, Player>();
    for (const p of mg.allPlayers()) {
      const id = p.clientID();
      if (p.type() === PlayerType.Human && id !== null) humans.set(id, p);
    }
    const valid = picks.filter((p) => humans.has(p.clientID));
    if (valid.length === 0) return;
    // Team games: each team has its own points, inside its spawn area
    const teams = mg.teams().filter((t) => mg.teamSpawnArea(t) !== undefined);
    const areas = teams.map((t) => mg.teamSpawnArea(t)!);
    const slots = zilkaSpawnSlots(
      mg.map(),
      areas.length >= 2 ? areas : undefined,
    );
    if (slots.length === 0) return;
    const rand = new PseudoRandom(
      simpleHash(valid.map((p) => p.clientID).join(",")) + mg.map().height(),
    );
    const assigned = assignZilkaSpawnSlots(
      valid,
      slots.length,
      (a, b) => rand.nextInt(a, b),
      (clientID, n) => {
        const area = slots[n - 1].area;
        if (area < 0) return true;
        const team = humans.get(clientID)!.team();
        return team !== null && teams.indexOf(team) === area;
      },
    );
    const byPlayer = new Map<string, number>();
    for (const [clientID, n] of assigned) {
      const p = humans.get(clientID)!;
      const slot = slots[n - 1];
      byPlayer.set(p.id(), n);
      this.slotSpawns.set(p.id(), mg.map().ref(slot.x, slot.y));
      this.startPoints.push(slot);
    }
    setZilkaSlotPlayers(mg, byPlayer);
  }

  private lobbyCommandersDone = false;

  /**
   * Commanders picked in the lobby (Zilka 12-16, like the army column of a
   * C&C lobby): set on the first spawn-phase tick, "?" (0) becomes a random
   * one. Players can still change it until the spawn phase ends.
   */
  private lobbyCommanders(): void {
    this.lobbyCommandersDone = true;
    const mg = this.mg;
    const picks = mg.config().gameConfig().zilkaCommanders ?? [];
    if (picks.length === 0 || !mg.config().commandersMode()) return;
    const byClient = new Map(picks.map((p) => [p.clientID, p.commander]));
    for (const p of mg.allPlayers()) {
      const id = p.clientID();
      if (p.type() !== PlayerType.Human || id === null) continue;
      let c = byClient.get(id);
      if (c === undefined) continue;
      if (c === 0) {
        const rand = new PseudoRandom(simpleHash(id) + mg.map().width());
        c = COMMANDER_IDS[rand.nextInt(0, COMMANDER_IDS.length)];
      }
      if ((COMMANDER_IDS as readonly number[]).includes(c)) {
        patchZilka(p, { commander: c as Commander });
      }
    }
  }

  /** First spawn-phase tick: everyone with a start point lands on it. */
  private spawnStartPoints(): void {
    const mg = this.mg;
    const map = mg.map();
    for (const [playerID, tile] of this.slotSpawns) {
      if (!mg.hasPlayer(playerID)) continue;
      const p = mg.player(playerID);
      // A tribe that already took the spot makes room; a nation or a
      // player keeps its land and the start moves to the nearest free land.
      const cx = map.x(tile);
      const cy = map.y(tile);
      const r = 8;
      let best: TileRef | null = null;
      let bestD = Infinity;
      for (let dy = -r * 2; dy <= r * 2; dy++) {
        for (let dx = -r * 2; dx <= r * 2; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (!map.isValidCoord(x, y)) continue;
          const t = map.ref(x, y);
          if (!map.isLand(t) || map.isImpassable(t)) continue;
          const o = map.ownerID(t);
          if (o !== 0 && dx * dx + dy * dy <= r * r) {
            const owner = mg.playerBySmallID(o);
            if (owner.isPlayer() && owner.type() === PlayerType.Bot) {
              (owner as Player).relinquish(t);
            }
          }
          // Not on a mountain if there is better land around
          const d =
            dx * dx +
            dy * dy +
            (map.terrainType(t) === TerrainType.Mountain ? 4 * r * r : 0);
          if (map.ownerID(t) === 0 && d < bestD) {
            bestD = d;
            best = t;
          }
        }
      }
      if (best === null) continue;
      mg.addExecution(
        new SpawnExecution("zilkaslot" as GameID, p.info(), best),
      );
      const n = zilkaSlotOf(mg, playerID);
      if (n !== null) {
        mg.displayMessage(
          "events_display.zilka_slot_locked",
          MessageType.ATTACK_REQUEST,
          playerID,
          undefined,
          { n },
        );
      }
    }
    this.slotSpawns.clear();
  }

  tick(ticks: number): void {
    const mg = this.mg;
    if (mg.inSpawnPhase()) {
      if (this.slotSpawns.size > 0) this.spawnStartPoints();
      // Show the commander picker and the first wave of sites from the start
      for (const p of mg.allPlayers()) {
        if (p.type() !== PlayerType.Bot && p.zilka() === null) {
          p.setZilka(emptyZilkaView());
        }
      }
      if (!this.lobbyCommandersDone) this.lobbyCommanders();
      if (!this.published) this.publish();
      return;
    }
    if (!this.started) this.start(ticks);

    this.expireTimers(ticks);
    this.pirateSams(ticks);
    if ((ticks - this.startTick) % TICKS_PER_SEC !== 0) return;
    if (mg.config().buffsMode()) this.updateSites(ticks);
    this.updatePlayers();
    this.railCommanderBuildings();
  }

  /** The mode's random source, from the players and the map. */
  private seededRandom(): PseudoRandom {
    if (this.random === null) {
      const players = this.mg
        .allPlayers()
        .filter((p) => p.type() !== PlayerType.Bot);
      this.random = new PseudoRandom(
        simpleHash(players.map((p) => p.id()).join(",")) +
          this.mg.map().width(),
      );
    }
    return this.random;
  }

  /**
   * The first wave, chosen before anyone spawns so players can see where the
   * buffs will be (gray until firstSiteSec after the spawn phase).
   */
  private firstWave(ticks: number): void {
    const mg = this.mg;
    const players = mg.allPlayers().filter((p) => p.type() !== PlayerType.Bot);
    this.seededRandom();
    const perKind = Math.max(
      1,
      Math.min(
        ZILKA.maxPerKind,
        Math.round(Math.max(1, players.length) / ZILKA.playersPerSite),
      ),
    );
    for (const kind of ["refinery", "barracks"] as const) {
      for (let i = 0; i < perKind; i++) {
        const tile = this.pickSiteTile();
        const site =
          tile === null ? null : this.newSite(kind, tile, ticks, 0, false);
        this.slots.push({ kind, site, retryTick: 0 });
      }
    }
    this.sites = this.slots.flatMap((s) => (s.site === null ? [] : [s.site]));
    setZilkaSpawnSites(mg, this.sites);
  }

  private start(ticks: number): void {
    const mg = this.mg;
    this.started = true;
    this.startTick = ticks;
    // Nations get a random commander, humans keep what they picked
    const random = this.seededRandom();
    for (const p of mg.players()) {
      if (p.type() === PlayerType.Bot) continue;
      if (p.zilka() === null) p.setZilka(emptyZilkaView());
      if (
        mg.config().commandersMode() &&
        p.type() === PlayerType.Nation &&
        p.zilka()!.commander === Commander.None
      ) {
        const c =
          NATION_COMMANDER_IDS[random.nextInt(0, NATION_COMMANDER_IDS.length)];
        patchZilka(p, { commander: c });
      }
    }
    // A player still in the game who found no spot to start on (team side,
    // no-spawn zones around the sites) is not left out: they start at a
    // random free spot on their side, like a nation would.
    for (const p of mg.allPlayers()) {
      if (
        p.type() === PlayerType.Human &&
        !p.hasSpawned() &&
        !p.isDisconnected()
      ) {
        mg.addExecution(new SpawnExecution("zilkalate" as GameID, p.info()));
      }
    }
    // The first wave turns active firstSiteSec from now
    const at = ticks + ZILKA.firstSiteSec * TICKS_PER_SEC;
    for (const slot of this.slots) {
      if (slot.site !== null && slot.site.activeTick === 0) {
        slot.site = { ...slot.site, activeTick: at };
      }
    }
    this.nextStateTick = ticks + ZILKA.stateFirstSec * TICKS_PER_SEC;
    this.publish();
  }

  private publish(): void {
    const sites: ZilkaSite[] = [];
    for (const slot of this.slots)
      if (slot.site !== null) sites.push(slot.site);
    const state = this.sites.find((s) => s.kind === "state");
    if (state !== undefined) sites.push(state);
    this.setSites(sites);
  }

  private setSites(sites: ZilkaSite[]): void {
    this.sites = sites;
    this.published = true;
    setZilkaSpawnSites(this.mg, sites);
    // All players, also those who have not spawned yet (they pick a spot)
    for (const p of this.mg.allPlayers()) {
      if (p.type() !== PlayerType.Bot) p.setZilkaSites(sites);
    }
  }

  // ---------------------------------------------------------------- sites

  /** A gray site at a new spot that turns active respawnSec from now. */
  private nextSite(kind: ZilkaSiteKind, ticks: number): ZilkaSite | null {
    const tile = this.pickSiteTile();
    if (tile === null) return null;
    return this.newSite(
      kind,
      tile,
      ticks,
      ticks + ZILKA.respawnSec * TICKS_PER_SEC,
      false,
    );
  }

  private updateSites(ticks: number): void {
    let changed = false;
    for (const slot of this.slots) {
      const before = slot.site;
      let after: ZilkaSite | null = before;
      if (before === null) {
        if (ticks < slot.retryTick) continue;
        after = this.nextSite(slot.kind, ticks);
        if (after === null) slot.retryTick = ticks + 30 * TICKS_PER_SEC;
      } else if (!before.active) {
        if (before.activeTick > 0 && ticks >= before.activeTick) {
          after = {
            ...before,
            active: true,
            expireTick: ticks + ZILKA.siteLifeSec * TICKS_PER_SEC,
          };
        }
      } else if (ticks >= before.expireTick) {
        // Ended: the next one shows up elsewhere right away (gray)
        this.zones.delete(before.id);
        after = this.nextSite(slot.kind, ticks);
        if (after === null) slot.retryTick = ticks + 30 * TICKS_PER_SEC;
      } else {
        after = this.stepSite(before, ticks);
      }
      if (after !== before) {
        slot.site = after;
        changed = true;
      }
    }
    // The State
    const state = this.sites.find((s) => s.kind === "state") ?? null;
    let stateSite = state;
    const warn = ZILKA.stateWarnSec * TICKS_PER_SEC;
    if (stateSite === null && ticks >= this.nextStateTick - warn) {
      // Zilka 12-16: announced 1 min ahead, shown gray where it will appear
      const appear = Math.max(ticks, this.nextStateTick);
      const tile = this.pickStateTile();
      if (tile !== null) {
        stateSite = this.newSite(
          "state",
          tile,
          ticks,
          appear,
          appear <= ticks,
          appear + ZILKA.stateWindowSec * TICKS_PER_SEC,
        );
        changed = true;
        this.mg.displayMessage(
          "events_display.zilka_state_soon",
          MessageType.ATTACK_REQUEST,
          null,
          undefined,
          { secs: Math.round((appear - ticks) / TICKS_PER_SEC) },
        );
      }
      this.nextStateTick = appear + ZILKA.stateEverySec * TICKS_PER_SEC;
    } else if (stateSite !== null && !stateSite.active) {
      if (ticks >= stateSite.activeTick) {
        stateSite = { ...stateSite, active: true };
        changed = true;
      }
    } else if (stateSite !== null) {
      const after =
        ticks >= stateSite.expireTick ? null : this.stepSite(stateSite, ticks);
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
    this.setSites(sites);
  }

  private newSite(
    kind: ZilkaSiteKind,
    tile: TileRef,
    ticks: number,
    activeTick: number,
    active: boolean,
    expireTick = 0,
  ): ZilkaSite {
    const map = this.mg.map();
    const isState = kind === "state";
    const site: ZilkaSite = {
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
      active,
      activeTick,
      expireTick,
      contested: false,
      radius: ZILKA.siteRadius,
    };
    {
      // Land tiles of the zone, for the contest check (The State too since
      // Zilka 12-16: nobody takes it while two enemies border it)
      const r = ZILKA.siteRadius;
      const zone: TileRef[] = [];
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const x = site.x + dx;
          const y = site.y + dy;
          if (!map.isValidCoord(x, y)) continue;
          const t = map.ref(x, y);
          if (map.isLand(t)) zone.push(t);
        }
      }
      this.zones.set(site.id, zone);
    }
    return site;
  }

  /** A player (not a tribe) by smallID, else null. */
  private side(id: number): Player | null {
    if (id === 0) return null;
    const p = this.mg.playerBySmallID(id);
    return p.isPlayer() && p.type() !== PlayerType.Bot ? (p as Player) : null;
  }

  /**
   * Contested: the side on the site's tile and another side that is not its
   * friend (team mate or ally) both own land in the zone. THE STATE goes to
   * one player only, so there allies contest each other too (Zilka 12-19: two
   * allies shared it and one of them got everything); team mates do not.
   */
  private isContested(site: ZilkaSite, centerOwner: Player | null): boolean {
    if (centerOwner === null) return false;
    const zone = this.zones.get(site.id);
    if (zone === undefined) return false;
    const map = this.mg.map();
    const me = centerOwner.smallID();
    const checked = new Set<number>();
    for (const t of zone) {
      const o = map.ownerID(t);
      if (o === 0 || o === me || checked.has(o)) continue;
      checked.add(o);
      const other = this.side(o);
      if (other === null) continue;
      const shares =
        site.kind === "state"
          ? centerOwner.isOnSameTeam(other)
          : centerOwner.isFriendly(other);
      if (!shares) return true;
    }
    return false;
  }

  /** One second of an active site. Returns the same object when nothing changed, null when it is gone. */
  private stepSite(site: ZilkaSite, ticks: number): ZilkaSite | null {
    const owner = this.mg.owner(site.tile);
    const ownerId =
      owner.isPlayer() && owner.type() !== PlayerType.Bot ? owner.smallID() : 0;
    const centerOwner = ownerId === 0 ? null : (owner as Player);
    const contested = this.isContested(site, centerOwner);
    let { holder, capturer, progress } = site;
    if (holder !== 0 && ownerId !== holder) holder = 0; // lost the flag
    if (holder === 0) {
      if (ownerId === 0) {
        capturer = 0;
        progress = 0;
      } else if (capturer !== ownerId) {
        capturer = ownerId;
        progress = contested ? 0 : 1;
      } else if (!contested) {
        progress++; // contested: capturing pauses
      }
      if (ownerId !== 0 && !contested && progress >= site.need) {
        holder = ownerId;
        capturer = 0;
        progress = 0;
        if (site.kind === "state") {
          this.grantState(owner as Player, ticks);
          return null;
        }
      }
    }
    if (
      holder === site.holder &&
      capturer === site.capturer &&
      progress === site.progress &&
      contested === site.contested
    ) {
      return site;
    }
    return { ...site, holder, capturer, progress, contested };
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
    // Lobby start points: a site there would block the spawn
    if (this.startPoints.length > 0) {
      const ban = zilkaSpawnBanRadius(this.mg.width(), this.mg.height()) + 10;
      for (const s of this.startPoints) {
        const dx = s.x - x;
        const dy = s.y - y;
        if (dx * dx + dy * dy < ban * ban) return false;
      }
    }
    return true;
  }

  /**
   * Finished defense posts of the Tank, silos of the Scientist and radars of
   * the Saboteur join the rail network like cities when a factory is in range.
   */
  private railCommanderBuildings(): void {
    const mg = this.mg;
    if (mg.config().isUnitDisabled(UnitType.Factory)) return;
    const range = mg.config().trainStationMaxRange();
    for (const p of mg.players()) {
      const type = commanderBuilding(p.zilka()?.commander);
      if (type === null || !p.isAlive()) continue;
      for (const u of p.units(type)) {
        if (u.isUnderConstruction() || u.hasTrainStation()) continue;
        if (!mg.hasUnitNearby(u.tile(), range, UnitType.Factory)) continue;
        mg.addExecution(new TrainStationExecution(u));
      }
    }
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
      const edge = Math.min(
        ZILKA.siteRadius + 2,
        Math.floor(Math.min(w, h) / 4),
      );
      const t = map.ref(
        rand.nextInt(edge, w - edge),
        rand.nextInt(edge, h - edge),
      );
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

  /**
   * On the second largest player's land, close to the largest but far enough
   * that nobody else's land is in its zone: on the shared border the leader
   * mostly got it (Bembe 12-26).
   */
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
      const fid = first.smallID();
      for (const t of second.borderTiles()) {
        if (!map.isLand(t)) continue;
        for (const n of map.neighbors(t)) {
          if (map.ownerID(n) === fid) {
            border.push(t);
            break;
          }
        }
      }
      if (border.length > 0) {
        border.sort((a, b) => a - b);
        const middle = border[Math.floor(border.length / 2)];
        return this.quietTileNear(middle, second) ?? middle;
      }
      // Not neighbours: the second's border tile closest to the first
      const target = first.spawnTile() ?? null;
      let best: TileRef | null = null;
      let bestD = Infinity;
      if (target !== null) {
        for (const t of second.borderTiles()) {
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
    for (const t of (second ?? first).borderTiles()) {
      if (map.isLand(t)) return t;
    }
    return null;
  }

  /**
   * The owner's land tile closest to `from` whose site zone holds no other
   * player's land, null when there is none nearby (a small country).
   */
  private quietTileNear(from: TileRef, owner: Player): TileRef | null {
    const map = this.mg.map();
    const reach = ZILKA.siteRadius * 4;
    const cx = map.x(from);
    const cy = map.y(from);
    const near: { t: TileRef; d: number }[] = [];
    for (let y = Math.max(0, cy - reach); y <= cy + reach; y++) {
      if (y >= map.height()) break;
      for (let x = Math.max(0, cx - reach); x <= cx + reach; x++) {
        if (x >= map.width()) break;
        const t = map.ref(x, y);
        if (map.ownerID(t) !== owner.smallID() || !map.isLand(t)) continue;
        near.push({ t, d: (x - cx) * (x - cx) + (y - cy) * (y - cy) });
      }
    }
    near.sort((a, b) => a.d - b.d || a.t - b.t);
    for (const { t } of near) {
      if (this.isQuiet(t, owner)) return t;
    }
    return null;
  }

  /** No land of another player (tribes aside) within the site radius. */
  private isQuiet(tile: TileRef, owner: Player): boolean {
    const map = this.mg.map();
    const r = ZILKA.siteRadius;
    const cx = map.x(tile);
    const cy = map.y(tile);
    for (let y = Math.max(0, cy - r); y <= cy + r; y++) {
      if (y >= map.height()) break;
      for (let x = Math.max(0, cx - r); x <= cx + r; x++) {
        if (x >= map.width()) break;
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r * r) continue;
        const o = map.ownerID(map.ref(x, y));
        if (o !== owner.smallID() && this.side(o) !== null) return false;
      }
    }
    return true;
  }

  // -------------------------------------------------------------- players

  private updatePlayers(): void {
    const refinery = new Set<number>();
    const barracks = new Set<number>();
    for (const s of this.sites) {
      if (s.holder === 0 || !s.active || s.contested) continue;
      if (s.kind === "refinery") refinery.add(s.holder);
      if (s.kind === "barracks") barracks.add(s.holder);
    }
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
      patchZilka(p, patch);
      if (p.type() === PlayerType.Nation && alive) this.nationUltimate(p);
    }
  }

  /**
   * A nation fires its ultimate when it helps (Zilka 12-21 "make nations more
   * intelligent"): the Warlord's troops when it is attacked or low on troops,
   * the Saboteur's freeze on whoever attacks it hardest, else on the enemy it
   * is attacking, else on the strongest enemy next to it.
   */
  private nationUltimate(p: Player): void {
    const z = p.zilka();
    if (z === null || !z.ultUnlocked || z.ultReadyTick > this.mg.ticks()) {
      return;
    }
    if (ultimateIsPassive(z.commander)) return;
    if (z.commander === Commander.Warlord) {
      const attacked = p
        .incomingAttacks()
        .some((a) => !p.isFriendly(a.attacker()));
      const low =
        p.troops() < this.mg.config().maxTroops(p) * NATION_WARLORD_LOW_TROOPS;
      if (attacked || low) useUltimate(this.mg, p, null);
      return;
    }
    const target = ultimateNeedsTarget(z.commander)
      ? nationSabotageTarget(this.mg, p)
      : null;
    if (ultimateNeedsTarget(z.commander) && target === null) return;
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
        if (ship.level() < COMMANDERS.pirate.samShipLevel) continue;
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
