import { beforeEach, describe, expect, it, vi } from "vitest";

const names = vi.hoisted(() => ({ publishedScenarioName: vi.fn() }));
vi.mock(
  "../../../src/client/scenario/ScenarioName",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    publishedScenarioName: names.publishedScenarioName,
  }),
);

const lobby = vi.hoisted(() => ({
  loadLobbyScenario: vi.fn(),
  loadLobbyMap: vi.fn(),
}));
vi.mock(
  "../../../src/client/scenario/LobbyScenario",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    loadLobbyScenario: lobby.loadLobbyScenario,
    loadLobbyMap: lobby.loadLobbyMap,
  }),
);

// Side-effect import so the custom element registers.
import "../../../src/client/scenario/LobbyScenarioCard";
import { LobbyScenarioError } from "../../../src/client/scenario/LobbyScenario";
import type { LobbyScenarioCard } from "../../../src/client/scenario/LobbyScenarioCard";

const SCENARIO = {
  id: "abcdefghijklmnopqrstuv",
  version: 2,
  hash: "a".repeat(64),
};
const NATIONS = [
  { id: "fr", name: "France", flag: "fr", playable: true, team: null },
  { id: "es", name: "Spain", flag: null, playable: false, team: null },
  { id: "it", name: "Italy", flag: "it", playable: true, team: null },
];

const flush = () => new Promise((r) => setTimeout(r, 0));

async function card(
  onClear?: () => void,
  map = false,
): Promise<LobbyScenarioCard> {
  const el = document.createElement("lobby-scenario-card");
  el.scenario = SCENARIO;
  el.map = map;
  el.onClear = onClear;
  document.body.replaceChildren(el);
  await flush();
  await el.updateComplete;
  return el;
}

describe("<lobby-scenario-card>", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    names.publishedScenarioName.mockReturnValue("Europe 1939");
    lobby.loadLobbyScenario.mockResolvedValue({
      bundle: {
        header: { nations: NATIONS },
        files: { manifest: { map: { width: 400, height: 300 } } },
      },
    });
    lobby.loadLobbyMap.mockResolvedValue({});
  });

  it("shows the scenario's name and playable nation count", async () => {
    const el = await card();
    expect(lobby.loadLobbyScenario).toHaveBeenCalledWith(SCENARIO, false);
    expect(el.querySelector("[data-scenario-name]")?.textContent).toContain(
      "Europe 1939",
    );
    expect(el.querySelector("[data-scenario-nations]")?.textContent).toContain(
      "scenario_picker.playable_nations",
    );
    expect(el.querySelector("[data-scenario-clear]")).toBeNull();
  });

  it("shows no name it doesn't have", async () => {
    names.publishedScenarioName.mockReturnValue(undefined);
    const el = await card();
    expect(el.querySelector("[data-scenario-name]")).toBeNull();
    expect(el.querySelector("[data-scenario-nations]")).not.toBeNull();
  });

  it("says why the scenario can't be played, and retries", async () => {
    lobby.loadLobbyScenario.mockRejectedValueOnce(
      new LobbyScenarioError("hash", "mismatch"),
    );
    const el = await card();
    expect(el.querySelector("[data-scenario-error]")?.textContent).toContain(
      "scenario_picker.error.hash",
    );

    el.querySelector<HTMLElement>("[data-scenario-retry]")!.click();
    await flush();
    await el.updateComplete;
    expect(lobby.loadLobbyScenario).toHaveBeenLastCalledWith(SCENARIO, true);
    expect(el.querySelector("[data-scenario-error]")).toBeNull();
    expect(el.querySelector("[data-scenario-nations]")).not.toBeNull();
  });

  it("lets each player pick a free nation, and shows who has which", async () => {
    const asked: unknown[] = [];
    const listen = (e: Event) => asked.push((e as CustomEvent).detail);
    document.addEventListener("tsp-scenario-nation", listen);
    const el = await card();
    el.clients = [
      { clientID: "me000000", username: "Me" },
      { clientID: "other000", username: "Kosa" },
    ];
    el.myClientID = "me000000";
    el.picks = [{ clientID: "other000", nationID: "it" }];
    await el.updateComplete;
    const nation = (id: string) =>
      el.querySelector<HTMLButtonElement>(`[data-nation-id="${id}"]`);
    // Spain is the computer's
    expect(nation("es")).toBeNull();
    expect(nation("it")!.disabled).toBe(true);
    expect(nation("it")!.textContent).toContain("Kosa");

    nation("it")!.click();
    nation("fr")!.click();
    expect(asked).toEqual([{ nationID: "fr" }]);

    // Mine: pressing it again gives it back
    el.picks = [{ clientID: "me000000", nationID: "fr" }];
    await el.updateComplete;
    expect(nation("fr")!.getAttribute("aria-pressed")).toBe("true");
    nation("fr")!.click();
    el.querySelector<HTMLElement>("[data-random-nation]")!.click();
    expect(asked.slice(1)).toEqual([{ nationID: null }, { nationID: null }]);

    el.spectating = true;
    await el.updateComplete;
    expect(nation("it")!.disabled).toBe(true);
    expect(el.querySelector("[data-random-nation]")).toBeNull();
    document.removeEventListener("tsp-scenario-nation", listen);
  });

  it("lets the host change it", async () => {
    const onClear = vi.fn();
    const el = await card(onClear);
    el.querySelector<HTMLElement>("[data-scenario-clear]")!.click();
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("loads a changed scenario only once", async () => {
    const el = await card();
    el.scenario = { ...SCENARIO };
    await el.updateComplete;
    expect(lobby.loadLobbyScenario).toHaveBeenCalledTimes(1);

    el.scenario = { ...SCENARIO, version: 3 };
    await flush();
    await el.updateComplete;
    expect(lobby.loadLobbyScenario).toHaveBeenCalledTimes(2);
  });

  it("keeps a later load's result over an earlier load of the same scenario", async () => {
    let failFirst: (e: unknown) => void = () => {};
    lobby.loadLobbyScenario.mockReturnValueOnce(
      new Promise((_, reject) => (failFirst = reject)),
    );
    const el = await card();
    // Replaced, then picked again: a second load of the same scenario.
    el.scenario = { ...SCENARIO, version: 3 };
    await el.updateComplete;
    el.scenario = SCENARIO;
    await flush();
    await el.updateComplete;
    expect(el.querySelector("[data-scenario-nations]")).not.toBeNull();

    failFirst(new LobbyScenarioError("hash", "mismatch"));
    await flush();
    await el.updateComplete;
    expect(el.querySelector("[data-scenario-error]")).toBeNull();
    expect(el.querySelector("[data-scenario-nations]")).not.toBeNull();
  });

  it("shows a custom map's name, and why it can't be played", async () => {
    lobby.loadLobbyMap.mockRejectedValueOnce(
      new LobbyScenarioError("not_found", "gone"),
    );
    const el = await card(undefined, true);
    expect(lobby.loadLobbyScenario).not.toHaveBeenCalled();
    expect(lobby.loadLobbyMap).toHaveBeenCalledWith(SCENARIO, false);
    expect(el.textContent).toContain("custom_maps.lobby_label");
    expect(el.querySelector("[data-scenario-name]")?.textContent).toContain(
      "Europe 1939",
    );
    expect(el.querySelector("[data-scenario-error]")?.textContent).toContain(
      "scenario_picker.error.not_found",
    );

    el.querySelector<HTMLElement>("[data-scenario-retry]")!.click();
    await flush();
    await el.updateComplete;
    expect(lobby.loadLobbyMap).toHaveBeenLastCalledWith(SCENARIO, true);
    expect(el.querySelector("[data-scenario-error]")).toBeNull();
    expect(el.querySelector("[data-scenario-loading]")).toBeNull();
    // A map has no nations to count.
    expect(el.querySelector("[data-scenario-nations]")).toBeNull();
  });
});
