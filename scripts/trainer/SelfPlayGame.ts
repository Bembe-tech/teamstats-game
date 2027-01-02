// TRAINER.PRO self-play: one headless ranked-1v1-like game between two trainer bots
// ("A" and "B", each with its own policy) among the map's bots. Run by scripts/trainer/train.ts.
// Only our own engine: no games of OpenFront's players are used anywhere here.
import {
  Cell,
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
  Nation,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameConfig, GameStartInfo } from "@openfront/engine-api/Schemas";
import { loadTerrainMap } from "@openfront/engine-lib/game/TerrainMapLoader";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { simpleHash } from "@openfront/engine-lib/Util";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { Executor } from "@openfront/engine/execution/ExecutionManager";
import {
  setTrainerPolicyFor,
  TrainerPolicy,
} from "@openfront/engine/execution/nation/TrainerPolicy";
import { RetreatExecution } from "@openfront/engine/execution/RetreatExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { createGame } from "@openfront/engine/game/GameImpl";
import { createNationsForGame } from "@openfront/engine/game/NationCreation";
import { GameRunner } from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import path from "path";
import { NodeGameMapLoader } from "../../tests/perf/fullgame/NodeGameMapLoader";

const MAPS_DIR = path.join(import.meta.dirname, "../../resources/maps");

export interface SelfPlayGame {
  map: string; // GameMapType value, e.g. "Australia"
  compact: boolean;
  seed: string;
  a: TrainerPolicy | null; // null = the defaults of TrainerPolicy.ts
  b: TrainerPolicy | null;
  // This side also baits like Kris (aH22p3QdNc): a small attack now and then, and everything
  // the moment the other army has left home
  baiter?: "A" | "B";
  // The baiter also sends everything once, at this tick of play or as soon after it as the two
  // meet with armies about even (Franquito, 2026-12-31: at 1:28)
  rushAt?: number;
  // The baiter plays like the people who beat bots 2.14 and 2.15 (2027-01-01): from this tick of
  // play on, whenever the armies are about even, all of it goes in and comes back after 3 s
  allInFrom?: number;
  allInBack?: number; // ticks until an all-in is called back; 30 when unset
  // Only this many ticks of play (after the spawn phase); the whole game when unset.
  stopAfter?: number;
}

export interface SelfPlayResult {
  winner: "A" | "B" | "draw";
  tilesA: number;
  tilesB: number;
  ticks: number;
  ms: number;
  // What each side owned at the end (checks the bot's rules)
  units: Record<"A" | "B", Record<string, number>>;
  troopShare: Record<"A" | "B", number>; // average troops / max troops
  land: Record<"A" | "B", number[]>; // tiles every 30 s of play
}

// Bait: from 3:20, every 30 s, 12% of the troops when the armies at home are about even.
// Strike: 92% of them once the other home army is under 40% of ours (at most every 15 s).
function baiting(
  game: Game,
  side: "A" | "B",
  rushAt?: number,
  allInFrom?: number,
  allInBack = 30,
) {
  const start = game.ticks();
  let lastBait = 0;
  let lastStrike = 0;
  let rushed = rushAt === undefined;
  let lastAllIn = -Infinity;
  return (a: Player, b: Player) => {
    const now = game.ticks() - start;
    const [us, them] = side === "A" ? [a, b] : [b, a];
    if (allInFrom !== undefined) {
      if (now - lastAllIn === allInBack) {
        for (const attack of us.outgoingAttacks()) {
          if (attack.target() !== them || attack.retreating()) continue;
          attack.orderRetreat();
          game.addExecution(new RetreatExecution(us, attack.id()));
        }
      }
      if (
        now >= allInFrom &&
        now - lastAllIn >= 600 &&
        us.sharesBorderWith(them) &&
        us.troops() >= them.troops() * 0.95
      ) {
        lastAllIn = now;
        game.addExecution(
          new AttackExecution(Math.floor(us.troops() * 0.98), us, them.id()),
        );
      }
      return;
    }
    if (
      !rushed &&
      now >= rushAt! &&
      us.sharesBorderWith(them) &&
      us.troops() >= them.troops() * 0.95
    ) {
      rushed = true;
      game.addExecution(
        new AttackExecution(Math.floor(us.troops() * 0.92), us, them.id()),
      );
      return;
    }
    if (now < 2000 || !us.sharesBorderWith(them)) return;
    const ours = us.troops();
    const send = (share: number) =>
      game.addExecution(
        new AttackExecution(Math.floor(ours * share), us, them.id()),
      );
    const full = ours / game.config().maxTroops(us);
    if (now - lastStrike >= 150 && full > 0.15 && them.troops() < ours * 0.4) {
      lastStrike = now;
      send(0.92);
    } else if (
      now - lastBait >= 300 &&
      now - lastStrike >= 100 &&
      full > 0.25 &&
      ours > them.troops() * 0.7
    ) {
      lastBait = now;
      send(0.12);
    }
  };
}

export async function runSelfPlayGame(
  g: SelfPlayGame,
): Promise<SelfPlayResult> {
  const t0 = Date.now();
  console.debug = () => {};
  const config: GameConfig = {
    gameMap: g.map as GameMapType,
    gameMapSize: g.compact ? GameMapSize.Compact : GameMapSize.Normal,
    gameType: GameType.Public,
    gameMode: GameMode.FFA,
    difficulty: Difficulty.Impossible,
    maxTimerValue: g.compact ? 10 : 15,
    bots: g.compact ? 100 : 400,
    nations: 2,
    infiniteGold: false,
    infiniteTroops: false,
    donateGold: false,
    donateTroops: false,
    instantBuild: false,
    randomSpawn: false,
    spawnImmunityDuration: 30 * 10,
    disabledUnits: [],
    trainerBotName: "Teamstats.PRO",
  };
  const start: GameStartInfo = {
    gameID: g.seed,
    lobbyCreatedAt: 0,
    config,
    players: [],
  };
  setTrainerPolicyFor("A", g.a);
  setTrainerPolicyFor("B", g.b);
  const terrain = await loadTerrainMap(
    await loadMapFiles(
      new NodeGameMapLoader(MAPS_DIR),
      config.gameMap,
      config.gameMapSize,
    ),
  );
  const random = new PseudoRandom(simpleHash(g.seed));
  const nations = createNationsForGame(
    start,
    terrain.nations,
    terrain.additionalNations,
    0,
    random,
  ).map(
    (n, i) =>
      new Nation(
        n.spawnCell === undefined
          ? undefined
          : new Cell(n.spawnCell.x, n.spawnCell.y),
        new PlayerInfo(
          i === 0 ? "A" : "B",
          PlayerType.Nation,
          null,
          n.playerInfo.id,
        ),
      ),
  );
  const game = createGame(
    [],
    nations,
    terrain.gameMap,
    terrain.miniGameMap,
    new EngineConfig(config, false),
    terrain.teamGameSpawnAreas,
  );
  let error = "";
  const runner = new GameRunner(
    game,
    new Executor(game, g.seed, undefined),
    (u) => {
      if ("errMsg" in u) error = u.errMsg;
    },
  );
  runner.init();
  let turn = 0;
  const step = () => {
    runner.addTurn({ turnNumber: turn++, intents: [] });
    runner.executeNextTick();
    if (error) throw new Error(error);
  };
  while (game.inSpawnPhase()) step();
  // A nation whose spawn failed lands a few ticks after the spawn phase (NationExecution)
  const named = (n: string) => game.players().find((p) => p.name() === n);
  for (
    let i = 0;
    i < 50 && (named("A") === undefined || named("B") === undefined);
    i++
  )
    step();
  const a = named("A");
  const b = named("B");
  if (a === undefined || b === undefined)
    throw new Error("a nation did not spawn");
  const playStart = game.ticks();
  const end =
    playStart + Math.min(config.maxTimerValue! * 600, g.stopAfter ?? Infinity);
  const share: Record<"A" | "B", number[]> = { A: [], B: [] };
  const land: Record<"A" | "B", number[]> = { A: [], B: [] };
  const bait =
    g.baiter === undefined
      ? null
      : baiting(game, g.baiter, g.rushAt, g.allInFrom, g.allInBack);
  while (game.ticks() < end && a.isAlive() && b.isAlive()) {
    if (bait !== null) bait(a, b);
    step();
    if (game.ticks() % 300 === 0) {
      for (const [k, p] of [
        ["A", a],
        ["B", b],
      ] as const) {
        share[k].push(p.troops() / game.config().maxTroops(p));
      }
    }
    if ((game.ticks() - playStart) % 300 === 0) {
      land.A.push(a.isAlive() ? a.numTilesOwned() : 0);
      land.B.push(b.isAlive() ? b.numTilesOwned() : 0);
    }
  }
  const avg = (x: number[]) =>
    x.length
      ? Math.round((x.reduce((s, v) => s + v, 0) / x.length) * 100) / 100
      : 0;
  const tilesA = a.isAlive() ? a.numTilesOwned() : 0;
  const tilesB = b.isAlive() ? b.numTilesOwned() : 0;
  const owned = (p: typeof a) => ({
    city: p.unitsOwned(UnitType.City),
    port: p.unitsOwned(UnitType.Port),
    factory: p.unitsOwned(UnitType.Factory),
    sam: p.unitsOwned(UnitType.SAMLauncher),
    silo: p.unitsOwned(UnitType.MissileSilo),
    warship: p.unitsOwned(UnitType.Warship),
  });
  return {
    winner: tilesA > tilesB ? "A" : tilesB > tilesA ? "B" : "draw",
    tilesA,
    tilesB,
    ticks: game.ticks(),
    ms: Date.now() - t0,
    units: { A: owned(a), B: owned(b) },
    troopShare: { A: avg(share.A), B: avg(share.B) },
    land,
  };
}
