// TeamStats.Pro Fog of War (Zilka 12-19): trade only with allies and team
// mates, and the Radar (a building that only exists with the fog on).
import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameConfig } from "@openfront/engine-api/Schemas";
import {
  intToUnitType,
  unitTypeToInt,
} from "@openfront/engine-lib/game/PackedUnitUpdates";
import { RADAR } from "@openfront/engine-lib/game/Radar";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

async function makeGame(
  config: Partial<GameConfig>,
): Promise<{ game: Game; a: Player; b: Player }> {
  const game = await setup("plains", config, [
    new PlayerInfo("a", PlayerType.Human, "ca", "a"),
    new PlayerInfo("b", PlayerType.Human, "cb", "b"),
  ]);
  const a = game.player("a");
  const b = game.player("b");
  for (let x = 10; x < 30; x++)
    for (let y = 10; y < 30; y++) a.conquer(game.ref(x, y));
  b.conquer(game.ref(80, 80));
  return { game, a, b };
}

function ally(game: Game, a: Player, b: Player) {
  a.createAllianceRequest(b)!.accept();
  expect(a.isAlliedWith(b)).toBe(true);
}

describe("Fog of War: trade only with allies", () => {
  test("strangers cannot trade, allies can, and it ends with the alliance", async () => {
    const { game, a, b } = await makeGame({ fogOfWar: true });
    expect(a.canTrade(b)).toBe(false);
    ally(game, a, b);
    expect(a.canTrade(b)).toBe(true);
    expect(b.canTrade(a)).toBe(true);
    a.breakAlliance(a.allianceWith(b)!);
    expect(a.canTrade(b)).toBe(false);
  });

  test("an embargo still stops trade between allies", async () => {
    const { game, a, b } = await makeGame({ fogOfWar: true });
    ally(game, a, b);
    b.addEmbargo(a, false);
    expect(a.canTrade(b)).toBe(false);
  });

  test("without the fog everyone trades as before", async () => {
    const { a, b } = await makeGame({});
    expect(a.canTrade(b)).toBe(true);
  });
});

describe("Radar", () => {
  test("only exists with Fog of War", async () => {
    const off = await makeGame({});
    off.a.addGold(10_000_000n);
    expect(off.game.config().isUnitDisabled(UnitType.Radar)).toBe(true);
    expect(off.a.canBuild(UnitType.Radar, off.game.ref(20, 20))).toBe(false);
    const on = await makeGame({ fogOfWar: true });
    on.a.addGold(10_000_000n);
    expect(on.a.canBuild(UnitType.Radar, on.game.ref(20, 20))).not.toBe(false);
  });

  test("costs 3M, is built, upgrades for 3M a level and stops at level 3", async () => {
    const { game, a } = await makeGame({ fogOfWar: true });
    a.addGold(BigInt(RADAR.cost) - a.gold() - 1n);
    expect(a.canBuild(UnitType.Radar, game.ref(20, 20))).toBe(false);
    a.addGold(20_000_001n);
    let gold = a.gold();
    game.addExecution(
      new ConstructionExecution(a, UnitType.Radar, game.ref(20, 20)),
    );
    executeTicks(game, 3);
    const radar = a.units(UnitType.Radar)[0];
    expect(radar.isUnderConstruction()).toBe(true);
    expect(gold - a.gold()).toBeGreaterThan(2_990_000n);
    executeTicks(game, RADAR.constructionTicks + 2);
    expect(radar.isUnderConstruction()).toBe(false);
    expect(a.canUpgradeUnit(radar)).toBe(true);
    gold = a.gold();
    // asking for five levels buys the two up to level 3 (Zilka 12-22)
    game.addExecution(new UpgradeStructureExecution(a, radar.id(), 5));
    executeTicks(game, 2);
    expect(RADAR.maxLevel).toBe(3);
    expect(radar.level()).toBe(RADAR.maxLevel);
    expect(gold - a.gold()).toBeLessThanOrEqual(6_000_000n);
    expect(gold - a.gold()).toBeGreaterThan(5_980_000n);
    expect(a.canUpgradeUnit(radar)).toBe(false);
  });

  test("every buildable unit fits the packed updates sent to the client", () => {
    for (const t of Object.values(UnitType)) {
      expect(unitTypeToInt(t)).toBeLessThan(32);
      expect(intToUnitType(unitTypeToInt(t))).toBe(t);
    }
  });
});
