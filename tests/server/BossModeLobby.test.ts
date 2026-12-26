import { GameMode } from "@openfront/engine-api/game/GameTypes";
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import type { GameConfig } from "@openfront/engine-api/Schemas";
import { describe, expect, it } from "vitest";
import { clanOverflowApplies } from "../../src/server/ClanOverflow";
import {
  nationCountForConfig,
  resolveTeamIndices,
} from "../../src/server/LobbyTeams";

const config = (more: Partial<GameConfig>) =>
  ({
    gameMode: GameMode.Team,
    gameMap: GameMapType.PirateSeas,
    playerTeams: 2,
    nations: "default",
    ...more,
  }) as GameConfig;

describe("teams in the lobby of our own modes", () => {
  it("Boss Mode: the host alone, a whole clan against them", () => {
    const boss = config({ bossMode: true });
    expect(clanOverflowApplies(boss)).toBe(false);
    const clients = ["a", "b", "host", "c"].map((id) => ({
      clientID: id,
      username: id,
      clanTag: "JR",
    }));
    const teams = resolveTeamIndices(clients, boss, () => undefined, {
      hostID: "host",
    });
    expect([...teams!]).toEqual([
      ["a", 1],
      ["b", 1],
      ["host", 0],
      ["c", 1],
    ]);
  });

  it("Improved Teams: pirates take no seats, team bots do", () => {
    const c = config({ improvedTeams: true, improvedTeamsBotsPerTeam: 3 });
    expect(nationCountForConfig(c, 8)).toBe(6);
  });
});
