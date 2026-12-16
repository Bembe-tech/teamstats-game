// TeamStats.Pro Improved Teams: played only on its own maps
// (IMPROVED_TEAMS_MAPS, server guard in ConfigPatch) and the host picks the
// smart bots per team (NationCreation pins them to the two teams).
import { getRandomMapType } from "../src/client/utilities/GameConfigHelpers";
import { ColoredTeams, Difficulty, GameMapSize, GameMode, GameType, PlayerInfo, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import {
  IMPROVED_TEAMS_MAPS,
  isImprovedTeamsMap,
} from "@openfront/engine/game/ImprovedTeams";
import { createNationsForGame } from "@openfront/engine/game/NationCreation";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { GameConfig } from "@openfront/engine-api/Schemas";
import { applyGameConfigPatch } from "../src/server/ConfigPatch";
import { setup } from "./util/Setup";

function baseConfig(): GameConfig {
  return {
    gameMap: GameMapType.World,
    gameMapSize: GameMapSize.Normal,
    gameMode: GameMode.FFA,
    gameType: GameType.Private,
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

describe("Improved Teams maps", () => {
  test("Pirate Seas is a map of the mode, World is not", () => {
    expect(IMPROVED_TEAMS_MAPS).toContain(GameMapType.PirateSeas);
    expect(isImprovedTeamsMap(GameMapType.PirateSeas)).toBe(true);
    expect(isImprovedTeamsMap(GameMapType.World)).toBe(false);
  });

  test("random map picks only from the given list", () => {
    for (let i = 0; i < 20; i++) {
      expect(isImprovedTeamsMap(getRandomMapType(IMPROVED_TEAMS_MAPS))).toBe(
        true,
      );
    }
  });

  test("the server swaps another map for an Improved Teams map", () => {
    const cfg = baseConfig();
    applyGameConfigPatch(cfg, { improvedTeams: true });
    expect(cfg.gameMap).toBe(IMPROVED_TEAMS_MAPS[0]);
    // ...also when a crafted patch picks another map later
    applyGameConfigPatch(cfg, { gameMap: GameMapType.Europe });
    expect(cfg.gameMap).toBe(IMPROVED_TEAMS_MAPS[0]);
    // without the mode every map is allowed again
    applyGameConfigPatch(cfg, {
      improvedTeams: null,
      gameMap: GameMapType.Europe,
    });
    expect(cfg.gameMap).toBe(GameMapType.Europe);
  });

  test("bots per team is copied and validated", () => {
    const cfg = baseConfig();
    applyGameConfigPatch(cfg, {
      improvedTeams: true,
      improvedTeamsBotsPerTeam: 4,
    });
    expect(cfg.improvedTeamsBotsPerTeam).toBe(4);
  });
});

describe("Improved Teams bots per team", () => {
  test("each of the two teams gets exactly that many bots", async () => {
    const manifest = [
      { name: "P1", coordinates: [1, 1] as [number, number] },
      { name: "P2", coordinates: [3, 3] as [number, number] },
    ];
    const config = {
      ...baseConfig(),
      improvedTeams: true,
      improvedTeamsBotsPerTeam: 3,
      // the old Nations setting no longer decides the count
      nations: 9,
    };
    const nations = createNationsForGame(
      { config } as never,
      manifest as never,
      [],
      1,
      new PseudoRandom(1),
    );
    expect(nations.filter((n) => !n.playerInfo.teamBot).length).toBe(2);
    expect(nations.filter((n) => n.playerInfo.teamBot).length).toBe(6);

    const human = new PlayerInfo("h", PlayerType.Human, "CLh00000", "h");
    const game = await setup(
      "half_land_half_ocean",
      config,
      [human],
      undefined,
      undefined,
      true,
      nations,
    );
    const perTeam = new Map<string, number>();
    for (const n of nations) {
      if (!n.playerInfo.teamBot) continue;
      const team = game.player(n.playerInfo.id).team()!;
      perTeam.set(team, (perTeam.get(team) ?? 0) + 1);
    }
    expect(perTeam.get(ColoredTeams.Red)).toBe(3);
    expect(perTeam.get(ColoredTeams.Blue)).toBe(3);
    expect(game.player("h").team()).not.toBe(ColoredTeams.Pirates);
  });
});
