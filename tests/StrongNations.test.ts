import { Config } from "@openfront/engine-lib/configuration/Config";
import { Difficulty, GameMapSize, GameMode, GameType, HumansVsNations } from "@openfront/engine-api/game/GameTypes";
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import { createNationsForGame } from "@openfront/engine/game/NationCreation";
import { Nation as ManifestNation } from "@openfront/engine-api/game/MapFiles";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { GameConfig, GameStartInfo } from "@openfront/engine-api/Schemas";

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
      new Config(config({ strongNations: true }), false).nationStatDifficulty(),
    ).toBe(Difficulty.Hard);
    expect(
      new Config(config({ strongNations: true, strongNationsBonus: true }), false).nationStatDifficulty(),
    ).toBe(Difficulty.Impossible);
    expect(new Config(config({}), false).nationStatDifficulty()).toBe(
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
