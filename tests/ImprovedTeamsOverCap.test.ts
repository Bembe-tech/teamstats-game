// TeamStats.Pro Improved Teams: troops received above the cap are kept and
// drain slowly back to the cap (Config.troopIncreaseRate,
// ImprovedTeams.improvedTeamsOverCapDrain); no growth while over the cap.
import { DonateTroopsExecution } from "@openfront/engine/execution/DonateTroopExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { GameMode, PlayerInfo, PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  IMPROVED_TEAMS,
  improvedTeamsOverCapDrain,
} from "@openfront/engine/game/ImprovedTeams";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

let game: Game;
let a: Player;
let b: Player;

function disc(p: Player, cx: number, cy: number, r: number) {
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (!game.isValidCoord(x, y)) continue;
      const t = game.ref(x, y);
      if (game.isLand(t) && !game.hasOwner(t)) p.conquer(t);
    }
  }
}

async function makeGame(improvedTeams: boolean) {
  game = await setup("big_plains", {
    gameMode: GameMode.Team,
    playerTeams: 2,
    donateTroops: true,
    improvedTeams,
  });
  a = game.addPlayer(new PlayerInfo("a", PlayerType.Human, null, "a"));
  b = game.addPlayer(new PlayerInfo("b", PlayerType.Human, null, "b"));
  disc(a, 20, 20, 5);
  disc(b, 60, 60, 5);
}

describe("Improved Teams troops above the cap", () => {
  test("the drain is a share of the excess, at least the minimum, never past the cap", () => {
    // 100k over: 2% a second = 2000/s = 200 a tick
    expect(improvedTeamsOverCapDrain(100_000, 100)).toBe(
      Math.floor(100_000 * IMPROVED_TEAMS.overCapDecayPerSecond * 0.1),
    );
    // small excess: the minimum (100/s = 10 a tick)
    expect(improvedTeamsOverCapDrain(1_000, 100)).toBe(
      IMPROVED_TEAMS.overCapMinDecay / 10,
    );
    // never more than the excess
    expect(improvedTeamsOverCapDrain(3, 100)).toBe(3);
    expect(improvedTeamsOverCapDrain(0, 100)).toBe(0);
  });

  test("over the cap: drains toward the cap, no growth", async () => {
    await makeGame(true);
    const cap = game.config().maxTroops(b);
    b.addTroops(cap * 1.4 - b.troops());
    const rate = game.config().troopIncreaseRate(b);
    expect(rate).toBeLessThan(0);
    expect(-rate).toBe(improvedTeamsOverCapDrain(b.troops() - cap, 100));
  });

  test("a donation may push the receiver above its cap", async () => {
    await makeGame(true);
    const cap = game.config().maxTroops(b);
    b.addTroops(cap - b.troops());
    a.addTroops(500_000);
    // no rail or sea link on this map, so give the troops directly like an
    // arrived convoy would
    b.receiveTroopConvoy(a, 50_000);
    expect(b.troops()).toBeGreaterThan(cap);
  });

  test("outside the mode troops are cut to the cap as before", async () => {
    await makeGame(false);
    const cap = game.config().maxTroops(b);
    b.addTroops(cap * 1.4 - b.troops());
    expect(b.troops() + game.config().troopIncreaseRate(b)).toBe(cap);
    // and a donation is cut to the room left
    b.addTroops(-(b.troops() - (cap - 1000)));
    a.addTroops(100_000);
    const before = b.troops();
    game.addExecution(new DonateTroopsExecution(a, b.id(), 50_000));
    executeTicks(game, 2);
    expect(b.troops()).toBeLessThanOrEqual(before + 1000 + 50);
  });
});
