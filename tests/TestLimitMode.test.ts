// TeamStats.Pro "TeamStats Test Limit" (single player): World 10000 only,
// 1000 nations by default, and the engine skips work in this mode (game/TestLimitMode.ts).
import {
  Cell,
  Difficulty,
  GameMapSize,
  GameMode,
  GameType,
  Nation,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import { GameConfig } from "@openfront/engine-api/Schemas";
import { nationCountForGame } from "@openfront/engine-lib/game/NationCount";
import { TEST_LIMIT } from "@openfront/engine-lib/game/TestLimitMode";
import { isMirvWorthSavingFor } from "@openfront/engine/execution/nation/NationMIRVBehavior";
import { NationExecution } from "@openfront/engine/execution/NationExecution";
import { PlayerExecution } from "@openfront/engine/execution/PlayerExecution";
import { applyGameConfigPatch } from "../src/server/ConfigPatch";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

function baseConfig(): GameConfig {
  return {
    gameMap: GameMapType.World,
    gameMapSize: GameMapSize.Compact,
    gameMode: GameMode.FFA,
    gameType: GameType.Singleplayer,
    difficulty: Difficulty.Easy,
    nations: "default",
    donateGold: false,
    donateTroops: false,
    bots: 0,
    infiniteGold: false,
    infiniteTroops: false,
    instantBuild: false,
    randomSpawn: false,
  };
}

describe("TeamStats Test Limit", () => {
  test("the server locks the map to World 10000 at full size", () => {
    const cfg = { ...baseConfig(), gameType: GameType.Private };
    applyGameConfigPatch(cfg, { testLimit: true });
    expect(cfg.gameMap).toBe(GameMapType.World10000);
    expect(cfg.gameMapSize).toBe(GameMapSize.Normal);
    applyGameConfigPatch(cfg, {
      gameMap: GameMapType.Europe,
      gameMapSize: GameMapSize.Compact,
    });
    expect(cfg.gameMap).toBe(GameMapType.World10000);
    expect(cfg.gameMapSize).toBe(GameMapSize.Normal);
    applyGameConfigPatch(cfg, { testLimit: null, gameMap: GameMapType.Europe });
    expect(cfg.gameMap).toBe(GameMapType.Europe);
  });

  test("1000 nations by default, the host's number wins", () => {
    const cfg = { ...baseConfig(), testLimit: true };
    expect(nationCountForGame(cfg, 380, 1)).toBe(TEST_LIMIT.defaultNations);
    expect(nationCountForGame({ ...cfg, nations: 250 }, 380, 1)).toBe(250);
    expect(nationCountForGame({ ...cfg, nations: "disabled" }, 380, 1)).toBe(
      0,
    );
    expect(nationCountForGame(baseConfig(), 380, 1)).toBe(380);
    // single player and private lobbies only
    expect(
      nationCountForGame({ ...cfg, gameType: GameType.Private }, 380, 1),
    ).toBe(TEST_LIMIT.defaultNations);
    expect(
      nationCountForGame({ ...cfg, gameType: GameType.Public }, 380, 1),
    ).toBe(95); // public compact map: a quarter, as without the mode
  });

  test("nations plan no MIRVs in the mode", async () => {
    for (const testLimit of [false, true]) {
      const game = await setup("big_plains", {
        infiniteGold: true,
        testLimit,
      });
      game.addPlayer(new PlayerInfo("n", PlayerType.Nation, null, "n_id"));
      game.addPlayer(new PlayerInfo("h", PlayerType.Human, null, "h_id"));
      const nation = game.player("n_id");
      const human = game.player("h_id");
      for (let x = 0; x < 20; x++) {
        for (let y = 0; y < 20; y++) human.conquer(game.ref(x, y));
        for (let y = 30; y < 40; y++) nation.conquer(game.ref(x, y));
      }
      nation.addGold(1_000_000_000n);
      // The human holds most of the land: a MIRV target outside the mode
      if (testLimit) {
        expect(isMirvWorthSavingFor(game, nation)).toBe(false);
      }
    }
  });

  test("a game with nations runs in the mode and the nations expand", async () => {
    const nations = [0, 1, 2, 3].map(
      (i) =>
        new Nation(
          new Cell(20 + i * 20, 50),
          new PlayerInfo(`nation${i}`, PlayerType.Nation, null, `nation_${i}`),
        ),
    );
    const game = await setup(
      "big_plains",
      { testLimit: true },
      [],
      undefined,
      undefined,
      false,
    );
    for (const n of nations) {
      game.addExecution(new NationExecution("test_game", n));
    }
    // Nations place themselves during the spawn phase, then it is ended
    executeTicks(game, 60);
    game.endSpawnPhase();
    for (const n of nations) {
      const p = game.player(n.playerInfo.id);
      if (p.isAlive()) game.addExecution(new PlayerExecution(p));
    }
    const before = nations.map((n) =>
      game.player(n.playerInfo.id).numTilesOwned(),
    );
    executeTicks(game, 600);
    const after = nations.map((n) =>
      game.player(n.playerInfo.id).numTilesOwned(),
    );
    expect(after.reduce((a, b) => a + b)).toBeGreaterThan(
      before.reduce((a, b) => a + b),
    );
  });
});
