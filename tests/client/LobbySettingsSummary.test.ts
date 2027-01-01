import {
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
} from "@openfront/engine-api/game/GameTypes";
import type { GameConfig } from "@openfront/engine-api/Schemas";
import { describe, expect, it } from "vitest";
import { notableLobbySettings } from "../../src/client/utilities/LobbySettingsSummary";
import { translateText } from "../../src/client/Utils";

describe("notableLobbySettings", () => {
  it("hides the difficulty in a lobby against the trainer's bots", () => {
    const label = translateText("difficulty.difficulty");
    const config: GameConfig = {
      gameMap: GameMapType.Australia,
      gameMapSize: GameMapSize.Normal,
      gameType: GameType.Private,
      gameMode: GameMode.Team,
      difficulty: Difficulty.Impossible,
      nations: 2,
      bots: 400,
      donateGold: true,
      donateTroops: true,
      infiniteGold: false,
      infiniteTroops: false,
      instantBuild: false,
      randomSpawn: false,
    };
    const shown = (c: GameConfig) =>
      notableLobbySettings(c, null).some((item) => item.label === label);

    expect(shown(config)).toBe(true);
    expect(shown({ ...config, trainerBotName: "Gucio" })).toBe(false);
  });
});
