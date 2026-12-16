// TeamStats.Pro Fog of War + Commanders & Buffs (by Zilka): the fog stays for
// dead players and spectators until the game is over (only in that mode).
import { FogOfWar } from "../../src/client/FogOfWar";

const W = 100;
const H = 100;
const ME = 1;
const ENEMY = 3;

function view(opts: {
  zilka: boolean;
  spectator?: boolean;
  dead?: boolean;
  over?: boolean;
  // a teammate: alive, dead, or none
  mate?: "alive" | "dead";
}) {
  const mate = {
    smallID: () => 2,
    isAlive: () => opts.mate === "alive",
  };
  const me = {
    smallID: () => ME,
    isAlive: () => !opts.dead,
    hasSpawned: () => true,
    isFriendly: (p: unknown) => p === mate,
    incomingAttacks: () => [],
  };
  const enemy = { smallID: () => ENEMY, isAlive: () => true };
  return {
    config: () => ({ fogOfWar: () => true, zilkaMode: () => opts.zilka }),
    gameID: () => "g1",
    inSpawnPhase: () => false,
    gameOver: () => opts.over === true,
    myPlayer: () => (opts.spectator ? null : me),
    playerViews: () =>
      opts.spectator
        ? [enemy]
        : opts.mate
          ? [me, mate, enemy]
          : [me, enemy],
    player: () => enemy,
  } as never;
}

function frame(tiles: Uint16Array) {
  return {
    tick: 10,
    inSpawnPhase: false,
    tileState: tiles,
    trailState: new Uint16Array(W * H),
    railroadState: new Uint8Array(W * H),
    units: new Map(),
    players: new Map(),
    names: new Map(),
    events: { deadUnits: [], conquestEvents: [], bonusEvents: [] },
    changedTiles: null,
    railroadDirty: false,
    revealedRailTiles: [],
    trailDirtyRowMin: 1,
    trailDirtyRowMax: 0,
    spiralRibbons: [],
    playerStatus: new Map(),
    relationMatrix: new Uint8Array(0),
    relationSize: 0,
    relationsDirty: false,
    allianceClusters: new Map(),
    nukeTelegraphs: [],
    attackRings: [],
    structuresDirty: false,
  } as never;
}

function enemyLand(): Uint16Array {
  const t = new Uint16Array(W * H);
  t[80 * W + 80] = ENEMY;
  return t;
}

describe("Fog of War in Commanders & Buffs", () => {
  test("spectators and dead players with a living teammate stay fogged in the mode", () => {
    for (const v of [
      { spectator: true },
      { dead: true, mate: "alive" as const },
    ]) {
      const fog = new FogOfWar(W, H);
      fog.filter(view({ zilka: true, ...v }), frame(enemyLand()));
      expect(fog.active()).toBe(true);
      expect(fog.hidesTile(80 * W + 80)).toBe(true);
    }
  });

  test("the host spectating their own lobby sees the whole map", () => {
    const g = globalThis as { tspHostSpectate?: string };
    g.tspHostSpectate = "g1";
    try {
      const fog = new FogOfWar(W, H);
      fog.filter(view({ zilka: true, spectator: true }), frame(enemyLand()));
      expect(fog.active()).toBe(false);
    } finally {
      delete g.tspHostSpectate;
    }
  });

  test("without the mode, or after the game, the fog lifts as before", () => {
    for (const v of [
      { zilka: false, spectator: true },
      { zilka: false, dead: true },
      { zilka: true, dead: true, over: true },
      // the whole team is dead: full map like a spectator (Zilka 12-16)
      { zilka: true, dead: true, mate: "dead" as const },
      { zilka: true, dead: true },
    ]) {
      const fog = new FogOfWar(W, H);
      fog.filter(view(v), frame(enemyLand()));
      expect(fog.active()).toBe(false);
    }
  });
});
