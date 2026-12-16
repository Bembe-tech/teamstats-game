import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntentSchema } from "@openfront/engine-api/Schemas";
import {
  cid,
  makeClient,
  makeGame,
  mockWsOf,
  startGame,
} from "../util/GameServerHarness";

// TeamStats.Pro "Your Profile and settings": the host changes name, tag and Skin Gallery skin
// in the lobby with a "tsp_identity" intent, and stays in the lobby.

vi.mock("../../src/server/SiteLink", async (orig) => ({
  ...(await orig<typeof import("../../src/server/SiteLink")>()),
  galleryPattern: vi.fn(async (name: string | undefined) =>
    name === "tsp_abcd"
      ? { name: "tsp_abcd", patternData: "AAAA", colorPalette: undefined }
      : null,
  ),
}));

const HOST = cid("host");
const asHost = {
  clientID: HOST,
  isLobbyCreator: true,
  isAdmin: false,
  isAdminBot: false,
};

function hostedLobby() {
  const game = makeGame({ creatorPersistentID: "host-pid" });
  const host = makeClient({
    clientID: HOST,
    persistentID: "host-pid",
    username: "OldName",
    clanTag: "OLD",
    cosmetics: {},
  });
  game.joinClient(host);
  return { game, host };
}

describe("tsp_identity intent", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("parses on the wire schema", () => {
    expect(
      IntentSchema.safeParse({
        type: "tsp_identity",
        username: "NewName",
        clanTag: "NEW",
        patternName: "tsp_abcd",
      }).success,
    ).toBe(true);
    expect(
      IntentSchema.safeParse({
        type: "tsp_identity",
        username: "NewName",
        clanTag: null,
        patternName: "not-a-gallery-skin",
      }).success,
    ).toBe(false);
  });

  it("renames the host in place: same socket, lobby stays open", () => {
    const { game, host } = hostedLobby();
    const outcome = game.handleIntent(
      {
        type: "tsp_identity",
        username: "NewName",
        clanTag: "NEW",
        patternName: null,
      },
      asHost,
    );
    expect(outcome.status).toBe(200);
    expect(mockWsOf(host).close).not.toHaveBeenCalled();
    expect(game.numClients()).toBe(1);
    const seen = game.gameInfo().clients?.find((c) => c.clientID === HOST);
    expect(seen?.username).toBe("NewName");
    expect(seen?.clanTag).toBe("NEW");
  });

  it("sets and removes a Skin Gallery skin", async () => {
    const { game, host } = hostedLobby();
    game.handleIntent(
      {
        type: "tsp_identity",
        username: "OldName",
        clanTag: null,
        patternName: "tsp_abcd",
      },
      asHost,
    );
    await vi.waitFor(() =>
      expect(host.cosmetics?.pattern?.name).toBe("tsp_abcd"),
    );
    game.handleIntent(
      {
        type: "tsp_identity",
        username: "OldName",
        clanTag: null,
        patternName: null,
      },
      asHost,
    );
    await vi.waitFor(() => expect(host.cosmetics?.pattern).toBeUndefined());
  });

  it("is refused once the game has started", () => {
    const { game } = hostedLobby();
    startGame(game);
    const outcome = game.handleIntent(
      {
        type: "tsp_identity",
        username: "NewName",
        clanTag: null,
        patternName: null,
      },
      asHost,
    );
    expect(outcome.status).toBe(409);
  });
});
