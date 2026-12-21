// TeamStats.Pro Commanders & Buffs (Zilka 12-21 "make nations more
// intelligent"): nations work toward their commander's ultimate, fire it when
// it helps, and fight for the buff sites.
import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  COMMANDERS,
  Commander,
  NATION_COMMANDER_IDS,
  ZilkaSite,
  emptyZilkaView,
} from "@openfront/engine-lib/game/ZilkaMode";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import {
  NationStructureBehavior,
  commanderGoal,
} from "@openfront/engine/execution/nation/NationStructureBehavior";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import {
  ZilkaExecution,
  nationSabotageTarget,
} from "@openfront/engine/execution/ZilkaExecution";
import type { Attack, Game, Player } from "@openfront/engine/game/Game";
import { createGame, L } from "./core/pathfinding/_fixtures";

// 90 x 30 land: west | middle | east, each 30 wide
function world(commander: Commander = Commander.None) {
  const size = 30;
  const grid = Array.from({ length: size * size * 3 }, () => L);
  const game = createGame(
    { width: size * 3, height: size, grid },
    { difficulty: Difficulty.Hard, commanders: true },
  );
  const add = (id: string) =>
    game.addPlayer(new PlayerInfo(id, PlayerType.Nation, null, `${id}_id`));
  const west = add("west");
  const nation = add("nation");
  const east = add("east");
  game.map().forEachTile((t) => {
    const x = game.x(t);
    (x < size ? west : x < size * 2 ? nation : east).conquer(t);
  });
  nation.setZilka({ ...emptyZilkaView(), commander });
  for (const p of [west, nation, east]) p.setTroops(100_000);
  const spy = vi.spyOn(game, "addExecution");
  const added = () => spy.mock.calls.map((c) => c[0]);
  return { game, west, nation, east, added };
}

function city(game: Game, p: Player, x: number, y: number) {
  return p.buildUnit(UnitType.City, game.ref(x, y), {});
}

function attackFrom(attacker: Player, troops: number) {
  return { attacker: () => attacker, troops: () => troops } as Attack;
}

describe("nations with a commander", () => {
  test("every commander can go to a nation, and each has a goal", () => {
    expect(NATION_COMMANDER_IDS).toContain(Commander.Saboteur);
    for (const c of NATION_COMMANDER_IDS) {
      expect(commanderGoal(c, true), String(c)).not.toBeNull();
    }
    expect(commanderGoal(Commander.Banker, false)!.type).toBe(UnitType.Factory);
  });

  test.each([
    [Commander.Scientist, UnitType.MissileSilo],
    [Commander.Saboteur, UnitType.Radar],
    [Commander.Warlord, UnitType.City],
  ])("%s: builds toward its ultimate, then upgrades it", (c, type) => {
    const { game, nation, added } = world(c);
    city(game, nation, 40, 10);
    city(game, nation, 50, 20);
    nation.addGold(1_000_000_000n);
    const behavior = new NationStructureBehavior(
      new PseudoRandom(3),
      game,
      nation,
    );
    const step = () => behavior["buildForCommander"](2, false);
    // too early with one city
    expect(behavior["buildForCommander"](1, false)).toBe(false);
    if (type !== UnitType.City) {
      expect(step()).toBe(true);
      const build = added().find((e) => e instanceof ConstructionExecution);
      expect(build?.["constructionType"]).toBe(type);
      nation.buildUnit(type, game.ref(45, 15), {});
    }
    expect(step()).toBe(true);
    expect(added().some((e) => e instanceof UpgradeStructureExecution)).toBe(
      true,
    );
    // the goal reached: nothing more for the commander
    const goal = commanderGoal(c, false)!;
    const best = nation.units(type)[0];
    while (best.level() < goal.level) best.increaseLevel();
    expect(step()).toBe(false);
  });

  test("Tank: defense posts on the border with its enemies, up to 10", () => {
    const { game, nation, added } = world(Commander.Tank);
    nation.addGold(1_000_000_000n);
    const behavior = new NationStructureBehavior(
      new PseudoRandom(3),
      game,
      nation,
    );
    expect(behavior["buildForCommander"](2, false)).toBe(true);
    const post = added().find((e) => e instanceof ConstructionExecution)!;
    expect(post["constructionType"]).toBe(UnitType.DefensePost);
    const x = game.x(post["tile"]);
    // a few tiles behind one of the two borders (x 30 and 60)
    expect(Math.min(x - 30, 60 - x)).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < COMMANDERS.tank.ultDefensePosts; i++) {
      nation.buildUnit(UnitType.DefensePost, game.ref(32 + i * 2, 3), {});
    }
    expect(behavior["buildForCommander"](2, false)).toBe(false);
  });

  test("Saboteur: freezes who attacks it hardest, else its own target, else the strongest neighbour", () => {
    const { game, west, nation, east } = world(Commander.Saboteur);
    west.setTroops(50_000);
    east.setTroops(80_000);
    expect(nationSabotageTarget(game, nation)).toBe(east);
    const out = vi
      .spyOn(nation, "outgoingAttacks")
      .mockReturnValue([{ target: () => west, troops: () => 10 } as Attack]);
    expect(nationSabotageTarget(game, nation)).toBe(west);
    vi.spyOn(nation, "incomingAttacks").mockReturnValue([
      attackFrom(west, 100),
      attackFrom(east, 900),
    ]);
    expect(nationSabotageTarget(game, nation)).toBe(east);
    out.mockRestore();
  });

  test("Warlord: keeps its reinforcements until it is attacked or low", () => {
    const { game, west, nation } = world(Commander.Warlord);
    nation.setZilka({ ...nation.zilka()!, ultUnlocked: true });
    const zilka = new ZilkaExecution();
    zilka.init(game);
    vi.spyOn(game, "inSpawnPhase").mockReturnValue(false);
    const fire = () => zilka["nationUltimate"](nation);
    const fired = () => nation.zilka()!.ultReadyTick > 0;
    nation.setTroops(game.config().maxTroops(nation));
    fire();
    expect(fired()).toBe(false);
    vi.spyOn(nation, "incomingAttacks").mockReturnValue([
      attackFrom(west, 1000),
    ]);
    fire();
    expect(fired()).toBe(true);
  });

  test("Buffs: attacks the weaker enemy that keeps it from an active site", () => {
    const { game, west, nation, east } = world();
    const behavior = new NationAttackBehavior(
      new PseudoRandom(42),
      game,
      nation,
      0.5,
      0.3,
      0.2,
      { maybeBetray: vi.fn() } as never,
      { maybeSendAttackEmoji: vi.fn(), sendEmoji: vi.fn() } as never,
      {} as never,
    );
    const site = (x: number, extra: Partial<ZilkaSite> = {}) =>
      ({
        id: x,
        kind: "refinery",
        x,
        y: 15,
        tile: game.ref(x, 15),
        holder: 0,
        active: true,
        radius: 8,
        ...extra,
      }) as ZilkaSite;
    const sites = vi.spyOn(nation, "zilkaSites");
    const find = () => behavior["findBuffSiteTarget"]([west, east]);
    // a site deep in east, and our own zone reaching into west
    sites.mockReturnValue([site(75), site(33)]);
    west.setTroops(200_000); // stronger than us: left alone
    east.setTroops(50_000);
    expect(find()).toBe(east);
    east.setTroops(300_000);
    expect(find()).toBeNull();
    west.setTroops(10_000);
    expect(find()).toBe(west);
    // held by us, or not active yet: nothing to fight for
    sites.mockReturnValue([
      site(33, { holder: nation.smallID() }),
      site(20, { active: false }),
    ]);
    expect(find()).toBeNull();
  });
});
