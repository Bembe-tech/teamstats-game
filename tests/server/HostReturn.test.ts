import { GameMode } from "@openfront/engine-api/game/GameTypes";
import { CloseCode } from "@openfront/shared/CloseCodes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOST_RETURN_MS } from "../../src/server/GameServer";
import { cid, makeClient, makeGame, mockWsOf } from "../util/GameServerHarness";

const host = (id = "host") =>
  makeClient({ clientID: cid(id), persistentID: "host-pid" });

// TeamStats.Pro: a host who reloads the page keeps the lobby and its players.
describe("a host whose connection drops before the start", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  function lobby(config = {}) {
    const game = makeGame({ config, creatorPersistentID: "host-pid" });
    const h = host();
    game.joinClient(h);
    game.joinClient(makeClient({ clientID: cid("guest"), persistentID: "g" }));
    return { game, h };
  }

  it("keeps the lobby and makes the returning host its host again", async () => {
    const { game, h } = lobby();
    await mockWsOf(h).trigger("close", 1001);
    expect(game.hasEnded()).toBe(false);
    expect(game.isWaitingForHost()).toBe(true);

    vi.advanceTimersByTime(HOST_RETURN_MS - 1);
    game.closeIfHostGone(Date.now());
    expect(game.hasEnded()).toBe(false);

    expect(game.joinClient(host("again"))).toBe("joined");
    expect(game.gameInfo().lobbyCreatorClientID).toBe(cid("again"));
    vi.advanceTimersByTime(HOST_RETURN_MS);
    game.closeIfHostGone(Date.now());
    expect(game.hasEnded()).toBe(false);
  });

  it("closes the lobby when the host does not come back", async () => {
    const { game, h } = lobby();
    await mockWsOf(h).trigger("close", 1006);
    vi.advanceTimersByTime(HOST_RETURN_MS);
    game.closeIfHostGone(Date.now());
    expect(game.hasEnded()).toBe(true);
    expect(game.numClients()).toBe(0);
  });

  it("closes at once when the host leaves on purpose", async () => {
    const { game, h } = lobby();
    await mockWsOf(h).trigger("close", CloseCode.Normal);
    expect(game.hasEnded()).toBe(true);
  });

  it("lets the host back in when the lobby filled up meanwhile", async () => {
    const { game, h } = lobby({ maxPlayers: 2 });
    await mockWsOf(h).trigger("close", 1001);
    game.joinClient(makeClient({ clientID: cid("late"), persistentID: "l" }));
    expect(game.joinClient(host("again"))).toBe("joined");
  });
});

describe("the lobby's settings and teams", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("a player who reloads keeps the team the host gave them", () => {
    const game = makeGame({
      config: { gameMode: GameMode.Team, playerTeams: 3 },
      creatorPersistentID: "host-pid",
    });
    game.joinClient(host("pinHost"));
    const player = (id: string) =>
      makeClient({ clientID: cid(id), persistentID: "pin-pid" });
    game.joinClient(player("pinA"));
    game.updateGameConfig({ teamPins: [{ clientID: cid("pinA"), team: 2 }] });
    const team = (id: string) =>
      game.gameInfo().clients?.find((c) => c.clientID === cid(id))?.teamIndex;
    expect(team("pinA")).toBe(2);
    game.joinClient(player("pinB"));
    expect(team("pinB")).toBe(2);
  });

  it("the next lobby starts with the last one's settings, without its players", () => {
    const game = makeGame({
      config: {
        gameMode: GameMode.Team,
        playerTeams: 3,
        fogOfWar: true,
        bots: 33,
        teamPins: [{ clientID: cid("x"), team: 1 }],
      },
    });
    const next = game.settingsForNextLobby();
    expect(next).toMatchObject({ playerTeams: 3, fogOfWar: true, bots: 33 });
    expect(next.teamPins).toBeUndefined();
  });
});
