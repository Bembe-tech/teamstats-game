import { MessageType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import { bossSpawnRadius } from "@openfront/engine-lib/game/BossMode";
import {
  GameMode,
  GameType,
  PlayerInfo,
  PlayerType,
  SpawnArea,
} from "@openfront/engine-api/game/GameTypes";
import { GameID } from "@openfront/engine-api/Schemas";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { zNum, zRandom } from "@openfront/engine-lib/snapshot/SnapshotType";
import { simpleHash } from "@openfront/engine-lib/Util";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import {
  PlayerInfoSchema,
  playerInfoData,
  readPlayerInfo,
} from "../snapshot/CommonSchemas";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { inThroneZone } from "../game/ThroneZone";
import { zilkaSpawnBlocked } from "../game/ZilkaRules";
import { PlayerExecution } from "./PlayerExecution";
import { TribeExecution } from "./TribeExecution";
import { getSpawnTiles } from "./Util";

type Spawn = { center: TileRef; tiles: TileRef[] };

export class SpawnExecution implements Execution {
  private random: PseudoRandom;
  active: boolean = true;
  private mg: Game;
  private queuedDuringSpawnPhase = false;
  private static readonly MAX_SPAWN_TRIES = 1_000;
  private static readonly RELAX_MIN_DIST_AT = 750;
  // Past this share of the land, the players' safe zones crowd each other and
  // would move ordinary picks around, so the game runs without them.
  private static readonly MAX_ZONE_LAND_PERCENT = 15;

  constructor(
    gameID: GameID,
    private playerInfo: PlayerInfo,
    public tile?: TileRef,
    // True only for spawns built from a client's spawn intent. Internal
    // callers (PlayerSpawner, NationExecution) are trusted and place players
    // deliberately, including at the end of the spawn phase; a client may not.
    private fromIntent: boolean = false,
  ) {
    this.random = new PseudoRandom(
      simpleHash(playerInfo.id) + simpleHash(gameID),
    );
  }

  init(mg: Game, ticks: number) {
    this.mg = mg;
    this.queuedDuringSpawnPhase = mg.inSpawnPhase();
  }

  tick(ticks: number) {
    this.active = false;

    // Security: `tile` arrives straight off a spawn intent. A fractional or
    // out-of-range ref indexes past the terrain buffers, so downstream lookups
    // read back undefined instead of failing. Reject it before relinquishing
    // any territory, so a malformed intent is a clean no-op on every client.
    if (this.tile !== undefined && !this.mg.isValidRef(this.tile)) {
      console.warn(`SpawnExecution: invalid spawn tile ${this.tile}`);
      return;
    }

    let player: Player | null = null;
    if (this.mg.hasPlayer(this.playerInfo.id)) {
      player = this.mg.player(this.playerInfo.id);
    } else {
      player = this.mg.addPlayer(this.playerInfo);
    }

    // Security: a client's spawn intent is only honoured if it was *issued*
    // during the spawn phase. Gating on the phase at tick time is wrong in
    // both directions — an intent sent on the final spawn-phase tick runs a
    // tick later and would be rejected, while checking hasSpawned() instead
    // lets a player who never picked drop into a live game at a tile of their
    // choosing. init() still sees the phase for a last-tick pick but not for
    // anything sent afterwards, and runs identically on every client, so a
    // rejected intent is a deterministic no-op rather than a desync.
    if (this.fromIntent && !this.queuedDuringSpawnPhase) {
      return;
    }

    if (this.fromIntent && !this.bossSpawnAllowed(player)) {
      return;
    }

    // Security: If random spawn is enabled, prevent players from re-rolling their spawn location
    if (this.mg.config().isRandomSpawn() && player.hasSpawned()) {
      return;
    }

    if (this.fromIntent && !this.onOwnSide()) {
      this.mg.displayMessage(
        "events_display.improved_teams_wrong_side",
        MessageType.ATTACK_FAILED,
        this.playerInfo.id,
      );
      return;
    }

    const prevTiles = Array.from(player.tiles());
    prevTiles.forEach((t) => player.relinquish(t));
    const spawn = this.getSpawn(
      this.mg.config().isRandomSpawn() ? undefined : this.tile,
    );

    if (!spawn) {
      console.warn(`SpawnExecution: cannot spawn ${this.playerInfo.name}`);
      prevTiles.forEach((t) => player.conquer(t));
      return;
    }

    spawn.tiles.forEach((t) => {
      player.conquer(t);
    });

    if (!player.hasSpawned()) {
      this.mg.addExecution(new PlayerExecution(player));
      if (player.type() === PlayerType.Bot) {
        this.mg.addExecution(new TribeExecution(player));
      }
    }

    player.setSpawnTile(spawn.center);
    this.mg.stats().recordSpawnTile(player, spawn.center);

    if (
      this.mg.config().gameConfig().gameType === GameType.Singleplayer &&
      this.playerInfo.playerType === PlayerType.Human
    ) {
      // In singleplayer, spawn ends when player selects
      // a spawn location.
      this.mg.endSpawnPhase();
    }
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }

  /**
   * Boss Mode (multiplayer): the boss picks its spawn first and cannot move
   * it afterwards; everyone else can pick once the boss has landed.
   */
  private bossSpawnAllowed(player: Player): boolean {
    const bossID = this.mg.bossID();
    if (
      bossID === null ||
      this.mg.config().gameConfig().gameType === GameType.Singleplayer
    ) {
      return true;
    }
    if (bossID === this.playerInfo.id) {
      if (!player.hasSpawned()) return true;
      this.mg.displayMessage(
        "events_display.boss_spawn_locked",
        MessageType.ATTACK_FAILED,
        this.playerInfo.id,
      );
      return false;
    }
    if (this.mg.hasPlayer(bossID) && this.mg.player(bossID).hasSpawned()) {
      return true;
    }
    this.mg.displayMessage(
      "events_display.boss_spawn_wait",
      MessageType.ATTACK_FAILED,
      this.playerInfo.id,
    );
    return false;
  }

  /** Boss Mode: the boss's spawn radius, else 0 (normal spawn). */
  private bossRadius(): number {
    if (this.mg.bossID() !== this.playerInfo.id) return 0;
    return bossSpawnRadius(this.mg.bossChallengers());
  }

  /**
   * Boss Mode: the big region may run into water or other players; it is
   * enough that the center is free land and most of the region is usable.
   */
  private bossSpawnTiles(center: TileRef, radius: number): TileRef[] | null {
    if (!this.mg.isLand(center) || this.mg.hasOwner(center)) return null;
    const tiles = getSpawnTiles(this.mg, center, false, radius);
    // A disc of this radius has about pi * r^2 tiles
    const disc = Math.floor((314 * radius * radius) / 100);
    return tiles.length * 100 >= disc * 55 ? tiles : null;
  }

  private getSpawn(center?: TileRef): Spawn | undefined {
    const bossRadius = this.bossRadius();
    if (center !== undefined) {
      if (this.fromIntent) center = this.outsideSafeZones(center);
      const tiles =
        bossRadius > 0
          ? getSpawnTiles(this.mg, center, false, bossRadius)
          : getSpawnTiles(this.mg, center, false);

      if (!tiles.length) {
        return;
      }

      const nearSite = zilkaSpawnBlocked(
        this.mg,
        this.playerInfo.playerType,
        tiles,
      );
      if (!nearSite && !this.inThroneZone(center, tiles)) {
        return { center, tiles };
      }
      // Commanders & Buffs: not too close to a buff site. A player's pick is
      // refused (they pick again), a nation falls back to a random spot.
      if (nearSite && this.fromIntent) {
        this.mg.displayMessage(
          "events_display.zilka_no_spawn",
          MessageType.ATTACK_FAILED,
          this.playerInfo.id,
        );
        return;
      }
      // King of the Hill 2: nobody starts on the throne. A player's pick is
      // refused (they pick again), a nation falls back to a random spot.
      if (this.fromIntent) {
        this.mg.displayMessage(
          "events_display.throne_no_spawn",
          MessageType.ATTACK_FAILED,
          this.playerInfo.id,
        );
        return;
      }
    }

    const spawnArea = this.getTeamSpawnArea();
    let tries = 0;

    while (tries < SpawnExecution.MAX_SPAWN_TRIES) {
      tries++;

      const center = this.randTile(spawnArea);

      if (
        !this.mg.isLand(center) ||
        this.mg.hasOwner(center) ||
        this.mg.isBorder(center)
      ) {
        continue;
      }

      if (tries <= SpawnExecution.RELAX_MIN_DIST_AT) {
        const isOtherPlayerSpawnedNearby = this.mg
          .allPlayers()
          .filter((player) => player.id() !== this.playerInfo.id)
          .some((player) => {
            const spawnTile = player.spawnTile();

            if (spawnTile === undefined) {
              return false;
            }

            return (
              this.mg.manhattanDist(spawnTile, center) <
              this.mg.config().minDistanceBetweenPlayers()
            );
          });

        if (isOtherPlayerSpawnedNearby) {
          continue;
        }
      }

      const tiles =
        bossRadius > 0
          ? this.bossSpawnTiles(center, bossRadius)
          : getSpawnTiles(this.mg, center, true);
      if (!tiles) {
        // if some of the spawn tile is outside of the land, we want to find another spawn tile
        continue;
      }
      if (this.inThroneZone(center, tiles)) continue;
      if (zilkaSpawnBlocked(this.mg, this.playerInfo.playerType, tiles)) {
        continue;
      }

      return { center, tiles };
    }

    return;
  }

  /** King of the Hill 2: players and nations may not start in the throne
   *  zone (tribes may, they are just land to take). */
  private inThroneZone(center: TileRef, tiles: TileRef[]): boolean {
    if (!this.mg.config().kingOfTheHill2()) return false;
    if (this.playerInfo.playerType === PlayerType.Bot) return false;
    if (inThroneZone(this.mg, center)) return true;
    return tiles.some((t) => inThroneZone(this.mg, t));
  }

  // Humans hold a safe zone around their spawn in FFA: a pick inside someone
  // else's moves to the nearest tile outside every zone. Without it, a player
  // can wait for the last moment of the spawn phase and land on a neighbour who
  // has no time left to move. Whoever picked first keeps their tile.
  //
  // The pick stands as clicked where zones would do more harm than good: in a
  // crowded game, or when the landmass has no room left nearby (small islands).
  private outsideSafeZones(pick: TileRef): TileRef {
    const mg = this.mg;
    if (mg.config().gameConfig().gameMode !== GameMode.FFA) return pick;

    const zone = mg.config().minDistanceBetweenPlayers();
    // Far enough to step out of one zone and past a neighbouring one.
    const reach = 2 * zone;
    let humans = 0;
    const nearby: TileRef[] = [];
    for (const player of mg.allPlayers()) {
      if (player.type() !== PlayerType.Human) continue;
      humans++;
      const spawn = player.spawnTile();
      if (spawn === undefined || player.id() === this.playerInfo.id) continue;
      if (mg.manhattanDist(spawn, pick) < reach + zone) nearby.push(spawn);
    }
    const isClear = (tile: TileRef) =>
      nearby.every((spawn) => mg.manhattanDist(spawn, tile) >= zone);
    if (isClear(pick)) return pick;

    const zonesArea = humans * 2 * zone * zone;
    if (
      zonesArea * 100 >
      mg.numLandTiles() * SpawnExecution.MAX_ZONE_LAND_PERCENT
    ) {
      return pick;
    }

    // Walks the land only, so a moved spawn never crosses water. A pick on
    // water or impassable land still spawns on the free tiles around it, so
    // the walk starts from one of those.
    const start =
      mg.isLand(pick) && !mg.isImpassable(pick)
        ? pick
        : getSpawnTiles(mg, pick, false)[0];
    if (start === undefined) return pick;
    const landmass = mg.bfs(
      start,
      (_, tile) =>
        mg.isLand(tile) &&
        !mg.isImpassable(tile) &&
        mg.manhattanDist(pick, tile) <= reach,
    );
    let best = pick;
    let bestDist = Infinity;
    for (const tile of landmass) {
      const dist = mg.manhattanDist(pick, tile);
      if (dist > bestDist || (dist === bestDist && tile > best)) continue;
      if (mg.hasOwner(tile) || !isClear(tile)) continue;
      best = tile;
      bestDist = dist;
    }
    return best;
  }

  private randTile(area?: SpawnArea): TileRef {
    if (area) {
      const x = this.random.nextInt(area.x, area.x + area.width);
      const y = this.random.nextInt(area.y, area.y + area.height);
      return this.mg.ref(x, y);
    }
    const x = this.random.nextInt(0, this.mg.width());
    const y = this.random.nextInt(0, this.mg.height());
    return this.mg.ref(x, y);
  }

  /**
   * Improved Teams: a player's pick must be inside its team's spawn area (each
   * team on its own side of the map). Random spawns already use the area.
   */
  private onOwnSide(): boolean {
    if (
      this.tile === undefined ||
      (!this.mg.config().improvedTeams() && !this.mg.config().zilkaMode())
    ) {
      return true;
    }
    if (this.mg.config().isRandomSpawn()) return true;
    const area = this.getTeamSpawnArea();
    if (area === undefined) return true;
    const x = this.mg.x(this.tile);
    const y = this.mg.y(this.tile);
    return (
      x >= area.x &&
      x < area.x + area.width &&
      y >= area.y &&
      y < area.y + area.height
    );
  }

  private getTeamSpawnArea(): SpawnArea | undefined {
    const player = this.mg.player(this.playerInfo.id);
    const team = player.team();
    if (team === null) {
      return undefined;
    }
    return this.mg.teamSpawnArea(team);
  }

  // The constructor's gameID only seeds `random`, so the PRNG state is all
  // that needs storing for it.
  snapshot(w: SnapshotWriter): ExecRecord {
    return SpawnExecutionSnapshot.write({
      random: w.random(this.random),
      active: this.active,
      initialized: this.mg !== undefined,
      queuedDuringSpawnPhase: this.queuedDuringSpawnPhase,
      playerInfo: playerInfoData(this.playerInfo),
      tile: this.tile,
      fromIntent: this.fromIntent,
    });
  }

  restoreSnapshot(s: SpawnState, r: SnapshotReader): void {
    this.random = r.random(s.random);
    this.active = s.active;
    if (s.initialized) this.mg = r.game;
    this.queuedDuringSpawnPhase = s.queuedDuringSpawnPhase;
    this.playerInfo = readPlayerInfo(s.playerInfo, r);
    if (s.tile !== undefined) this.tile = s.tile;
    this.fromIntent = s.fromIntent;
  }
}

const SpawnStateSchema = z.object({
  random: zRandom(),
  active: z.boolean(),
  initialized: z.boolean(),
  queuedDuringSpawnPhase: z.boolean(),
  playerInfo: PlayerInfoSchema,
  // Untrusted intent data, validated in tick, so any number.
  tile: zNum().optional(),
  fromIntent: z.boolean(),
});
type SpawnState = z.infer<typeof SpawnStateSchema>;

export const SpawnExecutionSnapshot = execSnapshotType({
  name: "Spawn",
  version: 1,
  schema: SpawnStateSchema,
  cls: () => SpawnExecution,
});
