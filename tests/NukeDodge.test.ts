// TeamStats.Pro Improved Teams: warships and submarines sail out of a falling
// nuke's blast (game/NukeDodge.ts).
import { SubmarineExecution } from "@openfront/engine/execution/SubmarineExecution";
import { WarshipExecution } from "@openfront/engine/execution/WarshipExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { PlayerInfo, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { TileRef } from "@openfront/engine-api/game/GameMap";
import { nukeThreat } from "@openfront/engine/game/NukeDodge";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

let game: Game;
let p1: Player;
let p2: Player;

async function makeGame(improvedTeams: boolean) {
  game = await setup(
    "world",
    { infiniteGold: true, instantBuild: true, improvedTeams },
    [
      new PlayerInfo("one", PlayerType.Human, null, "p1"),
      new PlayerInfo("two", PlayerType.Human, null, "p2"),
    ],
  );
  p1 = game.player("p1");
  p2 = game.player("p2");
}

/** A water tile with open sea at least `r` tiles around it. */
function openSea(r: number): TileRef {
  for (let y = r; y < game.height() - r; y += 25) {
    for (let x = r; x < game.width() - r; x += 25) {
      let ok = true;
      for (let dy = -r; dy <= r && ok; dy += 4) {
        for (let dx = -r; dx <= r && ok; dx += 4) {
          if (!game.isWater(game.ref(x + dx, y + dy))) ok = false;
        }
      }
      if (ok) return game.ref(x, y);
    }
  }
  throw new Error("no open sea");
}

/** An atom bomb of p2 falling on `target` (no silo needed for the test). */
function atomOn(target: TileRef) {
  return p2.buildUnit(UnitType.AtomBomb, target, {
    targetTile: target,
    trajectory: [],
  });
}

describe("Nuke dodge", () => {
  test("a warship sails out of the blast", async () => {
    await makeGame(true);
    const sea = openSea(60);
    const ship = p1.buildUnit(UnitType.Warship, sea, { patrolTile: sea });
    game.addExecution(new WarshipExecution(ship));
    const target = game.ref(game.x(sea) + 5, game.y(sea));
    atomOn(target);
    expect(nukeThreat(game, ship.tile())).not.toBeNull();
    executeTicks(game, 60);
    expect(nukeThreat(game, ship.tile())).toBeNull();
    const r = game.config().nukeMagnitudes(UnitType.AtomBomb).outer;
    expect(game.euclideanDistSquared(ship.tile(), target)).toBeGreaterThan(
      r * r,
    );
  });

  test("a submarine dives away too", async () => {
    await makeGame(true);
    const sea = openSea(60);
    const sub = p1.buildUnit(UnitType.Submarine, sea, { patrolTile: sea });
    game.addExecution(new SubmarineExecution(sub));
    atomOn(sea);
    executeTicks(game, 60);
    expect(nukeThreat(game, sub.tile())).toBeNull();
  });

  test("ships far away keep doing their job", async () => {
    await makeGame(true);
    const sea = openSea(60);
    const ship = p1.buildUnit(UnitType.Warship, sea, { patrolTile: sea });
    const far = game.ref(game.x(sea), game.y(sea) - 50);
    atomOn(far);
    expect(nukeThreat(game, ship.tile())).toBeNull();
  });
});
