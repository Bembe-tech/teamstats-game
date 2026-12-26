// TeamStats.Pro Fog of War: hidden spawns, and the player's own nukes
// revealing their flight and blast for a few seconds (not allies' nukes).
import { Commander } from "@openfront/engine-lib/game/ZilkaMode";
import { FogOfWar } from "../../src/client/FogOfWar";
import { nameTroopText } from "../../src/client/render/gl/passes/name-pass";

const W = 200;
const H = 200;
const ME = 1;
const ALLY = 2;
const ENEMY = 3;

function view(spawnPhase: boolean, tilesOwned = 100) {
  const me = {
    smallID: () => ME,
    numTilesOwned: () => tilesOwned,
    isAlive: () => true,
    isFriendly: (p: { smallID(): number }) => p.smallID() === ALLY,
    incomingAttacks: () => [],
  };
  const ally = { smallID: () => ALLY };
  const enemy = { smallID: () => ENEMY };
  return {
    config: () => ({ fogOfWar: () => true }),
    inSpawnPhase: () => spawnPhase,
    myPlayer: () => me,
    playerViews: () => [me, ally, enemy],
    player: () => ({ smallID: () => ENEMY }),
  } as never;
}

function frame(
  tick: number,
  tiles: Uint16Array,
  units: object[] = [],
  deadUnits: object[] = [],
  rails: Uint8Array = new Uint8Array(W * H),
  railroadDirty = false,
) {
  return {
    tick,
    inSpawnPhase: false,
    tileState: tiles,
    trailState: new Uint16Array(W * H),
    railroadState: rails,
    units: new Map(units.map((u, i) => [i + 1, u])),
    players: new Map(),
    names: new Map(),
    events: { deadUnits, conquestEvents: [], bonusEvents: [] },
    changedTiles: null,
    railroadDirty,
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

const ref = (x: number, y: number) => y * W + x;

// My land in the top-left corner, an enemy far away at (150, 150).
function world(): Uint16Array {
  const t = new Uint16Array(W * H);
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) t[ref(x, y)] = ME;
  t[ref(150, 150)] = ENEMY;
  return t;
}

describe("Fog of War", () => {
  test("spawn phase: other players are hidden, own land shows", () => {
    const fog = new FogOfWar(W, H);
    const tiles = world();
    tiles[ref(12, 12)] = ENEMY; // right next to me
    const out = fog.filter(view(true), frame(1, tiles)) as unknown as {
      tileState: Uint16Array;
    };
    expect(out.tileState[ref(1, 1)]).toBe(ME);
    expect(out.tileState[ref(12, 12)]).toBe(0);
    expect(out.tileState[ref(150, 150)]).toBe(0);
    expect(fog.hidesPlayer(ENEMY)).toBe(true);
  });

  test("own nuke in flight reveals the land under it, an ally's does not", () => {
    const fog = new FogOfWar(W, H);
    const tiles = world();
    fog.filter(view(false), frame(1, tiles));
    expect(fog.hidesTile(ref(150, 150))).toBe(true);
    fog.filter(
      view(false),
      frame(2, tiles, [
        { unitType: "Atom Bomb", ownerID: ALLY, pos: ref(150, 150) },
      ]),
    );
    expect(fog.hidesTile(ref(150, 150))).toBe(true);
    fog.filter(
      view(false),
      frame(3, tiles, [
        { unitType: "Atom Bomb", ownerID: ME, pos: ref(150, 150) },
      ]),
    );
    expect(fog.hidesTile(ref(150, 150))).toBe(false);
  });

  test("the blast stays visible for a few seconds, then the fog comes back", () => {
    const fog = new FogOfWar(W, H);
    const tiles = world();
    fog.filter(view(false), frame(1, tiles));
    const boom = {
      unitType: "Atom Bomb",
      pos: ref(150, 150),
      reachedTarget: true,
      ownerSmallID: ME,
    };
    fog.filter(view(false), frame(10, tiles, [], [boom]));
    expect(fog.hidesTile(ref(150, 150))).toBe(false);
    fog.filter(view(false), frame(65, tiles));
    expect(fog.hidesTile(ref(150, 150))).toBe(false);
    fog.filter(view(false), frame(71, tiles));
    expect(fog.hidesTile(ref(150, 150))).toBe(true);
  });

  test("railroads in the fog stay hidden, those in view show", () => {
    const fog = new FogOfWar(W, H);
    const tiles = world();
    const rails = new Uint8Array(W * H);
    fog.filter(view(false), frame(1, tiles, [], [], rails));
    rails[ref(150, 150)] = 1; // enemy rail far away
    rails[ref(5, 12)] = 1; // rail next to my land
    const out = fog.filter(
      view(false),
      frame(2, tiles, [], [], rails, true),
    ) as unknown as { railroadState: Uint8Array; railroadDirty: boolean };
    expect(out.railroadDirty).toBe(true);
    expect(out.railroadState[ref(5, 12)]).toBe(1);
    expect(out.railroadState[ref(150, 150)]).toBe(0);
  });

  test("a rail being built: looking at its tiles only shows the same as a full scan", () => {
    const [quick, slow] = [new FogOfWar(W, H), new FogOfWar(W, H)];
    const tiles = world();
    const rails = new Uint8Array(W * H);
    // from my land far into the fog, then a part of it is torn down
    const line = Array.from({ length: 120 }, (_, i) => ref(5 + i, 5));
    const steps: [number[], number][] = [];
    for (let i = 0; i < line.length; i += 7)
      steps.push([line.slice(i, i + 7), 2]);
    steps.push([line.slice(40, 60), 0], [[line[41]], 3], [[], 0], [[], 0]);
    const see = (fog: FogOfWar, tick: number, changed?: number[]) => {
      const f: any = frame(tick, tiles, [], [], rails, changed?.length !== 0);
      if (tick > 1) f.changedTiles = [];
      f.changedRailTiles = changed;
      const out = fog.filter(view(false), f) as any;
      return {
        rails: Array.from(out.railroadState as Uint8Array),
        hidden: line.map((r) => fog.hidesTile(r)),
      };
    };
    see(quick, 1);
    see(slow, 1);
    steps.forEach(([changed, state], i) => {
      for (const r of changed) rails[r] = state;
      expect(see(quick, i + 2, changed)).toEqual(see(slow, i + 2));
    });
    expect(quick.hidesTile(line[30])).toBe(false);
  });

  test("own radar: level 1 the neighbours' land, 2 also their neighbours', 3 the whole map", () => {
    const radar = (level: number, ownerID = ME, underConstruction = false) => ({
      unitType: "Radar",
      ownerID,
      pos: ref(5, 5),
      level,
      underConstruction,
    });
    const tiles = world();
    const NEIGHBOUR = 4;
    // a neighbour with a far-away end, and a stranger at (150, 150)
    for (let x = 10; x < 190; x++) tiles[ref(x, 5)] = NEIGHBOUR;
    const far = ref(180, 5);
    // the neighbour's own neighbour, not ours
    const SECOND = 6;
    for (let y = 6; y < 40; y++) {
      for (let x = 100; x < 190; x++) tiles[ref(x, y)] = SECOND;
    }
    const second = ref(150, 30);
    const see = (u: object) => {
      const fog = new FogOfWar(W, H);
      fog.filter(view(false), frame(1, tiles, [u]));
      return fog;
    };
    for (const none of [radar(3, ALLY), radar(3, ME, true)]) {
      expect(see(none).hidesTile(far)).toBe(true);
    }
    const one = see(radar(1));
    expect(one.hidesTile(far)).toBe(false);
    expect(one.hidesPlayer(NEIGHBOUR)).toBe(false);
    expect(one.hidesTile(ref(150, 150))).toBe(true);
    expect(one.hidesTile(second)).toBe(true);
    const ring2 = see(radar(2));
    expect(ring2.hidesTile(second)).toBe(false);
    expect(ring2.hidesTile(ref(150, 150))).toBe(true);
    const two = see(radar(3));
    expect(two.hidesTile(ref(150, 150))).toBe(false);
    expect(two.hidesTile(ref(100, 100))).toBe(false);
    // the Saboteur sees everything one level sooner, from level 2
    const v = view(false) as { myPlayer(): object };
    Object.assign(v.myPlayer(), {
      zilka: () => ({ commander: Commander.Saboteur }),
    });
    const fog = new FogOfWar(W, H);
    fog.filter(v as never, frame(1, tiles, [radar(2)]));
    expect(fog.hidesTile(ref(150, 150))).toBe(false);
    // a radar that shows the whole map shows their numbers too (Zilka 12-21)
    expect(two.hidesStatsOf(ENEMY)).toBe(false);
    expect(fog.hidesStatsOf(ENEMY)).toBe(false);
    expect(one.hidesStatsOf(ENEMY)).toBe(true);
    expect(ring2.hidesStatsOf(ENEMY)).toBe(true);
  });

  test("the map shows an enemy's name without its troops (Bembe 12-23)", () => {
    const fog = new FogOfWar(W, H);
    fog.filter(view(false), frame(1, world()));
    expect(nameTroopText(fog, ENEMY, 176_0000)).toBe("");
    expect(nameTroopText(fog, ALLY, 176_0000)).not.toBe("");
    expect(nameTroopText(null, ENEMY, 176_0000)).not.toBe("");
  });

  test("enemy numbers are hidden, an ally's are not", () => {
    const fog = new FogOfWar(W, H);
    fog.filter(view(false), frame(1, world()));
    expect(fog.hidesStatsOf(ENEMY)).toBe(true);
    expect(fog.hidesStatsOf(ALLY)).toBe(false);
    expect(fog.hidesStatsOf(ME)).toBe(false);
  });

  test("my boat shows where it will land", () => {
    const fog = new FogOfWar(W, H);
    const tiles = world();
    fog.filter(view(false), frame(1, tiles));
    expect(fog.hidesTile(ref(150, 150))).toBe(true);
    fog.filter(
      view(false),
      frame(2, tiles, [
        {
          unitType: "Transport",
          ownerID: ME,
          pos: ref(15, 15),
          targetTile: ref(150, 150),
        },
      ]),
    );
    expect(fog.hidesTile(ref(150, 150))).toBe(false);
  });

  test("a bigger country sees further from its land", () => {
    // My land ends at x=9; (45, 5) is 36 tiles out: beyond the base 22 tiles,
    // inside the x2 band of a huge country.
    const small = new FogOfWar(W, H);
    small.filter(view(false, 100), frame(1, world()));
    expect(small.hidesTile(ref(45, 5))).toBe(true);
    const big = new FogOfWar(W, H);
    big.filter(view(false, 250000), frame(1, world()));
    expect(big.hidesTile(ref(45, 5))).toBe(false);
  });

  test("an upgraded structure sees further", () => {
    // A city (35 tiles) at (100, 100); (100, 145) is 45 tiles away.
    const tiles = world();
    const city = (level: number) => ({
      unitType: "City",
      ownerID: ME,
      pos: ref(100, 100),
      targetTile: null,
      level,
    });
    const lvl1 = new FogOfWar(W, H);
    lvl1.filter(view(false), frame(1, tiles, [city(1)]));
    expect(lvl1.hidesTile(ref(100, 145))).toBe(true);
    const lvl3 = new FogOfWar(W, H);
    lvl3.filter(view(false), frame(1, tiles, [city(3)]));
    expect(lvl3.hidesTile(ref(100, 145))).toBe(false);
  });

  test("railroads connected to my land give vision along them", () => {
    const tiles = world();
    const rails = new Uint8Array(W * H);
    for (let x = 5; x <= 100; x++) rails[ref(x, 5)] = 1;
    // A rail line far away that does not touch my land gives nothing.
    for (let x = 120; x <= 180; x++) rails[ref(x, 100)] = 1;
    const fog = new FogOfWar(W, H);
    fog.filter(view(false), frame(1, tiles, [], [], rails));
    expect(fog.hidesTile(ref(100, 15))).toBe(false);
    expect(fog.hidesTile(ref(150, 110))).toBe(true);
    const noRails = new FogOfWar(W, H);
    noRails.filter(view(false), frame(1, tiles));
    expect(noRails.hidesTile(ref(100, 15))).toBe(true);
  });
});
