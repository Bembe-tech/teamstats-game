import {
  Cell,
  Difficulty,
  Nation,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { trainerMaxCities } from "@openfront/engine/execution/nation/TrainerPolicy";
import { NationExecution } from "@openfront/engine/execution/NationExecution";
import { SpawnExecution } from "@openfront/engine/execution/SpawnExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { TestConfig } from "./util/TestConfig";

// The bot after Franquito's wins (2026-12-29): tribes between the other decisions, sized by
// their troops, a home army next to the opponent, and a spawn in the middle.
const ATTACK = {
  tribeEvery: 10,
  tribeRatio: 1.66,
  homeShare: 0.25,
  contactShare: 0.45,
  holdForHydro: 1,
};

function strip(game: Game, p: Player, x0: number, x1: number) {
  for (let x = x0; x < x1; x++)
    for (let y = 0; y < 200; y++) p.conquer(game.ref(x, y));
}

// Tribe left, our bot in the middle, the human right (touching us, or behind a gap)
async function game1v1(attack: object, touching = false) {
  const game = await setup(
    "big_plains",
    {
      difficulty: Difficulty.Impossible,
      trainerBotName: "Teamstats.PRO",
      trainerPolicy: JSON.stringify({ v: 1, attack }),
    },
    [
      new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
      new PlayerInfo("human", PlayerType.Human, null, "human_id"),
      new PlayerInfo("tribe", PlayerType.Bot, null, "tribe_id"),
    ],
    undefined,
    TestConfig,
  );
  const [bot, human, tribe] = ["bot_id", "human_id", "tribe_id"].map((id) =>
    game.player(id),
  );
  strip(game, tribe, 0, 40);
  strip(game, bot, 40, 120);
  strip(game, human, touching ? 120 : 150, 200);
  const max = game.config().maxTroops(bot);
  bot.setTroops(max * 0.4);
  tribe.setTroops(max * 0.05);
  const behavior = new NationAttackBehavior(
    new PseudoRandom(1),
    game,
    bot,
    0.5,
    0.3,
    0.1,
    {} as never,
    { maybeSendAttackEmoji: () => {} } as never,
    {} as never,
  );
  // On a tick the bot looks at the tribes
  while (game.ticks() % 10 !== 0) game.executeNextTick();
  bot.setTroops(max * 0.4);
  tribe.setTroops(max * 0.05);
  const sent = () => {
    const before = tribe.troops();
    behavior.trainerTribes();
    game.executeNextTick();
    const a = bot.outgoingAttacks().find((x) => x.target() === tribe);
    return a === undefined ? 0 : a.troops() / before;
  };
  return { game, bot, human, sent, behavior, tribe };
}

describe("1v1 Trainer bot: tribes", () => {
  test("sends about 1.66x the tribe's troops between its other decisions", async () => {
    const { sent } = await game1v1(ATTACK);
    const ratio = sent();
    expect(ratio).toBeGreaterThan(1.3);
    expect(ratio).toBeLessThan(1.8);
  });

  test("does nothing without the numbers for it (older bots)", async () => {
    const { sent } = await game1v1({});
    expect(sent()).toBe(0);
  });

  test("next to the opponent it keeps contactShare at home", async () => {
    const { sent } = await game1v1(ATTACK, true);
    expect(sent()).toBe(0);
    const { sent: lower } = await game1v1(
      { ...ATTACK, contactShare: 0.25 },
      true,
    );
    expect(lower()).toBeGreaterThan(1.3);
  });

  test("holds the army when the hydrogen bomb is close", async () => {
    const { game, bot, sent } = await game1v1(
      { ...ATTACK, contactShare: 0.25 },
      true,
    );
    bot.buildUnit(UnitType.MissileSilo, game.ref(60, 60), {});
    bot.addGold(4_900_000n);
    expect(sent()).toBe(0);
    // Ten seconds at most, then the tribes again
    for (let i = 0; i < 109; i++) game.executeNextTick();
    expect(sent()).toBeGreaterThan(1.3);
  });
});

// The bot after the games on 2.03 (2026-12-29): it threw its army away in the first 15 seconds
describe("1v1 Trainer bot: opening", () => {
  // The first seconds of play, with free land between us and the others
  async function start(attack: object) {
    const { game, bot, behavior, human } = await game1v1(attack);
    game.config().numSpawnPhaseTurns = () => 0;
    const before = bot.troops();
    const on = behavior.trainerOpening();
    game.executeNextTick();
    const free = bot.outgoingAttacks().find((a) => !a.target().isPlayer());
    return { game, bot, behavior, human, on, before, free };
  }

  test("sends a small share of the army into free land and nothing else", async () => {
    const { on, before, free } = await start({ ...ATTACK, opening: 0.05 });
    expect(on).toBe(true);
    expect(free).toBeDefined();
    expect(free!.troops()).toBeLessThan(before * 0.06);
    expect(free!.troops()).toBeGreaterThan(before * 0.03);
  });

  test("older bots have no opening", async () => {
    expect((await start(ATTACK)).on).toBe(false);
  });

  test("an attack on us ends it for good", async () => {
    const { game, bot, behavior, human } = await start({
      ...ATTACK,
      opening: 0.05,
    });
    for (let x = 119; x < 150; x++) human.conquer(game.ref(x, 5));
    human.setTroops(100_000);
    game.addExecution(new AttackExecution(50_000, human, bot.id()));
    game.executeNextTick();
    game.executeNextTick();
    expect(bot.incomingAttacks().length).toBe(1);
    expect(behavior.trainerOpening()).toBe(false);
    bot.incomingAttacks()[0].delete();
    expect(behavior.trainerOpening()).toBe(false);
  });
});

test("1v1 Trainer bot: an attack still strong enough is not started over", async () => {
  const again = async (tribeTopUp: number) => {
    const { game, bot, tribe, sent, behavior } = await game1v1({
      ...ATTACK,
      tribeTopUp,
    });
    sent();
    const stack = () =>
      bot
        .outgoingAttacks()
        .filter((a) => a.target() === tribe)
        .reduce((sum, a) => sum + a.troops(), 0);
    while (game.ticks() % 10 !== 0) game.executeNextTick();
    // Most of it still there, but short of tribeRatio, and an army at home to send more
    const before = stack();
    tribe.setTroops(before / 1.3);
    bot.setTroops(game.config().maxTroops(bot) * 0.6);
    behavior.trainerTribes();
    game.executeNextTick();
    return stack() / before;
  };
  expect(await again(0)).toBeGreaterThan(1);
  expect(await again(1)).toBeLessThanOrEqual(1);
});

test("1v1 Trainer bot: the city limit counts only on Normal maps of trainer games", () => {
  const game = (extra: object) =>
    ({
      config: () => ({
        gameConfig: () => ({
          gameMap: "Australia",
          trainerPolicy: '{"v":1,"structures":{"maxCities":3}}',
          ...extra,
        }),
      }),
    }) as unknown as Game;
  const trainerBotName = "Teamstats.PRO";
  expect(trainerMaxCities(game({ trainerBotName }))).toBe(3);
  expect(trainerMaxCities(game({}))).toBeNull();
  expect(
    trainerMaxCities(game({ trainerBotName, gameMapSize: "Compact" })),
  ).toBeNull();
});

test.each([1, 2])(
  "1v1 Trainer bot: spawns in the middle when the human leaves it free (spawn %i)",
  async (spawn) => {
    const game = await setup(
      "big_plains",
      {
        difficulty: Difficulty.Impossible,
        trainerBotName: "Teamstats.PRO",
        trainerPolicy: JSON.stringify({ v: 1, spawn }),
      },
      [],
      undefined,
      TestConfig,
      false,
      [
        new Nation(
          new Cell(20, 180),
          new PlayerInfo("Teamstats.PRO", PlayerType.Nation, null, "bot_id"),
        ),
      ],
    );
    const human = new PlayerInfo("human", PlayerType.Human, "c", "human_id");
    game.addPlayer(human);
    game.addExecution(new NationExecution("g", game.nations()[0]));
    game.addExecution(new SpawnExecution("g", human, game.ref(5, 5)));
    for (let i = 0; i < 10; i++) game.executeNextTick();
    const tile = game.player("bot_id").spawnTile()!;
    expect(Math.abs(game.x(tile) - 100)).toBeLessThan(35);
    expect(Math.abs(game.y(tile) - 100)).toBeLessThan(35);
  },
);

// Kris's win over 2.10 (aH22p3QdNc, 2026-12-30): 302k behind our hydrogen bomb into 291k left
// 11k at home, and the answer took half our land
test("1v1 Trainer bot: goes in behind its hydrogen bomb only with a clear edge", async () => {
  const goes = async (hydroEdge: number, theirs: number) => {
    const { game, bot, behavior, human } = await game1v1(
      { ...ATTACK, strike: 1, hydroEdge },
      true,
    );
    human.setTroops(theirs);
    bot.setTroops(100_000);
    const target = game.ref(150, 50);
    human.relinquish(target);
    game.setFallout(target, true);
    const inner = behavior as unknown as {
      hydros: Map<unknown, number>;
      trainerHydroFollowUp(o: Player): boolean;
    };
    inner.hydros.set({ isActive: () => false }, target);
    return inner.trainerHydroFollowUp(human);
  };
  expect(await goes(1, 90_000)).toBe(true);
  expect(await goes(1.5, 90_000)).toBe(false);
  expect(await goes(1.5, 60_000)).toBe(true);
});
