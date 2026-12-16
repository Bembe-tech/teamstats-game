// TeamStats.Pro "Boss Mode" (bossMode): the host is the boss against one team
// of everyone else (game/BossMode.ts, execution/BossExecution.ts).
import { BossExecution } from "@openfront/engine/execution/BossExecution";
import { SpawnExecution } from "@openfront/engine/execution/SpawnExecution";
import {
  BOSS_MODE,
  bossBasePower,
  bossScore,
  bossSpawnRadius,
  nextRubber,
} from "@openfront/engine-lib/game/BossMode";
import { Game, Player } from "@openfront/engine/game/Game";
import { ColoredTeams, GameMode, GameType, PlayerInfo, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { GameConfigSchema, GameID } from "@openfront/engine-api/Schemas";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

const gameID: GameID = "game_id";

async function makeGame(bossMode = true): Promise<{
  game: Game;
  boss: Player;
  a: Player;
  b: Player;
}> {
  const infos = [
    new PlayerInfo("boss", PlayerType.Human, "CLboss00", "boss", true),
    new PlayerInfo("a", PlayerType.Human, "CLa00000", "a"),
    new PlayerInfo("b", PlayerType.Human, "CLb00000", "b"),
  ];
  const game = await setup(
    "big_plains",
    bossMode ? { bossMode: true } : {},
    infos,
    undefined,
    undefined,
    false,
  );
  game.addExecution(new SpawnExecution(gameID, infos[0], game.ref(60, 60)));
  game.addExecution(new SpawnExecution(gameID, infos[1], game.ref(20, 20)));
  game.addExecution(new SpawnExecution(gameID, infos[2], game.ref(20, 100)));
  if (bossMode) game.addExecution(new BossExecution());
  while (game.inSpawnPhase()) game.executeNextTick();
  executeTicks(game, 2);
  return {
    game,
    boss: game.player("boss"),
    a: game.player("a"),
    b: game.player("b"),
  };
}

describe("Boss Mode", () => {
  test("schema accepts bossMode", () => {
    expect(
      GameConfigSchema.shape.bossMode.safeParse(true).success,
    ).toBeTruthy();
  });

  test("two teams: the host alone against everyone else", async () => {
    const { game, boss, a, b } = await makeGame();
    expect(game.config().gameConfig().gameMode).toBe(GameMode.Team);
    expect(game.bossID()).toBe("boss");
    expect(game.bossChallengers()).toBe(2);
    expect(boss.team()).toBe(ColoredTeams.Red);
    expect(a.team()).toBe(ColoredTeams.Blue);
    expect(b.team()).toBe(ColoredTeams.Blue);
    expect(a.isFriendly(b)).toBe(true);
    expect(a.isFriendly(boss)).toBe(false);
  });

  test("challengers can send each other troops and gold", async () => {
    const { game, a, b } = await makeGame();
    expect(game.config().donateGold()).toBe(true);
    expect(game.config().donateTroops()).toBe(true);
    expect(a.canDonateTroops(b)).toBe(true);
    expect(a.canDonateGold(b)).toBe(true);
  });

  test("the boss starts on a much bigger region with more troops", async () => {
    const { boss, a } = await makeGame();
    expect(bossSpawnRadius(2)).toBeGreaterThan(BOSS_MODE.normalSpawnRadius);
    expect(boss.numTilesOwned()).toBeGreaterThan(3 * a.numTilesOwned());
    expect(boss.troops()).toBeGreaterThan(
      a.troops() + BOSS_MODE.startTroopsPerChallenger,
    );
  });

  test("boss power multiplies troop cap and gold; only the boss has it", async () => {
    const { game, boss, a } = await makeGame();
    expect(boss.bossPower()).toBe(bossBasePower(2));
    expect(a.bossPower()).toBe(0);
    const cfg = game.config();
    // Challengers earn double gold
    expect(cfg.goldAdditionRate(a)).toBe(200n);
    expect(cfg.goldAdditionRate(boss)).toBe(
      BigInt(Math.floor((100 * bossBasePower(2)) / 100)),
    );
  });

  test("the boss has Self Economy: no trade with anyone, flat 35k train stops", async () => {
    const { game, boss, a, b } = await makeGame();
    expect(boss.canTrade(a)).toBe(false);
    expect(a.canTrade(boss)).toBe(false);
    expect(a.canTrade(b)).toBe(true);
    const mult = boss.bossPower() / 100;
    expect(game.config().trainGold("self", 30, boss)).toBe(
      BigInt(Math.floor(35_000 * mult)),
    );
  });

  test("fair economy: the boss makes about 70% of the whole team's troops", async () => {
    const { game } = await makeGame();
    const cfg = game.config();
    // A stand-in player: `power` 0 is a normal player
    const fake = (tiles: number, troops: number, power: number) =>
      ({
        type: () => PlayerType.Human,
        numTilesOwned: () => tiles,
        troops: () => troops,
        workers: () => 0,
        throneGarrison: () => 0,
        units: () => [],
        bossPower: () => power,
        isLobbyCreator: () => false,
      }) as unknown as Player;
    for (const n of [2, 4, 10, 25]) {
      const power = bossBasePower(n);
      // The same land and troops, held by one boss or split over n players
      const land = 3000 * n;
      const troops = 60_000 * n;
      const boss = fake(land, troops, power);
      const one = fake(land / n, troops / n, 0);
      const capRatio = cfg.maxTroops(boss) / (n * cfg.maxTroops(one));
      const growRatio =
        cfg.troopIncreaseRate(boss) / (n * cfg.troopIncreaseRate(one));
      expect(capRatio).toBeGreaterThan(0.65);
      expect(capRatio).toBeLessThan(0.85);
      expect(growRatio).toBeGreaterThan(0.65);
      expect(growRatio).toBeLessThan(0.9);
    }
  });

  test("donated troops above the cap fade slowly instead of vanishing", async () => {
    const { game, a, b } = await makeGame();
    const cap = game.config().maxTroops(b);
    a.addTroops(3 * cap);
    expect(a.donateTroops(b, 2 * cap)).toBe(true);
    const before = b.troops();
    expect(before).toBeGreaterThan(2 * cap);
    executeTicks(game, 10); // 1 s
    expect(b.troops()).toBeGreaterThan(before * 0.95);
    executeTicks(game, 600); // 60 s more: most of the extra is gone
    expect(b.troops()).toBeLessThan(cap + (before - cap) * 0.3);
    expect(b.troops()).toBeGreaterThanOrEqual(cap * 0.9);
  });

  test("truce at the start: the boss cannot attack humans for 90 s", async () => {
    const { game, boss, a } = await makeGame();
    const cfg = game.config();
    expect(cfg.gameConfig().spawnImmunityDuration).toBe(BOSS_MODE.truceTicks);
    // The test config ignores the game config's immunity: apply it here
    (
      cfg as unknown as { setSpawnImmunityDuration(t: number): void }
    ).setSpawnImmunityDuration(BOSS_MODE.truceTicks);
    expect(boss.canAttackPlayer(a)).toBe(false);
    expect(a.canAttackPlayer(boss)).toBe(false);
    executeTicks(game, BOSS_MODE.truceTicks);
    expect(boss.canAttackPlayer(a)).toBe(true);
  });

  test("power grows with the number of challengers", () => {
    expect(bossBasePower(1)).toBeLessThan(bossBasePower(4));
    expect(bossBasePower(4)).toBeLessThan(bossBasePower(10));
    expect(bossSpawnRadius(10)).toBeGreaterThanOrEqual(bossSpawnRadius(2));
  });

  test("rubber band: buff while losing, debuff while winning, back to 100", () => {
    expect(nextRubber(100, 10)).toBe(100 + BOSS_MODE.step);
    expect(nextRubber(100, 90)).toBe(100 - BOSS_MODE.step);
    expect(nextRubber(110, 50)).toBe(110 - BOSS_MODE.relax);
    expect(nextRubber(90, 50)).toBe(90 + BOSS_MODE.relax);
    expect(nextRubber(BOSS_MODE.rubberMax, 0)).toBe(BOSS_MODE.rubberMax);
    expect(nextRubber(BOSS_MODE.rubberMin, 100)).toBe(BOSS_MODE.rubberMin);
    expect(bossScore(100, 300, 100, 300)).toBe(25);
  });

  test("the boss losing badly gets buffed", async () => {
    const { game, boss, a } = await makeGame();
    const base = boss.bossPower();
    // The team takes most of the map, the boss is small
    for (const t of Array.from(boss.tiles()).slice(20)) a.conquer(t);
    executeTicks(game, BOSS_MODE.checkTicks * 3);
    expect(boss.bossPower()).toBeGreaterThan(base);
  });

  test("the challengers win when the boss is dead", async () => {
    const { game, boss, a } = await makeGame();
    for (const t of Array.from(boss.tiles())) a.conquer(t);
    executeTicks(game, BOSS_MODE.checkTicks * 2);
    expect(game.getWinner()).toBe(ColoredTeams.Blue);
  });

  test("the boss wins when every challenger is dead", async () => {
    const { game, boss, a, b } = await makeGame();
    for (const t of Array.from(a.tiles())) boss.conquer(t);
    for (const t of Array.from(b.tiles())) boss.conquer(t);
    executeTicks(game, BOSS_MODE.checkTicks * 2);
    expect(game.getWinner()).toBe(ColoredTeams.Red);
  });

  test("off: normal players, no boss", async () => {
    const { game, boss } = await makeGame(false);
    expect(game.bossID()).toBe(null);
    expect(boss.bossPower()).toBe(0);
    expect(boss.canTrade(game.player("a"))).toBe(true);
  });
});

describe("Boss Mode multiplayer start", () => {
  async function makeLobby() {
    const infos = [
      new PlayerInfo("boss", PlayerType.Human, "CLboss00", "boss", true),
      new PlayerInfo("a", PlayerType.Human, "CLa00000", "a"),
    ];
    const game = await setup(
      "big_plains",
      { bossMode: true, gameType: GameType.Private },
      infos,
      undefined,
      undefined,
      false,
    );
    return { game, infos };
  }
  const pick = (game: Game, info: PlayerInfo, x: number, y: number) => {
    game.addExecution(new SpawnExecution(gameID, info, game.ref(x, y), true));
    game.executeNextTick();
    game.executeNextTick();
  };

  test("the boss picks first, cannot move, then the others spawn", async () => {
    const { game, infos } = await makeLobby();
    expect(game.player("boss").bossPower()).toBeGreaterThan(0);
    pick(game, infos[1], 20, 20);
    expect(game.player("a").hasSpawned()).toBe(false);
    pick(game, infos[0], 60, 60);
    const bossTile = game.player("boss").spawnTile();
    expect(bossTile).toBe(game.ref(60, 60));
    pick(game, infos[0], 100, 100);
    expect(game.player("boss").spawnTile()).toBe(bossTile);
    pick(game, infos[1], 20, 20);
    expect(game.player("a").hasSpawned()).toBe(true);
    expect(game.inSpawnPhase()).toBe(true);
  });

  test("a boss that does not pick lands on a random spot", async () => {
    const { game } = await makeLobby();
    game.addExecution(new BossExecution());
    for (let i = 0; i < BOSS_MODE.bossPickTicks + 3; i++) {
      game.executeNextTick();
    }
    expect(game.player("boss").hasSpawned()).toBe(true);
  });

  test("challengers: 5M start gold and double gold, no MIRV", async () => {
    const { game } = await makeLobby();
    expect(game.player("a").gold()).toBe(BigInt(BOSS_MODE.challengerStartGold));
    expect(game.player("boss").gold()).toBe(0n);
    expect(game.config().isUnitDisabled(UnitType.MIRV)).toBe(true);
    expect(game.config().numSpawnPhaseTurns()).toBe(
      200 + BOSS_MODE.bossPickTicks,
    );
  });
});
