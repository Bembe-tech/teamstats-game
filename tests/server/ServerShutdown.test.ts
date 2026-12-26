import { CloseCode, CloseReason } from "@openfront/shared/CloseCodes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cid, makeClient, makeGame, mockWsOf } from "../util/GameServerHarness";

// TeamStats.Pro: an update of the game stops the server under running matches.
describe("a server that stops for an update", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("tells the players why, and saves the running match once", () => {
    const archive = vi.fn(async () => {});
    const game = makeGame({ config: {}, deps: { archive } } as never);
    const a = makeClient({ clientID: cid("a"), persistentID: "a" });
    game.joinClient(a);
    game.start();
    game.shutDown();
    game.shutDown();
    expect(mockWsOf(a).close).toHaveBeenCalledWith(
      CloseCode.ServerUpdated,
      CloseReason.ServerUpdated,
    );
    expect(archive).toHaveBeenCalledTimes(1);
  });

  it("saves nothing of a lobby", () => {
    const archive = vi.fn(async () => {});
    const game = makeGame({ config: {}, deps: { archive } } as never);
    game.joinClient(makeClient({ clientID: cid("a"), persistentID: "a" }));
    game.shutDown();
    expect(archive).not.toHaveBeenCalled();
    expect(game.hasEnded()).toBe(true);
  });
});
