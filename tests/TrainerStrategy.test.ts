import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { MissileSiloExecution } from "@openfront/engine/execution/MissileSiloExecution";
import { NationNukeBehavior } from "@openfront/engine/execution/nation/NationNukeBehavior";
import { NationStructureBehavior } from "@openfront/engine/execution/nation/NationStructureBehavior";
import {
  trainerSpawnReply,
  trainerTribesGone,
} from "@openfront/engine/execution/nation/TrainerPolicy";
import { NukeExecution } from "@openfront/engine/execution/NukeExecution";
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

test("1v1 Trainer bot: a silo without the price of a second one once they save for the hydrogen bomb", async () => {
  const silos = async (hydroGuard: number, theirs: bigint, ours: bigint) => {
    const { game, bot, human } = await match({
      structures: { siloWar: 1, siloCities: 1, hydroGuard },
    });
    bot.units(UnitType.MissileSilo)[0].delete(false);
    human.buildUnit(UnitType.MissileSilo, game.ref(180, 100), {});
    human.addGold(theirs - human.gold());
    bot.addGold(ours - bot.gold());
    const structures = new NationStructureBehavior(
      new PseudoRandom(1),
      game,
      bot,
    );
    structures.buildSiloIfMissing();
    game.executeNextTick();
    game.executeNextTick();
    return bot.units(UnitType.MissileSilo).length;
  };
  // Silo 1M and one atom bomb 750k
  expect(await silos(2_500_000, 3_000_000n, 1_800_000n)).toBe(1);
  expect(await silos(2_500_000, 3_000_000n, 1_700_000n)).toBe(0);
  expect(await silos(2_500_000, 2_000_000n, 1_800_000n)).toBe(0);
  expect(await silos(0, 3_000_000n, 1_800_000n)).toBe(0);
});

// Miho Nishizumi (2026-12-31) bombed every silo of the bot within seconds of its order, for 750k
// each, from one silo: seven in afKE5JxvTB, and none of them ever fired
test("1v1 Trainer bot: two silos at once get a bomb off at a player who bombs each at once", async () => {
  const play = async (structures: object) => {
    const { game, bot, human, nukes } = await match({
      attack: { ownCare: 1 },
      structures: { siloWar: 1, siloCities: 1, spread: 1, ...structures },
    });
    bot.units(UnitType.MissileSilo)[0].delete(false);
    const theirs = human.buildUnit(
      UnitType.MissileSilo,
      game.ref(180, 100),
      {},
    );
    // Reloads it
    game.addExecution(new MissileSiloExecution(theirs));
    human.addGold(5_000_000n - human.gold());
    bot.addGold(2_800_000n - bot.gold());
    const build = new NationStructureBehavior(new PseudoRandom(1), game, bot);
    const aimed = new Map<number, number>();
    let ordered = 0;
    for (let i = 0; i < 400; i++) {
      build.buildSiloIfMissing();
      if (i % 10 === 0) nukes.maybeSendNuke();
      for (const silo of bot.units(UnitType.MissileSilo)) {
        const seen = aimed.get(silo.id());
        if (seen === undefined) {
          aimed.set(silo.id(), i);
          ordered++;
        } else if (i - seen >= 20 && theirs.isActive()) {
          // Two seconds later, and again until the silo has reloaded
          if (theirs.isInCooldown()) continue;
          if (human.units(UnitType.AtomBomb).length > 0) continue;
          game.addExecution(
            new NukeExecution(UnitType.AtomBomb, human, silo.tile()),
          );
          aimed.set(silo.id(), Infinity);
          break;
        }
      }
      game.executeNextTick();
    }
    return { ordered, theirs: theirs.isActive() };
  };
  const one = await play({ hydroGuard: 2_500_000 });
  expect(one.theirs).toBe(true);
  const two = await play({ siloPair: 1 });
  expect(two).toEqual({ ordered: 2, theirs: false });
});

test("1v1 Trainer bot: no silo when their next bomb is seconds away", async () => {
  for (const siloPair of [0, 1]) {
    const { game, bot, human } = await match({
      structures: { siloWar: 1, siloCities: 1, siloPair },
    });
    bot.units(UnitType.MissileSilo)[0].delete(false);
    human.buildUnit(UnitType.MissileSilo, game.ref(180, 100), {});
    human.addGold(500_000n - human.gold());
    bot.addGold(1_800_000n - bot.gold());
    new NationStructureBehavior(
      new PseudoRandom(1),
      game,
      bot,
    ).buildSiloIfMissing();
    game.executeNextTick();
    game.executeNextTick();
    expect(bot.units(UnitType.MissileSilo)).toHaveLength(1 - siloPair);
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

// hulkiora (2026-12-30): Gucio lost every game in which it spawned first
test("1v1 Trainer bot: has a spot of its own for spawning first", async () => {
  const { game } = await match({ firstSpawn: [70, 90] });
  expect(trainerSpawnReply(game, undefined, "bot")).toEqual({ x: 70, y: 90 });
  // Only while the opponent is not on the map
  expect(trainerSpawnReply(game, game.ref(100, 100), "bot")).toBeNull();
});

// Kris (2026-12-30): "should build at least one defense post"
describe("1v1 Trainer bot: defense posts at the border with the human", () => {
  const play = async (structures: object, gold = 4_000_000n) => {
    const { game, bot, human } = await match({
      attack: {},
      structures: { siloWar: 1, maxCities: 2, ...structures },
    });
    for (const y of [20, 100])
      bot.buildUnit(UnitType.City, game.ref(40, y), {});
    // An even match: far ahead the bot builds none
    for (const y of [20, 60, 100, 140])
      human.buildUnit(UnitType.City, game.ref(180, y), {});
    bot.addGold(gold - bot.gold());
    const structuresOf = new NationStructureBehavior(
      new PseudoRandom(1),
      game,
      bot,
    );
    for (let i = 0; i < 40; i++) {
      structuresOf.handleStructures();
      game.executeNextTick();
    }
    return { game, posts: bot.units(UnitType.DefensePost) };
  };

  test("as many as the numbers say, near the border and apart", async () => {
    const { game, posts } = await play({ posts: 2, postCities: 2 });
    expect(posts).toHaveLength(2);
    const range = game.config().defensePostRange();
    for (const post of posts) {
      // The border is at x = 119
      expect(119 - game.x(post.tile())).toBeGreaterThan(3);
      expect(119 - game.x(post.tile())).toBeLessThan(range / 2);
    }
    expect(
      Math.abs(game.y(posts[0].tile()) - game.y(posts[1].tile())),
    ).toBeGreaterThan(range);
  });

  // Bembe (2026-12-30): too close, most of the circle lay on the opponent's land
  test("far enough back that the circle just reaches the border", async () => {
    const { game, posts } = await play({
      posts: 2,
      postCities: 2,
      postDepth: 0.85,
    });
    expect(posts).toHaveLength(2);
    const range = game.config().defensePostRange();
    for (const post of posts) {
      const behind = 119 - game.x(post.tile());
      expect(behind).toBeGreaterThanOrEqual(range * 0.65);
      expect(behind).toBeLessThan(range);
    }
  });

  test("only with several times its price in gold", async () => {
    const numbers = { posts: 2, postCities: 2, postGold: 8 };
    expect((await play(numbers, 300_000n)).posts).toHaveLength(0);
    // 50k for the first, 100k for the second
    expect((await play(numbers, 500_000n)).posts).toHaveLength(1);
  });

  test("none before enough cities, and none without the number", async () => {
    expect((await play({ posts: 2, postCities: 5 })).posts).toHaveLength(0);
    expect((await play({})).posts).toHaveLength(0);
  });
});
