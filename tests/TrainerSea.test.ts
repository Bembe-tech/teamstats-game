import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { NationWarshipBehavior } from "@openfront/engine/execution/nation/NationWarshipBehavior";
import { tribesToCoast } from "@openfront/engine/execution/nation/TrainerCoast";
import { trainerAttackPlan } from "@openfront/engine/execution/nation/TrainerPolicy";
import { TransportShipExecution } from "@openfront/engine/execution/TransportShipExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

// TRAINER.PRO: what Bembe's win over 2.12 (2026-12-30) showed: contaminated land, a slow way
// to the sea and a blockade by two warships.
function conquerRect(
  game: Game,
  p: Player,
  [x0, x1]: [number, number],
  [y0, y1]: [number, number],
) {
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) {
      const t = game.ref(x, y);
      if (game.isLand(t)) p.conquer(t);
    }
  }
}

async function match(policy: object, map: string, tribes = 0) {
  const game = await setup(
    map,
    {
      difficulty: Difficulty.Impossible,
      infiniteGold: true,
      instantBuild: true,
      trainerBotName: "Teamstats.PRO",
      trainerPolicy: JSON.stringify({ v: 1, ...policy }),
    },
    [
      new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
      new PlayerInfo("human", PlayerType.Human, null, "human_id"),
      ...Array.from(
        { length: tribes },
        (_, i) => new PlayerInfo(`t${i}`, PlayerType.Bot, null, `t${i}_id`),
      ),
    ],
  );
  const bot = game.player("bot_id");
  const random = new PseudoRandom(1);
  const warships = new NationWarshipBehavior(random, game, bot, {
    maybeSendEmoji: () => {},
  } as never);
  const behavior = new NationAttackBehavior(
    random,
    game,
    bot,
    0.5,
    0.6,
    0.3,
    {} as never,
    {} as never,
    warships,
  );
  return { game, bot, human: game.player("human_id"), behavior };
}

describe("contaminated land", () => {
  async function next(noFallout: number) {
    const m = await match({ attack: { noFallout } }, "big_plains");
    const { game, bot, human } = m;
    // A lane of 4 tiles: free land, then contaminated land
    conquerRect(game, bot, [0, 50], [0, 200]);
    conquerRect(game, human, [50, 70], [4, 200]);
    for (let y = 0; y < 4; y++) {
      for (let x = 60; x < 70; x++) game.setFallout(game.ref(x, y), true);
    }
    bot.addTroops(500_000 - bot.troops());
    return m;
  }
  const taken = (game: Game, bot: Player) => {
    let n = 0;
    for (let y = 0; y < 4; y++) {
      for (let x = 60; x < 70; x++) {
        if (game.owner(game.ref(x, y)) === bot) n++;
      }
    }
    return n;
  };
  async function attack(noFallout: number) {
    const { game, bot, behavior } = await next(noFallout);
    game.addExecution(
      new AttackExecution(300_000, bot, game.terraNullius().id()),
    );
    for (let i = 0; i < 100; i++) {
      game.executeNextTick();
      behavior.trainerSea();
    }
    return { land: taken(game, bot), out: bot.outgoingAttacks().length };
  }

  test("an attack on free land goes home when it gets there", async () => {
    expect((await attack(0)).land).toBeGreaterThan(20);
    const { land, out } = await attack(1);
    expect(land).toBeLessThan(3);
    expect(out).toBe(0);
  });

  test("no attack on free land with contaminated land at the border", async () => {
    const { game, bot, behavior } = await next(1);
    expect(behavior.sendAttack(game.terraNullius())).toBe(true);
    conquerRect(game, bot, [50, 60], [0, 4]);
    expect(behavior.sendAttack(game.terraNullius())).toBe(false);
  });
});

test("finds the tribes on the shortest way to the sea", async () => {
  const { game, bot } = await match({}, "half_land_half_ocean", 2);
  const w = game.width();
  const h = game.height();
  let coast = 0;
  while (coast < w && game.isLand(game.ref(coast, 0))) coast++;
  expect(coast).toBeGreaterThan(5);
  const near = game.player("t0_id");
  const far = game.player("t1_id");
  conquerRect(game, bot, [2, 4], [0, h]);
  conquerRect(game, near, [4, coast], [0, h]);
  conquerRect(game, far, [0, 2], [0, h]);
  expect([...tribesToCoast(game, bot)]).toEqual([near]);
  // At the sea there is nothing left to find
  bot.conquer(game.ref(coast - 1, 0));
  expect(tribesToCoast(game, bot).size).toBe(0);
});

describe("a blockade", () => {
  async function sunk(safe: number, navy: number) {
    const m = await match(
      { boats: { safe }, structures: { navy } },
      "half_land_half_ocean",
    );
    const { game, bot, human, behavior } = m;
    const h = game.height();
    conquerRect(game, bot, [0, game.width()], [0, Math.floor(h / 2)]);
    conquerRect(game, human, [0, game.width()], [Math.floor(h / 2), h]);
    let coast = 0;
    while (game.isLand(game.ref(coast, 0))) coast++;
    bot.addGold(5_000_000n);
    const port = human.buildUnit(UnitType.Port, game.ref(coast - 1, h - 1), {});
    const sea = game.ref(coast + 1, h - 2);
    human.buildUnit(UnitType.Warship, sea, { patrolTile: sea });
    const boat = bot.buildUnit(UnitType.TransportShip, game.ref(coast - 1, 0), {
      troops: 10,
      targetTile: port.tile(),
    } as never);
    behavior.trainerSea();
    boat.delete(true, human);
    for (let i = 0; i < 40; i++) {
      game.executeNextTick();
      behavior.trainerSea();
    }
    return bot;
  }

  test("is answered with a port and more warships than theirs", async () => {
    const bot = await sunk(1, 1);
    expect(bot.unitsConstructed(UnitType.Port)).toBe(1);
    expect(bot.unitsConstructed(UnitType.Warship)).toBeGreaterThanOrEqual(2);
  });

  test("is left alone when the rule is off", async () => {
    const bot = await sunk(1, 0);
    expect(bot.unitsConstructed(UnitType.Port)).toBe(0);
  });
});

test("each all-in called back asks for a bigger army next time", async () => {
  const { game, bot, human, behavior } = await match(
    { attack: { failCare: 0.3 } },
    "big_plains",
  );
  conquerRect(game, bot, [0, 100], [0, 200]);
  conquerRect(game, human, [100, 200], [0, 200]);
  const inner = behavior as unknown as {
    failed: number[];
    frontCost(p: Player, plan: unknown): number;
  };
  const plan = trainerAttackPlan(game, "Teamstats.PRO");
  expect(inner.frontCost(human, plan)).toBe(1);
  inner.failed.push(game.ticks(), game.ticks());
  expect(inner.frontCost(human, plan)).toBeCloseTo(1.6);
});

test("a boat for land contaminated meanwhile turns back", async () => {
  const { game, bot, behavior } = await match(
    { attack: { noFallout: 1 } },
    "half_land_half_ocean",
  );
  let coast = 0;
  while (game.isLand(game.ref(coast, 0))) coast++;
  bot.conquer(game.ref(coast - 1, 0));
  bot.addTroops(1000);
  const target = game.ref(coast - 1, game.height() - 1);
  game.addExecution(new TransportShipExecution(bot, target, 100));
  game.executeNextTick();
  game.executeNextTick();
  const [boat] = bot.units(UnitType.TransportShip);
  expect(boat).toBeDefined();
  game.setFallout(boat.targetTile()!, true);
  behavior.trainerSea();
  game.executeNextTick();
  game.executeNextTick();
  expect(!boat.isActive() || boat.transportShipState().isRetreating).toBe(true);
});
