import { Nation } from "@openfront/engine-api/game/GameTypes";
/**
 * TeamStats.Pro "Boss Mode" balance sim. Nations play both sides: one nation
 * is flagged as the lobby creator and becomes the boss (Red), the other
 * nations are the challengers (Blue). Prints the winner, game time, the
 * boss's score (land + troops share) over time and the rubber band range.
 *
 *   npx tsx tests/perf/fullgame/BossSim.ts --map europe --challengers 4 \
 *        --seeds 3 [--minutes 30] [--bots 100] [--rubber off] \
 *        [--bonus 20] [--difficulty Hard]
 *
 * Several seeds run one after another; one JSON line per game, then a summary.
 */
import path from "path";
import { fileURLToPath } from "url";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { BossExecution } from "@openfront/engine/execution/BossExecution";
import { Executor } from "@openfront/engine/execution/ExecutionManager";
import { BOSS_MODE, bossScore } from "@openfront/engine-lib/game/BossMode";
import { Execution } from "@openfront/engine/game/Game";
import { ColoredTeams, Difficulty, GameMapSize, GameMode, GameType, PlayerInfo, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import { createGame } from "@openfront/engine/game/GameImpl";
import { GameUpdateType, WinUpdate } from "@openfront/engine-api/game/GameUpdates";
import { createNationsForGame } from "@openfront/engine/game/NationCreation";
import { GameRunner } from "@openfront/engine/GameRunner";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { GameConfig, GameStartInfo } from "@openfront/engine-api/Schemas";
import { simpleHash } from "@openfront/engine-lib/Util";
import { NodeGameMapLoader } from "./NodeGameMapLoader";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}
const MAP = arg("map", "europe");
const CHALLENGERS = parseInt(arg("challengers", "4"), 10);
const SEEDS = parseInt(arg("seeds", "3"), 10);
const SEED0 = parseInt(arg("seed0", "1"), 10);
const MINUTES = parseInt(arg("minutes", "30"), 10);
const BOTS = parseInt(arg("bots", "100"), 10);
const RUBBER = arg("rubber", "on") !== "off";
const DIFF = arg("difficulty", "Hard") as keyof typeof Difficulty;
const BOSS_OFF = arg("boss", "on") === "off";
// Play the boss like an aggressive human (on top of the nation AI)
const AGGRESSIVE = arg("aggressive", "on") !== "off";
const LAND_WIN = arg("land-win", "on") !== "off"; // control: same game, no boss buffs
if (process.argv.includes("--bonus")) {
  BOSS_MODE.basePowerBonus = parseInt(arg("bonus", "20"), 10);
}
if (process.argv.includes("--mult")) {
  BOSS_MODE.basePowerMultiplier = parseFloat(arg("mult", "62"));
}
if (process.argv.includes("--exp")) {
  BOSS_MODE.basePowerExponent = parseFloat(arg("exp", "0.5"));
}
if (process.argv.includes("--radius-base")) {
  BOSS_MODE.spawnAreaBase = parseInt(arg("radius-base", "2"), 10);
}
if (process.argv.includes("--start-troops")) {
  BOSS_MODE.startTroopsPerChallenger = parseInt(arg("start-troops", "0"), 10);
}
if (!RUBBER) {
  BOSS_MODE.rubberMin = 100;
  BOSS_MODE.rubberMax = 100;
}

interface Result {
  seed: string;
  winner: string;
  minutes: number;
  bossAlive: boolean;
  challengersAlive: number;
  finalScore: number;
  scoreAt: Record<string, number>;
  /** Boss vs whole team at 1/3/5/10 min: troops and troop growth per second. */
  econAt: Record<string, string>;
  rubberMin: number;
  rubberMax: number;
  rubberAvg: number;
  bossPowerEnd: number;
  bossLandPctOfMap: number;
  wallS: number;
}

async function runOne(seed: string): Promise<Result> {
  const key = Object.keys(GameMapType).find(
    (k) => k.toLowerCase() === MAP.toLowerCase(),
  )!;
  const gameConfig: GameConfig = {
    gameMap: GameMapType[key as keyof typeof GameMapType],
    gameMapSize: GameMapSize.Normal,
    gameMode: GameMode.Team,
    playerTeams: 2,
    gameType: GameType.Private,
    difficulty: Difficulty[DIFF],
    nations: CHALLENGERS + 1,
    donateGold: true,
    donateTroops: true,
    bots: BOTS,
    infiniteGold: false,
    infiniteTroops: false,
    instantBuild: false,
    randomSpawn: false,
    bossMode: true,
  };
  const gameStart: GameStartInfo = {
    gameID: seed,
    lobbyCreatedAt: 0,
    config: gameConfig,
    players: [],
  } as never;
  const config = new EngineConfig(gameConfig, false);
  // --land-win off: no 80% land win, only killing the boss (or the whole
  // team) ends the game, so the sim shows who wins the actual fight
  if (!LAND_WIN) {
    (
      config as unknown as { percentageTilesOwnedToWin(): number }
    ).percentageTilesOwnedToWin = () => 101;
  }
  // A fresh module per game: the loader caches the map, and a game writes
  // tile owners into it
  const { loadTerrainMap } = (await import(
    `../../../packages/engine-lib/src/game/TerrainMapLoader.ts?game=${seed}`
  )) as typeof import("@openfront/engine-lib/game/TerrainMapLoader");
  const terrain = await loadTerrainMap(
    await loadMapFiles(new NodeGameMapLoader(path.join(ROOT, "resources/maps")), gameConfig.gameMap, gameConfig.gameMapSize),
  );
  const random = new PseudoRandom(simpleHash(seed));
  let nations = createNationsForGame(
    gameStart,
    terrain.nations,
    terrain.additionalNations,
    0,
    random,
  );
  // The boss: a random nation, flagged as the lobby creator
  const bossIdx = random.nextInt(0, nations.length);
  nations = nations.map((n, i) => {
    if (i !== bossIdx) return n;
    const p = n.playerInfo;
    return new Nation(
      n.spawnCell,
      new PlayerInfo(
        p.name,
        PlayerType.Nation,
        null,
        p.id,
        true,
        null,
        [],
        null,
        p.nationFlag,
      ),
    );
  });
  const game = createGame(
    [],
    nations,
    terrain.gameMap,
    terrain.miniGameMap,
    config,
    terrain.teamGameSpawnAreas,
  );
  let winner = "none";
  const runner = new GameRunner(
    game,
    new Executor(game, seed, "NONE0000"),
    (gu) => {
      if ("errMsg" in gu) throw new Error(gu.errMsg);
      for (const w of gu.updates[GameUpdateType.Win] as WinUpdate[]) {
        winner = JSON.stringify(w.winner);
      }
    },
  );
  runner.init();
  const bossExec = (game as unknown as { executions(): Execution[] })
    .executions()
    .find((e): e is BossExecution => e instanceof BossExecution);
  const boss = game.player(game.bossID()!);
  if (BOSS_OFF) {
    (boss as unknown as { _bossPower: number })._bossPower = 0;
    boss.setBossPower = () => {};
  }

  const maxTicks = MINUTES * 600;
  const scoreAt: Record<string, number> = {};
  const econAt: Record<string, string> = {};
  const rubbers: number[] = [];
  const t0 = performance.now();
  let turn = 0;
  let finalScore = 0;
  for (let i = 0; i < maxTicks + 3000 && winner === "none"; i++) {
    runner.addTurn({ turnNumber: turn++, intents: [] });
    runner.executeNextTick();
    if (game.inSpawnPhase()) continue;
    const sec = Math.floor(game.elapsedGameSeconds());
    // Aggressive boss: every 5 s, with enough troops and few attacks running,
    // hit the weakest challenger on its border (after the truce) with 40% of
    // its army, else grab free land / tribes with 25%
    if (
      AGGRESSIVE &&
      boss.isAlive() &&
      game.ticks() % 50 === 0 &&
      boss.outgoingAttacks().length < 3 &&
      boss.troops() > 0.4 * config.maxTroops(boss)
    ) {
      const targets = game
        .allPlayers()
        .filter(
          (p) =>
            p !== boss &&
            p.isAlive() &&
            p.type() !== PlayerType.Bot &&
            game.elapsedGameSeconds() * 10 >= config.spawnImmunityDuration() &&
            boss.sharesBorderWith(p),
        )
        .sort((a, b) => a.troops() - b.troops());
      if (targets.length > 0) {
        game.addExecution(
          new AttackExecution(
            Math.floor(boss.troops() * 0.4),
            boss,
            targets[0].id(),
          ),
        );
      } else {
        const bot = game
          .allPlayers()
          .find(
            (p) =>
              p.type() === PlayerType.Bot &&
              p.isAlive() &&
              boss.sharesBorderWith(p),
          );
        game.addExecution(
          new AttackExecution(
            Math.floor(boss.troops() * 0.25),
            boss,
            bot ? bot.id() : null,
          ),
        );
      }
    }
    if (game.ticks() % 100 === 0) {
      const ch = game
        .allPlayers()
        .filter(
          (p) =>
            p !== boss &&
            p.type() !== PlayerType.Bot &&
            p.team() === ColoredTeams.Blue &&
            p.isAlive(),
        );
      let land = 0;
      let troops = 0;
      for (const p of ch) {
        land += p.numTilesOwned();
        troops += p.troops();
      }
      finalScore = bossScore(boss.numTilesOwned(), land, boss.troops(), troops);
      if (sec % 300 < 10) scoreAt[`${Math.round(sec / 60)}m`] = finalScore;
      const min = Math.round(sec / 60);
      if ([1, 3, 5, 10].includes(min) && sec % 60 < 10 && !econAt[`${min}m`]) {
        let teamGrowth = 0;
        for (const p of ch) teamGrowth += config.troopIncreaseRate(p);
        const k = (n: number) => `${Math.round(n / 1000)}k`;
        econAt[`${min}m`] =
          `boss ${k(boss.troops())}/${k(config.maxTroops(boss))} +${k(10 * config.troopIncreaseRate(boss))}/s` +
          ` | team ${k(troops)} +${k(10 * teamGrowth)}/s`;
      }
      if (bossExec) rubbers.push(bossExec.rubberBand());
    }
    if (sec >= MINUTES * 60) break;
  }
  const challengersAlive = game
    .allPlayers()
    .filter(
      (p) =>
        p !== boss &&
        p.type() === PlayerType.Nation &&
        p.team() === ColoredTeams.Blue &&
        p.isAlive(),
    ).length;
  return {
    seed,
    winner:
      winner === "none"
        ? "timeout"
        : winner.includes(ColoredTeams.Red)
          ? "BOSS"
          : winner.includes(ColoredTeams.Blue)
            ? "TEAM"
            : winner,
    minutes: +(game.elapsedGameSeconds() / 60).toFixed(1),
    bossAlive: boss.isAlive(),
    challengersAlive,
    finalScore,
    scoreAt,
    econAt,
    rubberMin: rubbers.length ? Math.min(...rubbers) : 100,
    rubberMax: rubbers.length ? Math.max(...rubbers) : 100,
    rubberAvg: rubbers.length
      ? Math.round(rubbers.reduce((a, b) => a + b, 0) / rubbers.length)
      : 100,
    bossPowerEnd: boss.bossPower(),
    bossLandPctOfMap: Math.round(
      (100 * boss.numTilesOwned()) / game.numLandTiles(),
    ),
    wallS: +((performance.now() - t0) / 1000).toFixed(1),
  };
}

async function main() {
  console.debug = () => {};
  console.warn = () => {};
  const out = console.log;
  console.log = () => {};
  const results: Result[] = [];
  for (let s = SEED0; s < SEED0 + SEEDS; s++) {
    const r = await runOne(`boss-${MAP}-${CHALLENGERS}-${s}`);
    results.push(r);
    out(JSON.stringify(r));
  }
  const count = (w: string) => results.filter((r) => r.winner === w).length;
  out(
    JSON.stringify({
      summary: true,
      map: MAP,
      challengers: CHALLENGERS,
      rubber: RUBBER,
      bossBuffs: !BOSS_OFF,
      aggressive: AGGRESSIVE,
      landWin: LAND_WIN,
      bonus: BOSS_MODE.basePowerBonus,
      exp: BOSS_MODE.basePowerExponent,
      mult: BOSS_MODE.basePowerMultiplier,
      games: results.length,
      boss: count("BOSS"),
      team: count("TEAM"),
      timeout: count("timeout"),
      avgFinalScore: Math.round(
        results.reduce((a, r) => a + r.finalScore, 0) / results.length,
      ),
    }),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
