// TeamStats.Pro: which of our game modes fit together, for the host window.
import { GameMode, HumansVsNations } from "@openfront/engine-api/game/GameTypes";
import type { TeamCountConfig } from "@openfront/engine-api/Schemas";

export interface ModeState {
  gameMode: GameMode;
  teamCount: TeamCountConfig;
  bossMode: boolean;
  strongNations: boolean;
  improvedTeams: boolean;
  testLimit: boolean;
}

type OwnMode = "bossMode" | "strongNations" | "improvedTeams" | "testLimit";

// Each of these decides the teams, the nations or the map, so two of them
// would undo each other.
const CLASHES: Record<OwnMode, readonly OwnMode[]> = {
  bossMode: ["strongNations", "improvedTeams", "testLimit"],
  strongNations: ["bossMode", "improvedTeams"],
  improvedTeams: ["bossMode", "strongNations", "testLimit"],
  testLimit: ["bossMode", "improvedTeams"],
};

/** The modes to switch off after the host switched `mode` on. */
export function clashingModes(mode: OwnMode): Partial<ModeState> {
  return Object.fromEntries(CLASHES[mode].map((m) => [m, false]));
}

/** The modes to switch off because the picked teams no longer fit them. */
export function modesWithoutTheirTeams(
  s: Pick<ModeState, "gameMode" | "teamCount">,
): Partial<ModeState> {
  const team = s.gameMode === GameMode.Team;
  const off: Partial<ModeState> = {};
  if (!team || s.teamCount !== 2) {
    off.bossMode = false;
    off.improvedTeams = false;
  }
  if (!team || s.teamCount !== HumansVsNations) off.strongNations = false;
  return off;
}
