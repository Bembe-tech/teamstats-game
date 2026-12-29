import { PlayerInfo, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { WinCheckExecution } from "@openfront/engine/execution/WinCheckExecution";
import { Player } from "@openfront/engine/game/Game";
import { describe, expect, it } from "vitest";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

const ME = new PlayerInfo("Me", PlayerType.Human, "client1", "me");
const BOT = new PlayerInfo("Teamstats.PRO", PlayerType.Nation, null, "bot");
const TRIBE = new PlayerInfo("Tribe", PlayerType.Bot, null, "tribe");

async function start(trainerBotName: string | undefined, spawned = true) {
  const game = await setup("plains", { trainerBotName }, [ME, BOT, TRIBE]);
  const land = (p: Player, y: number) => {
    p.conquer(game.ref(10, y));
    p.setSpawnTile(game.ref(10, y));
  };
  const [me, bot, tribe] = ["me", "bot", "tribe"].map((id) => game.player(id));
  if (spawned) land(me, 10);
  land(bot, 30);
  land(tribe, 50);
  game.addExecution(new WinCheckExecution());
  executeTicks(game, 11);
  return { game, me, bot };
}
const fall = (p: Player) => {
  for (const t of [...p.tiles()]) p.relinquish(t);
};

describe("the end of a game against the training bot", () => {
  it("comes when the bot falls, with tribes still alive", async () => {
    const { game, me, bot } = await start("Teamstats.PRO");
    expect(game.getWinner()).toBeNull();
    fall(bot);
    executeTicks(game, 11);
    expect(game.getWinner()).toBe(me);
  });

  it("comes when the player falls", async () => {
    const { game, me, bot } = await start("Teamstats.PRO");
    fall(me);
    executeTicks(game, 11);
    expect(game.getWinner()).toBe(bot);
  });

  it("does not come for a player who has not spawned", async () => {
    const { game } = await start("Teamstats.PRO", false);
    expect(game.getWinner()).toBeNull();
  });

  it("is not like that in a normal game", async () => {
    const { game, bot } = await start(undefined);
    fall(bot);
    executeTicks(game, 11);
    expect(game.getWinner()).toBeNull();
  });
});
