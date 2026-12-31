import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { trainerAttackPlan } from "@openfront/engine/execution/nation/TrainerPolicy";
import { trainerShave } from "@openfront/engine/execution/nation/TrainerShave";
import { PlayerExecution } from "@openfront/engine/execution/PlayerExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

// Mortality, Kris and Bembe, 2026-12-30: land that hangs on a thin strip goes with a small attack

type Rect = [number, number, number, number];
const rect = (game: Game, p: Player, [x0, x1, y0, y1]: Rect) => {
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) p.conquer(game.ref(x, y));
  }
};

/**
 * On land with no coast: `thin` holds the left side and a pocket in the land of `wide`, joined
 * by a strip `width` tiles wide.
 */
async function match(
  policy: object,
  { width = 6, botIsThin = false }: { width?: number; botIsThin?: boolean },
) {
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
  const [thin, wide] = botIsThin ? [bot, human] : [human, bot];
  rect(game, wide, [60, 200, 0, 200]);
  rect(game, thin, [0, 60, 0, 200]);
  rect(game, thin, [100, 160, 70, 130]);
  rect(game, thin, [60, 100, 100, 100 + width]);
  while (game.isSpawnImmunityActive()) game.executeNextTick();
  bot.setTroops(600_000);
  human.setTroops(60_000);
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
  const shave = () =>
    (
      behavior as unknown as { trainerShaves(p: Player, plan: object): void }
    ).trainerShaves(human, trainerAttackPlan(game, bot.name())!);
  return { game, bot, human, behavior, shave };
}

const sent = (bot: Player, human: Player) =>
  bot
    .outgoingAttacks()
    .filter((a) => a.target() === human)
    .reduce((sum, a) => sum + a.troops(), 0);

describe("land on a thin strip", () => {
  test("is found when an attack that deep cuts it off", async () => {
    const { game, bot, human } = await match({}, { width: 6 });
    const cut = trainerShave(game, bot, human, 5)!;
    // The pocket less the 5 tiles the attack eats all around it
    expect(cut.tiles).toBeGreaterThanOrEqual(50 * 50);
    expect(cut.tiles).toBeLessThan(52 * 52);
    expect(cut.neck).not.toBeNull();
    // Two tiles from each side leave two of the strip
    expect(trainerShave(game, bot, human, 2)!.tiles).toBe(0);
    const wide = await match({}, { width: 20 });
    expect(trainerShave(wide.game, wide.bot, wide.human, 5)!.tiles).toBe(0);
  });

  test("counts the buildings on it", async () => {
    const { game, bot, human } = await match({}, { width: 6 });
    human.buildUnit(UnitType.City, game.ref(130, 100), {});
    human.buildUnit(UnitType.City, game.ref(20, 100), {});
    expect(trainerShave(game, bot, human, 5)!.buildings).toBe(1);
  });
});

describe("1v1 Trainer bot", () => {
  test("cuts such land of theirs off with a small attack and gets it", async () => {
    const { game, bot, human, shave } = await match(
      { attack: { shave: 1 } },
      { width: 6 },
    );
    game.addExecution(new PlayerExecution(bot), new PlayerExecution(human));
    const pocket = game.ref(130, 100);
    shave();
    game.executeNextTick();
    game.executeNextTick();
    expect(sent(bot, human)).toBeGreaterThan(0);
    expect(sent(bot, human)).toBeLessThan(600_000 * 0.36);
    for (let i = 0; i < 100; i++) game.executeNextTick();
    expect(game.owner(pocket)).toBe(bot);
    expect(game.owner(game.ref(10, 100))).toBe(human);
  });

  test("answers the threat to its own, and does nothing without the rule or a strip", async () => {
    const sends = async (rule: number, width: number) => {
      const { game, bot, human, shave } = await match(
        { attack: { shave: rule } },
        { width, botIsThin: true },
      );
      shave();
      game.executeNextTick();
      game.executeNextTick();
      return sent(bot, human);
    };
    expect(await sends(1, 6)).toBeGreaterThan(0);
    expect(await sends(0, 6)).toBe(0);
    expect(await sends(1, 30)).toBe(0);
  });

  // Kris: "the bot is also not retreating attacks so it ends up low after he attacks"
  test("calls a big attack back before the last man", async () => {
    const back = async (spent: number) => {
      const { game, bot, human, behavior } = await match(
        { attack: { spent, pullOut: 1000 } },
        { width: 30 },
      );
      human.setTroops(900_000);
      game.addExecution(new AttackExecution(480_000, bot, human.id()));
      let retreat = 0;
      for (let i = 0; i < 300; i++) {
        game.executeNextTick();
        behavior.trainerPullOut();
        for (const a of bot.outgoingAttacks()) {
          if (a.retreating()) retreat = Math.max(retreat, a.troops());
        }
      }
      return retreat;
    };
    expect(await back(0)).toBe(0);
    expect(await back(0.5)).toBeGreaterThan(150_000);
  });
});
