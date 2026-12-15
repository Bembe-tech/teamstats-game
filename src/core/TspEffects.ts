// TeamStats.Pro: our own cosmetic effects (nuke explosions, trails, warships, structures,
// trains, rails). Designed from scratch for TeamStats; nothing here comes from the OpenFront
// store (its cosmetics are All Rights Reserved). The game has no OpenFront API, so this file is
// the whole effects catalog: the client renders from it (Cosmetics.getCachedCosmetics) and the
// server accepts a selection only if it names an effect listed here (resolveTspEffects).
// Free for everyone, guests too. Cosmetic only: no effect changes range, damage or visibility.
// Attribute meanings: see the schemas in CosmeticSchemas.ts.
import {
  Cosmetics,
  CosmeticsSchema,
  Effect,
  EffectType,
  findEffectForSlot,
} from "./CosmeticSchemas";
import { PlayerCosmetics, PlayerEffect } from "./Schemas";

type EffectsCatalog = NonNullable<Cosmetics["effects"]>;

const base = { product: null, rarity: "common", artist: "TeamStats" } as const;

const TSP_EFFECTS_RAW = {
  nukeExplosion: {
    tsp_zlota_korona: {
      ...base,
      name: "tsp_zlota_korona",
      effectType: "nukeExplosion",
      attributes: {
        type: "sparkles",
        nukeType: "atom",
        colors: ["#f5c542", "#fff4d6", "#ffd97a", "#1d2b4f"],
        size: 200,
        speed: 130,
        thickness: 4,
        transitionSpeed: 1.5,
        density: 380,
      },
    },
    tsp_bialo_czerwona: {
      ...base,
      name: "tsp_bialo_czerwona",
      effectType: "nukeExplosion",
      attributes: {
        type: "embers",
        nukeType: "atom",
        colors: ["#ffffff", "#dc143c", "#ff5a6e"],
        size: 190,
        speed: 170,
        thickness: 4,
        transitionSpeed: 2,
        density: 320,
      },
    },
    tsp_granatowa_fala: {
      ...base,
      name: "tsp_granatowa_fala",
      effectType: "nukeExplosion",
      attributes: {
        type: "shockwave",
        nukeType: "hydro",
        colors: ["#13224a", "#2f6fd6", "#7fd3ff", "#ffffff"],
        size: 320,
        speed: 160,
        thickness: 9,
        transitionSpeed: 1,
      },
    },
    tsp_roj_szerszeni: {
      ...base,
      name: "tsp_roj_szerszeni",
      effectType: "nukeExplosion",
      attributes: {
        type: "sparkles",
        nukeType: "mirvWarhead",
        colors: ["#ffd21f", "#1a1a1a", "#ffe98a"],
        size: 70,
        speed: 120,
        thickness: 2,
        transitionSpeed: 4,
        density: 120,
      },
    },
  },
  nukeTrail: {
    tsp_kometa: {
      ...base,
      name: "tsp_kometa",
      effectType: "nukeTrail",
      attributes: {
        type: "gradient",
        colors: ["#ffffff", "#9fe3ff", "#2f6fd6", "#13224a"],
        colorSize: 3,
        movementSpeed: 14,
      },
    },
    tsp_spirala_goat: {
      ...base,
      name: "tsp_spirala_goat",
      effectType: "nukeTrail",
      attributes: {
        type: "spiral",
        colors: ["#f5c542", "#151515", "#ffe08a"],
        radius: 5,
        strands: 3,
        rotationSpeed: 6,
      },
    },
  },
  transportShipTrail: {
    tsp_piracka_piana: {
      ...base,
      name: "tsp_piracka_piana",
      effectType: "transportShipTrail",
      attributes: {
        type: "gradient",
        colors: ["#ffffff", "#7fe0c8", "#1f8a7a"],
        colorSize: 3,
        movementSpeed: 6,
      },
    },
    tsp_teczowy_rejs: {
      ...base,
      name: "tsp_teczowy_rejs",
      effectType: "transportShipTrail",
      attributes: {
        type: "transition",
        colors: [
          "#ff4d4d",
          "#ffa64d",
          "#ffee4d",
          "#4dff88",
          "#4dc3ff",
          "#7a5cff",
        ],
        frequency: 2,
      },
    },
  },
  warship: {
    tsp_stal_i_zloto: {
      ...base,
      name: "tsp_stal_i_zloto",
      effectType: "warship",
      attributes: {
        type: "gradient",
        colors: ["#8a96a8", "#d9dee6", "#f5c542"],
        colorSize: 4,
        movementSpeed: 3,
      },
    },
  },
  structures: {
    tsp_neon: {
      ...base,
      name: "tsp_neon",
      effectType: "structures",
      attributes: {
        type: "transition",
        colors: ["#22e6ff", "#ff3fd8"],
        frequency: 0.6,
      },
    },
  },
  train: {
    tsp_ekspres_ts: {
      ...base,
      name: "tsp_ekspres_ts",
      effectType: "train",
      attributes: {
        type: "gradient",
        colors: ["#1d2b4f", "#f5c542"],
        colorSize: 2,
        movementSpeed: 8,
      },
    },
  },
  railroad: {
    tsp_zlote_szyny: {
      ...base,
      name: "tsp_zlote_szyny",
      effectType: "railroad",
      attributes: {
        type: "gradient",
        colors: ["#b8860b", "#7a4e1d", "#e0b040"],
        colorSize: 6,
        movementSpeed: 0.5,
      },
    },
  },
};

// Parsed once through the real schema, so a typo here fails at startup (and in tests)
// instead of silently dropping the effect.
export const TSP_COSMETICS: Cosmetics = CosmeticsSchema.parse({
  patterns: {},
  flags: {},
  effects: TSP_EFFECTS_RAW,
});

export const TSP_EFFECTS: EffectsCatalog = TSP_COSMETICS.effects ?? {};

/** Display names (Polish, as Bembe named them) and a one-line description for the picker. */
export const TSP_EFFECT_LABELS: Record<string, { name: string; desc: string }> =
  {
    tsp_zlota_korona: { name: "Złota Korona", desc: "Gold sparkles" },
    tsp_bialo_czerwona: { name: "Biało-Czerwona", desc: "White-red embers" },
    tsp_granatowa_fala: { name: "Granatowa Fala", desc: "Navy shockwave" },
    tsp_roj_szerszeni: { name: "Rój Szerszeni", desc: "Hornet sparkles" },
    tsp_kometa: { name: "Kometa", desc: "Comet trail" },
    tsp_spirala_goat: { name: "Spirala GOAT", desc: "Gold-black vortex" },
    tsp_piracka_piana: { name: "Piracka Piana", desc: "Sea foam wake" },
    tsp_teczowy_rejs: { name: "Tęczowy Rejs", desc: "Rainbow wake" },
    tsp_stal_i_zloto: { name: "Stal i Złoto", desc: "Steel and gold" },
    tsp_neon: { name: "Neon", desc: "Cyan-pink glow (on hover)" },
    tsp_ekspres_ts: { name: "Ekspres TS", desc: "Navy and gold train" },
    tsp_zlote_szyny: { name: "Złote Szyny", desc: "Golden rails" },
  };

/**
 * The picker's slots in display order: slot key (what UserSettings and the join message use;
 * the nukeType for explosions, the effectType otherwise), its label, and the effectType.
 */
export const TSP_EFFECT_SLOTS: {
  slot: string;
  label: string;
  effectType: EffectType;
}[] = [
  { slot: "atom", label: "Atom bomb explosion", effectType: "nukeExplosion" },
  {
    slot: "hydro",
    label: "Hydrogen bomb explosion",
    effectType: "nukeExplosion",
  },
  { slot: "mirvWarhead", label: "MIRV warheads", effectType: "nukeExplosion" },
  { slot: "nukeTrail", label: "Bomb trail", effectType: "nukeTrail" },
  {
    slot: "transportShipTrail",
    label: "Transport ship trail",
    effectType: "transportShipTrail",
  },
  { slot: "warship", label: "Warships", effectType: "warship" },
  { slot: "structures", label: "Buildings", effectType: "structures" },
  { slot: "train", label: "Trains", effectType: "train" },
  { slot: "railroad", label: "Railroads", effectType: "railroad" },
];

/** The effects that fit a slot (an explosion slot lists only that bomb's explosions). */
export function tspEffectsForSlot(slot: string): Effect[] {
  const info = TSP_EFFECT_SLOTS.find((s) => s.slot === slot);
  if (!info) return [];
  const byName = (TSP_EFFECTS as Record<string, Record<string, Effect>>)[
    info.effectType
  ];
  return Object.values(byName ?? {}).filter(
    (e) => findEffectForSlot(TSP_COSMETICS, slot, e.name) !== undefined,
  );
}

/**
 * Server side: a player's selection (slot -> effect name) resolved against our catalog.
 * Unknown slots/names are dropped, never refused (an old client or a removed effect must not
 * stop anyone from joining). Returns {} for no effects.
 */
export function resolveTspEffects(
  refs: Record<string, string> | undefined | null,
): Record<string, PlayerEffect> {
  const out: Record<string, PlayerEffect> = {};
  if (!refs || typeof refs !== "object") return out;
  for (const [slot, name] of Object.entries(refs)) {
    if (typeof name !== "string") continue;
    const effect = findEffectForSlot(TSP_COSMETICS, slot, name);
    if (effect)
      out[slot] = { name: effect.name, effectType: effect.effectType };
  }
  return out;
}

/** Server side: put resolved effects on a player's cosmetics ({} removes them). */
export function setTspEffects(
  cosmetics: PlayerCosmetics,
  effects: Record<string, PlayerEffect>,
): void {
  if (Object.keys(effects).length > 0) cosmetics.effects = effects;
  else delete cosmetics.effects;
}
