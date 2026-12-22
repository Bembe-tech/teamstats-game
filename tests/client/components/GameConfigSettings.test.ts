import {
  Difficulty,
  GameMapType,
  GameMode,
} from "@openfront/engine-api/game/GameTypes";
import "../../../src/client/components/GameConfigSettings";
import type {
  GameConfigSettings,
  GameConfigSettingsData,
} from "../../../src/client/components/GameConfigSettings";

vi.mock("../../../src/client/Utils", () => ({
  translateText: vi.fn((key: string) => key),
}));
// The map grid isn't under test and needs IntersectionObserver.
vi.mock("../../../src/client/components/map/MapPicker", () => ({}));

const settings: GameConfigSettingsData = {
  map: { selected: GameMapType.World, useRandom: false },
  difficulty: { selected: Difficulty.Medium, disabled: false },
  gameMode: { selected: GameMode.FFA },
  teamCount: { selected: 2 },
  options: {
    bots: { value: 0, labelKey: "game_settings.bots", disabledKey: "x" },
    toggles: [{ labelKey: "game_settings.instant_build", checked: false }],
    inputCards: [],
  },
  unitTypes: { titleKey: "game_settings.disable_units", disabledUnits: [] },
};

describe("Tribes and Nations note", () => {
  const text = async (testLimit: boolean, bots: number) => {
    const el = document.createElement(
      "game-config-settings",
    ) as GameConfigSettings;
    el.settings = {
      ...settings,
      testLimit,
      options: {
        ...settings.options,
        bots: { ...settings.options.bots, value: bots },
      },
    };
    document.body.appendChild(el);
    await el.updateComplete;
    const out = el.textContent ?? "";
    el.remove();
    return out;
  };

  it("warns about big counts, but Test Limit cheers them on instead", async () => {
    expect(await text(false, 1000)).toContain("bots_unstable_warning");
    expect(await text(false, 400)).not.toContain("bots_unstable_warning");
    for (const bots of [400, 1000]) {
      const t = await text(true, bots);
      expect(t).toContain("test_limit_nudge");
      expect(t).not.toContain("bots_unstable_warning");
    }
  });
});

describe("recommended difficulty (Commanders & Buffs: Hard)", () => {
  it("marks only the recommended card", async () => {
    const badges = async (recommended?: Difficulty) => {
      const el = document.createElement(
        "game-config-settings",
      ) as GameConfigSettings;
      el.settings = {
        ...settings,
        difficulty: { ...settings.difficulty, recommended },
      };
      document.body.appendChild(el);
      await el.updateComplete;
      const out = [...el.querySelectorAll("[data-recommended]")].map(
        (b) => b.closest("button")?.textContent ?? "",
      );
      el.remove();
      return out;
    };
    expect(await badges()).toEqual([]);
    const marked = await badges(Difficulty.Hard);
    expect(marked).toHaveLength(1);
    expect(marked[0]).toContain("difficulty.hard");
  });
});

// TeamStats.Pro: our settings layout has no collapsed "advanced" part.
describe.skip("GameConfigSettings advanced settings", () => {
  let el: GameConfigSettings;

  beforeEach(async () => {
    el = document.createElement("game-config-settings") as GameConfigSettings;
    el.settings = settings;
    document.body.appendChild(el);
    await el.updateComplete;
  });

  afterEach(() => el.remove());

  it("hides options and unit toggles until expanded", async () => {
    const toggle = el.querySelector<HTMLButtonElement>(
      "[data-advanced-settings-toggle]",
    )!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(el.textContent).toContain("map.map");
    expect(el.textContent).not.toContain("game_settings.instant_build");
    expect(el.textContent).not.toContain("game_settings.disable_units");

    toggle.click();
    await el.updateComplete;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(el.textContent).toContain("game_settings.instant_build");
    expect(el.textContent).toContain("game_settings.disable_units");

    toggle.click();
    await el.updateComplete;
    expect(el.textContent).not.toContain("game_settings.instant_build");
  });

  it("keeps the toggle usable while the settings are locked", async () => {
    el.locked = true;
    await el.updateComplete;
    const toggle = el.querySelector<HTMLButtonElement>(
      "[data-advanced-settings-toggle]",
    )!;
    expect(toggle.closest("[inert]")).toBeNull();

    toggle.click();
    await el.updateComplete;
    const option = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("game_settings.instant_build"),
    )!;
    expect(option.closest("[inert]")).not.toBeNull();
    expect(el.querySelector("map-picker")!.closest("[inert]")).not.toBeNull();
  });

  it("showCustomMap leaves map search for the Custom tab", async () => {
    const input = el.querySelector<HTMLInputElement>(
      'input[placeholder="map_component.search_maps"]',
    )!;
    input.value = "world";
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;
    const picker = el.querySelector("map-picker") as HTMLElement & {
      searchQuery: string;
      showCustomTab: () => void;
    };
    expect(picker.searchQuery).toBe("world");
    picker.showCustomTab = vi.fn();

    el.showCustomMap();
    await el.updateComplete;
    expect(picker.searchQuery).toBe("");
    expect(picker.showCustomTab).toHaveBeenCalled();
  });
});
