import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { NationAllianceBehavior } from "@openfront/engine/execution/nation/NationAllianceBehavior";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { NationEmojiBehavior } from "@openfront/engine/execution/nation/NationEmojiBehavior";
import { NationStructureBehavior } from "@openfront/engine/execution/nation/NationStructureBehavior";
import {
  trainerAttackPlan,
  trainerReachesTribes,
} from "@openfront/engine/execution/nation/TrainerPolicy";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

// The games of 2026-12-31: Franquito and Mortality beat bot 2.14 six times

function rect(game: Game, p: Player, x0: number, x1: number) {
  for (let x = x0; x < x1; x++)
    for (let y = 0; y < 200; y++) p.conquer(game.ref(x, y));
}

/** The bot left, the human in the middle, and a tribe on the human's far side or on ours. */
async function match(policy: object, tribeOnOurSide = false) {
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
      new PlayerInfo("tribe", PlayerType.Bot, null, "tribe_id"),
    ],
    undefined,
    EngineConfig,
  );
  const bot = game.player("bot_id");
  const human = game.player("human_id");
  const tribe = game.player("tribe_id");
  if (tribeOnOurSide) rect(game, tribe, 0, 40);
  rect(game, bot, tribeOnOurSide ? 40 : 0, 100);
  rect(game, human, 100, tribeOnOurSide ? 200 : 160);
  if (!tribeOnOurSide) rect(game, tribe, 160, 200);
  return { game, bot, human, tribe };
}

describe("1v1 Trainer bot: walled off from the tribes by an opponent who still grows", () => {
  const strikes = async (boxed: number, ratio: number, ourTribe = false) => {
    const { game, bot, human, tribe } = await match(
      { attack: { boxed, strike: 1, crushRatio: 5, postCare: 1 } },
      ourTribe,
    );
    // Past the first minute and a half, when it may strike
    while (game.ticks() < game.config().numSpawnPhaseTurns() + 901)
      game.executeNextTick();
    // Posts along the border kept it from striking for two minutes (aUreFhTzZ9)
    for (const y of [20, 60, 100, 140, 180])
      human.buildUnit(UnitType.DefensePost, game.ref(110, y), {});
    const max = game.config().maxTroops(bot);
    bot.setTroops(max * 0.6);
    human.setTroops((max * 0.6) / ratio);
    tribe.setTroops(5_000_000); // too strong to go for
    const random = () => new PseudoRandom(1);
    const emoji = new NationEmojiBehavior(random(), game, bot);
    const attack = new NationAttackBehavior(
      random(),
      game,
      bot,
      0.5,
      0.4,
      0.1,
      new NationAllianceBehavior(random(), game, bot, emoji),
      emoji,
      {} as never,
    );
    // This map has no coast, where the older break-out would come first
    const plan = trainerAttackPlan(game, bot.name());
    (
      attack as unknown as { trainerBoxedIn(o: Player, p: unknown): boolean }
    ).trainerBoxedIn(human, plan);
    game.executeNextTick();
    game.executeNextTick();
    return bot.outgoingAttacks().filter((a) => a.target() === human).length;
  };

  test("strikes with a clear lead, defense posts or not", async () => {
    expect(await strikes(1.25, 1.4)).toBe(1);
  });

  test("waits without the rule and without the lead", async () => {
    expect(await strikes(0, 1.4)).toBe(0);
    expect(await strikes(1.25, 1.1)).toBe(0);
  });

  test("not while there are tribes to take", async () => {
    expect(await strikes(1.25, 1.4, true)).toBe(0);
  });

  test("knows who still reaches tribes", async () => {
    const { game, bot, human } = await match({});
    expect(trainerReachesTribes(game, bot)).toBe(false);
    expect(trainerReachesTribes(game, human)).toBe(true);
  });
});

describe("1v1 Trainer bot: buildings", () => {
  const build = async (
    structures: object,
    { gold = 2_000_000n, cities = 3, theirs = 1, ourTribe = false } = {},
  ) => {
    const { game, bot, human } = await match(
      { attack: { endgame: 1 }, structures: { siloWar: 1, ...structures } },
      ourTribe,
    );
    while (game.ticks() < game.config().numSpawnPhaseTurns() + 601)
      game.executeNextTick();
    bot
      .units(UnitType.City, UnitType.DefensePost)
      .forEach((u) => u.delete(false));
    for (let i = 0; i < cities; i++)
      bot.buildUnit(UnitType.City, game.ref(60, 20 + i * 60), {});
    bot.buildUnit(UnitType.MissileSilo, game.ref(45, 100), {});
    const troops = game.config().maxTroops(bot) * 0.4;
    bot.setTroops(troops);
    human.setTroops(troops * theirs);
    bot.addGold(gold - bot.gold());
    human.addGold(3_000_000n - human.gold());
    const behavior = new NationStructureBehavior(
      new PseudoRandom(1),
      game,
      bot,
    );
    for (let i = 0; i < 5; i++) {
      behavior.handleStructures();
      game.executeNextTick();
    }
    return {
      cities: bot.units(UnitType.City).length - cities,
      posts: bot.units(UnitType.DefensePost).length,
    };
  };

  // anVRXCQr4b: 3.8M in the bank and 3 cities, the player went from 3 to 15
  test("cities once no tribe is left to take", async () => {
    const numbers = { maxCities: 3 };
    expect((await build(numbers)).cities).toBe(0);
    expect((await build({ ...numbers, lateCities: 1 })).cities).toBeGreaterThan(
      0,
    );
    // Close to the hydrogen bomb, or with tribes next to us, it saves on
    expect(
      (await build({ ...numbers, lateCities: 1 }, { ourTribe: true })).cities,
    ).toBe(0);
    expect(
      (await build({ ...numbers, lateCities: 1 }, { gold: 4_500_000n })).cities,
    ).toBe(0);
  });

  // aMdFNMTnKT: 73k came at 1:28, the first post was due at 1:40
  test("a post for its bare price against a bigger army", async () => {
    const numbers = { posts: 3, postCities: 2, postEarly: 1.05 };
    const poor = { gold: 60_000n, cities: 1, ourTribe: true };
    expect((await build(numbers, { ...poor, theirs: 1.2 })).posts).toBe(1);
    expect((await build(numbers, { ...poor, theirs: 0.9 })).posts).toBe(0);
    expect(
      (await build({ ...numbers, postEarly: 0 }, { ...poor, theirs: 1.2 }))
        .posts,
    ).toBe(0);
  });
});
