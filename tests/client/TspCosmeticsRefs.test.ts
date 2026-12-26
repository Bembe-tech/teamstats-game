import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SKIN = {
  id: "1",
  pattern: "tsp_abcd12",
  name: "Test",
  code: "AAAA",
  primary: "#112233",
  secondary: "#445566",
  owner: "",
  rating: 0,
};

import { TSP_COSMETICS } from "@openfront/shared/TspEffects";
import {
  getPlayerCosmetics,
  getPlayerCosmeticsRefs,
} from "../../src/client/Cosmetics";
import { TSP_PATTERN_KEY } from "../../src/client/TspPattern";
import { UserSettings } from "../../src/client/UserSettings";

// TeamStats.Pro has no OpenFront account: the look must not depend on one.
describe("our own effects and gallery skins", () => {
  const [type, byName] = Object.entries(TSP_COSMETICS.effects!)[0];
  const name = Object.keys(byName)[0];

  beforeEach(() => {
    localStorage.clear();
    (
      UserSettings as unknown as { cache: Map<string, string | null> }
    ).cache.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("/api/tsp/skins")
          ? new Response(JSON.stringify({ items: [SKIN] }))
          : new Response("{}", { status: 404 }),
      ),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends a picked effect without an account", async () => {
    new UserSettings().setSelectedEffects({ [type]: name });
    expect((await getPlayerCosmeticsRefs()).effects).toEqual({ [type]: name });
  });

  it("resolves a gallery skin for single player", async () => {
    localStorage.setItem(TSP_PATTERN_KEY, SKIN.pattern);
    expect((await getPlayerCosmetics()).pattern).toMatchObject({
      name: SKIN.pattern,
      patternData: SKIN.code,
      colorPalette: { primaryColor: "#112233", secondaryColor: "#445566" },
    });
  });
});
