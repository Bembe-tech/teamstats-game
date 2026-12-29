import {
  Difficulty,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NationAllianceBehavior } from "@openfront/engine/execution/nation/NationAllianceBehavior";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { NationEmojiBehavior } from "@openfront/engine/execution/nation/NationEmojiBehavior";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

function conquerRect(game: Game, p: Player, x0: number, x1: number) {
  for (let x = x0; x < x1; x++) {
    for (let y = 0; y < 200; y++) p.conquer(game.ref(x, y));
  }
}

// TRAINER.PRO: humans throw nearly their whole army at the bot (27 replays, 2026-11-01).
// With attack.defend on, the bot answers with its army instead of the few % its reserve left.
async function allIn(defend: number) {
  const game = await setup(
    "big_plains",
    {
      difficulty: Difficulty.Impossible,
      trainerBotName: "Teamstats.PRO",
      trainerPolicy: JSON.stringify({
        v: 1,
        attack: { defend, reserveRatio: 0.6, expandRatio: 0.3 },
      }),
    },
    [
      new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
      new PlayerInfo("human", PlayerType.Human, null, "human_id"),
      new PlayerInfo("tribe", PlayerType.Bot, null, "tribe_id"),
    ],
  );
  const bot = game.player("bot_id");
  const human = game.player("human_id");
  const tribe = game.player("tribe_id");
  conquerRect(game, tribe, 0, 30);
  conquerRect(game, bot, 30, 100);
  tribe.setTroops(1_000_000);
  conquerRect(game, human, 100, 200);
  bot.addTroops(200_000 - bot.troops());
  human.addTroops(250_000 - human.troops());
  const random = () => new PseudoRandom(1);
  const emoji = new NationEmojiBehavior(random(), game, bot);
  const alliance = new NationAllianceBehavior(random(), game, bot, emoji);
  const attack = new NationAttackBehavior(
    random(),
    game,
    bot,
    0.5,
    0.6,
    0.3,
    alliance,
    emoji,
    {} as never,
  );
  // The bot is busy with a tribe when the human comes
  game.addExecution(new AttackExecution(10_000, bot, tribe.id()));
  game.addExecution(new AttackExecution(240_000, human, bot.id()));
  game.executeNextTick();
  game.executeNextTick();
  const before = bot.troops();
  const incoming = () =>
    bot.incomingAttacks().reduce((s, a) => s + a.troops(), 0);
  const coming = incoming();
  (attack as unknown as { retaliate(): boolean }).retaliate();
  game.executeNextTick();
  game.executeNextTick();
  // Opposite attacks cancel each other: what our answer took off theirs
  const sent = coming - incoming();
  const onTribe = () =>
    bot.outgoingAttacks().filter((a) => a.target() === tribe);
  const called = onTribe().map((a) => a.retreating());
  for (let i = 0; i < 25; i++) game.executeNextTick();
  return { before, sent, called, left: onTribe().length };
}

describe("TRAINER.PRO bot defense", () => {
  test("cancels an all-in with most of its army", async () => {
    const { before, sent } = await allIn(1);
    expect(sent).toBeGreaterThan(before * 0.7);
  });

  test("its attack on a tribe comes home and does not stand there", async () => {
    const { called, left } = await allIn(1);
    expect(called).toEqual([true]);
    expect(left).toBe(0);
  });

  test("keeps the old small answer without attack.defend", async () => {
    const { before, sent } = await allIn(0);
    expect(sent).toBeLessThan(before * 0.5);
  });
});
