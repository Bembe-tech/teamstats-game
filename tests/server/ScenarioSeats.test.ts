import type { LobbyScenario } from "@openfront/engine-api/Schemas";
import { describe, expect, it } from "vitest";
import { dealScenarioNations } from "../../src/server/ScenarioSeats";

const FFA: LobbyScenario = {
  id: "SCEN0001",
  version: 1,
  hash: "ab".repeat(32),
  nations: ["NATION01", "NATION02", "NATION03", "NATION04"],
};
const TEAMS: LobbyScenario = {
  ...FFA,
  playerTeams: 2,
  teams: ["Red", "Red", "Red", "Blue"],
};

describe("dealScenarioNations with picks", () => {
  it("gives a pick to its player and a random free nation to the rest", () => {
    for (let run = 0; run < 20; run++) {
      const dealt = dealScenarioNations(FFA, 4, [
        undefined,
        "NATION03",
        undefined,
        "NATION01",
      ]);
      expect(dealt[1]).toBe("NATION03");
      expect(dealt[3]).toBe("NATION01");
      expect([...dealt].sort()).toEqual(FFA.nations);
    }
  });

  it("counts the picks when it evens out the teams", () => {
    for (let run = 0; run < 20; run++) {
      expect(dealScenarioNations(TEAMS, 2, ["NATION02"])).toEqual([
        "NATION02",
        "NATION04",
      ]);
    }
  });

  it("deals a random nation for a pick that isn't in the scenario or is taken", () => {
    const dealt = dealScenarioNations(FFA, 3, [
      "GONE0001",
      "NATION02",
      "NATION02",
    ]);
    expect(dealt[1]).toBe("NATION02");
    expect(new Set(dealt).size).toBe(3);
    for (const n of dealt) expect(FFA.nations).toContain(n);
  });
});
