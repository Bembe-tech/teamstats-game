import { Config } from "../src/core/configuration/Config";
import {
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
  HumansVsNations,
} from "../src/core/game/Game";
import { createNationsForGame } from "../src/core/game/NationCreation";
import { Nation as ManifestNation } from "../src/core/game/TerrainMapLoader";
import { PseudoRandom } from "../src/core/PseudoRandom";
import { GameConfig, GameStartInfo } from "../src/core/Schemas";

function config(extra: Partial<GameConfig>): GameConfig {
  return {
    gameMap: GameMapType.World,
    gameMapSize: GameMapSize.Normal,
    gameMode: GameMode.Team,
    playerTeams: HumansVsNations,
    gameType: GameType.Private,
    difficulty: Difficulty.Impossible,
    nations: "default",
    donateGold: true,
    donateTroops: true,
    bots: 0,
    infiniteGold: false,
    infiniteTroops: false,
    instantBuild: false,
    randomSpawn: false,
    ...extra,
  };
}

const manifest: ManifestNation[] = Array.from({ length: 20 }, (_, i) => ({
  coordinates: [i, i],
  flag: "",
  name: `N${i}`,
}));

function nations(cfg: GameConfig, humans: number) {
  const gs: GameStartInfo = {
    gameID: "strong12",
    lobbyCreatedAt: 0,
    config: cfg,
    players: [],
  };
  return createNationsForGame(gs, manifest, [], humans, new PseudoRandom(1));
}

describe("Humans vs Strong Nations", () => {
  test("nation troop stats are like humans unless the bonus is on", () => {
    expect(
      new Config(
        config({ strongNations: true }),
        null,
        false,
      ).nationStatDifficulty(),
    ).toBe(Difficulty.Hard);
    expect(
      new Config(
        config({ strongNations: true, strongNationsBonus: true }),
        null,
        false,
      ).nationStatDifficulty(),
    ).toBe(Difficulty.Impossible);
    expect(new Config(config({}), null, false).nationStatDifficulty()).toBe(
      Difficulty.Impossible,
    );
  });

  test("as many nations as humans by default, host number wins", () => {
    expect(nations(config({ strongNations: true }), 5)).toHaveLength(5);
    expect(
      nations(config({ strongNations: true, nations: 8 }), 5),
    ).toHaveLength(8);
    expect(nations(config({}), 5)).toHaveLength(20);
  });
});
