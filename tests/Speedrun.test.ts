import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import {
  SpeedrunFinish,
  speedrunPlan,
  speedrunShare,
  speedrunTarget,
} from "@openfront/engine/execution/nation/SpeedrunFinish";
import {
  nearestFreeLand,
  trainerPolicy,
} from "@openfront/engine/execution/nation/TrainerPolicy";
import fs from "fs";
import { runSpeedrun, speedrunConfig } from "../scripts/trainer/speedrun";
import { setup } from "./util/Setup";
import { TestConfig } from "./util/TestConfig";

// The bot for solo speedruns (Bembe, 2026-12-29)
async function solo(speedrun?: object, later?: object[]) {
  const game = await setup(
    "giantworldmap",
    {
      difficulty: Difficulty.Impossible,
      trainerBotName: "bot",
      trainerPolicy: JSON.stringify({ v: 1, speedrun, later }),
    },
    [
      new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
      new PlayerInfo("tribe", PlayerType.Bot, null, "tribe_id"),
    ],
    undefined,
    TestConfig,
  );
  const [bot, tribe] = ["bot_id", "tribe_id"].map((id) => game.player(id));
  // The bot in the west, the tribe on the rest of the land
  const line = Math.floor(game.width() / 4);
  game.map().forEachTile((t) => {
    if (!game.isLand(t)) return;
    (game.x(t) < line ? bot : tribe).conquer(t);
  });
  return { game, bot, tribe, line };
}

describe("speedrun bot", () => {
  test("only plays that way with the numbers for it", async () => {
    const { game } = await solo();
    expect(speedrunPlan(game, "bot")).toBeNull();
    const { game: run } = await solo({ bombs: 3 });
    expect(speedrunPlan(run, "bot")).toMatchObject({ bombs: 3, silos: 2 });
  });

  test("plays by other numbers from some tick on", async () => {
    const { game } = await solo({ bombs: 3, silos: 1 }, [
      { at: 10, policy: { speedrun: { bombs: 5 }, attack: { tribeEvery: 7 } } },
      { at: 20, policy: { speedrun: { silos: 4 } } },
    ]);
    const start = game.config().numSpawnPhaseTurns();
    const from = (tick: number) => {
      while (game.ticks() - start < tick) game.executeNextTick();
      return speedrunPlan(game, "bot");
    };
    expect(from(9)).toMatchObject({ bombs: 3, silos: 1 });
    expect(from(10)).toMatchObject({ bombs: 5, silos: 1 });
    expect(trainerPolicy(game, "bot")?.attack?.tribeEvery).toBe(7);
    // Each entry starts from the first numbers again
    expect(from(20)).toMatchObject({ bombs: 3, silos: 4 });
    expect(trainerPolicy(game, "bot")?.attack?.tribeEvery).toBeUndefined();
  });

  test("the 1v1 bot has no speedrun numbers", () => {
    const { maps } = JSON.parse(
      fs.readFileSync("teamstats/trainer-bot.json", "utf8"),
    );
    for (const policy of Object.values(maps)) {
      expect(policy).not.toHaveProperty("speedrun");
    }
  });

  test("aims at tribe land, never within reach of ours or of another bomb", async () => {
    const { game, bot, tribe, line } = await solo({});
    const first = speedrunTarget(game, bot, []);
    expect(first).not.toBeNull();
    expect(game.x(first!)).toBeGreaterThan(line + 90);
    expect(tribe.numTilesOwned()).toBeGreaterThan(0);
    const second = speedrunTarget(game, bot, [first!]);
    expect(second).not.toBeNull();
    expect(game.euclideanDistSquared(first!, second!)).toBeGreaterThan(
      160 ** 2,
    );
  });

  test("saves from stopShare on, builds the silos, fires once per target", async () => {
    const { game, bot } = await solo({ stopShare: 0.05, silos: 1, bombs: 1 });
    expect(speedrunShare(game, bot)).toBeGreaterThan(0.05);
    const finish = new SpeedrunFinish(new PseudoRandom(1), game, bot);
    expect(finish.saving()).toBe(true);
    bot.addGold(20_000_000n);
    for (let i = 0; i < 300 && finish.saving(); i++) {
      if (i % 10 === 0) finish.tick();
      game.executeNextTick();
    }
    expect(bot.units(UnitType.MissileSilo).length).toBe(1);
    // The bomb is on its way: the gold goes into cities again
    expect(finish.saving()).toBe(false);
  });

  test("without speedrun numbers it never saves", async () => {
    const { game, bot } = await solo();
    const finish = new SpeedrunFinish(new PseudoRandom(1), game, bot);
    expect(finish.saving()).toBe(false);
  });

  test("finds the free land nearest to a spot", async () => {
    const { game, tribe } = await solo();
    const spot = [...tribe.tiles()].find((t) =>
      game.neighbors(t).every((n) => game.isLand(n)),
    )!;
    const at = { x: game.x(spot), y: game.y(spot) };
    // All of the land around it is taken
    expect(nearestFreeLand(game, at)).toBeNull();
    const free = game.neighbors(spot)[0];
    tribe.relinquish(free);
    expect(nearestFreeLand(game, at)).toBe(free);
  });

  // When this fails after a change of the engine or the numbers, record the runs again:
  //   node --import tsx scripts/trainer/speedrun.ts --record
  test("the best runs in the BOT window play the same again", async () => {
    const read = (file: string) =>
      JSON.parse(fs.readFileSync(`teamstats/${file}`, "utf8"));
    type Run = { id: string; time: number; turns: number };
    const { version, runs, record } = read("bot-speedruns.json") as {
      version: string;
      runs: Run[];
      record?: Run & { policy: object };
    };
    expect(version).toBe(read("trainer-bot.json").version);
    const best = runs.reduce((a, b) => (b.time < a.time ? b : a));
    expect(await runSpeedrun(best.id)).toEqual({
      time: best.time,
      turns: best.turns,
    });
    if (record) {
      // The game's own limit for these numbers (GameConfigSchema)
      expect(JSON.stringify(record.policy).length).toBeLessThan(20_000);
      expect(
        await runSpeedrun(record.id, speedrunConfig(record.policy)),
      ).toEqual({ time: record.time, turns: record.turns });
    }
  }, 120_000);
});
