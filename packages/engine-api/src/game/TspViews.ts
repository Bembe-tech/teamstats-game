// TeamStats.Pro modes: what the client sees of a player's mode state.
// Kept here (engine-api) because GameUpdates carries them; the rules
// modules in engine-lib re-export them.
import type { TileRef } from "./GameMap";

export interface ThroneView {
  /** Own garrison troops at the throne. */
  garrison: number;
  /** Reign seconds of the player's side (team total in team games). */
  reign: number;
  /** ThroneStatus of the side (None when it does not reign). */
  status: number;
  /** Gold the side paid in the last second (0 when not reigning). */
  paid: number;
}

export type ZilkaSiteKind = "refinery" | "barracks" | "state";

export interface ZilkaSite {
  id: number;
  kind: ZilkaSiteKind;
  tile: TileRef;
  x: number;
  y: number;
  /** smallID of the side holding the buff, 0 = nobody. */
  holder: number;
  /** smallID of the player capturing it now, 0 = nobody. */
  capturer: number;
  /** Capture progress in seconds. */
  progress: number;
  /** Seconds of holding needed. */
  need: number;
  spawnTick: number;
  /** Capturable now. Before that the site is shown gray (where the next buff will be). */
  active: boolean;
  /** Becomes active at this tick (0 = firstSiteSec after the spawn phase ends). */
  activeTick: number;
  /** Moves away at this tick (0 while not active yet). */
  expireTick: number;
  /** Two sides that are not friends own land in the zone: nobody gets the buff. */
  contested: boolean;
  /** Zone radius in tiles (contest check). */
  radius: number;
}

/** Per player state, mirrored to the client. Replaced, never mutated. */
export interface ZilkaView {
  /** Commander (ZilkaMode.ts Commander). */
  commander: number;
  /** Tick from which the ultimate can be used again (0 = never used). */
  ultReadyTick: number;
  /** The ultimate's unlock condition is met. */
  ultUnlocked: boolean;
  refinery: boolean;
  barracks: boolean;
  /** The State buff is on (ZilkaExecution turns it off at stateUntil). */
  stateOn: boolean;
  /** The State buff lasts until this tick. */
  stateUntil: number;
  /** Saboteur ultimate on this player: debuffed (until frozenUntil). */
  frozen: boolean;
  frozenUntil: number;
  /** Old Tank ultimate (timed shield). Unused since 12-16: the Tank's ultimate is passive. */
  shieldOn: boolean;
  shieldUntil: number;
  /** Old Tank ultimate: troops that could not be sent away. Unused since 12-16. */
  lockedTroops: number;
  /** Pirate: warships have a built-in SAM. */
  pirateSam: boolean;
  /**
   * Zilka 12-22: troops or gold sent lately, shown as the "Cooldown" debuff:
   * nothing more to `to` (smallID) before `until`. Optional: older views have none.
   */
  sendCooldowns?: SendCooldown[];
}

export interface SendCooldown {
  to: number;
  from: number;
  until: number;
}

/** The newest ghost of a player, as every client sees it. */
export interface GhostView {
  tile: number;
  tick: number;
  /** smallID of the player the ghost attacks */
  target: number;
}

/** The newest paradox a player started, as every client sees it. */
export interface ParadoxView {
  tile: number;
  tick: number;
  /** smallID of the other side */
  other: number;
  /** true when the player who started it won */
  won: boolean;
  tiles: number;
}

/** A delayed order as the HUD sees it (own player only). */
export interface DelayedOrderView {
  id: number;
  kind: "attack" | "boat" | "build_unit";
  fireTick: number;
  /** Target tile (boat, build) or -1 (land attack). */
  tile: number;
  /** Land attack target player smallID (0 = empty land), else 0. */
  target: number;
  /** Unit type for builds, "" otherwise. */
  unit: string;
}

/** What the client sees of a player's workforce. */
export interface WorkforceView {
  workers: number;
  /** Target troop ratio, percent 1-100. */
  percent: number;
}
