// TeamStats.Pro Improved Teams: warships also repair at teammates' and
// allies' ports (WarshipExecution.repairPorts).
import { WarshipExecution } from "@openfront/engine/execution/WarshipExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { PlayerInfo, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

const coastX = 7;

async function makeGame(improvedTeams: boolean) {
  const game: Game = await setup(
    "half_land_half_ocean",
    { infiniteGold: true, instantBuild: true, improvedTeams },
    [
      new PlayerInfo("a", PlayerType.Human, null, "a"),
      new PlayerInfo("b", PlayerType.Human, null, "b"),
    ],
  );
  const a: Player = game.player("a");
  const b: Player = game.player("b");
  game.config().structureMinDist = () => 1;
  a.createAllianceRequest(b)?.accept();
  executeTicks(game, 50);
  b.conquer(game.ref(coastX, 10));
  b.buildUnit(UnitType.Port, game.ref(coastX, 10), {});
  const ship = a.buildUnit(UnitType.Warship, game.ref(coastX + 1, 10), {
    patrolTile: game.ref(coastX + 1, 10),
  });
  game.addExecution(new WarshipExecution(ship));
  game.executeNextTick();
  ship.modifyHealth(-100);
  const before = ship.health();
  executeTicks(game, 5);
  return ship.health() - before;
}

describe("Warships repair at allied ports (Improved Teams)", () => {
  test("heals near an ally's port in Improved Teams", async () => {
    expect(await makeGame(true)).toBeGreaterThan(0);
  });
  test("does not heal at an ally's port in normal games", async () => {
    expect(await makeGame(false)).toBe(0);
  });
});
