// TeamStats.Pro Fog of War: moving the spawn in the spawn phase must not leave
// the old spawn's territory in the fog memory.
import { FogOfWar } from "../../src/client/FogOfWar";
import type { FrameData } from "../../src/client/render/types";
import type { GameView } from "../../src/client/view";

const W = 40;
const H = 40;
const ME = 1;

function frame(tiles: Uint16Array, changed: number[] | null): FrameData {
  return {
    tick: 1,
    tileState: tiles,
    trailState: new Uint16Array(W * H),
    railroadState: new Uint8Array(W * H),
    changedTiles: changed,
    trailDirtyRowMin: 1,
    trailDirtyRowMax: 0,
    railroadDirty: false,
    revealedRailTiles: [],
    units: new Map(),
    structuresDirty: false,
    events: { deadUnits: [], conquestEvents: [], bonusEvents: [] },
    attackRings: [],
    nukeTelegraphs: [],
    names: new Map(),
  } as unknown as FrameData;
}

const me = {
  smallID: () => ME,
  numTilesOwned: () => 0,
  isAlive: () => true,
  incomingAttacks: () => [],
  isFriendly: () => false,
};
const gameView = {
  config: () => ({ fogOfWar: () => true }),
  myPlayer: () => me,
  inSpawnPhase: () => true,
  playerViews: () => [me],
} as unknown as GameView;

function square(tiles: Uint16Array, x0: number, y0: number, owner: number) {
  const changed: number[] = [];
  for (let y = y0; y < y0 + 3; y++) {
    for (let x = x0; x < x0 + 3; x++) {
      tiles[y * W + x] = owner;
      changed.push(y * W + x);
    }
  }
  return changed;
}

describe("Fog of War spawn move", () => {
  test("the old spawn disappears when the spawn moves", () => {
    const fog = new FogOfWar(W, H);
    const tiles = new Uint16Array(W * H);
    fog.filter(gameView, frame(tiles, null));
    // Spawn at (5,5)
    let out = fog.filter(gameView, frame(tiles, square(tiles, 5, 5, ME)));
    expect(out.tileState[6 * W + 6]).toBe(ME);
    // Moved to (30,30): the old tiles are no longer ours
    const changed = [...square(tiles, 5, 5, 0), ...square(tiles, 30, 30, ME)];
    out = fog.filter(gameView, frame(tiles, changed));
    expect(out.tileState[6 * W + 6]).toBe(0);
    expect(out.tileState[31 * W + 31]).toBe(ME);
    expect(out.changedTiles).toContain(6 * W + 6);
  });
});
