import {
  rememberTspMaps,
  type TspMapInfo,
  tspMapName,
} from "@openfront/engine-api/game/TspMaps";
import {
  GameMode,
  HumansVsNations,
} from "@openfront/engine-api/game/GameTypes";
import { describe, expect, it, vi } from "vitest";
import "../../src/client/components/LobbyPlayerView";
import {
  parseBoundedIntegerFromInput,
  settleNumberInput,
} from "../../src/client/utilities/GameConfigHelpers";
import {
  clashingModes,
  modesWithoutTheirTeams,
} from "../../src/client/utilities/ModeRules";

function field(value: string): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "number";
  input.min = "1";
  input.max = "120";
  input.value = value;
  return input;
}

describe("number fields of the lobby", () => {
  it("show the biggest allowed value instead of a refused one", () => {
    const input = field("180");
    expect(parseBoundedIntegerFromInput(input, { min: 1, max: 120 })).toBe(120);
    expect(input.value).toBe("120");
  });
  it("go to the smallest value when left empty", () => {
    const input = field("");
    const onInput = vi.fn();
    input.addEventListener("input", onInput);
    settleNumberInput(input, onInput);
    expect(input.value).toBe("1");
    expect(onInput).toHaveBeenCalled();
  });
});

describe("modes that do not fit together", () => {
  it("switch each other off, both ways", () => {
    const own = [
      "bossMode",
      "strongNations",
      "improvedTeams",
      "testLimit",
    ] as const;
    for (const a of own)
      for (const b of own)
        expect(b in clashingModes(a), `${a} ${b}`).toBe(a in clashingModes(b));
    expect(clashingModes("bossMode")).toMatchObject({ improvedTeams: false });
  });
  it("go off when their teams go", () => {
    expect(
      modesWithoutTheirTeams({ gameMode: GameMode.FFA, teamCount: 2 }),
    ).toEqual({ bossMode: false, improvedTeams: false, strongNations: false });
    expect(
      modesWithoutTheirTeams({ gameMode: GameMode.Team, teamCount: 2 }),
    ).toEqual({ strongNations: false });
    expect(
      modesWithoutTheirTeams({
        gameMode: GameMode.Team,
        teamCount: HumansVsNations,
      }),
    ).toEqual({ bossMode: false, improvedTeams: false });
  });
});

describe("moving a player to another team", () => {
  it("leaves everybody else where they are", async () => {
    const view = document.createElement("lobby-player-view") as any;
    const moved = vi.fn();
    Object.assign(view, {
      gameMode: GameMode.Team,
      teamCount: 2,
      nationCount: 0,
      clients: ["a", "b", "c", "d"].map((id, i) => ({
        clientID: id,
        username: "Player" + id,
        clanTag: null,
        teamIndex: i % 2,
      })),
      onMovePlayer: moved,
    });
    document.body.append(view);
    await view.updateComplete;
    view.moveTo(view.getTeamList()[1], "a");
    const pins = moved.mock.calls[0][0];
    expect(pins[0]).toEqual({ clientID: "a", team: 1 });
    expect(pins).toHaveLength(4);
    expect(pins).toContainEqual({ clientID: "c", team: 0 });
    expect(pins).toContainEqual({ clientID: "d", team: 1 });
  });
});

describe("names of the gallery maps", () => {
  it("an older version of a map has its name too", () => {
    rememberTspMaps([{ id: "sNDU1Fq", v: 3, name: "Paris" } as TspMapInfo]);
    expect(tspMapName("tsp:sNDU1Fq:3")).toBe("Paris");
    expect(tspMapName("tsp:sNDU1Fq:1")).toBe("Paris");
    expect(tspMapName("tsp:unknown1:1")).toBe("TeamStats map");
  });
});
