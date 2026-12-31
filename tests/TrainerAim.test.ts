import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { NationNukeBehavior } from "@openfront/engine/execution/nation/NationNukeBehavior";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

// Bembe, 2026-12-30: no bomb of the 1v1 bot on its own buildings or land, and each one where it
// destroys the most of the opponent's buildings

/** Our bot left of x = 40, the human right of it. */
async function match(ownCare: number, gold: bigint) {
  const game = await setup(
    "big_plains",
    {
      difficulty: Difficulty.Impossible,
      trainerBotName: "Teamstats.PRO",
      trainerPolicy: JSON.stringify({ v: 1, attack: { ownCare } }),
    },
    [
      new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
      new PlayerInfo("human", PlayerType.Human, null, "human_id"),
    ],
    undefined,
    EngineConfig,
  );
  const bot = game.player("bot_id");
  const human = game.player("human_id");
  for (let x = 0; x < 200; x++) {
    for (let y = 0; y < 200; y++) {
      (x < 40 ? bot : human).conquer(game.ref(x, y));
    }
  }
  bot.buildUnit(UnitType.MissileSilo, game.ref(5, 5), {});
  while (game.isSpawnImmunityActive()) game.executeNextTick();
  const nukes = new NationNukeBehavior(
    new PseudoRandom(1),
    game,
    bot,
    {} as never,
    { maybeSendEmoji: () => {}, maybeSendAttackEmoji: () => {} } as never,
  );
  bot.removeGold(bot.gold());
  bot.addGold(gold);
  return { game, bot, human, nukes };
}

function aim(game: Game, bot: Player, type: UnitType) {
  for (let i = 0; i < 3; i++) game.executeNextTick();
  return bot.units(type).map((n) => n.targetTile()!);
}

const dist = (game: Game, a: number, b: number) =>
  Math.sqrt(game.euclideanDistSquared(a, b));

describe("1v1 Trainer bot: where its bombs go", () => {
  test("a hydrogen bomb moved off a city near the border spares our land", async () => {
    const old = await match(0, 6_000_000n);
    const city = old.human
      .buildUnit(UnitType.City, old.game.ref(100, 100), {})
      .tile();
    old.nukes.maybeSendNuke();
    expect(aim(old.game, old.bot, UnitType.HydrogenBomb)).toEqual([city]);

    const { game, bot, human, nukes } = await match(1, 6_000_000n);
    human.buildUnit(UnitType.City, city, {});
    const ours = bot.buildUnit(UnitType.City, game.ref(35, 100), {}).tile();
    nukes.maybeSendNuke();
    const [target] = aim(game, bot, UnitType.HydrogenBomb);
    expect(dist(game, target, city)).toBeLessThan(100);
    expect(dist(game, target, ours)).toBeGreaterThanOrEqual(100);
    // The circle at most grazes our land
    expect(game.x(target)).toBeGreaterThan(130);
  });

  test("a hydrogen bomb takes as many of their buildings as it can reach", async () => {
    const { game, bot, human, nukes } = await match(1, 6_000_000n);
    // No single one of them has all the others within reach
    const all = [
      [195, 5],
      [195, 170],
      [160, 90],
    ].map(([x, y]) =>
      human.buildUnit(UnitType.City, game.ref(x, y), {}).tile(),
    );
    nukes.maybeSendNuke();
    const [target] = aim(game, bot, UnitType.HydrogenBomb);
    for (const t of all) expect(dist(game, target, t)).toBeLessThan(100);
  });

  test("no hydrogen bomb where it could only land on us", async () => {
    const { game, bot, human, nukes } = await match(1, 6_000_000n);
    human.buildUnit(UnitType.City, game.ref(41, 100), {});
    nukes.maybeSendNuke();
    expect(aim(game, bot, UnitType.HydrogenBomb)).toEqual([]);
  });

  test("no bomb just ahead of an army of ours that is overrunning them", async () => {
    for (const troops of [0, 900_000]) {
      const { game, bot, human, nukes } = await match(1, 1_000_000n);
      human.buildUnit(UnitType.MissileSilo, game.ref(80, 100), {});
      human.setTroops(100_000);
      if (troops > 0) bot.createAttack(human, troops, null, new Set());
      nukes.maybeSendNuke();
      expect(aim(game, bot, UnitType.AtomBomb)).toHaveLength(
        troops > 0 ? 0 : 1,
      );
    }
  });

  test("an atom bomb on their silo next to our city spares the city", async () => {
    const { game, bot, human, nukes } = await match(1, 1_000_000n);
    const silo = human
      .buildUnit(UnitType.MissileSilo, game.ref(50, 100), {})
      .tile();
    const ours = bot.buildUnit(UnitType.City, game.ref(30, 100), {}).tile();
    nukes.maybeSendNuke();
    const [target] = aim(game, bot, UnitType.AtomBomb);
    expect(dist(game, target, silo)).toBeLessThan(30);
    expect(dist(game, target, ours)).toBeGreaterThanOrEqual(30);
  });
});
