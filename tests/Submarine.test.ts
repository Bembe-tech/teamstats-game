// TeamStats.Pro Improved Teams: submarines (game/ImprovedTeams.ts SUBMARINE,
// execution/SubmarineExecution.ts).
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { MoveWarshipExecution } from "@openfront/engine/execution/MoveWarshipExecution";
import { NukeExecution } from "@openfront/engine/execution/NukeExecution";
import {
  findSubmarineTarget,
  SubmarineExecution,
  SubmarineModeExecution,
} from "@openfront/engine/execution/SubmarineExecution";
import { WarshipExecution } from "@openfront/engine/execution/WarshipExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { PlayerInfo, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { SUBMARINE, submarineRevealed } from "@openfront/engine/game/ImprovedTeams";
import { IntentSchema } from "@openfront/engine-api/Schemas";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

const coastX = 7;
let game: Game;
let p1: Player;
let p2: Player;

async function makeGame(improvedTeams = true) {
  game = await setup(
    "half_land_half_ocean",
    { infiniteGold: true, instantBuild: true, improvedTeams },
    [
      new PlayerInfo("one", PlayerType.Human, null, "p1"),
      new PlayerInfo("two", PlayerType.Human, null, "p2"),
    ],
  );
  p1 = game.player("p1");
  p2 = game.player("p2");
  game.config().spawnImmunityDuration = () => 0;
  executeTicks(game, 5);
}

function sub(owner: Player, x: number, y: number) {
  const u = owner.buildUnit(UnitType.Submarine, game.ref(x, y), {
    patrolTile: game.ref(x, y),
  });
  game.addExecution(new SubmarineExecution(u));
  return u;
}

describe("Submarine", () => {
  test("only buildable in Improved Teams", async () => {
    await makeGame(false);
    expect(game.config().isUnitDisabled(UnitType.Submarine)).toBe(true);
    await makeGame(true);
    expect(game.config().isUnitDisabled(UnitType.Submarine)).toBe(false);
  });

  test("is built at a port and sails to the ordered spot", async () => {
    await makeGame();
    p1.conquer(game.ref(coastX, 10));
    p1.buildUnit(UnitType.Port, game.ref(coastX, 10), {});
    const target = game.ref(coastX + 6, 12);
    game.addExecution(
      new ConstructionExecution(p1, UnitType.Submarine, target),
    );
    executeTicks(game, 3);
    const subs = p1.units(UnitType.Submarine);
    expect(subs.length).toBe(1);
    executeTicks(game, 30);
    expect(game.manhattanDist(subs[0].tile(), target)).toBeLessThanOrEqual(
      SUBMARINE.lurkRadius * 2,
    );
    // a move order sends it somewhere else
    const next = game.ref(coastX + 8, 4);
    new MoveWarshipExecution(p1, [subs[0].id()], next).init(game, 0);
    executeTicks(game, 40);
    expect(game.manhattanDist(subs[0].tile(), next)).toBeLessThanOrEqual(
      SUBMARINE.lurkRadius * 2,
    );
  });

  test("sinks enemy troop boats", async () => {
    await makeGame();
    sub(p1, coastX + 1, 10);
    const boat = p2.buildUnit(
      UnitType.TransportShip,
      game.ref(coastX + 1, 14),
      {
        troops: 100,
      },
    );
    executeTicks(game, 20);
    expect(boat.isActive()).toBe(false);
  });

  test("trade ships only when sink trade is on, and they sink (not captured)", async () => {
    await makeGame();
    const s = sub(p1, coastX + 1, 10);
    const port = p2.buildUnit(UnitType.Port, game.ref(coastX, 2), {});
    const trade = p2.buildUnit(UnitType.TradeShip, game.ref(coastX + 1, 14), {
      targetUnit: port,
    });
    expect(findSubmarineTarget(game, s)).toBeUndefined();
    game.addExecution(new SubmarineModeExecution(p1, true));
    executeTicks(game, 1);
    expect(p1.submarinesSinkTrade()).toBe(true);
    expect(findSubmarineTarget(game, s)).toBe(trade);
    executeTicks(game, 20);
    expect(trade.isActive()).toBe(false);
    expect(p1.units(UnitType.TradeShip).length).toBe(0);
  });

  test("enemy submarines in range torpedo each other", async () => {
    await makeGame();
    const a = sub(p1, coastX + 1, 4);
    const b = sub(p2, coastX + 1, 14);
    expect(findSubmarineTarget(game, a)).toBe(b);
    expect(findSubmarineTarget(game, b)).toBe(a);
    executeTicks(game, 200);
    expect(a.isActive() && b.isActive()).toBe(false);
  });

  test("teammates' submarines are left alone", async () => {
    await makeGame();
    const a = sub(p1, coastX + 1, 4);
    sub(p2, coastX + 1, 14);
    p1.isFriendly = () => true;
    expect(findSubmarineTarget(game, a)).toBeUndefined();
  });

  test("warships cannot target submarines", async () => {
    await makeGame();
    const s = sub(p2, coastX + 1, 12);
    game.addExecution(
      new WarshipExecution(
        p1.buildUnit(UnitType.Warship, game.ref(coastX + 1, 10), {
          patrolTile: game.ref(coastX + 1, 10),
        }),
      ),
    );
    executeTicks(game, 60);
    expect(s.isActive()).toBe(true);
    expect(s.health()).toBe(SUBMARINE.maxHealth);
  });

  test("an atom bomb sinks a submarine, even an unseen one", async () => {
    await makeGame();
    // real blast size: the whole small map, no water left to dodge to
    game.config().nukeMagnitudes = () => ({ inner: 12, outer: 30 });
    const s = sub(p2, coastX + 3, 8);
    p1.conquer(game.ref(1, 1));
    p1.buildUnit(UnitType.MissileSilo, game.ref(1, 1), {});
    game.addExecution(
      new NukeExecution(UnitType.AtomBomb, p1, s.tile(), s.tile(), 10_000),
    );
    executeTicks(game, 2);
    for (let n = 0; n < 200 && p1.units(UnitType.AtomBomb).length > 0; n++) {
      executeTicks(game, 1);
    }
    expect(s.isActive()).toBe(false);
  });

  test("launches an atom bomb (only atom) and then surfaces and reloads", async () => {
    await makeGame();
    const s = sub(p1, coastX + 2, 8);
    p1.conquer(game.ref(0, 0));
    p2.conquer(game.ref(2, 8));
    const target = game.ref(2, 8);
    expect(p1.canBuild(UnitType.HydrogenBomb, target)).toBe(false);
    expect(p1.canBuild(UnitType.MIRV, target)).toBe(false);
    expect(p1.canBuild(UnitType.AtomBomb, target)).toBe(s.tile());
    game.addExecution(new ConstructionExecution(p1, UnitType.AtomBomb, target));
    executeTicks(game, 3);
    expect(s.isInCooldown()).toBe(true);
    expect(submarineRevealed(s.missileTimerQueue(), game.ticks())).toBe(true);
    expect(p1.canBuild(UnitType.AtomBomb, target)).toBe(false);
    executeTicks(game, SUBMARINE.revealTicks);
    expect(submarineRevealed(s.missileTimerQueue(), game.ticks())).toBe(false);
    executeTicks(game, SUBMARINE.nukeReloadTicks);
    expect(s.isInCooldown()).toBe(false);
  });

  test("no second atom bomb from a submarine while it reloads", async () => {
    await makeGame();
    const s = sub(p1, coastX + 2, 8);
    p1.conquer(game.ref(0, 0));
    p2.conquer(game.ref(2, 8));
    s.launch();
    expect(p1.canBuild(UnitType.AtomBomb, game.ref(2, 8))).toBe(false);
  });

  test("a surfaced submarine can be shot by warships", async () => {
    await makeGame();
    const s = sub(p2, coastX + 1, 12);
    s.launch();
    game.addExecution(
      new WarshipExecution(
        p1.buildUnit(UnitType.Warship, game.ref(coastX + 1, 10), {
          patrolTile: game.ref(coastX + 1, 10),
        }),
      ),
    );
    executeTicks(game, 60);
    expect(s.isActive() && s.health() === SUBMARINE.maxHealth).toBe(false);
  });

  test("submarine_mode intent parses", () => {
    expect(
      IntentSchema.safeParse({ type: "submarine_mode", sinkTrade: true })
        .success,
    ).toBe(true);
  });
});
