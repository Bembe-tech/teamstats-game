import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { NationStructurePlacement } from "@openfront/engine/execution/nation/NationStructurePlacement";
import { TribeRace } from "@openfront/engine/execution/nation/TrainerDeny";
import { trainerAttackPlan } from "@openfront/engine/execution/nation/TrainerPolicy";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

// TRAINER.PRO: what Bane and Bembe asked for on 2026-12-30.
function conquerRect(
  game: Game,
  p: Player,
  [x0, x1]: [number, number],
  [y0, y1]: [number, number] = [0, 200],
) {
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) p.conquer(game.ref(x, y));
  }
}

async function match(
  policy: { attack?: object; structures?: object },
  tribes = 0,
  map = "big_plains",
) {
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
  const human = game.player("human_id");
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
  const inner = behavior as unknown as {
    frontCost(p: Player, plan: unknown): number;
    siloRace(plan: unknown): number | null;
    crushRatio(p: Player, plan: unknown): number;
    calculateBotAttackTroops(p: Player, max: number): number;
    trainerBoatBank(p: Player, plan: unknown): void;
    botReserveRatio(p: Player): number;
    extraLand(plan: unknown): ((p: Player) => number) | undefined;
  };
  const plan = () => trainerAttackPlan(game, "Teamstats.PRO")!;
  return { game, bot, human, behavior, inner, plan };
}

describe("pulling out of an attack that no longer pays", () => {
  async function strike(pullOut: number, theirs = 600_000) {
    const { game, bot, human, behavior } = await match({ attack: { pullOut } });
    conquerRect(game, bot, [0, 100]);
    conquerRect(game, human, [100, 200]);
    bot.addTroops(400_000 - bot.troops());
    human.addTroops(theirs - human.troops());
    game.addExecution(new AttackExecution(200_000, bot, human.id()));
    let called = false;
    for (let i = 0; i < 60; i++) {
      game.executeNextTick();
      behavior.trainerPullOut();
      called ||= bot.outgoingAttacks().some((a) => a.retreating());
    }
    return called;
  }

  // The test rules take one troop a tile
  test("comes home when a tile costs more than it is worth", async () => {
    expect(await strike(0.5)).toBe(true);
  });

  test("stays while the land is cheap, and does nothing when it is off", async () => {
    expect(await strike(2)).toBe(false);
    expect(await strike(0)).toBe(false);
  });

  test("finishes an opponent with hardly any army left", async () => {
    expect(await strike(0.5, 50_000)).toBe(false);
  });
});

test("an all-in needs a bigger army where the front has defense posts", async () => {
  const { game, bot, human, inner, plan } = await match({
    attack: { postCare: 1 },
  });
  conquerRect(game, bot, [0, 100]);
  conquerRect(game, human, [100, 200]);
  expect(inner.frontCost(human, plan())).toBe(1);
  human.buildUnit(UnitType.DefensePost, game.ref(105, 50), {});
  game.executeNextTick();
  const one = inner.frontCost(human, plan());
  expect(one).toBeGreaterThan(1);
  expect(one).toBeLessThan(2);
  expect(inner.frontCost(human, { ...plan(), postCare: 0 })).toBe(1);
});

test("keeps a smaller army home after losing its silo", async () => {
  const { game, bot, inner, plan } = await match({
    attack: { siloRace: 0.2, homeShare: 0.3 },
  });
  conquerRect(game, bot, [0, 100]);
  expect(inner.siloRace(plan())).toBeNull(); // never had one
  const silo = bot.buildUnit(UnitType.MissileSilo, game.ref(50, 50), {});
  expect(inner.siloRace(plan())).toBeNull();
  silo.delete(false);
  expect(inner.siloRace(plan())).toBe(0.2);
  expect(inner.siloRace({ ...plan(), siloRace: 0 })).toBeNull();
});

test("the tribe that shuts the opponent off is worth the land behind it", async () => {
  const { game, bot, human } = await match({}, 3);
  const [gate, behind, own] = ["t0_id", "t1_id", "t2_id"].map((id) =>
    game.player(id),
  );
  // bot | gate | human, with `behind` reachable only through the gate; `own` only we touch
  conquerRect(game, own, [0, 20]);
  conquerRect(game, bot, [20, 60]);
  conquerRect(game, gate, [60, 80], [0, 100]);
  conquerRect(game, human, [80, 120], [0, 99]);
  conquerRect(game, behind, [60, 120], [100, 200]);
  const race = new TribeRace(game, bot, human);
  expect(race.gain(gate)).toBeGreaterThan(race.gain(own));
  expect(race.gain(own)).toBe(0);
  expect(race.contested(gate)).toBeGreaterThan(0.5);
  expect(race.contested(own)).toBe(0);
});

test("cities go up away from the opponent", async () => {
  const { game, bot, human } = await match({ structures: { cityGap: 60 } });
  conquerRect(game, bot, [0, 100]);
  conquerRect(game, human, [100, 200]);
  const placement = new NationStructurePlacement(
    new PseudoRandom(1),
    game,
    bot,
  );
  const far = (
    placement as unknown as { awayFromOpponent(t: number[]): number[] }
  ).awayFromOpponent([game.ref(95, 50), game.ref(70, 50), game.ref(10, 50)]);
  expect(far).toEqual([game.ref(10, 50)]);
});

test("with a quarter more land the all-in comes at leadCrush", async () => {
  const { game, bot, human, inner, plan } = await match({
    attack: { crushRatio: 2, leadCrush: 1.4 },
  });
  conquerRect(game, bot, [0, 100]);
  conquerRect(game, human, [100, 200]);
  expect(inner.crushRatio(human, plan())).toBe(2);
  conquerRect(game, bot, [100, 130]);
  expect(inner.crushRatio(human, plan())).toBe(1.4);
});

test("bot bank: what is above the fastest growth goes into the tribe attack", async () => {
  const send = async (bank: number) => {
    const { game, bot, inner } = await match(
      { attack: { bank, tribeRatio: 2 } },
      1,
    );
    const tribe = game.player("t0_id");
    conquerRect(game, bot, [0, 100]);
    conquerRect(game, tribe, [100, 120]);
    tribe.addTroops(10_000 - tribe.troops());
    const max = game.config().maxTroops(bot);
    bot.addTroops(Math.floor(max * 0.8) - bot.troops());
    return inner.calculateBotAttackTroops(tribe, max * 0.5) / max;
  };
  expect(await send(0.42)).toBeCloseTo(0.38, 1);
  expect(await send(0)).toBeLessThan(0.2);
});

test("behind by a fifth, more of the army stays home next to the opponent", async () => {
  const { game, bot, human, inner } = await match(
    { attack: { behindShare: 0.55, contactShare: 0.4, homeShare: 0.3 } },
    1,
  );
  const tribe = game.player("t0_id");
  conquerRect(game, bot, [0, 100]);
  conquerRect(game, human, [100, 200]);
  expect(inner.botReserveRatio(tribe)).toBe(0.4);
  conquerRect(game, human, [60, 100]);
  expect(inner.botReserveRatio(tribe)).toBe(0.55);
});

test("a tribe we hardly touch and the opponent does is worth less", async () => {
  const { game, bot, human, inner, plan } = await match(
    { attack: { wide: 1 } },
    2,
  );
  const thin = game.player("t0_id");
  const good = game.player("t1_id");
  conquerRect(game, bot, [0, 60]);
  conquerRect(game, thin, [60, 160], [0, 10]);
  conquerRect(game, good, [60, 100], [10, 200]);
  conquerRect(game, human, [100, 200], [10, 200]);
  const land = inner.extraLand(plan())!;
  expect(land(thin)).toBeLessThan(0);
  expect(land(good)).toBeGreaterThanOrEqual(0);
  expect(inner.extraLand({ ...plan(), wide: 0 })).toBeUndefined();
});

test("boat bank: cut off and past the fastest growth, the surplus goes to sea", async () => {
  const boats = async (boatBank: number, theirs: number, share = 0.7) => {
    const { game, bot, human, inner, plan } = await match(
      { attack: { boatBank } },
      0,
      "half_land_half_ocean",
    );
    const land: number[] = [];
    game.forEachTile((t) => {
      if (game.isLand(t) && !game.isImpassable(t)) land.push(t);
    });
    for (const t of land) {
      (game.y(t) < game.height() * share ? bot : human).conquer(t);
    }
    const max = game.config().maxTroops(bot);
    bot.addTroops(Math.floor(max * 0.8) - bot.troops());
    human.addTroops(Math.floor(max * theirs) - human.troops());
    inner.trainerBoatBank(human, plan());
    for (let i = 0; i < 3; i++) game.executeNextTick();
    return bot
      .units(UnitType.TransportShip)
      .reduce((sum, u) => sum + u.troops() / max, 0);
  };
  expect(await boats(0.45, 0.2)).toBeCloseTo(0.35, 1);
  // Never below what they could send, and nothing when it is off
  expect(await boats(0.45, 0.88)).toBe(0);
  expect(await boats(0, 0.2)).toBe(0);
  // Only to finish a game we lead
  expect(await boats(0.45, 0.2, 0.5)).toBe(0);
});
