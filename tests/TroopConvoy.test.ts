// TeamStats.Pro Improved Teams: donated troops travel by train, else by fast ship
// (game/TroopRoute.ts, execution/TroopConvoyExecution.ts).
import { CityExecution } from "@openfront/engine/execution/CityExecution";
import { DonateTroopsExecution } from "@openfront/engine/execution/DonateTroopExecution";
import { FactoryExecution } from "@openfront/engine/execution/FactoryExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { PlayerInfo, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { boatsInUse } from "@openfront/engine/game/TransportShipUtils";
import { findTroopRoute } from "@openfront/engine/game/TroopRoute";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

let game: Game;
let a: Player;
let b: Player;

function disc(p: Player, cx: number, cy: number, r: number) {
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (!game.isValidCoord(x, y)) continue;
      const t = game.ref(x, y);
      if (game.isLand(t) && !game.hasOwner(t)) p.conquer(t);
    }
  }
}

function build(p: Player, type: UnitType, x: number, y: number): Unit {
  const spawn = p.canBuild(type, game.ref(x, y));
  if (spawn === false) throw new Error(`cannot build ${type} at ${x},${y}`);
  return p.buildUnit(type, spawn, {});
}

async function makeGame(map: string, improvedTeams = true) {
  game = await setup(map, {
    infiniteGold: true,
    instantBuild: true,
    donateTroops: true,
    improvedTeams,
  });
  a = game.addPlayer(new PlayerInfo("a", PlayerType.Human, null, "a"));
  b = game.addPlayer(new PlayerInfo("b", PlayerType.Human, null, "b"));
  game.config().structureMinDist = () => 1;
  const req = a.createAllianceRequest(b);
  req?.accept();
}

describe("Troop convoys (Improved Teams)", () => {
  test("no rail and no ports: troops can't be sent", async () => {
    await makeGame("big_plains");
    disc(a, 20, 20, 5);
    disc(b, 60, 60, 5);
    expect(a.isFriendly(b)).toBe(true);
    expect(findTroopRoute(game, a, b)).toBeNull();
    expect(a.canDonateTroops(b)).toBe(false);
  });

  test("without the mode troops still arrive at once", async () => {
    await makeGame("big_plains", false);
    disc(a, 20, 20, 5);
    disc(b, 60, 60, 5);
    expect(a.canDonateTroops(b)).toBe(true);
  });

  test("by train along a shared rail network", async () => {
    await makeGame("big_plains");
    disc(a, 20, 20, 8);
    disc(b, 40, 20, 8);
    const fa = build(a, UnitType.Factory, 20, 20);
    const cb = build(b, UnitType.City, 40, 20);
    game.addExecution(new CityExecution(cb));
    executeTicks(game, 2);
    game.addExecution(new FactoryExecution(fa));
    executeTicks(game, 5);
    const route = findTroopRoute(game, a, b);
    expect(route?.kind).toBe("rail");
    expect(a.canDonateTroops(b)).toBe(true);

    a.addTroops(50_000);
    const aBefore = a.troops();
    const bBefore = b.troops();
    game.addExecution(new DonateTroopsExecution(a, b.id(), 10_000));
    executeTicks(game, 2);
    expect(a.troops()).toBeLessThanOrEqual(aBefore - 10_000 + 1000);
    expect(b.troops()).toBeLessThan(bBefore + 10_000);
    expect(a.units(UnitType.Train).length).toBeGreaterThan(0);
    executeTicks(game, 60);
    expect(b.troops()).toBeGreaterThanOrEqual(bBefore + 10_000 - 1000);
    expect(a.units(UnitType.Train).length).toBe(0);
  });

  test("by a fast ship between ports on the same water", async () => {
    await makeGame("half_land_half_ocean");
    disc(a, 4, 0, 3);
    disc(b, 4, 10, 3);
    build(a, UnitType.Port, 7, 0);
    build(b, UnitType.Port, 7, 10);
    expect(findTroopRoute(game, a, b)?.kind).toBe("sea");
    expect(a.canDonateTroops(b)).toBe(true);

    a.addTroops(50_000);
    const bBefore = b.troops();
    game.addExecution(new DonateTroopsExecution(a, b.id(), 10_000));
    executeTicks(game, 2);
    const boats = a.units(UnitType.TransportShip);
    expect(boats.length).toBe(1);
    expect(boats[0].troops()).toBeGreaterThan(0);
    // help for a teammate leaves all the boats for attacks
    expect(boatsInUse(a)).toBe(0);
    a.buildUnit(UnitType.TransportShip, boats[0].tile(), { troops: 1 });
    expect(boatsInUse(a)).toBe(1);
    a.units(UnitType.TransportShip)[1].delete(false);
    // the troop ship covers several tiles a tick (a trade ship sails 1)
    const t0 = boats[0].tile();
    executeTicks(game, 1);
    if (boats[0].isActive()) {
      expect(game.manhattanDist(t0, boats[0].tile())).toBeGreaterThan(1);
    }
    executeTicks(game, 20);
    expect(a.units(UnitType.TransportShip).length).toBe(0);
    expect(b.troops()).toBeGreaterThan(bBefore + 5_000);
  });

  test("a sunk troop ship loses the troops", async () => {
    await makeGame("half_land_half_ocean");
    disc(a, 4, 0, 3);
    disc(b, 4, 10, 3);
    build(a, UnitType.Port, 7, 0);
    build(b, UnitType.Port, 7, 10);
    a.addTroops(50_000);
    const bBefore = b.troops();
    game.addExecution(new DonateTroopsExecution(a, b.id(), 10_000));
    executeTicks(game, 2);
    a.units(UnitType.TransportShip)[0].delete(true);
    executeTicks(game, 30);
    expect(b.troops()).toBeLessThan(bBefore + 1_000);
  });
});
