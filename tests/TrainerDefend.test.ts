import {
  Difficulty,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

// Mortality and Bloodrite, 2027-01-01: everything in, called back after 3 s

/** An even pair of armies, the human's attack with `share` of theirs already on its way. */
async function attacked(share: number, attack: Record<string, number>) {
  const game: Game = await setup(
    "big_plains",
    {
      difficulty: Difficulty.Impossible,
      trainerBotName: "Teamstats.PRO",
      trainerPolicy: JSON.stringify({
        v: 1,
        attack: { defend: 1, defendEdge: 1.5, ...attack },
      }),
    },
    [
      new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
      new PlayerInfo("human", PlayerType.Human, null, "human_id"),
    ],
    undefined,
    EngineConfig,
  );
  const bot: Player = game.player("bot_id");
  const human: Player = game.player("human_id");
  for (let x = 0; x < 200; x++) {
    for (let y = 0; y < 200; y++) {
      (x < 100 ? bot : human).conquer(game.ref(x, y));
    }
  }
  while (game.isSpawnImmunityActive()) game.executeNextTick();
  bot.setTroops(400_000);
  human.setTroops(400_000);
  game.addExecution(new AttackExecution(400_000 * share, human, bot.id()));
  game.executeNextTick();
  game.executeNextTick();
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
  return { game, bot, human, behavior };
}

/** What the bot sends back when it decides, as a share of the attack. */
async function answer(share: number, defendPart?: number): Promise<number> {
  const { game, bot, human, behavior } = await attacked(
    share,
    defendPart === undefined ? {} : { defendPart },
  );
  const before = bot.troops();
  const incoming = human.outgoingAttacks()[0].troops();
  (
    behavior as unknown as {
      trainerDefend(p: Player, incoming: number, pressing: number): boolean;
    }
  ).trainerDefend(human, incoming, 0);
  game.executeNextTick();
  return (before - bot.troops()) / incoming;
}

/** 360k come at `home` troops: how often the bot's army leaves home in the next 12 ticks, looked at every tick. */
async function alarms(home: number, alarm: number): Promise<number> {
  const { game, bot, behavior } = await attacked(0.9, {
    alarmPart: 0.3,
    defendPart: 0.3,
    alarm,
  });
  bot.setTroops(home);
  let sent = 0;
  for (let i = 0; i < 12; i++) {
    const before = bot.troops();
    behavior.trainerAlarm();
    game.executeNextTick();
    if (bot.troops() < before * 0.85) sent++;
  }
  return sent;
}

describe("the 1v1 Trainer bot against an attack", () => {
  test("keeps its army at home when everything comes", async () => {
    expect(await answer(0.9)).toBeGreaterThan(0.8);
    expect(await answer(0.9, 0.3)).toBeLessThan(0.45);
    expect(await answer(0.9, 0)).toBeLessThan(0.05);
  });

  test("stops a small one as before", async () => {
    expect(await answer(0.2, 0)).toBeCloseTo(await answer(0.2), 5);
    expect(await answer(0.2, 0)).toBeGreaterThan(0.9);
  });

  test("answers an attack it can't hold at once, and only once", async () => {
    expect(await alarms(250_000, 3)).toBe(1);
    expect(await alarms(250_000, 0)).toBe(0); // off: with its other decisions
    expect(await alarms(400_000, 3)).toBe(0); // breaks on the army at home
  });
});
