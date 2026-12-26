// TeamStats.Pro "King of the Hill": the biggest player holds the crown and
// collects crown time; with a time limit the longest holder wins when it
// runs out. The limit is optional: without one the normal win applies.
import {
  GameMode,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import {
  crownHolder,
  KingOfTheHillExecution,
} from "@openfront/engine/execution/KingOfTheHillExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

let game: Game;
let big: Player;
let small: Player;

describe("King of the Hill", () => {
  beforeEach(async () => {
    game = await setup("half_land_half_ocean", { kingOfTheHill: true }, [
      new PlayerInfo("big", PlayerType.Human, null, "big_id"),
      new PlayerInfo("small", PlayerType.Human, null, "small_id"),
    ]);
    big = game.player("big_id");
    small = game.player("small_id");
    for (let x = 0; x < 6; x++) big.conquer(game.ref(x, 0));
    small.conquer(game.ref(0, 5));
  });

  test("the player with the most land holds the crown", () => {
    expect(crownHolder(game)).toBe(big);
  });

  test("an Improved Teams pirate never holds it", () => {
    const pirate = game.addPlayer(
      new PlayerInfo("pirate", PlayerType.Nation, null, "pirate_id"),
    );
    for (let y = 1; y < 5; y++) {
      for (let x = 0; x < 6; x++) {
        if (game.isLand(game.ref(x, y))) pirate.conquer(game.ref(x, y));
      }
    }
    expect(crownHolder(game)).toBe(pirate);
    game.config().improvedTeams = () => true;
    expect(crownHolder(game)).toBe(big);
  });

  test("the crown holder collects a second per second", () => {
    const exec = new KingOfTheHillExecution();
    exec.init(game, 0);
    exec.tick(10);
    exec.tick(15); // not a whole second: ignored
    exec.tick(20);
    expect(big.crownTicks()).toBe(20);
    expect(small.crownTicks()).toBe(0);
  });

  test("after 30 minutes the longest holder wins, not the biggest", () => {
    game.config().kingOfTheHillMinutes = () => 30;
    small.addCrownTicks(5000);
    big.addCrownTicks(100);
    game.elapsedGameSeconds = () => 30 * 60;
    let winner: unknown = undefined;
    game.setWinner = (w) => {
      winner = w;
    };
    const exec = new KingOfTheHillExecution();
    exec.init(game, 0);
    exec.tick(10);
    expect(winner).toBe(small);
    expect(exec.isActive()).toBe(false);
  });

  test("the lobby sets the length (here 10 minutes)", () => {
    game.config().kingOfTheHillMinutes = () => 10;
    small.addCrownTicks(50);
    let winner: unknown = undefined;
    game.setWinner = (w) => {
      winner = w;
    };
    const exec = new KingOfTheHillExecution();
    exec.init(game, 0);
    game.elapsedGameSeconds = () => 9 * 60;
    exec.tick(10);
    expect(winner).toBeUndefined();
    game.elapsedGameSeconds = () => 10 * 60;
    exec.tick(20);
    expect(winner).toBe(small); // 50 ticks vs big's 20
  });

  test("no time limit: crown time counts but never ends the game", () => {
    expect(game.config().kingOfTheHillMinutes()).toBeNull();
    small.addCrownTicks(5000);
    game.elapsedGameSeconds = () => 600 * 60;
    let winner: unknown = undefined;
    game.setWinner = (w) => {
      winner = w;
    };
    const exec = new KingOfTheHillExecution();
    exec.init(game, 0);
    exec.tick(10);
    expect(winner).toBeUndefined();
    expect(exec.isActive()).toBe(true);
    expect(big.crownTicks()).toBe(10);
  });

  test("the Game length option is the time limit", async () => {
    const g = await setup(
      "half_land_half_ocean",
      { kingOfTheHill: true, maxTimerValue: 20 },
      [new PlayerInfo("a", PlayerType.Human, null, "a_id")],
    );
    expect(g.config().kingOfTheHillMinutes()).toBe(20);
  });

  test("with a time limit the last side left wins at once", () => {
    game.config().kingOfTheHillMinutes = () => 30;
    game.elapsedGameSeconds = () => 5 * 60;
    big.addCrownTicks(5000);
    let winner: unknown = undefined;
    game.setWinner = (w) => {
      winner = w;
    };
    const exec = new KingOfTheHillExecution();
    exec.init(game, 0);
    // A tribe is not a side
    const tribe = game.addPlayer(
      new PlayerInfo("tribe", PlayerType.Bot, null, "tribe_id"),
    );
    tribe.conquer(game.ref(3, 8));
    exec.tick(10);
    expect(winner).toBeUndefined();
    for (const t of [...big.tiles()]) big.relinquish(t);
    exec.tick(20);
    expect(winner).toBe(small);
    expect(exec.isActive()).toBe(false);
  });

  test("a player who is alone from the start plays on", () => {
    game.config().kingOfTheHillMinutes = () => 30;
    for (const t of [...small.tiles()]) small.relinquish(t);
    let winner: unknown = undefined;
    game.setWinner = (w) => {
      winner = w;
    };
    const exec = new KingOfTheHillExecution();
    exec.init(game, 0);
    exec.tick(10);
    expect(winner).toBeUndefined();
    expect(exec.isActive()).toBe(true);
  });

  test("team game: the last team wins at once, however many players it has", async () => {
    const g = await setup(
      "half_land_half_ocean",
      {
        kingOfTheHill: true,
        maxTimerValue: 20,
        gameMode: GameMode.Team,
        playerTeams: 2,
      },
      [
        new PlayerInfo("a", PlayerType.Human, null, "a_id", false, "AAA"),
        new PlayerInfo("b", PlayerType.Human, null, "b_id", false, "AAA"),
        new PlayerInfo("c", PlayerType.Human, null, "c_id", false, "CCC"),
      ],
    );
    const [a, b, c] = ["a_id", "b_id", "c_id"].map((id) => g.player(id));
    expect(a.team()).toBe(b.team());
    expect(a.team()).not.toBe(c.team());
    a.conquer(g.ref(0, 0));
    b.conquer(g.ref(0, 3));
    c.conquer(g.ref(0, 6));
    let winner: unknown = undefined;
    g.setWinner = (w) => {
      winner = w;
    };
    const exec = new KingOfTheHillExecution();
    exec.init(g, 0);
    exec.tick(10);
    expect(winner).toBeUndefined();
    c.relinquish(g.ref(0, 6));
    exec.tick(20);
    expect(winner).toBe(a.team());
  });
});
