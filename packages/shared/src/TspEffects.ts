// TeamStats.Pro: our own cosmetic effects (nuke explosions, trails, warships, structures,
// trains, rails). Designed from scratch for TeamStats; nothing here comes from the OpenFront
// store (its cosmetics are All Rights Reserved). The game has no OpenFront API, so this file is
// the whole effects catalog: the client renders from it (Cosmetics.getCachedCosmetics) and the
// server accepts a selection only if it names an effect listed here (resolveTspEffects).
// Free for everyone, guests too. Cosmetic only: no effect changes range, damage or visibility.
//
// Effects come in COLOUR SETS (themes): each set has one effect for every slot, so a player can
// wear a whole set ("Equip set") or mix slots from different sets. The first 12 effects (12-15)
// keep their old names (tsp_zlota_korona, ...) so saved choices stay valid; they are now part of
// a set. Attribute meanings: see the schemas in CosmeticSchemas.ts.
import {
  Cosmetics,
  CosmeticsSchema,
  Effect,
  EffectType,
  findEffectForSlot,
} from "./CosmeticSchemas";
import { PlayerCosmetics, PlayerEffect } from "./WireSchemas";

type EffectsCatalog = NonNullable<Cosmetics["effects"]>;

/**
 * The picker's slots in display order: slot key (what UserSettings and the join message use;
 * the nukeType for explosions, the effectType otherwise), its label, and the effectType.
 */
export const TSP_EFFECT_SLOTS: {
  slot: string;
  label: string;
  short: string;
  effectType: EffectType;
}[] = [
  {
    slot: "atom",
    label: "Atom bomb explosion",
    short: "Atom bomb",
    effectType: "nukeExplosion",
  },
  {
    slot: "hydro",
    label: "Hydrogen bomb explosion",
    short: "Hydrogen bomb",
    effectType: "nukeExplosion",
  },
  {
    slot: "mirvWarhead",
    label: "MIRV warheads",
    short: "MIRV",
    effectType: "nukeExplosion",
  },
  {
    slot: "nukeTrail",
    label: "Bomb trail",
    short: "Bomb trail",
    effectType: "nukeTrail",
  },
  {
    slot: "transportShipTrail",
    label: "Transport ship trail",
    short: "Ship trail",
    effectType: "transportShipTrail",
  },
  {
    slot: "warship",
    label: "Warships",
    short: "Warships",
    effectType: "warship",
  },
  {
    slot: "submarine",
    label: "Submarines (Improved Teams)",
    short: "Submarines",
    effectType: "submarine",
  },
  {
    slot: "structures",
    label: "Buildings (on hover)",
    short: "Buildings",
    effectType: "structures",
  },
  { slot: "train", label: "Trains", short: "Trains", effectType: "train" },
  {
    slot: "railroad",
    label: "Railroads",
    short: "Railroads",
    effectType: "railroad",
  },
];

type Blast = "sparkles" | "embers" | "shockwave";
type Trail = "gradient" | "transition" | "spiral";
type Flat = "gradient" | "transition";

interface ThemeSpec {
  id: string; // a-z, used in effect names: tsp_<id>_<slot>
  name: string;
  desc: string;
  colors: string[]; // 3-6 colours, first = main
  atom: Blast;
  hydro: Blast;
  mirv: Blast;
  trail: Trail;
  ship: Flat;
  unit: Flat; // warships, buildings, trains, rails
  // Slots served by one of the first 12 effects (kept under their old names).
  legacy?: Partial<Record<string, string>>;
}

const THEMES: ThemeSpec[] = [
  {
    id: "gold",
    name: "Golden Crown",
    desc: "Gold, cream and a touch of navy. The GOAT look.",
    colors: ["#f5c542", "#fff4d6", "#ffd97a", "#1d2b4f"],
    atom: "sparkles",
    hydro: "shockwave",
    mirv: "sparkles",
    trail: "spiral",
    ship: "gradient",
    unit: "gradient",
    legacy: {
      atom: "tsp_zlota_korona",
      nukeTrail: "tsp_spirala_goat",
      warship: "tsp_stal_i_zloto",
      railroad: "tsp_zlote_szyny",
    },
  },
  {
    id: "redwhite",
    name: "Red & White",
    desc: "White and crimson, like a flag in the wind.",
    colors: ["#ffffff", "#dc143c", "#ff5a6e", "#8b0a1f"],
    atom: "embers",
    hydro: "shockwave",
    mirv: "embers",
    trail: "gradient",
    ship: "transition",
    unit: "gradient",
    legacy: { atom: "tsp_bialo_czerwona" },
  },
  {
    id: "navy",
    name: "TeamStats Navy",
    desc: "Navy, blue and ice white. The TeamStats colours.",
    colors: ["#13224a", "#2f6fd6", "#7fd3ff", "#ffffff"],
    atom: "shockwave",
    hydro: "shockwave",
    mirv: "sparkles",
    trail: "gradient",
    ship: "gradient",
    unit: "gradient",
    legacy: {
      hydro: "tsp_granatowa_fala",
      nukeTrail: "tsp_kometa",
      train: "tsp_ekspres_ts",
    },
  },
  {
    id: "hornet",
    name: "Hornet",
    desc: "Yellow and black stripes. Loud and fast.",
    colors: ["#ffd21f", "#1a1a1a", "#ffe98a"],
    atom: "embers",
    hydro: "shockwave",
    mirv: "sparkles",
    trail: "transition",
    ship: "gradient",
    unit: "gradient",
    legacy: { mirvWarhead: "tsp_roj_szerszeni" },
  },
  {
    id: "pirate",
    name: "Pirate Seas",
    desc: "Sea foam, teal and deep water.",
    colors: ["#ffffff", "#7fe0c8", "#1f8a7a", "#0b3d3a"],
    atom: "embers",
    hydro: "shockwave",
    mirv: "sparkles",
    trail: "gradient",
    ship: "gradient",
    unit: "gradient",
    legacy: { transportShipTrail: "tsp_piracka_piana" },
  },
  {
    id: "rainbow",
    name: "Rainbow",
    desc: "Every colour at once.",
    colors: ["#ff4d4d", "#ffa64d", "#ffee4d", "#4dff88", "#4dc3ff", "#7a5cff"],
    atom: "sparkles",
    hydro: "shockwave",
    mirv: "sparkles",
    trail: "spiral",
    ship: "transition",
    unit: "transition",
    legacy: { transportShipTrail: "tsp_teczowy_rejs" },
  },
  {
    id: "neon",
    name: "Neon",
    desc: "Cyan, pink and lime glow.",
    colors: ["#22e6ff", "#ff3fd8", "#a8ff3e", "#ffffff"],
    atom: "shockwave",
    hydro: "shockwave",
    mirv: "sparkles",
    trail: "spiral",
    ship: "transition",
    unit: "transition",
    legacy: { structures: "tsp_neon" },
  },
  {
    id: "inferno",
    name: "Inferno",
    desc: "Fire from white-hot to dark red.",
    colors: ["#fff1a8", "#ffb000", "#ff5a00", "#c1121f", "#3a0a0a"],
    atom: "embers",
    hydro: "shockwave",
    mirv: "embers",
    trail: "gradient",
    ship: "gradient",
    unit: "gradient",
  },
  {
    id: "frost",
    name: "Frost",
    desc: "Snow white, ice blue and a cold lilac.",
    colors: ["#ffffff", "#bfe9ff", "#7fb8ff", "#c9b8ff"],
    atom: "sparkles",
    hydro: "shockwave",
    mirv: "sparkles",
    trail: "gradient",
    ship: "gradient",
    unit: "transition",
  },
  {
    id: "toxic",
    name: "Toxic",
    desc: "Acid lime and swamp green.",
    colors: ["#d9ff3f", "#4dff6a", "#0f7a2a", "#101a0c"],
    atom: "embers",
    hydro: "shockwave",
    mirv: "embers",
    trail: "spiral",
    ship: "gradient",
    unit: "gradient",
  },
  {
    id: "royal",
    name: "Royal Purple",
    desc: "Purple velvet with gold trim.",
    colors: ["#6a2c91", "#b07cff", "#f5c542", "#fff4d6"],
    atom: "sparkles",
    hydro: "shockwave",
    mirv: "sparkles",
    trail: "spiral",
    ship: "gradient",
    unit: "gradient",
  },
  {
    id: "midnight",
    name: "Midnight",
    desc: "Night sky: deep indigo and starlight.",
    colors: ["#0b0b2b", "#3b2a8f", "#8fa3ff", "#e6e9ff"],
    atom: "shockwave",
    hydro: "sparkles",
    mirv: "sparkles",
    trail: "gradient",
    ship: "gradient",
    unit: "gradient",
  },
];

// The first 12 effects (12-15), exact attributes kept.
const LEGACY: Record<string, Record<string, unknown>> = {
  tsp_zlota_korona: {
    type: "sparkles",
    nukeType: "atom",
    colors: ["#f5c542", "#fff4d6", "#ffd97a", "#1d2b4f"],
    size: 200,
    speed: 130,
    thickness: 4,
    transitionSpeed: 1.5,
    density: 380,
  },
  tsp_bialo_czerwona: {
    type: "embers",
    nukeType: "atom",
    colors: ["#ffffff", "#dc143c", "#ff5a6e"],
    size: 190,
    speed: 170,
    thickness: 4,
    transitionSpeed: 2,
    density: 320,
  },
  tsp_granatowa_fala: {
    type: "shockwave",
    nukeType: "hydro",
    colors: ["#13224a", "#2f6fd6", "#7fd3ff", "#ffffff"],
    size: 320,
    speed: 160,
    thickness: 9,
    transitionSpeed: 1,
  },
  tsp_roj_szerszeni: {
    type: "sparkles",
    nukeType: "mirvWarhead",
    colors: ["#ffd21f", "#1a1a1a", "#ffe98a"],
    size: 70,
    speed: 120,
    thickness: 2,
    transitionSpeed: 4,
    density: 120,
  },
  tsp_kometa: {
    type: "gradient",
    colors: ["#ffffff", "#9fe3ff", "#2f6fd6", "#13224a"],
    colorSize: 3,
    movementSpeed: 14,
  },
  tsp_spirala_goat: {
    type: "spiral",
    colors: ["#f5c542", "#151515", "#ffe08a"],
    radius: 5,
    strands: 3,
    rotationSpeed: 6,
  },
  tsp_piracka_piana: {
    type: "gradient",
    colors: ["#ffffff", "#7fe0c8", "#1f8a7a"],
    colorSize: 3,
    movementSpeed: 6,
  },
  tsp_teczowy_rejs: {
    type: "transition",
    colors: ["#ff4d4d", "#ffa64d", "#ffee4d", "#4dff88", "#4dc3ff", "#7a5cff"],
    frequency: 2,
  },
  tsp_stal_i_zloto: {
    type: "gradient",
    colors: ["#8a96a8", "#d9dee6", "#f5c542"],
    colorSize: 4,
    movementSpeed: 3,
  },
  tsp_neon: {
    type: "transition",
    colors: ["#22e6ff", "#ff3fd8"],
    frequency: 0.6,
  },
  tsp_ekspres_ts: {
    type: "gradient",
    colors: ["#1d2b4f", "#f5c542"],
    colorSize: 2,
    movementSpeed: 8,
  },
  tsp_zlote_szyny: {
    type: "gradient",
    colors: ["#b8860b", "#7a4e1d", "#e0b040"],
    colorSize: 6,
    movementSpeed: 0.5,
  },
};

const BLAST_SIZE: Record<string, { size: number; speed: number; th: number }> =
  {
    atom: { size: 200, speed: 140, th: 5 },
    hydro: { size: 320, speed: 160, th: 8 },
    mirvWarhead: { size: 70, speed: 120, th: 2 },
  };
const BLAST_DENSITY: Record<string, number> = {
  atom: 360,
  hydro: 560,
  mirvWarhead: 120,
};

function blastAttrs(t: ThemeSpec, slot: string, kind: Blast) {
  const s = BLAST_SIZE[slot];
  const colors = t.colors.slice(0, 4);
  const common = {
    nukeType: slot,
    colors,
    size: s.size,
    speed: s.speed,
    transitionSpeed: 1.5,
  };
  if (kind === "shockwave") return { type: kind, ...common, thickness: s.th };
  return {
    type: kind,
    ...common,
    thickness: Math.max(2, Math.round(s.th * 0.7)),
    density: BLAST_DENSITY[slot],
  };
}

function flatAttrs(t: ThemeSpec, kind: Trail, slot: string) {
  const colors = t.colors;
  if (kind === "spiral")
    return { type: kind, colors, radius: 5, strands: 3, rotationSpeed: 6 };
  if (kind === "transition")
    return {
      type: kind,
      colors,
      frequency: slot === "structures" || slot === "railroad" ? 0.6 : 1.2,
    };
  const band: Record<string, [number, number]> = {
    nukeTrail: [3, 12],
    transportShipTrail: [3, 6],
    warship: [4, 3],
    submarine: [4, 3],
    structures: [4, 2],
    train: [2, 8],
    railroad: [6, 1],
  };
  const [colorSize, movementSpeed] = band[slot] ?? [3, 6];
  return { type: kind, colors, colorSize, movementSpeed };
}

function themeSlotKind(t: ThemeSpec, slot: string): Blast | Trail {
  switch (slot) {
    case "atom":
      return t.atom;
    case "hydro":
      return t.hydro;
    case "mirvWarhead":
      return t.mirv;
    case "nukeTrail":
      return t.trail;
    case "transportShipTrail":
      return t.ship;
    default:
      return t.unit;
  }
}

/** A colour set as the picker shows it: name, palette and its effect per slot. */
export interface TspTheme {
  id: string;
  name: string;
  desc: string;
  colors: string[];
  effects: Record<string, string>; // slot -> effect name
}

const raw: Record<string, Record<string, unknown>> = {};
const labels: Record<string, { name: string; desc: string; theme: string }> =
  {};
const themes: TspTheme[] = [];
for (const t of THEMES) {
  const effects: Record<string, string> = {};
  for (const { slot, short, effectType } of TSP_EFFECT_SLOTS) {
    const legacy = t.legacy?.[slot];
    const name = legacy ?? `tsp_${t.id}_${slot.toLowerCase()}`.slice(0, 32);
    const kind = themeSlotKind(t, slot);
    const attributes =
      legacy !== undefined
        ? LEGACY[legacy]
        : effectType === "nukeExplosion"
          ? blastAttrs(t, slot, kind as Blast)
          : flatAttrs(t, kind as Trail, slot);
    raw[effectType] ??= {};
    raw[effectType][name] = {
      name,
      effectType,
      attributes,
      product: null,
      rarity: "common",
      artist: "TeamStats",
    };
    labels[name] = { name: t.name, desc: `${t.name} ${short}`, theme: t.id };
    effects[slot] = name;
  }
  themes.push({
    id: t.id,
    name: t.name,
    desc: t.desc,
    colors: t.colors,
    effects,
  });
}

// Parsed once through the real schema, so a mistake here fails at startup (and in tests)
// instead of silently dropping the effect.
export const TSP_COSMETICS: Cosmetics = CosmeticsSchema.parse({
  patterns: {},
  flags: {},
  effects: raw,
});

export const TSP_EFFECTS: EffectsCatalog = TSP_COSMETICS.effects ?? {};

/** The colour sets in display order. */
export const TSP_THEMES: readonly TspTheme[] = themes;

/** Display name (= its set's name), a short description and the set id of every effect. */
export const TSP_EFFECT_LABELS: Record<
  string,
  { name: string; desc: string; theme: string }
> = labels;

/** The effects that fit a slot, in set order (an explosion slot lists only that bomb's). */
export function tspEffectsForSlot(slot: string): Effect[] {
  const info = TSP_EFFECT_SLOTS.find((s) => s.slot === slot);
  if (!info) return [];
  const out: Effect[] = [];
  for (const t of themes) {
    const e = findEffectForSlot(TSP_COSMETICS, slot, t.effects[slot]);
    if (e) out.push(e);
  }
  return out;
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
