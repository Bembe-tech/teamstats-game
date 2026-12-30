import {
  Cell,
  Difficulty,
  Nation,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { NationExecution } from "@openfront/engine/execution/NationExecution";
import { SpawnExecution } from "@openfront/engine/execution/SpawnExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { TestConfig } from "./util/TestConfig";

const GAME_ID = "trainer_spawn";

// TRAINER.PRO: the bot's SpawnExecution can find its tile taken when it runs (another
// spawn landed there the same tick). It used to never try again, so the bot never showed up.
async function botWhoseSpawnFails(): Promise<{
  game: Game;
  bot: Player;
  human: Player;
}> {
  const nation = new Nation(
    new Cell(50, 50),
    new PlayerInfo("Teamstats.PRO", PlayerType.Nation, null, "bot_id"),
  );
  const game = await setup(
    "big_plains",
    { difficulty: Difficulty.Impossible, trainerBotName: "Teamstats.PRO" },
    [],
    undefined,
    TestConfig,
    false,
    [nation],
  );
  // Self-play has no human: the bot spawns in the spawn phase (with one it waits, below)
  const human = game.addPlayer(
    new PlayerInfo("other", PlayerType.Bot, null, "other_id"),
  );
  game.addExecution(new NationExecution(GAME_ID, game.nations()[0]));
  const queued = () =>
    (game as unknown as { executions(): unknown[] })
      .executions()
      .some((e) => e instanceof SpawnExecution);
  for (let i = 0; i < 20 && !queued(); i++) game.executeNextTick();
  expect(queued()).toBe(true);
  // Before it runs, the whole land around the bot's spawn cell gets taken
  for (let x = 0; x < 120; x++) {
    for (let y = 0; y < 120; y++) human.conquer(game.ref(x, y));
  }
  game.executeNextTick();
  const bot = game.player("bot_id");
  expect(bot.hasSpawned()).toBe(false);
  for (const t of Array.from(human.tiles())) human.relinquish(t);
  return { game, bot, human };
}

describe("TRAINER.PRO bot spawn", () => {
  test("waits for the human, then spawns away from them", async () => {
    const nation = new Nation(
      new Cell(50, 50),
      new PlayerInfo("Teamstats.PRO", PlayerType.Nation, null, "bot_id"),
    );
    const game = await setup(
      "big_plains",
      { difficulty: Difficulty.Impossible, trainerBotName: "Teamstats.PRO" },
      [],
      undefined,
      TestConfig,
      false,
      [nation],
    );
    const info = new PlayerInfo(
      "human",
      PlayerType.Human,
      "client_h",
      "human_id",
    );
    game.addPlayer(info);
    game.addExecution(new NationExecution(GAME_ID, game.nations()[0]));
    for (let i = 0; i < 20; i++) game.executeNextTick();
    const bot = game.player("bot_id");
    expect(bot.hasSpawned()).toBe(false);
    game.addExecution(new SpawnExecution(GAME_ID, info, game.ref(60, 60)));
    game.executeNextTick();
    game.endSpawnPhase();
    for (let i = 0; i < 10; i++) game.executeNextTick();
    expect(bot.hasSpawned()).toBe(true);
    expect(
      Math.sqrt(game.euclideanDistSquared(bot.spawnTile()!, game.ref(60, 60))),
    ).toBeGreaterThan(20);
  });

  test("tries again in the spawn phase after its spawn failed", async () => {
    const { game, bot } = await botWhoseSpawnFails();
    for (let i = 0; i < 10; i++) game.executeNextTick();
    expect(game.inSpawnPhase()).toBe(true);
    expect(bot.hasSpawned()).toBe(true);
  });

  test("still spawns when the spawn phase ended after its spawn failed", async () => {
    const { game, bot } = await botWhoseSpawnFails();
    game.endSpawnPhase();
    for (let i = 0; i < 10; i++) game.executeNextTick();
    expect(bot.hasSpawned()).toBe(true);
    expect(bot.numTilesOwned()).toBeGreaterThan(0);
  });
});

test("spawns where the tribes stand closest together, not nearer to the human", async () => {
  const nation = new Nation(
    new Cell(50, 50),
    new PlayerInfo("Teamstats.PRO", PlayerType.Nation, null, "bot_id"),
  );
  const tribes = Array.from(
    { length: 6 },
    (_, i) => new PlayerInfo(`t${i}`, PlayerType.Bot, null, `t${i}_id`),
  );
  const game = await setup(
    "big_plains",
    { difficulty: Difficulty.Impossible, trainerBotName: "Teamstats.PRO" },
    [],
    undefined,
    TestConfig,
    false,
    [nation],
  );
  const human = new PlayerInfo("human", PlayerType.Human, "c_h", "human_id");
  game.addExecution(new SpawnExecution(GAME_ID, human, game.ref(20, 100)));
  tribes.forEach((t, i) =>
    game.addExecution(
      new SpawnExecution(GAME_ID, t, game.ref(140 + (i % 3) * 14, 90 + i * 5)),
    ),
  );
  for (let i = 0; i < 3; i++) game.executeNextTick();
  const exec = new NationExecution(GAME_ID, nation);
  exec.init(game);
  const near = (
    exec as unknown as { densestNear(t: number, radius: number): number }
  ).densestNear(game.ref(110, 100), 40);
  expect(game.x(near)).toBeGreaterThan(110);
});
