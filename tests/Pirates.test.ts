import { Nation } from "@openfront/engine-api/game/GameTypes";
// TeamStats.Pro Improved Teams pirates (game/ImprovedTeams.ts PIRATES,
// execution/nation/PirateBehavior.ts): the map's nations become pirates on
// their own team, with a port, two warships and a growing treasury.
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { isStrongNation } from "@openfront/engine/execution/nation/StrongNationBehavior";
import { NationExecution } from "@openfront/engine/execution/NationExecution";
import { SpawnExecution } from "@openfront/engine/execution/SpawnExecution";
import { WarshipExecution } from "@openfront/engine/execution/WarshipExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { Cell, ColoredTeams, GameMode, PlayerInfo, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  isPirate,
  isPirateEnemy,
  markPirateEnemy,
  PIRATES,
} from "@openfront/engine/game/ImprovedTeams";
import { GameID } from "@openfront/engine-api/Schemas";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

const gameID: GameID = "game_id";
let game: Game;
let human: Player;
let pirate: Player;

async function makeGame(improvedTeams = true) {
  const humanInfo = new PlayerInfo("h", PlayerType.Human, "CLh00000", "h");
  const nation = new Nation(
    new Cell(3, 3),
    new PlayerInfo("Black Beard", PlayerType.Nation, null, "pir"),
  );
  game = await setup(
    "half_land_half_ocean",
    { gameMode: GameMode.Team, playerTeams: 2, improvedTeams },
    [humanInfo],
    undefined,
    undefined,
    false,
    [nation],
  );
  game.config().spawnImmunityDuration = () => 0;
  game.addExecution(new SpawnExecution(gameID, humanInfo, game.ref(3, 13)));
  game.addExecution(
    new SpawnExecution(gameID, nation.playerInfo, game.ref(3, 3)),
  );
  game.addExecution(new NationExecution(gameID, nation));
  while (game.inSpawnPhase()) game.executeNextTick();
  executeTicks(game, 20);
  human = game.player("h");
  pirate = game.player("pir");
}

describe("Pirates", () => {
  test("nations are pirates on their own team, humans are not", async () => {
    await makeGame();
    expect(isPirate(game, pirate)).toBe(true);
    expect(isPirate(game, human)).toBe(false);
    expect(pirate.team()).toBe(ColoredTeams.Pirates);
    expect(human.team()).not.toBe(ColoredTeams.Pirates);
    expect(game.teams()).toContain(ColoredTeams.Pirates);
  });

  test("not pirates without the mode", async () => {
    await makeGame(false);
    expect(isPirate(game, pirate)).toBe(false);
    expect(pirate.team()).not.toBe(ColoredTeams.Pirates);
  });

  test("start with a port, two warships, a treasury and no city", async () => {
    await makeGame();
    expect(pirate.units(UnitType.Port).length).toBe(1);
    expect(pirate.units(UnitType.Warship).length).toBe(PIRATES.startWarships);
    expect(pirate.units(UnitType.City).length).toBe(0);
    expect(pirate.gold() >= BigInt(PIRATES.startTreasury)).toBe(true);
    // the treasury grows every minute and nothing is spent
    const before = pirate.gold();
    executeTicks(game, 600);
    expect(pirate.gold() - before >= BigInt(PIRATES.treasuryPerMinute)).toBe(
      true,
    );
    expect(pirate.units(UnitType.Port).length).toBe(1);
  });

  test("never attack a player first", async () => {
    await makeGame();
    executeTicks(game, 300);
    expect(
      pirate.outgoingAttacks().filter((a) => a.target().isPlayer()).length,
    ).toBe(0);
  });

  test("attacking a pirate marks you for all pirates", async () => {
    await makeGame();
    expect(human.sharesBorderWith(pirate)).toBe(true);
    expect(isPirateEnemy(game, human)).toBe(false);
    game.addExecution(new AttackExecution(1000, human, pirate.id()));
    executeTicks(game, 3);
    expect(isPirateEnemy(game, human)).toBe(true);
    // the mark wears off
    executeTicks(game, PIRATES.grudgeTicks);
    expect(isPirateEnemy(game, human)).toBe(false);
  });

  test("a pirate strikes back at a marked neighbour", async () => {
    await makeGame();
    markPirateEnemy(game, human);
    let struck = false;
    for (let i = 0; i < 40 && !struck; i++) {
      game.executeNextTick();
      struck = pirate.outgoingAttacks().some((a) => a.target() === human);
    }
    expect(struck).toBe(true);
  });

  test("pirate warships leave trade ships and unmarked boats alone", async () => {
    await makeGame();
    const ship = pirate.units(UnitType.Warship)[0];
    const at = ship.tile();
    const boat = human.buildUnit(UnitType.TransportShip, at, { troops: 10 });
    executeTicks(game, 20);
    expect(boat.isActive()).toBe(true);
    // once marked, the boat is sunk
    markPirateEnemy(game, human);
    executeTicks(game, 20);
    expect(boat.isActive()).toBe(false);
  });

  test("shooting a pirate ship marks the shooter", async () => {
    await makeGame();
    const target = pirate.units(UnitType.Warship)[0];
    const mine = human.buildUnit(UnitType.Warship, target.tile(), {
      patrolTile: target.tile(),
    });
    game.addExecution(new WarshipExecution(mine));
    executeTicks(game, 30);
    expect(isPirateEnemy(game, human)).toBe(true);
  });

  test("smart team bots join the player teams and are not pirates", async () => {
    const humanInfo = new PlayerInfo("h", PlayerType.Human, "CLh00000", "h");
    const pirateNation = new Nation(
      new Cell(3, 3),
      new PlayerInfo("Black Beard", PlayerType.Nation, null, "pir"),
    );
    const bots = ["b1", "b2", "b3"].map(
      (id) =>
        new Nation(
          undefined,
          new PlayerInfo(
            id,
            PlayerType.Nation,
            null,
            id,
            false,
            null,
            [],
            null,
            null,
            true,
          ),
        ),
    );
    game = await setup(
      "half_land_half_ocean",
      { gameMode: GameMode.Team, playerTeams: 2, improvedTeams: true },
      [humanInfo],
      undefined,
      undefined,
      true,
      [pirateNation, ...bots],
    );
    const teams = new Map<string, number>();
    for (const id of ["h", "b1", "b2", "b3"]) {
      const p = game.player(id);
      expect(isPirate(game, p)).toBe(false);
      expect(isStrongNation(game, p)).toBe(id !== "h");
      expect(p.team()).not.toBe(ColoredTeams.Pirates);
      teams.set(p.team()!, (teams.get(p.team()!) ?? 0) + 1);
    }
    // two teams of two
    expect([...teams.values()].sort()).toEqual([2, 2]);
    expect(game.player("pir").team()).toBe(ColoredTeams.Pirates);
  });

  test("conquering a pirate gives its whole treasury", async () => {
    await makeGame();
    const treasury = pirate.gold();
    const before = human.gold();
    game.conquerPlayer(human, pirate);
    expect(human.gold() - before).toBe(treasury);
  });

  test("takes its whole island at once and never grows", async () => {
    await makeGame();
    const map = game.map();
    let free = 0;
    for (let x = 0; x < map.width(); x++) {
      for (let y = 0; y < map.height(); y++) {
        const t = map.ref(x, y);
        if (map.isLand(t) && !map.isImpassable(t) && !game.hasOwner(t)) free++;
      }
    }
    expect(free).toBe(0);
    const tiles = pirate.numTilesOwned();
    expect(tiles).toBeGreaterThan(1);
    executeTicks(game, 200);
    expect(pirate.numTilesOwned()).toBe(tiles);
  });
});
