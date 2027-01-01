// 2v2 self-play: two of our bots that play as a team against two that each play alone, on the same starts from both
// sides. Shows what the rules in TrainerDuo.ts are worth, and whether a whole 2v2 runs without an error.
//   node --import tsx scripts/trainer/duo.ts <map> <compact 0|1> <games> [first seed]
// One line per game as JSON, then the sum.
import {
  Cell,
  Nation,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import type { GameConfig, GameStartInfo } from "@openfront/engine-api/Schemas";
import { loadTerrainMap } from "@openfront/engine-lib/game/TerrainMapLoader";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { simpleHash } from "@openfront/engine-lib/Util";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { Executor } from "@openfront/engine/execution/ExecutionManager";
import { setDuoAlone } from "@openfront/engine/execution/nation/TrainerDuo";
import { createGame } from "@openfront/engine/game/GameImpl";
import { createNationsForGame } from "@openfront/engine/game/NationCreation";
import { GameRunner } from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import { createRequire } from "module";
import path from "path";
import { NodeGameMapLoader } from "../../tests/perf/fullgame/NodeGameMapLoader";

const require = createRequire(import.meta.url);
const { duoConfig } = require("../../teamstats/trainer-duo.cjs");
const maps = new NodeGameMapLoader(
  path.join(import.meta.dirname, "../../resources/maps"),
);

async function play(
  map: string,
  compact: boolean,
  seed: string,
  flip: boolean,
) {
  const config = {
    ...duoConfig(map, compact),
    playerTeams: 2,
    nations: 4,
  } as GameConfig;
  const terrain = await loadTerrainMap(
    await loadMapFiles(maps, config.gameMap, config.gameMapSize),
  );
  const nations = createNationsForGame(
    { gameID: seed, lobbyCreatedAt: 0, config, players: [] } as GameStartInfo,
    terrain.nations,
    terrain.additionalNations,
    0,
    new PseudoRandom(simpleHash(seed)),
  ).map(
    (n, i) =>
      new Nation(
        n.spawnCell && new Cell(n.spawnCell.x, n.spawnCell.y),
        // pinned to a team: A and C against B and D
        new PlayerInfo(
          "ABCD"[i],
          PlayerType.Nation,
          null,
          n.playerInfo.id,
          false,
          null,
          [],
          i % 2,
        ),
      ),
  );
  const together = flip ? ["B", "D"] : ["A", "C"];
  for (const n of "ABCD") setDuoAlone(n, !together.includes(n));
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
    new Executor(game, seed, undefined),
    (u) => {
      if ("errMsg" in u) error = u.errMsg;
    },
  );
  runner.init();
  const end = config.maxTimerValue! * 600 + 1000;
  for (
    let turnNumber = 0;
    turnNumber < end && !game.getWinner();
    turnNumber++
  ) {
    runner.addTurn({ turnNumber, intents: [] });
    runner.executeNextTick();
    if (error) throw new Error(error);
  }
  const land: Record<string, number> = {};
  for (const p of game.allPlayers())
    if (p.type() === PlayerType.Nation) land[p.name()] = p.numTilesOwned();
  const sum = (names: string[]) =>
    names.reduce((s, n) => s + (land[n] ?? 0), 0);
  const ours = sum(together);
  const theirs = sum([..."ABCD"].filter((n) => !together.includes(n)));
  return { seed, flip, won: ours > theirs, ticks: game.ticks(), land };
}

console.debug = console.warn = () => {};
const say = console.log;
console.log = () => {};
const [map = "Australia", compact = "0", games = "4", first = "1"] =
  process.argv.slice(2);
let won = 0;
for (let i = 0; i < Number(games); i++) {
  const r = await play(
    map,
    compact === "1",
    `duo${Number(first) + (i >> 1)}`,
    i % 2 === 1,
  );
  if (r.won) won++;
  say(JSON.stringify(r));
}
say(`${map}: together won ${won} of ${games}`);
