// The room of a 2v2 against our bots starts once both players pressed "Ready" (Bembe 2027-01-01).
import { GameMode, GameType } from "@openfront/engine-api/game/GameTypes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "../../src/server/Client";
import { GamePhase, GameServer } from "../../src/server/GameServer";
import { cid, makeClient, makeGame, mockWsOf } from "../util/GameServerHarness";

const player = (id: string, spectator = false) =>
  makeClient({ clientID: cid(id), persistentID: `${id}-pid`, spectator });
const room = (trainerBotName: string | undefined = "Gucio", maxPlayers = 2) =>
  makeGame({
    config: {
      gameType: GameType.Private,
      gameMode: GameMode.Team,
      maxPlayers,
      trainerBotName,
    },
  });
const press = (c: Client, ready = true) =>
  mockWsOf(c).emit({ type: "ready", ready });
const ready = (g: GameServer) =>
  g.gameInfo().clients!.map((c) => c.ready === true);

describe("the room of a 2v2 against our bots", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("starts only once both players are ready", async () => {
    const g = room();
    const [a, b] = [player("a"), player("b")];
    g.joinClient(a);
    await press(a); // alone: there is nobody to be ready with
    g.joinClient(b);
    expect(ready(g)).toEqual([false, false]);
    expect(g.phase()).toBe(GamePhase.Lobby);
    await press(a);
    expect(ready(g)).toEqual([true, false]);
    expect(g.phase()).toBe(GamePhase.Lobby);
    await press(a, false);
    await press(b);
    expect(g.phase()).toBe(GamePhase.Lobby);
    await press(a);
    expect(g.phase()).toBe(GamePhase.Active);
  });

  it("asks again when another player takes the seat", async () => {
    const g = room();
    const [a, b, c] = [player("a"), player("b"), player("c")];
    g.joinClient(a);
    g.joinClient(b);
    await press(a);
    await mockWsOf(b).trigger("close");
    g.joinClient(c);
    expect(ready(g)).toEqual([false, false]);
    await press(c);
    expect(g.phase()).toBe(GamePhase.Lobby);
    await press(a);
    expect(g.phase()).toBe(GamePhase.Active);
  });

  it("does not wait for somebody who only watches", async () => {
    const g = room();
    const [a, b, w] = [player("a"), player("b"), player("w", true)];
    for (const x of [w, a, b]) g.joinClient(x);
    await press(w);
    await press(a);
    expect(g.phase()).toBe(GamePhase.Lobby);
    await press(b);
    expect(g.phase()).toBe(GamePhase.Active);
  });

  it("changes nothing in a 1v1 and in other full lobbies", async () => {
    const one = room("Teamstats.PRO", 1);
    one.joinClient(player("a"));
    expect(one.phase()).toBe(GamePhase.Active);
    const other = makeGame({
      config: { gameType: GameType.Private, maxPlayers: 2 },
    });
    other.joinClient(player("a"));
    other.joinClient(player("b"));
    expect(other.phase()).toBe(GamePhase.Active);
  });
});
