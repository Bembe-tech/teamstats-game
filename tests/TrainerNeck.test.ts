import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { NationStructurePlacement } from "@openfront/engine/execution/nation/NationStructurePlacement";
import { trainerAim } from "@openfront/engine/execution/nation/TrainerAim";
import {
  trainerBlastSplit,
  trainerNeck,
} from "@openfront/engine/execution/nation/TrainerNeck";
import { trainerAttackPlan } from "@openfront/engine/execution/nation/TrainerPolicy";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

// Bembe, 2027-01-01: land of the 1v1 bot on a thin strip, annexed by tribes and by Franquito

type Rect = [number, number, number, number];
const rect = (game: Game, p: Player, [x0, x1, y0, y1]: Rect) => {
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) p.conquer(game.ref(x, y));
  }
};

/** The bot's land left and right of x 60-100, joined by a strip `width` wide under a tribe. */
async function match(width: number, policy: object = {}) {
  const game = await setup(
    "big_plains",
    {
      difficulty: Difficulty.Impossible,
      trainerBotName: "Teamstats.PRO",
      trainerPolicy: JSON.stringify({ v: 1, ...policy }),
    },
    [
      new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
      new PlayerInfo("human", PlayerType.Human, null, "human_id"),
      new PlayerInfo("near", PlayerType.Bot, null, "near_id"),
      new PlayerInfo("far", PlayerType.Bot, null, "far_id"),
    ],
    undefined,
    EngineConfig,
  );
  const [bot, human, near, far] = ["bot", "human", "near", "far"].map((id) =>
    game.player(`${id}_id`),
  );
  rect(game, human, [0, 200, 0, 200]);
  rect(game, bot, [10, 60, 20, 180]);
  rect(game, bot, [100, 160, 70, 130]);
  rect(game, bot, [60, 100, 100, 100 + width]);
  rect(game, near, [62, 98, 80, 100]);
  rect(game, far, [20, 50, 2, 20]);
  while (game.isSpawnImmunityActive()) game.executeNextTick();
  return { game, bot, human, near, far };
}

describe("a thin strip of our land", () => {
  test("is found with what hangs on it and the tribe next to it", async () => {
    const { game, bot, near } = await match(6);
    const neck = trainerNeck(game, bot, 6)!;
    expect(neck.tiles).toBeGreaterThanOrEqual(60 * 60 * 0.95);
    expect(neck.tiles).toBeLessThan(60 * 60 + 40 * 6);
    expect(neck.tribes).toEqual([near]);
  });

  test("is none when it is wide", async () => {
    const { game, bot } = await match(20);
    expect(trainerNeck(game, bot, 6)).toBeNull();
  });

  test("does not count with a second way around", async () => {
    const { game, bot } = await match(6);
    rect(game, bot, [60, 100, 120, 126]);
    expect(trainerNeck(game, bot, 6)).toBeNull();
  });

  test("puts the tribe beside it first", async () => {
    const first = async (mend: number) => {
      const { game, bot, near } = await match(6, { attack: { mend } });
      const behavior = new NationAttackBehavior(
        new PseudoRandom(1),
        game,
        bot,
        0.5,
        0.6,
        0.3,
        {} as never,
        {} as never,
        {} as never,
      );
      const at = (
        behavior as unknown as { tribesAtNeck(p: object): Set<Player> }
      ).tribesAtNeck(trainerAttackPlan(game, bot.name())!);
      return at.has(near);
    };
    expect(await first(0.05)).toBe(true);
    expect(await first(0.9)).toBe(false);
    expect(await first(0)).toBe(false);
  });
});

describe("a silo of the 1v1 Trainer bot", () => {
  test("cuts land off when a bomb hits it on a strip only", async () => {
    const { game, bot } = await match(20);
    expect(trainerBlastSplit(game, bot, game.ref(80, 110), 30)).toBeGreaterThan(
      1500,
    );
    expect(trainerBlastSplit(game, bot, game.ref(30, 60), 15)).toBe(0);
  });

  test("stands where no bomb does that", async () => {
    const { game, bot } = await match(20, { structures: { safeSilo: 1 } });
    for (let seed = 1; seed <= 10; seed++) {
      const tile = new NationStructurePlacement(
        new PseudoRandom(seed),
        game,
        bot,
      ).spawnTile(UnitType.MissileSilo)!;
      const lost = trainerBlastSplit(
        game,
        bot,
        tile,
        game.config().nukeMagnitudes(UnitType.AtomBomb).outer,
      );
      expect(lost).toBeLessThanOrEqual(bot.numTilesOwned() * 0.01);
    }
  });
});

test("a building that a bomb is on its way to is no target", async () => {
  const { game, bot, human } = await match(6);
  const city = human.buildUnit(UnitType.City, game.ref(185, 30), {});
  const aim = (doomed: boolean) =>
    trainerAim(game, bot, human, UnitType.AtomBomb, () => true, {
      doomed: (u) => doomed && u === city,
    });
  expect(aim(false)).not.toBeNull();
  expect(aim(true)).toBeNull();
});
