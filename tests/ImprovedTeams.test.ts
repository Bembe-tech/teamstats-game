// TeamStats.Pro "Improved Teams" (improvedTeams): everyone starts with a city
// and more troops (game/ImprovedTeams.ts, execution/ImprovedTeamsExecution.ts).
import { ImprovedTeamsExecution } from "@openfront/engine/execution/ImprovedTeamsExecution";
import { SpawnExecution } from "@openfront/engine/execution/SpawnExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { Difficulty, PlayerInfo, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { IMPROVED_TEAMS } from "@openfront/engine/game/ImprovedTeams";
import { GameConfig, GameConfigSchema, GameID } from "@openfront/engine-api/Schemas";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

const gameID: GameID = "game_id";

async function makeGame(
  improvedTeams: boolean,
  extra: Partial<GameConfig> = {},
): Promise<{
  game: Game;
  a: Player;
  b: Player;
}> {
  const infos = [
    new PlayerInfo("a", PlayerType.Human, "CLa00000", "a"),
    new PlayerInfo("b", PlayerType.Human, "CLb00000", "b"),
  ];
  const game = await setup(
    "big_plains",
    improvedTeams ? { improvedTeams: true, ...extra } : extra,
    infos,
    undefined,
    undefined,
    false,
  );
  game.addExecution(new SpawnExecution(gameID, infos[0], game.ref(20, 20)));
  game.addExecution(new SpawnExecution(gameID, infos[1], game.ref(80, 80)));
  if (improvedTeams) game.addExecution(new ImprovedTeamsExecution());
  while (game.inSpawnPhase()) game.executeNextTick();
  executeTicks(game, 3);
  return { game, a: game.player("a"), b: game.player("b") };
}

describe("Improved Teams", () => {
  test("schema accepts improvedTeams", () => {
    expect(
      GameConfigSchema.shape.improvedTeams.safeParse(true).success,
    ).toBeTruthy();
  });

  test("every player starts with one finished city, for free", async () => {
    const { a, b } = await makeGame(true);
    for (const p of [a, b]) {
      const cities = p.units(UnitType.City);
      expect(cities.length).toBe(IMPROVED_TEAMS.startCities);
      expect(cities[0].isUnderConstruction()).toBe(false);
      expect(cities[0].tile()).toBe(p.spawnTile());
      expect(p.gold() >= 0n).toBe(true);
    }
  });

  test("no free city without the mode", async () => {
    const { a } = await makeGame(false);
    expect(a.units(UnitType.City).length).toBe(0);
  });

  test("more start troops for players and nations, not for tribes", async () => {
    const on = await makeGame(true);
    // Improved Teams gives nations Hard troop stats (Config.nationStatDifficulty)
    const off = await makeGame(false, { difficulty: Difficulty.Hard });
    const human = new PlayerInfo("x", PlayerType.Human, null, "x");
    const nation = new PlayerInfo("n", PlayerType.Nation, null, "n");
    const bot = new PlayerInfo("t", PlayerType.Bot, null, "t");
    expect(on.game.config().startManpower(human)).toBe(
      Math.floor(
        off.game.config().startManpower(human) * IMPROVED_TEAMS.startTroopsMult,
      ),
    );
    expect(on.game.config().startManpower(nation)).toBe(
      Math.floor(
        off.game.config().startManpower(nation) *
          IMPROVED_TEAMS.startTroopsMult,
      ),
    );
    expect(on.game.config().startManpower(bot)).toBe(
      off.game.config().startManpower(bot),
    );
  });
});
