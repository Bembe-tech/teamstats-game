import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { Commander } from "@openfront/engine-lib/game/ZilkaMode";
import type { GameView } from "./view";

/**
 * Units this player has no use for in this game, on top of the host's
 * disabled ones: in Commanders without Fog of War only the Saboteur builds
 * radars (the engine's PlayerImpl.canBuildUnitType says the same).
 */
export function hiddenForMe(game: GameView, type: UnitType): boolean {
  const config = game.config();
  if (config.isUnitDisabled(type)) return true;
  return (
    type === UnitType.Radar &&
    config.fogOfWar?.() === false &&
    game.myPlayer()?.zilka?.()?.commander !== Commander.Saboteur
  );
}
