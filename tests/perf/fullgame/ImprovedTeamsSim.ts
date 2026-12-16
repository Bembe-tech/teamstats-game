/**
 * TeamStats.Pro "Improved Teams" sim: only smart team bots (no humans) on a
 * map, with the map's nations as pirates. Prints, every game minute, how many
 * cities, ports and factories each team's bots have built, so you can check
 * that the team bots build an economy.
 *
 *   npx tsx tests/perf/fullgame/ImprovedTeamsSim.ts --map pirateseas \
 *        [--bots 6] [--minutes 8] [--difficulty Easy] [--seed s1]
 */
import path from "path";
import { fileURLToPath } from "url";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import { Executor } from "@openfront/engine/execution/ExecutionManager";
import { Difficulty, GameMapSize, GameMode, GameType, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import { createGame } from "@openfront/engine/game/GameImpl";
import { createNationsForGame } from "@openfront/engine/game/NationCreation";
import { loadTerrainMap } from "@openfront/engine-lib/game/TerrainMapLoader";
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
const MAP = arg("map", "pirateseas");
const BOTS = parseInt(arg("bots", "6"), 10);
const MINUTES = parseInt(arg("minutes", "8"), 10);
const DIFF = arg("difficulty", "Easy") as keyof typeof Difficulty;
const SEED = arg("seed", "s1");

async function main() {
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
    nations: BOTS,
    donateGold: true,
    donateTroops: true,
    bots: 0,
    infiniteGold: false,
    infiniteTroops: false,
    instantBuild: false,
    randomSpawn: false,
    improvedTeams: true,
  };
  const gameStart = {
    gameID: SEED,
    lobbyCreatedAt: 0,
    config: gameConfig,
    players: [],
  } as unknown as GameStartInfo;
  const config = new EngineConfig(gameConfig, false);
  const terrain = await loadTerrainMap(
    await loadMapFiles(new NodeGameMapLoader(path.join(ROOT, "resources/maps")), gameConfig.gameMap, gameConfig.gameMapSize),
  );
  const nations = createNationsForGame(
    gameStart,
    terrain.nations,
    terrain.additionalNations,
    0,
    new PseudoRandom(simpleHash(SEED)),
  );
  const game = createGame(
    [],
    nations,
    terrain.gameMap,
    terrain.miniGameMap,
    config,
    terrain.teamGameSpawnAreas,
  );
  const runner = new GameRunner(
    game,
    new Executor(game, SEED, "NONE0000"),
    (gu) => {
      if ("errMsg" in gu) throw new Error(gu.errMsg);
    },
  );
  runner.init();

  console.log(
    `map ${MAP}, ${BOTS} team bots, difficulty asked ${DIFF}, used ` +
      `${config.gameConfig().difficulty}, teams ${config.gameConfig().playerTeams}`,
  );
  const types = [UnitType.City, UnitType.Port, UnitType.Factory];
  let turn = 0;
  while (game.inSpawnPhase() || game.elapsedGameSeconds() < MINUTES * 60) {
    runner.addTurn({ turnNumber: turn++, intents: [] });
    runner.executeNextTick();
    if (game.inSpawnPhase() || game.ticks() % 600 !== 0) continue;
    const rows: string[] = [];
    for (const p of game.allPlayers()) {
      if (p.type() !== PlayerType.Nation || !p.info().teamBot) continue;
      const c = types.map((t) => p.unitCount(t)).join("/");
      const x = game.x(p.spawnTile() ?? 0);
      rows.push(`${p.team()}@x${x} ${c} g${(Number(p.gold()) / 1000) | 0}k`);
    }
    console.log(
      `min ${Math.round(game.elapsedGameSeconds() / 60)} city/port/factory: ` +
        rows.join(" | "),
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
