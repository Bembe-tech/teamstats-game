// TeamStats.Pro: the effect picker's texts in the player's language. The catalog
// (shared TspEffects.ts) is also used by the server, so it stays in English.
import { translateText } from "../Utils";

/** What a colour set looks like, null for a set without a translation. */
export function effectSetText(id: string): string | null {
  switch (id) {
    case "gold":
      return translateText("tsp_effects.set_gold");
    case "redwhite":
      return translateText("tsp_effects.set_redwhite");
    case "navy":
      return translateText("tsp_effects.set_navy");
    case "hornet":
      return translateText("tsp_effects.set_hornet");
    case "pirate":
      return translateText("tsp_effects.set_pirate");
    case "rainbow":
      return translateText("tsp_effects.set_rainbow");
    case "neon":
      return translateText("tsp_effects.set_neon");
    case "inferno":
      return translateText("tsp_effects.set_inferno");
    case "frost":
      return translateText("tsp_effects.set_frost");
    case "toxic":
      return translateText("tsp_effects.set_toxic");
    case "royal":
      return translateText("tsp_effects.set_royal");
    case "midnight":
      return translateText("tsp_effects.set_midnight");
    default:
      return null;
  }
}

/** A slot's name for its tab (`short`) and its heading (`label`). */
export function effectSlotText(
  slot: string,
): { short: string; label: string } | null {
  switch (slot) {
    case "atom":
      return {
        short: translateText("tsp_effects.tab_atom"),
        label: translateText("tsp_effects.slot_atom"),
      };
    case "hydro":
      return {
        short: translateText("tsp_effects.tab_hydro"),
        label: translateText("tsp_effects.slot_hydro"),
      };
    case "mirvWarhead":
      return {
        short: translateText("tsp_effects.tab_mirv_warhead"),
        label: translateText("tsp_effects.slot_mirv_warhead"),
      };
    case "nukeTrail":
      return {
        short: translateText("tsp_effects.tab_nuke_trail"),
        label: translateText("tsp_effects.slot_nuke_trail"),
      };
    case "transportShipTrail":
      return {
        short: translateText("tsp_effects.tab_transport_ship_trail"),
        label: translateText("tsp_effects.slot_transport_ship_trail"),
      };
    case "warship":
      return {
        short: translateText("tsp_effects.tab_warship"),
        label: translateText("tsp_effects.slot_warship"),
      };
    case "submarine":
      return {
        short: translateText("tsp_effects.tab_submarine"),
        label: translateText("tsp_effects.slot_submarine"),
      };
    case "structures":
      return {
        short: translateText("tsp_effects.tab_structures"),
        label: translateText("tsp_effects.slot_structures"),
      };
    case "train":
      return {
        short: translateText("tsp_effects.tab_train"),
        label: translateText("tsp_effects.slot_train"),
      };
    case "railroad":
      return {
        short: translateText("tsp_effects.tab_railroad"),
        label: translateText("tsp_effects.slot_railroad"),
      };
    default:
      return null;
  }
}
