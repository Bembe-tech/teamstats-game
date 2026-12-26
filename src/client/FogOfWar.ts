// TeamStats.Pro: Fog of War (lobby option `fogOfWar`).
//
// The game itself is unchanged: every browser still simulates everything.
// This only decides what the local player is SHOWN. Each tick it works out
// which parts of the map the player (and allies/teammates) can see, then
// filters the FrameData before it goes to the renderer:
//   - vision: a band around friendly land, bigger circles around friendly
//     units (warships and SAMs see far, so scouting with ships pays off);
//     the band grows with the player's size and upgraded structures
//     (higher level) see further;
//   - a band along the railroad network connected to friendly land (rails
//     into other countries too), moving trains see around them;
//   - territory outside vision shows what was last seen there ("memory");
//   - enemy units, structures, names, trails and attack effects outside
//     vision are hidden; nuke detonations stay visible (a flash on the
//     horizon), incoming nukes only once they fly into vision;
//   - a dark overlay (drawn by drawOverlay on a 2D canvas over the map)
//     covers everything outside vision.
//   - spawn phase: other players are hidden everywhere (no dark overlay,
//     the map stays readable for picking a spot);
//   - a player attacking you (land attack on you right now) shows only
//     their troop count in the HUD (hover box, player panel, attacks list);
//     gold, buildings and their land stay hidden;
//   - a finished Radar of the player's own (engine-lib game/Radar.ts): level 1
//     shows the whole land of every neighbour, level 2 (the Saboteur: 1) the whole map. Gold,
//     troops and buildings of others stay hidden in the HUD;
//   - the player's OWN nukes (not allies') light up the sky around them in
//     flight, and the blast area stays visible for a few seconds after the
//     detonation, then goes back under the fog.
// No fog for spectators or after the player died (except in Commanders &
// Buffs: there it stays until the game ends).

import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { radarFullMapLevel } from "@openfront/engine-lib/game/ZilkaMode";
import { FALLOUT_BIT, OWNER_MASK } from "./render/gl/utils/TileCodec";
import type {
  AttackRingInput,
  FrameData,
  NameEntry,
  NukeTelegraphData,
  UnitState,
} from "./render/types";
import { STRUCTURE_TYPES } from "./render/types/UnitType";
import type { GameView, PlayerView } from "./view";

const CELL = 4; // vision grid cell size in tiles
// Game updates between two vision recomputes (10 updates = 1 s).
const VISION_EVERY = 3;
// Updates between two leaderboard (seen players) scans: 1 s.
const SEEN_EVERY = 10;
// Updates between two full rebuilds of the friendly-land counts (a safety
// net in case an update's changed tiles were missed): 10 s.
const COUNTS_REBUILD_EVERY = 100;
const LAND_VISION = 22; // tiles of vision beyond friendly land
// Bigger countries see further: land vision x(1 + sqrt(own tiles) / SIZE_VISION_TILES),
// at most x2 (about 2k tiles: x1.1, 50k: x1.5, 200k+: x2).
const SIZE_VISION_TILES = 450;
const SIZE_VISION_MAX = 2;
// Upgraded structures see further: +25% vision per level above 1, at most x2.
const LEVEL_VISION_STEP = 0.25;
const LEVEL_VISION_MAX = 2;
// Tiles of vision along the railroad network connected to friendly land
// (rails that reach into other countries count too).
const RAIL_VISION = 12;
const FOG_ALPHA = 150; // 0-255 darkness outside vision

// Vision radius (tiles) of friendly units and structures.
const UNIT_VISION: Record<string, number> = {
  [UnitType.Warship]: 70,
  [UnitType.TransportShip]: 26,
  [UnitType.TradeShip]: 20,
  [UnitType.Train]: 18,
  [UnitType.Port]: 45,
  [UnitType.SAMLauncher]: 75,
  [UnitType.DefensePost]: 45,
  [UnitType.MissileSilo]: 35,
  [UnitType.City]: 35,
  [UnitType.Factory]: 30,
  [UnitType.Radar]: 75,
};

// Own nukes: vision around the missile in flight, and around the blast for
// NUKE_REVEAL_TICKS after it detonates (radius by bomb type, in tiles).
const NUKE_FLIGHT_VISION = 30;
// Own transport boat: vision around the spot it sails to
const BOAT_TARGET_VISION = 22;
const NUKE_REVEAL_TICKS = 60; // 6 s at 10 ticks/s
// Commanders & Buffs: the silo a nuke on you came from
const SILO_REVEAL_TICKS = 300; // 30 s
const SILO_REVEAL_RADIUS = 30;
const NUKE_BLAST_VISION: Record<string, number> = {
  [UnitType.AtomBomb]: 45,
  [UnitType.HydrogenBomb]: 110,
  [UnitType.MIRVWarhead]: 30,
};

const NUKES = new Set<string>([
  UnitType.AtomBomb,
  UnitType.HydrogenBomb,
  UnitType.MIRV,
  UnitType.MIRVWarhead,
]);

export class FogOfWar {
  /** The running game's fog, for HUD parts (leaderboard, hover info). */
  static current: FogOfWar | null = null;
  /** Commanders & Buffs: x2 in the mode, x4 with THE STATE (set by ZilkaOverlay). */
  visionMult = 1;
  private lastVisionMult = 1;
  // Land vision bonus for the local player's size (see SIZE_VISION_TILES).
  private sizeMult = 1;
  private sinceVision = 0;

  private readonly seenPlayers = new Uint8Array(OWNER_MASK + 1);
  private readonly cw: number;
  private readonly ch: number;
  private readonly vis: Uint8Array; // 1 = cell visible this tick
  private readonly prevVis: Uint8Array;
  // Vision from own land only (recomputed every VISION_EVERY updates).
  private readonly landVis: Uint8Array;
  private readonly dist: Uint16Array;
  // Railroad network (cells): 1 = has rail, 2 = connected to friendly land.
  private readonly railCell: Uint8Array;
  private readonly railQueue: Int32Array;
  // Cells with at least one rail tile (rebuilt only when rails change).
  private readonly railHas: Uint8Array;
  private railHasValid = false;
  // Friendly tiles per cell, kept up to date from each update's changed
  // tiles, so land vision does not scan the whole map.
  private readonly friendlyTile: Uint8Array;
  private readonly friendlyCount: Uint8Array;
  private countsValid = false;
  private sinceCounts = 0;
  private friendKey = "";
  private sinceSeen = 0;
  // Own Radar: 0 none, else its best level; cells of the neighbours' land
  private radarLevel = 0;
  // Radar level that shows the whole map (Saboteur 1, others 2)
  private fullMapLevel = 2;
  private readonly radarVis: Uint8Array;
  private sinceRadar = 0;
  // Which enemy structures were shown last update (count + id sum), so the
  // renderer rebuilds structures only when that set changes.
  private shownStructCount = -1;
  private shownStructSum = 0;
  private readonly fogTile: Uint16Array; // what the renderer gets
  private readonly fogTrail: Uint16Array;
  // Railroads as last seen (rails in the fog stay as they were when you saw them)
  private readonly fogRail: Uint8Array;
  private railChanged = false;
  private readonly friendly = new Uint8Array(OWNER_MASK + 1);
  // Players with an attack on the local player right now (troops shown)
  private readonly attackers = new Uint8Array(OWNER_MASK + 1);
  private initialized = false;
  private mySmallID = 0;
  private spawnPhase = false;
  // Blasts of the player's own nukes still in view: tile x, y, radius, until tick
  private reveals: { x: number; y: number; r: number; until: number }[] = [];
  private wasActive = false;

  private readonly image: HTMLCanvasElement;
  private readonly soft: HTMLCanvasElement;
  private readonly imageData: ImageData;
  private overlay: HTMLCanvasElement | null = null;
  private overlayCtx: CanvasRenderingContext2D | null = null;
  private lastCam = "";
  private imageDirty = true;

  constructor(
    private readonly w: number,
    private readonly h: number,
  ) {
    this.cw = Math.ceil(w / CELL);
    this.ch = Math.ceil(h / CELL);
    const n = this.cw * this.ch;
    this.vis = new Uint8Array(n);
    this.prevVis = new Uint8Array(n);
    this.landVis = new Uint8Array(n);
    this.dist = new Uint16Array(n);
    this.radarVis = new Uint8Array(n);
    this.railCell = new Uint8Array(n);
    this.railQueue = new Int32Array(n);
    this.railHas = new Uint8Array(n);
    this.friendlyTile = new Uint8Array(w * h);
    this.friendlyCount = new Uint8Array(n);
    this.fogTile = new Uint16Array(w * h);
    this.fogTrail = new Uint16Array(w * h);
    this.fogRail = new Uint8Array(w * h);
    this.image = document.createElement("canvas");
    this.image.width = this.cw;
    this.image.height = this.ch;
    this.imageData = new ImageData(this.cw, this.ch);
    this.soft = document.createElement("canvas");
    this.soft.width = this.cw;
    this.soft.height = this.ch;
  }

  /** False when the HUD may show this tile's owner and units. */
  hidesTile(ref: number): boolean {
    return this.wasActive && this.vis[this.cellOf(ref)] !== 1;
  }

  /** False when the leaderboard may list this player. */
  hidesPlayer(smallID: number): boolean {
    return this.wasActive && this.seenPlayers[smallID & OWNER_MASK] !== 1;
  }

  /**
   * True when the HUD must not show this player's numbers (gold, troops,
   * max troops, buildings): fog is on and the player is not you or a friend.
   */
  hidesStatsOf(smallID: number): boolean {
    // A radar that shows the whole map shows the numbers too (Zilka 12-21)
    if (this.radarLevel >= this.fullMapLevel) return false;
    return this.wasActive && this.friendly[smallID & OWNER_MASK] !== 1;
  }

  /**
   * True when the HUD may show this player's troop count: no fog, a friend,
   * or a player whose attack on you is going on right now.
   */
  showsTroopsOf(smallID: number): boolean {
    return (
      !this.hidesStatsOf(smallID) || this.attackers[smallID & OWNER_MASK] === 1
    );
  }

  /** True while the fog is shown (drawOverlay draws only then). */
  active(): boolean {
    return this.wasActive;
  }

  private cellOf(ref: number): number {
    const x = ref % this.w;
    const y = (ref / this.w) | 0;
    return ((y / CELL) | 0) * this.cw + ((x / CELL) | 0);
  }

  private visibleXY(x: number, y: number): boolean {
    const cx = (x / CELL) | 0;
    const cy = (y / CELL) | 0;
    if (cx < 0 || cy < 0 || cx >= this.cw || cy >= this.ch) return false;
    return this.vis[cy * this.cw + cx] === 1;
  }

  private anyFriendAlive(gameView: GameView, me: PlayerView): boolean {
    if (me.isAlive()) return true;
    for (const p of gameView.playerViews()) {
      if (p !== me && p.isAlive() && me.isFriendly(p)) return true;
    }
    return false;
  }

  private shouldFog(gameView: GameView): boolean {
    if (!gameView.config().fogOfWar?.()) return false;
    const me = gameView.myPlayer();
    // The host who chose Spectate in their own lobby watches the whole map
    if (
      me === null &&
      (globalThis as { tspHostSpectate?: string }).tspHostSpectate ===
        gameView.gameID()
    ) {
      return false;
    }
    // Commanders & Buffs (by Zilka): the fog stays for spectators and dead
    // players (no full map to pass on to the living), until the game is over.
    // Dead players still see what their team / allies see; once the whole
    // team (and every ally) is dead there is nobody to tell, so they get the
    // full map like a spectator (Zilka 12-16).
    if (gameView.config().zilkaMode?.() && !gameView.gameOver()) {
      if (me === null || gameView.inSpawnPhase() || !me.hasSpawned()) {
        return true;
      }
      return this.anyFriendAlive(gameView, me);
    }
    if (me === null) return false;
    // In the spawn phase the player has no land yet: still fogged (spawns hidden)
    return gameView.inSpawnPhase() || me.isAlive();
  }

  /** Keeps railHas right after these rail tiles changed. */
  private updateRailCells(rails: Uint8Array, changed: readonly number[]) {
    if (!this.railHasValid) return;
    for (const ref of changed) {
      const c = this.cellOf(ref);
      if (rails[ref] !== 0) {
        this.railHas[c] = 1;
        continue;
      }
      // A rail is gone: is there another one in its cell?
      this.railHas[c] = 0;
      const x0 = (c % this.cw) * CELL;
      const y0 = ((c / this.cw) | 0) * CELL;
      for (let y = y0; y < Math.min(y0 + CELL, this.h); y++) {
        for (let x = x0; x < Math.min(x0 + CELL, this.w); x++) {
          if (rails[y * this.w + x] !== 0) this.railHas[c] = 1;
        }
      }
    }
  }

  /** Returns the FrameData the local player is allowed to see. */
  filter(gameView: GameView, frame: FrameData): FrameData {
    if (!this.shouldFog(gameView)) {
      if (!this.wasActive) return frame;
      // Fog just lifted (death, end of game): show the real map again.
      this.wasActive = false;
      this.railHasValid = false;
      this.imageDirty = true;
      return {
        ...frame,
        changedTiles: null,
        structuresDirty: true,
        railroadDirty: true,
      };
    }
    this.wasActive = true;

    this.updateFriendly(gameView);
    this.updateCounts(frame);
    // The rail tiles to look at this tick, null = all of them. A full-map
    // scan on every tick of a rail's building animation made big maps stutter.
    const changedRails =
      frame.changedTiles === null ? null : (frame.changedRailTiles ?? null);
    if (frame.changedTiles === null) this.railHasValid = false;
    else if (frame.railroadDirty) {
      if (changedRails === null) this.railHasValid = false;
      else this.updateRailCells(frame.railroadState, changedRails);
    }
    const wasSpawn = this.spawnPhase;
    this.spawnPhase = gameView.inSpawnPhase();
    if (wasSpawn !== this.spawnPhase) {
      this.imageDirty = true;
      this.sinceSeen = 0;
    }
    this.trackOwnNukeBlasts(frame);
    this.trackEnemySilos(frame);
    // Land vision is two full-map scans: worked out every VISION_EVERY
    // updates (0.3 s), at once when the spawn phase ends or the range
    // changes. Units, boats, nukes and blasts are added on every update.
    const recompute =
      !this.initialized ||
      wasSpawn !== this.spawnPhase ||
      this.visionMult !== this.lastVisionMult ||
      ++this.sinceVision >= VISION_EVERY;
    if (recompute) {
      this.sinceVision = 0;
      this.lastVisionMult = this.visionMult;
    }
    this.prevVis.set(this.vis);
    this.computeVision(frame, recompute);

    const tiles = frame.tileState;
    const trails = frame.trailState;
    const rails = frame.railroadState;
    const friendly = this.friendly;
    const full = !this.initialized || frame.changedTiles === null;
    const changed: number[] = [];
    let trailMin = frame.trailDirtyRowMin;
    let trailMax = frame.trailDirtyRowMax;
    let flipped = false;

    if (full) {
      for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i];
        const seen = this.vis[this.cellOf(i)] === 1;
        this.fogTile[i] =
          seen || friendly[t & OWNER_MASK] ? t : t & FALLOUT_BIT;
        this.fogTrail[i] = seen ? trails[i] : 0;
        this.fogRail[i] = seen ? rails[i] : 0;
      }
      this.initialized = true;
      flipped = true;
    } else {
      for (const ref of frame.changedTiles!) {
        const t = tiles[ref];
        // Own land that was lost is always known too: a moved spawn must not
        // leave its old circle in the fog memory.
        if (
          (this.vis[this.cellOf(ref)] === 1 ||
            friendly[t & OWNER_MASK] ||
            friendly[this.fogTile[ref] & OWNER_MASK]) &&
          this.fogTile[ref] !== t
        ) {
          this.fogTile[ref] = t;
          changed.push(ref);
        }
      }
      // Cells that came into or went out of vision.
      for (let c = 0; c < this.vis.length; c++) {
        if (this.vis[c] === this.prevVis[c]) continue;
        flipped = true;
        const nowSeen = this.vis[c] === 1;
        const cx = (c % this.cw) * CELL;
        const cy = ((c / this.cw) | 0) * CELL;
        const x1 = Math.min(cx + CELL, this.w);
        const y1 = Math.min(cy + CELL, this.h);
        for (let y = cy; y < y1; y++) {
          for (let x = cx; x < x1; x++) {
            const i = y * this.w + x;
            if (nowSeen && this.fogTile[i] !== tiles[i]) {
              this.fogTile[i] = tiles[i];
              changed.push(i);
            }
            this.fogTrail[i] = nowSeen ? trails[i] : 0;
            if (nowSeen && this.fogRail[i] !== rails[i]) {
              this.fogRail[i] = rails[i];
              this.railChanged = true;
            }
          }
        }
        if (trailMax < trailMin) {
          trailMin = cy;
          trailMax = y1 - 1;
        } else {
          trailMin = Math.min(trailMin, cy);
          trailMax = Math.max(trailMax, y1 - 1);
        }
      }
      // Trail rows the game changed this tick: copy only what is in vision.
      if (frame.trailDirtyRowMax >= frame.trailDirtyRowMin) {
        for (
          let y = Math.max(0, frame.trailDirtyRowMin);
          y <= Math.min(this.h - 1, frame.trailDirtyRowMax);
          y++
        ) {
          const row = ((y / CELL) | 0) * this.cw;
          for (let x = 0; x < this.w; x++) {
            const i = y * this.w + x;
            this.fogTrail[i] =
              this.vis[row + ((x / CELL) | 0)] === 1 ? trails[i] : 0;
          }
        }
      }
    }
    // Rails built or removed this tick: only where the player can see.
    if (!full && frame.railroadDirty && changedRails !== null) {
      for (const i of changedRails) {
        if (this.fogRail[i] !== rails[i] && this.vis[this.cellOf(i)] === 1) {
          this.fogRail[i] = rails[i];
          this.railChanged = true;
        }
      }
    } else if (!full && frame.railroadDirty) {
      const { w, h, cw, vis, fogRail } = this;
      for (let y = 0; y < h; y++) {
        const rowCell = ((y / CELL) | 0) * cw;
        const rowTile = y * w;
        for (let x = 0; x < w; x++) {
          const i = rowTile + x;
          if (
            fogRail[i] !== rails[i] &&
            vis[rowCell + ((x / CELL) | 0)] === 1
          ) {
            fogRail[i] = rails[i];
            this.railChanged = true;
          }
        }
      }
    }
    const railroadDirty = full || this.railChanged;
    this.railChanged = false;
    const revealedRailTiles = frame.revealedRailTiles.filter(
      (r) => this.vis[this.cellOf(r)] === 1,
    );
    if (flipped) this.imageDirty = true;

    // Units: friendly ones always, others only inside vision.
    const units = new Map<number, UnitState>();
    let enemyNukeSeen = false;
    let structCount = 0;
    let structSum = 0;
    for (const [id, u] of frame.units) {
      if (
        friendly[u.ownerID & OWNER_MASK] ||
        this.vis[this.cellOf(u.pos)] === 1
      ) {
        units.set(id, u);
        if (
          !friendly[u.ownerID & OWNER_MASK] &&
          STRUCTURE_TYPES.has(u.unitType)
        ) {
          structCount++;
          structSum = (structSum + id * 2654435761) >>> 0;
        }
        if (NUKES.has(u.unitType) && !friendly[u.ownerID & OWNER_MASK]) {
          enemyNukeSeen = true;
        }
      }
    }

    // Vision moving over empty land must not rebuild every structure.
    const structsChanged =
      structCount !== this.shownStructCount ||
      structSum !== this.shownStructSum;
    this.shownStructCount = structCount;
    this.shownStructSum = structSum;

    const deadUnits = frame.events.deadUnits.filter(
      (d) =>
        friendly[d.ownerSmallID & OWNER_MASK] ||
        (NUKES.has(d.unitType) && d.reachedTarget) ||
        this.vis[this.cellOf(d.pos)] === 1,
    );
    const conquestEvents = frame.events.conquestEvents.filter((e) =>
      this.visibleXY(e.x, e.y),
    );
    const bonusEvents = frame.events.bonusEvents.filter(
      (e) =>
        friendly[e.smallID & OWNER_MASK] || this.vis[this.cellOf(e.tile)] === 1,
    );
    const attackRings: AttackRingInput[] = frame.attackRings.filter((r) =>
      this.visibleXY(r.x, r.y),
    );
    const nukeTelegraphs: NukeTelegraphData[] = frame.nukeTelegraphs.filter(
      (t) => t.relation !== 2 || enemyNukeSeen,
    );

    const names = new Map<string, NameEntry>();
    for (const [key, n] of frame.names) {
      let small = 0;
      try {
        small = gameView.player(n.playerID).smallID();
      } catch {
        // player not known yet: treat as not friendly
      }
      if (friendly[small] || this.visibleXY(n.x, n.y)) names.set(key, n);
    }

    return {
      ...frame,
      tileState: this.fogTile,
      trailState: this.fogTrail,
      railroadState: this.fogRail,
      railroadDirty,
      revealedRailTiles,
      changedTiles: full ? null : changed,
      trailDirtyRowMin: trailMin,
      trailDirtyRowMax: trailMax,
      units,
      structuresDirty: frame.structuresDirty || full || structsChanged,
      events: { ...frame.events, deadUnits, conquestEvents, bonusEvents },
      attackRings,
      nukeTelegraphs,
      names,
    };
  }

  // Detonations of the player's own nukes this tick start a reveal; old ones expire.
  private trackOwnNukeBlasts(frame: FrameData): void {
    const tick = frame.tick;
    this.reveals = this.reveals.filter((b) => b.until > tick);
    for (const d of frame.events.deadUnits) {
      if ((d.ownerSmallID & OWNER_MASK) !== this.mySmallID) continue;
      if (!d.reachedTarget) continue;
      const r = NUKE_BLAST_VISION[d.unitType];
      if (r === undefined) continue;
      this.reveals.push({
        x: d.pos % this.w,
        y: (d.pos / this.w) | 0,
        r,
        until: tick + NUKE_REVEAL_TICKS,
      });
    }
  }

  /**
   * Commanders & Buffs (Zilka 12-16): a nuke launched at your side shows
   * where it came from: the launch spot (the silo) stays visible for
   * SILO_REVEAL_TICKS. Set by ZilkaOverlay.
   */
  revealEnemySilos = false;
  private launchesSeen = new Set<number>();

  private trackEnemySilos(frame: FrameData): void {
    if (!this.revealEnemySilos) return;
    const tick = frame.tick;
    const tiles = frame.tileState;
    for (const [id, u] of frame.units) {
      if (
        u.unitType !== UnitType.AtomBomb &&
        u.unitType !== UnitType.HydrogenBomb &&
        u.unitType !== UnitType.MIRV
      ) {
        continue;
      }
      if (this.launchesSeen.has(id)) continue;
      this.launchesSeen.add(id);
      if (this.friendly[u.ownerID & OWNER_MASK]) continue;
      const target = u.targetTile;
      if (target === null || target === undefined) continue;
      if (!this.friendly[tiles[target] & OWNER_MASK]) continue;
      // The first position we get is the launch spot, next to the silo
      this.reveals.push({
        x: u.pos % this.w,
        y: (u.pos / this.w) | 0,
        r: SILO_REVEAL_RADIUS,
        until: tick + SILO_REVEAL_TICKS,
      });
    }
    if (this.launchesSeen.size > 5000) this.launchesSeen.clear();
  }

  private updateFriendly(gameView: GameView): void {
    this.friendly.fill(0);
    this.attackers.fill(0);
    const me = gameView.myPlayer();
    if (me === null) return;
    for (const a of me.incomingAttacks()) {
      this.attackers[a.attackerID & OWNER_MASK] = 1;
    }
    this.mySmallID = me.smallID();
    this.fullMapLevel = radarFullMapLevel(me.zilka?.() ?? null);
    this.sizeMult = Math.min(
      SIZE_VISION_MAX,
      1 + Math.sqrt(me.numTilesOwned()) / SIZE_VISION_TILES,
    );
    this.friendly[me.smallID()] = 1;
    let key = `${me.smallID()}`;
    for (const p of gameView.playerViews()) {
      if (p !== me && me.isFriendly(p)) {
        this.friendly[p.smallID()] = 1;
        key += `,${p.smallID()}`;
      }
    }
    // New ally, broken alliance...: the friendly-land counts start over.
    if (key !== this.friendKey) {
      this.friendKey = key;
      this.countsValid = false;
    }
  }

  /** Keeps friendlyCount (friendly tiles per cell) in step with the map. */
  private updateCounts(frame: FrameData): void {
    const { friendly, friendlyTile, friendlyCount, w, h, cw } = this;
    const tiles = frame.tileState;
    if (
      !this.countsValid ||
      frame.changedTiles === null ||
      ++this.sinceCounts >= COUNTS_REBUILD_EVERY
    ) {
      this.countsValid = true;
      this.sinceCounts = 0;
      friendlyCount.fill(0);
      for (let y = 0; y < h; y++) {
        const rowCell = ((y / CELL) | 0) * cw;
        const rowTile = y * w;
        for (let x = 0; x < w; x++) {
          const f = friendly[tiles[rowTile + x] & OWNER_MASK];
          friendlyTile[rowTile + x] = f;
          if (f) friendlyCount[rowCell + ((x / CELL) | 0)]++;
        }
      }
      return;
    }
    for (const ref of frame.changedTiles) {
      const f = friendly[tiles[ref] & OWNER_MASK];
      if (f === friendlyTile[ref]) continue;
      friendlyTile[ref] = f;
      const c = this.cellOf(ref);
      if (f) friendlyCount[c]++;
      else friendlyCount[c]--;
    }
  }

  // Chamfer distance (3/4 weights, in cells) from friendly land, then
  // circles around friendly units.
  private computeVision(frame: FrameData, land: boolean): void {
    const friendly = this.friendly;
    const tiles = frame.tileState;
    if (this.spawnPhase) {
      // Picking a spawn: no vision at all, so no other player shows anywhere
      // (own land is always shown, see filter()).
      this.vis.fill(0);
      this.seenPlayers.fill(0);
      this.seenPlayers.set(friendly);
      return;
    }
    if (land) {
      this.computeLandVision();
      this.addRailVision(frame.railroadState);
    }
    this.vis.set(this.landVis);
    this.stampUnits(frame);
    this.applyRadar(frame);
    // The leaderboard only needs to know who is in sight once a second.
    if (this.sinceSeen === 0 || ++this.sinceSeen >= SEEN_EVERY) {
      this.sinceSeen = 1;
      this.computeSeenPlayers(tiles);
    }
  }

  /** Level 1: the neighbours' land (found again once a second), 2: also their neighbours', fullMapLevel: everything. */
  private applyRadar(frame: FrameData): void {
    let level = 0;
    for (const u of frame.units.values()) {
      if (
        u.unitType === UnitType.Radar &&
        (u.ownerID & OWNER_MASK) === this.mySmallID &&
        !u.underConstruction &&
        u.level > level
      ) {
        level = u.level;
      }
    }
    const changed = level !== this.radarLevel;
    this.radarLevel = level;
    if (level === 0) return;
    if (level >= this.fullMapLevel) {
      this.vis.fill(1);
      return;
    }
    if (changed || ++this.sinceRadar >= SEEN_EVERY) {
      this.sinceRadar = 0;
      this.findNeighbourLand(frame.tileState);
    }
    for (let i = 0; i < this.vis.length; i++) {
      if (this.radarVis[i] === 1) this.vis[i] = 1;
    }
  }

  private findNeighbourLand(tiles: FrameData["tileState"]): void {
    const { w, h, cw, mySmallID: me, radarVis } = this;
    const neighbour = new Uint8Array(OWNER_MASK + 1);
    const n = w * h;
    for (let i = 0; i < n; i++) {
      if ((tiles[i] & OWNER_MASK) !== me) continue;
      const x = i % w;
      if (x > 0) neighbour[tiles[i - 1] & OWNER_MASK] = 1;
      if (x < w - 1) neighbour[tiles[i + 1] & OWNER_MASK] = 1;
      if (i >= w) neighbour[tiles[i - w] & OWNER_MASK] = 1;
      if (i + w < n) neighbour[tiles[i + w] & OWNER_MASK] = 1;
    }
    neighbour[0] = 0; // free land and water
    neighbour[me] = 0;
    // Level 2: also the neighbours' neighbours (Zilka 12-22)
    if (this.radarLevel >= 2) {
      const ring2 = neighbour.slice();
      for (let i = 0; i < n; i++) {
        if (neighbour[tiles[i] & OWNER_MASK] !== 1) continue;
        const x = i % w;
        if (x > 0) ring2[tiles[i - 1] & OWNER_MASK] = 1;
        if (x < w - 1) ring2[tiles[i + 1] & OWNER_MASK] = 1;
        if (i >= w) ring2[tiles[i - w] & OWNER_MASK] = 1;
        if (i + w < n) ring2[tiles[i + w] & OWNER_MASK] = 1;
      }
      ring2[0] = 0;
      neighbour.set(ring2);
    }
    radarVis.fill(0);
    for (let y = 0; y < h; y++) {
      const rowCell = ((y / CELL) | 0) * cw;
      const rowTile = y * w;
      for (let x = 0; x < w; x++) {
        if (neighbour[tiles[rowTile + x] & OWNER_MASK] === 1)
          radarVis[rowCell + ((x / CELL) | 0)] = 1;
      }
    }
  }

  /**
   * Vision along the railroad network that touches friendly land: rail cells
   * on friendly land are the seeds, the network is followed from there
   * (also across other countries), and every cell within RAIL_VISION tiles
   * of it is added to landVis.
   */
  private addRailVision(rails: FrameData["railroadState"]): void {
    const { cw, ch, w, h, railCell, railHas, friendlyCount } = this;
    const { railQueue: q, dist } = this;
    if (!this.railHasValid) {
      // Rails changed: find the cells that hold rails (one full-map scan).
      this.railHasValid = true;
      railHas.fill(0);
      for (let y = 0; y < h; y++) {
        const rowCell = ((y / CELL) | 0) * cw;
        const rowTile = y * w;
        for (let x = 0; x < w; x++) {
          if (rails[rowTile + x] !== 0) railHas[rowCell + ((x / CELL) | 0)] = 1;
        }
      }
    }
    let head = 0;
    let tail = 0;
    for (let c = 0; c < railHas.length; c++) {
      if (railHas[c] === 0) {
        railCell[c] = 0;
      } else if (friendlyCount[c] > 0) {
        railCell[c] = 2;
        q[tail++] = c;
      } else {
        railCell[c] = 1;
      }
    }
    if (tail === 0) return;
    // Follow the network (8 neighbours, in cells).
    while (head < tail) {
      const c = q[head++];
      const cx = c % cw;
      const cy = (c / cw) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= ch) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          if (nx < 0 || nx >= cw) continue;
          const n = ny * cw + nx;
          if (railCell[n] === 1) {
            railCell[n] = 2;
            q[tail++] = n;
          }
        }
      }
    }
    for (let i = 0; i < dist.length; i++)
      dist[i] = railCell[i] === 2 ? 0 : 0xffff;
    this.chamfer();
    const limit = Math.round(((RAIL_VISION * this.visionMult) / CELL) * 3);
    for (let i = 0; i < dist.length; i++) {
      if (dist[i] <= limit) this.landVis[i] = 1;
    }
  }

  // Two-pass chamfer distance (3/4 weights) over the cell grid in `dist`
  // (0 = seed, 0xffff = not reached yet).
  private chamfer(): void {
    const { cw, ch, dist } = this;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        let d = dist[i];
        if (d === 0) continue;
        if (x > 0) d = Math.min(d, dist[i - 1] + 3);
        if (y > 0) {
          d = Math.min(d, dist[i - cw] + 3);
          if (x > 0) d = Math.min(d, dist[i - cw - 1] + 4);
          if (x < cw - 1) d = Math.min(d, dist[i - cw + 1] + 4);
        }
        dist[i] = d;
      }
    }
    for (let y = ch - 1; y >= 0; y--) {
      for (let x = cw - 1; x >= 0; x--) {
        const i = y * cw + x;
        let d = dist[i];
        if (d === 0) continue;
        if (x < cw - 1) d = Math.min(d, dist[i + 1] + 3);
        if (y < ch - 1) {
          d = Math.min(d, dist[i + cw] + 3);
          if (x < cw - 1) d = Math.min(d, dist[i + cw + 1] + 4);
          if (x > 0) d = Math.min(d, dist[i + cw - 1] + 4);
        }
        dist[i] = d;
      }
    }
  }

  // Chamfer distance (3/4 weights, in cells) from friendly land.
  private computeLandVision(): void {
    const { dist, friendlyCount } = this;
    for (let i = 0; i < dist.length; i++) {
      dist[i] = friendlyCount[i] > 0 ? 0 : 0xffff;
    }
    this.chamfer();
    const limit = Math.round(
      ((LAND_VISION * this.visionMult * this.sizeMult) / CELL) * 3,
    );
    for (let i = 0; i < dist.length; i++)
      this.landVis[i] = dist[i] <= limit ? 1 : 0;
  }

  private stampUnits(frame: FrameData): void {
    const { w, friendly } = this;

    // Own boats: where they will land (so you see what you sail into).
    for (const u of frame.units.values()) {
      if ((u.ownerID & OWNER_MASK) !== this.mySmallID) continue;
      if (u.unitType === UnitType.TransportShip && u.targetTile !== null) {
        this.stamp(
          u.targetTile % w,
          (u.targetTile / w) | 0,
          BOAT_TARGET_VISION,
        );
      }
    }
    // Own nukes: the missile in flight and its recent blasts.
    for (const u of frame.units.values()) {
      if ((u.ownerID & OWNER_MASK) !== this.mySmallID) continue;
      if (NUKES.has(u.unitType)) {
        this.stamp(u.pos % w, (u.pos / w) | 0, NUKE_FLIGHT_VISION);
      }
    }
    for (const b of this.reveals) this.stamp(b.x, b.y, b.r);

    for (const u of frame.units.values()) {
      if (!friendly[u.ownerID & OWNER_MASK]) continue;
      const r = UNIT_VISION[u.unitType];
      if (r === undefined) continue;
      const levelMult = Math.min(
        LEVEL_VISION_MAX,
        1 + LEVEL_VISION_STEP * Math.max(0, (u.level ?? 1) - 1),
      );
      this.stamp(u.pos % w, (u.pos / w) | 0, r * this.visionMult * levelMult);
    }
  }

  // Players with any land in vision (for the leaderboard).
  private computeSeenPlayers(tiles: FrameData["tileState"]): void {
    const { cw, ch, w, h, vis, friendlyCount } = this;
    const seen = this.seenPlayers;
    seen.set(this.friendly);
    // Only tiles in visible cells, and cells that are all friendly land
    // can be skipped.
    for (let cy = 0; cy < ch; cy++) {
      const y0 = cy * CELL;
      const y1 = Math.min(y0 + CELL, h);
      for (let cx = 0; cx < cw; cx++) {
        const c = cy * cw + cx;
        if (vis[c] !== 1 || friendlyCount[c] >= CELL * CELL) continue;
        const x0 = cx * CELL;
        const x1 = Math.min(x0 + CELL, w);
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const o = tiles[row + x] & OWNER_MASK;
            if (o !== 0) seen[o] = 1;
          }
        }
      }
    }
  }

  private stamp(tx: number, ty: number, radius: number): void {
    const { cw, ch } = this;
    const cx = tx / CELL;
    const cy = ty / CELL;
    const r = radius / CELL;
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(cw - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(ch - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        if (dx * dx + dy * dy <= r2) this.vis[y * cw + x] = 1;
      }
    }
  }

  /**
   * Draws the dark fog over the map. `centerX/centerY` = world tile at the
   * middle of the canvas, `scale` = CSS pixels per tile (the camera the
   * WebGL view uses this frame).
   */
  drawOverlay(
    glCanvas: HTMLCanvasElement,
    centerX: number,
    centerY: number,
    scale: number,
  ): void {
    if (this.overlay === null) {
      const c = document.createElement("canvas");
      c.style.cssText =
        "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none";
      glCanvas.insertAdjacentElement("afterend", c);
      this.overlay = c;
      this.overlayCtx = c.getContext("2d");
    }
    const ctx = this.overlayCtx!;
    const c = this.overlay;
    const cssW = glCanvas.clientWidth;
    const cssH = glCanvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (
      c.width !== Math.round(cssW * dpr) ||
      c.height !== Math.round(cssH * dpr)
    ) {
      c.width = Math.round(cssW * dpr);
      c.height = Math.round(cssH * dpr);
      this.lastCam = "";
    }
    if (!this.wasActive) {
      if (this.lastCam !== "off") {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, c.width, c.height);
        this.lastCam = "off";
      }
      return;
    }
    const cam = `${centerX.toFixed(2)},${centerY.toFixed(2)},${scale.toFixed(4)}`;
    if (!this.imageDirty && cam === this.lastCam) return;
    if (this.imageDirty) {
      const px = this.imageData.data;
      for (let i = 0; i < this.vis.length; i++) {
        px[i * 4 + 3] = this.spawnPhase || this.vis[i] === 1 ? 0 : FOG_ALPHA;
      }
      this.image.getContext("2d")!.putImageData(this.imageData, 0, 0);
      // Blur the cell grid a little so the fog edge is soft, not blocky.
      const sctx = this.soft.getContext("2d")!;
      sctx.clearRect(0, 0, this.cw, this.ch);
      sctx.filter = "blur(1.2px)";
      sctx.drawImage(this.image, 0, 0);
      sctx.filter = "none";
      this.imageDirty = false;
    }
    this.lastCam = cam;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const s = scale * dpr;
    ctx.setTransform(
      s,
      0,
      0,
      s,
      (cssW / 2) * dpr - centerX * s,
      (cssH / 2) * dpr - centerY * s,
    );
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.soft, 0, 0, this.cw * CELL, this.ch * CELL);
  }
}
