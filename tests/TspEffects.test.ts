// TeamStats.Pro own cosmetic effects (src/core/TspEffects.ts): the catalog parses, every
// effect is offered in its slot, and the server keeps only effects from our catalog.
import { describe, expect, it } from "vitest";
import { EFFECT_TYPES, findEffectForSlot } from "../src/core/CosmeticSchemas";
import { PlayerCosmetics, TspIdentityIntentSchema } from "../src/core/Schemas";
import {
  resolveTspEffects,
  setTspEffects,
  TSP_COSMETICS,
  TSP_EFFECT_LABELS,
  TSP_EFFECT_SLOTS,
  TSP_EFFECTS,
  tspEffectsForSlot,
} from "../src/core/TspEffects";

const allEffects = Object.values(TSP_EFFECTS).flatMap((byName) =>
  Object.values(byName ?? {}),
);

describe("TeamStats effects catalog", () => {
  it("has all 12 effects after schema parsing (none dropped)", () => {
    expect(allEffects).toHaveLength(12);
    for (const e of allEffects) expect(e.name.startsWith("tsp_")).toBe(true);
  });

  it("covers every effect type and labels every effect", () => {
    for (const t of EFFECT_TYPES)
      expect(Object.keys(TSP_EFFECTS[t] ?? {}).length).toBeGreaterThan(0);
    for (const e of allEffects) expect(TSP_EFFECT_LABELS[e.name]).toBeDefined();
  });

  it("offers each effect in exactly one picker slot", () => {
    const offered = TSP_EFFECT_SLOTS.flatMap(({ slot }) =>
      tspEffectsForSlot(slot).map((e) => e.name),
    );
    expect(offered.sort()).toEqual(allEffects.map((e) => e.name).sort());
  });

  it("puts explosions only in their bomb's slot", () => {
    expect(
      findEffectForSlot(TSP_COSMETICS, "atom", "tsp_zlota_korona"),
    ).toBeDefined();
    expect(
      findEffectForSlot(TSP_COSMETICS, "hydro", "tsp_zlota_korona"),
    ).toBeUndefined();
    expect(tspEffectsForSlot("mirvWarhead").map((e) => e.name)).toEqual([
      "tsp_roj_szerszeni",
    ]);
  });
});

describe("resolveTspEffects (server)", () => {
  it("keeps our effects and drops unknown or mismatched ones", () => {
    expect(
      resolveTspEffects({
        atom: "tsp_zlota_korona",
        hydro: "tsp_zlota_korona", // atom effect in the hydro slot
        warship: "some_openfront_store_effect",
        nukeExplosion: "tsp_granatowa_fala", // stale slot name
        train: "tsp_ekspres_ts",
      }),
    ).toEqual({
      atom: { name: "tsp_zlota_korona", effectType: "nukeExplosion" },
      train: { name: "tsp_ekspres_ts", effectType: "train" },
    });
  });

  it("returns {} for nothing", () => {
    expect(resolveTspEffects(undefined)).toEqual({});
    expect(resolveTspEffects({})).toEqual({});
  });

  it("setTspEffects sets and clears", () => {
    const c: PlayerCosmetics = {};
    setTspEffects(c, resolveTspEffects({ railroad: "tsp_zlote_szyny" }));
    expect(c.effects?.railroad?.name).toBe("tsp_zlote_szyny");
    setTspEffects(c, {});
    expect(c.effects).toBeUndefined();
  });
});

describe("tsp_identity intent", () => {
  const base = {
    type: "tsp_identity",
    username: "Bembe",
    clanTag: "JR",
    patternName: null,
  };
  it("accepts effects and stays valid without them (older clients)", () => {
    expect(TspIdentityIntentSchema.safeParse(base).success).toBe(true);
    expect(
      TspIdentityIntentSchema.safeParse({
        ...base,
        effects: { atom: "tsp_zlota_korona" },
      }).success,
    ).toBe(true);
  });
  it("refuses malformed effect names", () => {
    expect(
      TspIdentityIntentSchema.safeParse({
        ...base,
        effects: { atom: "Bad Name!" },
      }).success,
    ).toBe(false);
  });
});
