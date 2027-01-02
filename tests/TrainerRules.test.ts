import {
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { GameConfig } from "@openfront/engine-api/Schemas";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import {
  trainerAttackPlan,
  trainerPolicy,
} from "@openfront/engine/execution/nation/TrainerPolicy";
import { Game } from "@openfront/engine/game/Game";

function config(trainerBotName?: string): EngineConfig {
  const c: GameConfig = {
    gameMap: GameMapType.Australia,
    gameMapSize: GameMapSize.Normal,
    gameMode: GameMode.FFA,
    gameType: GameType.Singleplayer,
    difficulty: Difficulty.Impossible,
    nations: 1,
    donateGold: false,
    donateTroops: false,
    bots: 400,
    infiniteGold: false,
    infiniteTroops: false,
    instantBuild: false,
    randomSpawn: false,
    ...(trainerBotName !== undefined ? { trainerBotName } : {}),
  };
  return new EngineConfig(c, false);
}

describe("TRAINER.PRO: the bot plays by human rules", () => {
  const nation = new PlayerInfo("Bot", PlayerType.Nation, null, "nation1");
  const human = new PlayerInfo("Me", PlayerType.Human, "client1", "human1");
  test("Impossible nations normally start with more troops", () => {
    expect(config().startManpower(nation)).toBeGreaterThan(
      config().startManpower(human),
    );
  });
  test("the trainer bot starts like a human", () => {
    const c = config("Teamstats.PRO");
    expect(c.startManpower(nation)).toBe(c.startManpower(human));
  });
});

describe("TRAINER.PRO: policy per map and pro attack plan", () => {
  const game = (map: GameMapType, policy: object) =>
    ({
      config: () => ({
        gameConfig: () => ({
          gameMap: map,
          trainerBotName: "Teamstats.PRO",
          trainerPolicy: JSON.stringify(policy),
        }),
      }),
    }) as unknown as Game;
  const policy = {
    v: 1,
    attack: { triggerRatio: 0.5, punchRatio: 0.05 },
    maps: { Iceland: { attack: { punchRatio: 0.1 } } },
  };
  test("a map's own numbers go on top of the rest", () => {
    const iceland = trainerPolicy(game(GameMapType.Iceland, policy));
    expect(iceland?.attack).toEqual({ triggerRatio: 0.5, punchRatio: 0.1 });
    const asia = trainerPolicy(game(GameMapType.Asia, policy));
    expect(asia?.attack).toEqual({ triggerRatio: 0.5, punchRatio: 0.05 });
  });
  test("pros keep troops near fastest growth and punch with ~7% boats", () => {
    const plan = trainerAttackPlan(game(GameMapType.Asia, { v: 1 }));
    expect(plan).toEqual({
      growth: 0.42,
      homeShare: 0.35,
      punch: 0.07,
      crush: 2,
      raidEvery: null,
      raidTicks: 30,
      cutoff: 0,
      breakOut: 0.3,
      press: 1.2,
      stackEvery: null,
      stackRatio: 0.4,
      snipeTiles: 400,
      botRamp: 900,
      lookahead: 0.5,
      braceTicks: 150,
      atomGold: 0,
      defend: false,
      defendEdge: 1,
      defendPart: 1,
      alarm: null,
      alarmAt: 1.05,
      alarmPart: 0.6,
      hydroEdge: 1,
      trickle: false,
      tribeEvery: null,
      tribeRatio: null,
      tribeTopUp: 0,
      annexPart: 100,
      tribeNeed: 0,
      tribeWall: 1,
      tribeLand: 0,
      opening: null,
      landFirst: false,
      contactShare: null,
      holdForHydro: false,
      contactRatio: null,
      pullOut: 0,
      pullFast: 0,
      failCare: 0,
      noFallout: false,
      ownCare: false,
      spent: 0,
      shave: false,
      mend: 0,
      shaveRisk: 0,
      oneBomb: false,
      coast: 0,
      postCare: 0,
      siloRace: 0,
      leadCrush: 0,
      boxed: 0,
      strikeKeep: 0,
      fullEdge: 1,
      bank: 0,
      boatBank: 0,
      behindShare: 0,
      wide: 0,
      deny: 0,
      strike: false,
      cutTiles: 0,
      endgame: false,
    });
  });

  test("a Compact map can have its own army next to the opponent", () => {
    const plan = (gameMapSize: string, attack: object) =>
      trainerAttackPlan({
        config: () => ({
          gameConfig: () => ({
            gameMap: GameMapType.Asia,
            gameMapSize,
            trainerBotName: "Teamstats.PRO",
            trainerPolicy: JSON.stringify({ v: 1, attack }),
          }),
        }),
      } as unknown as Game)?.contactShare;
    const both = { contactShare: 0.4, compactShare: 0.5 };
    expect(plan("Normal", both)).toBe(0.4);
    expect(plan("Compact", both)).toBe(0.5);
    expect(plan("Compact", { contactShare: 0.4 })).toBe(0.4);
  });

  test("the new defense is on only when the policy says so", () => {
    expect(
      trainerAttackPlan(game(GameMapType.Asia, { v: 1, attack: { defend: 1 } }))
        ?.defend,
    ).toBe(true);
    expect(
      trainerAttackPlan(game(GameMapType.Asia, { v: 1, attack: { defend: 0 } }))
        ?.defend,
    ).toBe(false);
  });
});
