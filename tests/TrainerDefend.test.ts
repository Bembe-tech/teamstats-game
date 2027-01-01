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

/** The human sends `share` of an even army; what the bot sends back, as a share of that attack. */
async function answer(share: number, defendPart?: number): Promise<number> {
  const game: Game = await setup(
    "big_plains",
    {
      difficulty: Difficulty.Impossible,
      trainerBotName: "Teamstats.PRO",
      trainerPolicy: JSON.stringify({
        v: 1,
        attack: { defend: 1, defendEdge: 1.5, defendPart },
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
  const sent = 400_000 * share;
  game.addExecution(new AttackExecution(sent, human, bot.id()));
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
});
