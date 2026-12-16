// TeamStats.Pro Pirate Seas (Improved Teams map): rivers through both
// continents. Ships sail through them with the real water pathfinder, and
// they are narrow enough for rails to bridge them.
import path from "path";
import { fileURLToPath } from "url";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import { Game } from "@openfront/engine/game/Game";
import { Difficulty, GameMapSize, GameMode, GameType } from "@openfront/engine-api/game/GameTypes";
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import { createGame } from "@openfront/engine/game/GameImpl";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import { loadTerrainMap } from "@openfront/engine-lib/game/TerrainMapLoader";
import { PathFinding } from "@openfront/engine/pathfinding/PathFinder";
import { GameConfig } from "@openfront/engine-api/Schemas";
import { NodeGameMapLoader } from "./perf/fullgame/NodeGameMapLoader";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = 3160;
const H = 1896;

let game: Game;

beforeAll(async () => {
  const gameConfig: GameConfig = {
    gameMap: GameMapType.PirateSeas,
    gameMapSize: GameMapSize.Normal,
    gameMode: GameMode.Team,
    playerTeams: 2,
    gameType: GameType.Private,
    difficulty: Difficulty.Easy,
    nations: "disabled",
    donateGold: true,
    donateTroops: true,
    bots: 0,
    infiniteGold: false,
    infiniteTroops: false,
    instantBuild: false,
    randomSpawn: false,
    improvedTeams: true,
  };
  const terrain = await loadTerrainMap(
    await loadMapFiles(
      new NodeGameMapLoader(path.join(ROOT, "resources/maps")),
      gameConfig.gameMap,
      gameConfig.gameMapSize,
    ),
  );
  game = createGame(
    [],
    [],
    terrain.gameMap,
    terrain.miniGameMap,
    new EngineConfig(gameConfig, false),
    terrain.teamGameSpawnAreas,
  );
}, 60_000);

/** Nearest tile of the wanted kind (land or water) to (x, y). */
function nearest(x: number, y: number, water: boolean): TileRef {
  for (let r = 0; r < 30; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const t = game.ref(x + dx, y + dy);
        if (game.isWater(t) === water) return t;
      }
    }
  }
  throw new Error(`no ${water ? "water" : "land"} near ${x},${y}`);
}

const mirror = (x: number, y: number): [number, number] => [
  W - 1 - x,
  H - 1 - y,
];

describe("Pirate Seas rivers", () => {
  for (const side of ["left", "right"] as const) {
    const at = (x: number, y: number) =>
      side === "left" ? ([x, y] as const) : mirror(x, y);

    test(`ships sail through the ${side} continent`, () => {
      const west = nearest(...at(170, 790), true);
      const east = nearest(...at(1070, 745), true);
      const inland = nearest(...at(560, 845), true);
      // the river is part of the sea, not a separate lake
      expect(game.isOcean(inland)).toBe(true);
      const pf = PathFinding.Water(game);
      const toInland = pf.findPath(west, inland);
      expect(toInland).not.toBeNull();
      // coast to coast through the river and the lake: far shorter than
      // sailing around the continent (well over 2000 tiles)
      const across = pf.findPath(west, east);
      expect(across).not.toBeNull();
      expect(across!.length).toBeLessThan(1600);
    });

    test(`rails bridge the ${side} river`, () => {
      // land on both banks of the first river at x = 560
      const north = nearest(...at(560, 820), false);
      const south = nearest(...at(560, 870), false);
      const rail = PathFinding.Rail(game).findPath(north, south);
      expect(rail).not.toBeNull();
    });
  }
});
