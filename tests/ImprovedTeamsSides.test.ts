import { Nation } from "@openfront/engine-api/game/GameTypes";
// TeamStats.Pro Improved Teams: always 2 teams, each on its own side of the
// map (GameImpl.teamSpawnArea, SpawnExecution), and the smart team bots build
// their first port and factory early (NationStructureBehavior).
import { NationStructureBehavior } from "@openfront/engine/execution/nation/NationStructureBehavior";
import { SpawnExecution } from "@openfront/engine/execution/SpawnExecution";
import { Game } from "@openfront/engine/game/Game";
import { ColoredTeams, Difficulty, GameMode, GameType, PlayerInfo, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { GameConfig } from "@openfront/engine-api/Schemas";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

const a = new PlayerInfo("a", PlayerType.Human, "CLa00000", "a");
const b = new PlayerInfo("b", PlayerType.Human, "CLb00000", "b");

// Land is the left half (x 0-7) of the 16x16 test map
const AREAS = {
  "2": [
    { x: 0, y: 0, width: 4, height: 16 },
    { x: 4, y: 0, width: 4, height: 16 },
  ],
};

async function makeGame(extra: Partial<GameConfig> = {}): Promise<Game> {
  const game = await setup(
    "half_land_half_ocean",
    { improvedTeams: true, gameType: GameType.Private, ...extra },
    [a, b],
    undefined,
    undefined,
    false,
  );
  (game as unknown as { _teamGameSpawnAreas: unknown })._teamGameSpawnAreas =
    AREAS;
  return game;
}

/** x of the spawn area of the team the player is on. */
function areaX(game: Game, id: string): number {
  return game.teamSpawnArea(game.player(id).team()!)!.x;
}

describe("Improved Teams sides", () => {
  test("forces 2 teams, donations and Impossible tactics with Hard troops", async () => {
    const game = await makeGame({
      gameMode: GameMode.FFA,
      playerTeams: 4,
      difficulty: Difficulty.Easy,
    });
    const g = game.config().gameConfig();
    expect(g.gameMode).toBe(GameMode.Team);
    expect(g.playerTeams).toBe(2);
    expect(g.donateGold).toBe(true);
    expect(g.donateTroops).toBe(true);
    expect(g.difficulty).toBe(Difficulty.Impossible);
    expect(game.config().nationStatDifficulty()).toBe(Difficulty.Hard);
  });

  test("Red spawns left by default, right when the host picks it", async () => {
    for (const [sides, redX] of [
      [undefined, 0],
      ["red_left", 0],
      ["red_right", 4],
    ] as const) {
      const game = await makeGame({ improvedTeamsSides: sides });
      expect(game.teamSpawnArea(ColoredTeams.Red)!.x).toBe(redX);
      expect(game.teamSpawnArea(ColoredTeams.Blue)!.x).toBe(4 - redX);
    }
  });

  test("random sides are the same on every client", async () => {
    const g1 = await makeGame({ improvedTeamsSides: "random" });
    const g2 = await makeGame({ improvedTeamsSides: "random" });
    expect(g1.teamSpawnArea(ColoredTeams.Red)).toEqual(
      g2.teamSpawnArea(ColoredTeams.Red),
    );
  });

  test("a player cannot pick a spawn on the other team's side", async () => {
    const game = await makeGame();
    for (const id of ["a", "b"]) {
      const info = id === "a" ? a : b;
      const own = areaX(game, id);
      const other = 4 - own;
      game.addExecution(
        new SpawnExecution("g", info, game.ref(other + 1, 8), true),
      );
      executeTicks(game, 2);
      expect(game.player(id).numTilesOwned()).toBe(0);
      game.addExecution(
        new SpawnExecution(
          "g",
          info,
          game.ref(own + 1, 3 + 8 * (own / 4)),
          true,
        ),
      );
      executeTicks(game, 2);
      expect(game.player(id).numTilesOwned()).toBeGreaterThan(0);
    }
  });
});

describe("Improved Teams bot economy", () => {
  // The full check on a real map: tests/perf/fullgame/ImprovedTeamsSim.ts
  test("a team bot with only its free city wants a port and a factory", async () => {
    const human = new PlayerInfo("h", PlayerType.Human, "CLh00000", "h");
    const botInfo = new PlayerInfo(
      "bot",
      PlayerType.Nation,
      null,
      "bot",
      false,
      null,
      [],
      null,
      null,
      true,
    );
    const game = await setup(
      "half_land_half_ocean",
      { improvedTeams: true },
      [human],
      undefined,
      undefined,
      false,
      [new Nation(undefined, botInfo)],
    );
    game.addExecution(new SpawnExecution("g", human, game.ref(2, 13)));
    game.addExecution(new SpawnExecution("g", botInfo, game.ref(6, 3)));
    while (game.inSpawnPhase()) game.executeNextTick();
    const bot = game.player("bot");
    const want = (type: UnitType, cities: number) =>
      (
        new NationStructureBehavior(
          new PseudoRandom(1),
          game,
          bot,
        ) as unknown as {
          shouldBuildStructure(t: UnitType, c: number, coast: boolean): boolean;
        }
      ).shouldBuildStructure(type, cities, true);
    expect(want(UnitType.Port, 1)).toBe(true);
    expect(want(UnitType.Factory, 1)).toBe(true);
    expect(want(UnitType.Port, 0)).toBe(false);
  });
});
