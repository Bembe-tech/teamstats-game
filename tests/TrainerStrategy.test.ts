import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { NationNukeBehavior } from "@openfront/engine/execution/nation/NationNukeBehavior";
import { NationStructureBehavior } from "@openfront/engine/execution/nation/NationStructureBehavior";
import {
  trainerSpawnReply,
  trainerTribesGone,
} from "@openfront/engine/execution/nation/TrainerPolicy";
import { PlayerExecution } from "@openfront/engine/execution/PlayerExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

// The rules Bembe asked for after the second package of games (2026-12-29)

function rect(game: Game, p: Player, x0: number, x1: number, y0 = 0, y1 = 200) {
  for (let x = x0; x < x1; x++)
    for (let y = y0; y < y1; y++) p.conquer(game.ref(x, y));
}

/** Our bot left, the human right, with a pocket in our land on a narrow strip. */
async function match(policy: object, pocket = false) {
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
    ],
    undefined,
    EngineConfig,
  );
  const bot = game.player("bot_id");
  const human = game.player("human_id");
  rect(game, bot, 0, 120);
  rect(game, human, 120, 200);
  if (pocket) {
    rect(game, human, 20, 70, 70, 130);
    rect(game, human, 70, 120, 96, 104);
  }
  bot.setTroops(500_000);
  human.setTroops(300_000);
  bot.buildUnit(UnitType.MissileSilo, game.ref(5, 5), {});
  // The spawn protection of a new game keeps bombs from launching
  while (game.isSpawnImmunityActive()) game.executeNextTick();
  const nukes = new NationNukeBehavior(
    new PseudoRandom(1),
    game,
    bot,
    {} as never,
    { maybeSendEmoji: () => {}, maybeSendAttackEmoji: () => {} } as never,
  );
  return { game, bot, human, nukes };
}

describe("1v1 Trainer bot: annexing with one atom bomb", () => {
  test("cuts a pocket off at its narrow strip and gets the land", async () => {
    const { game, bot, human, nukes } = await match(
      { attack: { cutTiles: 1000 } },
      true,
    );
    game.addExecution(new PlayerExecution(bot), new PlayerExecution(human));
    bot.addGold(800_000n);
    const inside = game.ref(40, 100);
    expect(game.owner(inside)).toBe(human);
    nukes.maybeSendNuke();
    for (let i = 0; i < 3; i++) game.executeNextTick();
    const [bomb] = bot.units(UnitType.AtomBomb);
    // On the strip, not in the pocket or the main land
    expect(game.x(bomb.targetTile()!)).toBeGreaterThan(65);
    expect(game.x(bomb.targetTile()!)).toBeLessThan(125);
    for (let i = 0; i < 300 && game.owner(inside) !== bot; i++) {
      nukes.followCuts();
      game.executeNextTick();
    }
    expect(game.owner(inside)).toBe(bot);
    expect(game.owner(game.ref(25, 75))).toBe(bot);
    expect(human.isAlive()).toBe(true);
  });

  test("keeps the bomb when there is nothing to cut off", async () => {
    const { game, bot, nukes } = await match({ attack: { cutTiles: 1000 } });
    bot.addGold(800_000n);
    nukes.maybeSendNuke();
    for (let i = 0; i < 3; i++) game.executeNextTick();
    expect(bot.units(UnitType.AtomBomb)).toHaveLength(0);
  });
});

describe("1v1 Trainer bot: the tribes are gone", () => {
  const cities = (game: Game, p: Player, spots: [number, number][]) => {
    for (const [x, y] of spots) p.buildUnit(UnitType.City, game.ref(x, y), {});
  };

  test("atom bombs on the human's cities, but never under three", async () => {
    const { game, bot, human, nukes } = await match({ attack: { endgame: 1 } });
    expect(trainerTribesGone(game)).toBe(true);
    cities(game, human, [
      [180, 10],
      [180, 100],
      [180, 190],
    ]);
    bot.addGold(800_000n);
    nukes.maybeSendNuke();
    for (let i = 0; i < 3; i++) game.executeNextTick();
    expect(bot.units(UnitType.AtomBomb)).toHaveLength(0);
    cities(game, human, [[140, 55]]);
    nukes.maybeSendNuke();
    for (let i = 0; i < 3; i++) game.executeNextTick();
    expect(bot.units(UnitType.AtomBomb)).toHaveLength(1);
    for (let i = 0; i < 300 && bot.units(UnitType.AtomBomb).length > 0; i++)
      game.executeNextTick();
    expect(human.units(UnitType.City)).toHaveLength(3);
  });

  test("off for older numbers", async () => {
    const { game } = await match({});
    expect(trainerTribesGone(game)).toBe(false);
  });
});

test("1v1 Trainer bot: no new silo while theirs can bomb it", async () => {
  for (const siloWar of [0, 1]) {
    const { game, bot, human } = await match({
      structures: { siloWar, siloCities: 1 },
    });
    bot.units(UnitType.MissileSilo)[0].delete(false);
    bot.buildUnit(UnitType.City, game.ref(60, 20), {});
    human.buildUnit(UnitType.MissileSilo, game.ref(180, 100), {});
    human.addGold(1_000_000n);
    bot.addGold(1_500_000n);
    const structures = new NationStructureBehavior(
      new PseudoRandom(1),
      game,
      bot,
    );
    for (let i = 0; i < 20; i++) {
      structures.handleStructures();
      game.executeNextTick();
    }
    expect(bot.units(UnitType.MissileSilo)).toHaveLength(siloWar === 1 ? 0 : 1);
  }
});

test("1v1 Trainer bot: one silo at a time, however much gold it has", async () => {
  const { game, bot } = await match({
    structures: { siloWar: 1, siloCities: 1, spread: 1 },
  });
  bot.units(UnitType.MissileSilo)[0].delete(false);
  bot.addGold(10_000_000n);
  const structures = new NationStructureBehavior(
    new PseudoRandom(1),
    game,
    bot,
  );
  for (let i = 0; i < 10; i++) {
    structures.buildSiloIfMissing();
    structures.handleStructures();
    game.executeNextTick();
  }
  expect(bot.units(UnitType.MissileSilo)).toHaveLength(1);
});

test("1v1 Trainer bot: answers the opponent's spawn from its list", async () => {
  const { game } = await match({
    spawnReplies: [
      [100, 100, 60, 60],
      [100, 110, 150, 150],
    ],
  });
  const at = (x: number, y: number) =>
    trainerSpawnReply(game, game.ref(x, y), "bot");
  expect(at(100, 103)).toEqual({ x: 60, y: 60 });
  expect(at(100, 109)).toEqual({ x: 150, y: 150 });
  // Further than a twelfth of the map from every spot of the list
  expect(at(140, 100)).toBeNull();
  expect(trainerSpawnReply(game, undefined, "bot")).toBeNull();
});
