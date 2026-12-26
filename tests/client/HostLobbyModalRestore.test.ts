import {
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { LobbyInfoEvent } from "@openfront/shared/WireSchemas";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rememberHostedLobby } from "../../src/client/HostedLobbySession";
import { HostLobbyModal } from "../../src/client/HostLobbyModal";

const LOBBY = "ABCD1234";

const SERVER = {
  gameMap: GameMapType.Europe,
  gameMapSize: GameMapSize.Compact,
  difficulty: Difficulty.Hard,
  bots: 17,
  nations: 5,
  gameMode: GameMode.Team,
  playerTeams: 4,
  donateGold: true,
  donateTroops: true,
  infiniteGold: true,
  infiniteTroops: false,
  instantBuild: true,
  randomSpawn: true,
  disabledUnits: [UnitType.MIRV],
  spawnImmunityDuration: 1200,
  maxTimerValue: 30,
  maxPlayers: 20,
  winThresholdTenths: 755,
  startDelay: 9,
  goldMultiplier: 2,
  startingGold: 5_000_000,
  customAllianceDuration: 7,
  overtime: { enabled: true, startMinutes: 40 },
  fogOfWar: true,
  bossMode: true,
  hostCheats: { infiniteGold: true, startingGold: 2_000_000 },
};

// A host who reloads the page gets a fresh window: it must show the lobby's
// settings, and never send its own defaults over them.
describe("HostLobbyModal on an existing lobby", () => {
  let modal: any;
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ lobbies: [] }))),
    );
    modal = new HostLobbyModal();
    modal.lobbyId = LOBBY;
    modal.restoring = "waiting";
    modal.constructUrl = vi.fn(async () => "http://localhost/");
    modal.updateLobbyHistory = vi.fn();
    modal.mapLoader = {
      getMapData: () => ({ manifest: async () => ({ nations: Array(9) }) }),
    };
  });
  const info = () =>
    new LobbyInfoEvent(
      { gameID: LOBBY, clients: [], gameConfig: SERVER } as any,
      "host",
    );

  it("sends nothing before the lobby's settings are in", async () => {
    const sent = vi.fn();
    modal.addEventListener("update-game-config", sent);
    await modal.putGameConfig();
    expect(sent).not.toHaveBeenCalled();
  });

  it("sends back exactly what the lobby had", async () => {
    rememberHostedLobby({ id: LOBBY, allowedPublicIds: "abc, def" });
    modal.handleLobbyInfo(info());
    await vi.waitFor(() => expect(modal.restoring).toBeNull());
    const { hostCheats, ...rest } = SERVER;
    expect(modal.currentConfig()).toMatchObject(rest);
    expect(modal.currentConfig().hostCheats).toMatchObject(hostCheats);
    expect(modal.currentConfig().allowedPublicIds).toEqual(["abc", "def"]);
  });
});
