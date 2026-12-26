import { GameMode } from "@openfront/engine-api/game/GameTypes";
import type { GameConfig } from "@openfront/engine-api/Schemas";
import { seatNationCount } from "@openfront/engine-lib/game/NationCount";
import { describe, expect, it } from "vitest";

const config = (more: Partial<GameConfig>) =>
  ({
    gameMode: GameMode.Team,
    playerTeams: 2,
    nations: "default",
    ...more,
  }) as GameConfig;

describe("seatNationCount", () => {
  it("counts the map's nations in a normal team game", () => {
    expect(seatNationCount(config({}), 70, 4)).toBe(70);
    expect(seatNationCount(config({ nations: 5 }), 70, 4)).toBe(5);
  });
  it("Boss Mode has no nations once somebody plays the boss", () => {
    expect(seatNationCount(config({ bossMode: true }), 70, 4)).toBe(0);
  });
  it("Improved Teams seats only the team bots, at most the limit", () => {
    const c = (improvedTeamsBotsPerTeam: number) =>
      config({ improvedTeams: true, improvedTeamsBotsPerTeam });
    expect(seatNationCount(c(3), 70, 4)).toBe(6);
    expect(seatNationCount(c(0), 70, 4)).toBe(0);
    expect(seatNationCount(c(999), 70, 4)).toBeLessThan(999);
  });
});
