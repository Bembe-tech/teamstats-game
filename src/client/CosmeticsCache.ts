// The last cosmetics catalogue fetchCosmetics() resolved, apart from
// Cosmetics.ts so the renderer (WebGLFrameBuilder) can read it without
// importing the store, auth and payment code that file needs. The cosmetic
// preview package ships the renderer to other sites.

import type { Cosmetics } from "@openfront/shared/CosmeticSchemas";
import { TSP_COSMETICS } from "@openfront/shared/TspEffects";

let cached: Cosmetics | null = null;

/**
 * Synchronous accessor for the most recently resolved cosmetics. Returns null
 * before the first successful `fetchCosmetics()` call. Useful when a code path
 * cannot await (e.g. WebGL per-frame sync).
 */
export function getCachedCosmetics(): Cosmetics | null {
  // TeamStats.Pro: no OpenFront catalog here, our own effects catalog stands in for it.
  return cached ?? TSP_COSMETICS;
}

/** Set by fetchCosmetics() when a catalogue arrives. */
export function setCachedCosmetics(cosmetics: Cosmetics | null): void {
  cached = cosmetics;
}
