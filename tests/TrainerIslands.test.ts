import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { trainerIslands } from "@openfront/engine/execution/nation/TrainerIslands";
import { setup } from "./util/Setup";

// Bembe, 2026-12-30: "there are many such islands on Australia, our bot could take them too"

async function match(islands: number) {
  const game = await setup(
    "world",
    {
      difficulty: Difficulty.Impossible,
      trainerBotName: "Teamstats.PRO",
      trainerPolicy: JSON.stringify({
        v: 1,
        boats: { islands, every: 1800, safe: 1, hop: 1 },
      }),
    },
    [
      new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
      new PlayerInfo("human", PlayerType.Human, null, "human_id"),
    ],
  );
  const bot = game.player("bot_id");
  // All land that is not an island is ours, so only islands are left
  const own = new Set(trainerIslands(game).flatMap((i) => i.shore));
  const queue = [...own];
  for (const t of queue) {
    for (const n of game.neighbors(t)) {
      if (game.isLand(n) && !own.has(n)) {
        own.add(n);
        queue.push(n);
      }
    }
  }
  game.forEachTile((t) => {
    if (game.isLand(t) && !own.has(t)) bot.conquer(t);
  });
  bot.addTroops(100_000);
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
  const look = () =>
    (behavior as unknown as { maybeIslandBoat(): void }).maybeIslandBoat();
  return { game, bot, look };
}

describe("1v1 Trainer bot: free islands", () => {
  test("one small boat at a time takes them", async () => {
    const { game, bot, look } = await match(1);
    const islands = trainerIslands(game);
    expect(islands.length).toBeGreaterThan(1);
    const ours = () =>
      islands.filter((i) => i.shore.some((t) => game.owner(t) === bot)).length;
    expect(ours()).toBe(0);
    let most = 0;
    for (let i = 0; i < 1500; i++) {
      look();
      game.executeNextTick();
      const boats = bot.units(UnitType.TransportShip);
      most = Math.max(most, boats.length);
      for (const b of boats) expect(b.troops()).toBeLessThan(5_000);
    }
    expect(most).toBe(1);
    expect(ours()).toBeGreaterThan(1);
  });

  test("none before its time, and none with the rule off", async () => {
    for (const islands of [0, 3600]) {
      const { game, bot, look } = await match(islands);
      for (let i = 0; i < 100; i++) {
        look();
        game.executeNextTick();
        expect(bot.units(UnitType.TransportShip)).toHaveLength(0);
      }
    }
  });
});

// Bembe, 2026-12-30: "the moment it touches water it has to start sending boats"
test("1v1 Trainer bot: the first boat leaves within a second or two of the first coast", async () => {
  const wait = async (atOnce: number) => {
    const game = await setup(
      "half_land_half_ocean",
      {
        difficulty: Difficulty.Impossible,
        trainerBotName: "Teamstats.PRO",
        trainerPolicy: JSON.stringify({ v: 1, boats: { atOnce } }),
      },
      [
        new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
        new PlayerInfo("human", PlayerType.Human, null, "human_id"),
      ],
    );
    while (game.inSpawnPhase()) game.executeNextTick();
    const bot = game.player("bot_id");
    let coast = 0;
    while (game.isLand(game.ref(coast, 0))) coast++;
    bot.conquer(game.ref(0, 0));
    bot.addTroops(100_000);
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
    const inner = behavior as unknown as { maybeFarBoat(): void };
    const step = (i: number) => {
      if (i % 40 === 0) inner.maybeFarBoat();
      behavior.trainerSea();
      game.executeNextTick();
    };
    for (let i = 0; i < 45; i++) step(i);
    bot.conquer(game.ref(coast - 1, 0));
    for (let i = 45; i < 400; i++) {
      step(i);
      if (bot.units(UnitType.TransportShip).length > 0) return i - 45;
    }
    return Infinity;
  };
  expect(await wait(1)).toBeLessThan(20);
  expect(await wait(0)).toBeGreaterThan(100);
});
