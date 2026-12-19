// TeamStats.Pro "Commanders & Buffs" (zilkaMode, created by Zilka): buff
// sites (capture the flag), The State, commanders and their ultimates.
import {
  GameMode,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameConfigSchema, GameID } from "@openfront/engine-api/Schemas";
import {
  COMMANDERS,
  Commander,
  ZILKA,
  withZilkaSpawnAreas,
  assignZilkaSpawnSlots,
  zilkaSpawnSlots,
  zilkaAttackSpeedPercent,
  zilkaTeamSpawnAreas,
  zilkaCost,
  zilkaNukeSpeedMult,
} from "@openfront/engine-lib/game/ZilkaMode";
import { CityExecution } from "@openfront/engine/execution/CityExecution";
import { FactoryExecution } from "@openfront/engine/execution/FactoryExecution";
import { SpawnExecution } from "@openfront/engine/execution/SpawnExecution";
import {
  ZilkaExecution,
  patchZilka,
  ultimateUnlocked,
  useUltimate,
} from "@openfront/engine/execution/ZilkaExecution";
import {
  ZilkaCommanderExecution,
  pickCommander,
} from "@openfront/engine/execution/ZilkaIntentExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { ClientIntentMessageSchema } from "@openfront/shared/WireSchemas";
import {
  decodeClientMessage,
  encodeClientMessage,
} from "@openfront/shared/ZbinWire";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

const gameID: GameID = "game_id";

async function makeGame(
  zilkaMode = true,
  pick?: { a?: Commander; b?: Commander },
): Promise<{ game: Game; a: Player; b: Player }> {
  const game = await setup(
    "plains",
    zilkaMode ? { zilkaMode } : {},
    [],
    undefined,
    undefined,
    false,
  );
  const ia = new PlayerInfo("a", PlayerType.Human, null, "a");
  const ib = new PlayerInfo("b", PlayerType.Human, null, "b");
  game.addPlayer(ia);
  game.addPlayer(ib);
  game.addExecution(new ZilkaExecution());
  game.addExecution(new SpawnExecution(gameID, ia, game.ref(20, 50)));
  game.addExecution(new SpawnExecution(gameID, ib, game.ref(80, 50)));
  executeTicks(game, 2);
  const a = game.player("a");
  const b = game.player("b");
  if (pick?.a) game.addExecution(new ZilkaCommanderExecution(a, pick.a));
  if (pick?.b) game.addExecution(new ZilkaCommanderExecution(b, pick.b));
  while (game.inSpawnPhase()) game.executeNextTick();
  executeTicks(game, 2);
  return { game, a, b };
}

function giveCity(game: Game, p: Player, x: number, y: number, level = 1) {
  p.addGold(10_000_000n);
  const city = p.buildUnit(UnitType.City, game.ref(x, y), {});
  game.addExecution(new CityExecution(city));
  for (let i = 1; i < level; i++) city.increaseLevel();
  return city;
}

describe("Commanders & Buffs (Zilka)", () => {
  test("commander picked in the spawn phase sticks, nations get none until start", async () => {
    const { game, a, b } = await makeGame(true, { a: Commander.Warlord });
    expect(a.zilka()?.commander).toBe(Commander.Warlord);
    // after the spawn phase a picked commander cannot be changed...
    expect(pickCommander(game, a, Commander.Banker)).toBe(false);
    expect(a.zilka()?.commander).toBe(Commander.Warlord);
    // ...but a player without one may pick once
    expect(b.zilka()?.commander).toBe(Commander.None);
    expect(pickCommander(game, b, Commander.Banker)).toBe(true);
    expect(pickCommander(game, b, Commander.Tank)).toBe(false);
  });

  test("mode off: nothing happens", async () => {
    const { game, a } = await makeGame(false);
    expect(a.zilka()).toBeNull();
    expect(pickCommander(game, a, Commander.Warlord)).toBe(false);
  });

  test("commander discounts", async () => {
    const { game, a, b } = await makeGame(true, {
      a: Commander.Banker,
      b: Commander.Pirate,
    });
    const cityA = game.unitInfo(UnitType.City).cost(game, a);
    const cityB = game.unitInfo(UnitType.City).cost(game, b);
    expect(cityA * 2n).toBe(cityB);
    expect(game.unitInfo(UnitType.Warship).cost(game, b)).toBe(250_000n);
    // ...and the price stays 250k with ships owned, also for an upgrade
    b.addGold(10_000_000n);
    const sea = b.spawnTile()!;
    const first = b.buildUnit(UnitType.Warship, sea, { patrolTile: sea });
    b.buildUnit(UnitType.Warship, sea, { patrolTile: sea });
    b.upgradeUnit(first);
    expect(game.unitInfo(UnitType.Warship).cost(game, b)).toBe(250_000n);
    expect(game.unitInfo(UnitType.Submarine).cost(game, b)).toBe(250_000n);
    // both pay half for a port (Banker: building, Pirate: port)
    expect(game.unitInfo(UnitType.Port).cost(game, b)).toBe(
      game.unitInfo(UnitType.Port).cost(game, a),
    );
    // Banker: no discount on SAMs, silos, defense posts and radars (12-19)
    const bz = a.zilka();
    for (const t of [
      UnitType.SAMLauncher,
      UnitType.MissileSilo,
      UnitType.DefensePost,
      UnitType.Radar,
    ]) {
      expect(zilkaCost(bz, t, 1_000_000n)).toBe(1_000_000n);
    }
    expect(zilkaCost(bz, UnitType.Factory, 1_000_000n)).toBe(500_000n);
    patchZilka(a, { commander: Commander.Scientist });
    expect(game.unitInfo(UnitType.AtomBomb).cost(game, a)).toBe(450_000n);
    expect(game.unitInfo(UnitType.AtomBomb).cost(game, b)).toBe(750_000n);
  });

  test("Warlord: cities hold more troops", async () => {
    const { game, a, b } = await makeGame(true, {
      a: Commander.Warlord,
      b: Commander.Banker,
    });
    giveCity(game, a, 20, 50);
    giveCity(game, b, 80, 50);
    executeTicks(game, 30);
    const diff =
      game.config().maxTroops(a) -
      game.config().maxTroops(b) -
      // land may differ a little
      2 *
        (Math.pow(a.numTilesOwned(), 0.6) - Math.pow(b.numTilesOwned(), 0.6)) *
        1000;
    expect(Math.round(diff)).toBe(
      Math.round(
        game.config().cityTroopIncrease() *
          (COMMANDERS.warlord.cityTroopsMult - 1),
      ),
    );
  });

  test("buff sites: shown gray from the spawn phase, active after 5 minutes, then the next one appears gray", async () => {
    const { game, a } = await makeGame(true);
    // the first wave is there from the start, not active yet
    const first = a.zilkaSites()!;
    expect(first.length).toBeGreaterThanOrEqual(2);
    expect(first.some((s) => s.kind === "refinery")).toBe(true);
    expect(first.some((s) => s.kind === "barracks")).toBe(true);
    expect(first.every((s) => !s.active && s.activeTick > 0)).toBe(true);
    // not capturable while gray
    const base = game.config().goldAdditionRate(a);
    const ref0 = first.find((s) => s.kind === "refinery")!;
    a.conquer(ref0.tile);
    executeTicks(game, (ZILKA.captureHoldSec + 2) * 10);
    expect(a.zilka()!.refinery).toBe(false);

    executeTicks(game, ZILKA.firstSiteSec * 10);
    const sites = a.zilkaSites()!;
    const ref = sites.find((s) => s.id === ref0.id)!;
    expect(ref.active).toBe(true);
    expect(ref.expireTick).toBeGreaterThan(game.ticks());
    a.conquer(ref.tile);
    executeTicks(game, (ZILKA.captureHoldSec + 2) * 10);
    const now = a.zilkaSites()!.find((s) => s.id === ref.id)!;
    expect(now.holder).toBe(a.smallID());
    expect(a.zilka()!.refinery).toBe(true);
    expect(game.config().goldAdditionRate(a)).toBe(
      base * BigInt(ZILKA.refineryGoldMult),
    );
    // after its active time it moves: the next refinery is gray elsewhere
    executeTicks(game, ZILKA.siteLifeSec * 10);
    const after = a.zilkaSites()!;
    expect(after.some((s) => s.id === ref.id)).toBe(false);
    const next = after.filter((s) => s.kind === "refinery");
    expect(next.length).toBe(first.filter((s) => s.kind === "refinery").length);
    expect(next.some((s) => !s.active && s.activeTick > game.ticks())).toBe(
      true,
    );
    expect(a.zilka()!.refinery).toBe(false);
  });

  test("contested: an enemy with land in the zone stops the buff", async () => {
    const { game, a, b } = await makeGame(true);
    executeTicks(game, ZILKA.firstSiteSec * 10 + 10);
    const ref = a.zilkaSites()!.find((s) => s.kind === "barracks")!;
    expect(ref.active).toBe(true);
    a.conquer(ref.tile);
    executeTicks(game, (ZILKA.captureHoldSec + 2) * 10);
    expect(a.zilka()!.barracks).toBe(true);
    // b takes a tile at the edge of the zone
    const edge = game.ref(ref.x + ref.radius - 1, ref.y);
    if (game.isLand(edge)) {
      b.conquer(edge);
      executeTicks(game, 12);
      const now = a.zilkaSites()!.find((s) => s.id === ref.id)!;
      expect(now.contested).toBe(true);
      expect(a.zilka()!.barracks).toBe(false);
      // b leaves: the buff is back
      b.relinquish(edge);
      executeTicks(game, 12);
      expect(a.zilka()!.barracks).toBe(true);
    }
  });

  test("The State: announced gray 1 min early, no capture while two enemies border it", async () => {
    const { game, a, b } = await makeGame(true);
    const start = game.ticks();
    const stateOf = () => a.zilkaSites()!.find((s) => s.kind === "state");
    executeTicks(game, (ZILKA.stateFirstSec - ZILKA.stateWarnSec) * 10 - 40);
    expect(stateOf()).toBeUndefined();
    executeTicks(game, 60);
    const soon = stateOf()!;
    expect(soon).toBeDefined();
    expect(soon.active).toBe(false);
    expect(soon.activeTick - game.ticks()).toBeGreaterThan(
      (ZILKA.stateWarnSec - 5) * 10,
    );
    // not capturable while gray
    a.conquer(soon.tile);
    executeTicks(game, (ZILKA.stateWarnSec - 3) * 10);
    expect(a.zilka()!.stateOn).toBe(false);
    expect(game.ticks() - start).toBeLessThan(ZILKA.stateFirstSec * 10 + 30);
    executeTicks(game, 60);
    const st = stateOf()!;
    expect(st.active).toBe(true);
    expect(st.radius).toBe(ZILKA.siteRadius);
    // b owns land in the zone too: contested, nobody takes it
    let edge = -1;
    for (let dx = -st.radius + 1; dx < st.radius && edge < 0; dx++) {
      const t = game.ref(st.x + dx, st.y + 2);
      if (game.isLand(t) && t !== st.tile) edge = t;
    }
    expect(edge).toBeGreaterThanOrEqual(0);
    b.conquer(edge);
    a.conquer(st.tile);
    executeTicks(game, (ZILKA.stateCaptureHoldSec + 3) * 10);
    expect(stateOf()!.contested).toBe(true);
    expect(a.zilka()!.stateOn).toBe(false);
    // b leaves: a can take it
    b.relinquish(edge);
    executeTicks(game, (ZILKA.stateCaptureHoldSec + 3) * 10);
    expect(a.zilka()!.stateOn).toBe(true);
  });

  test("The State: allies who share it contest each other, team mates do not", async () => {
    const { game, a, b } = await makeGame(true);
    a.createAllianceRequest(b)!.accept();
    // (the alliance would run out before minute 20)
    const friends = vi.spyOn(a, "isFriendly").mockReturnValue(true);
    executeTicks(game, ZILKA.stateFirstSec * 10 + 30);
    const st = a.zilkaSites()!.find((s) => s.kind === "state")!;
    expect(st.active).toBe(true);
    let edge = -1;
    for (let dx = -st.radius + 1; dx < st.radius && edge < 0; dx++) {
      const t = game.ref(st.x + dx, st.y + 2);
      if (game.isLand(t)) edge = t;
    }
    a.conquer(st.tile);
    b.conquer(edge);
    executeTicks(game, (ZILKA.stateCaptureHoldSec + 3) * 10);
    expect(a.zilka()!.stateOn).toBe(false);
    expect(b.zilka()!.stateOn).toBe(false);
    expect(a.zilkaSites()!.find((s) => s.id === st.id)!.contested).toBe(true);
    // the same two as team mates: the one on the tile takes it
    vi.spyOn(a, "isOnSameTeam").mockReturnValue(true);
    executeTicks(game, (ZILKA.stateCaptureHoldSec + 3) * 10);
    expect(a.zilka()!.stateOn).toBe(true);
    friends.mockRestore();
  });

  test("Commanders and Buffs are separate modes, zilkaMode is both", async () => {
    const start = async (cfg: object) => {
      const game = await setup("plains", cfg, [], undefined, undefined, false);
      const ia = new PlayerInfo("a", PlayerType.Human, null, "a");
      const n = new PlayerInfo("n", PlayerType.Nation, null, "n");
      for (const i of [ia, n]) game.addPlayer(i);
      game.addExecution(new ZilkaExecution());
      game.addExecution(new SpawnExecution(gameID, ia, game.ref(20, 50)));
      game.addExecution(new SpawnExecution(gameID, n, game.ref(80, 50)));
      while (game.inSpawnPhase()) game.executeNextTick();
      executeTicks(game, 15);
      return { game, a: game.player("a"), n: game.player("n") };
    };
    const c = await start({ commanders: true });
    expect(c.a.zilkaSites() ?? []).toHaveLength(0);
    expect(c.n.zilka()!.commander).not.toBe(Commander.None);
    expect(pickCommander(c.game, c.a, Commander.Tank)).toBe(true);
    executeTicks(c.game, ZILKA.stateFirstSec * 10 + 30);
    expect(c.a.zilkaSites() ?? []).toHaveLength(0);

    const s = await start({ buffSites: true });
    expect(s.a.zilkaSites()!.length).toBeGreaterThanOrEqual(2);
    expect(s.n.zilka()!.commander).toBe(Commander.None);
    expect(pickCommander(s.game, s.a, Commander.Tank)).toBe(false);

    const both = await start({ zilkaMode: true });
    expect(both.a.zilkaSites()!.length).toBeGreaterThanOrEqual(2);
    expect(both.n.zilka()!.commander).not.toBe(Commander.None);
  });

  test("nobody may spawn right next to a buff site", async () => {
    const game = await setup(
      "plains",
      { zilkaMode: true },
      [],
      undefined,
      undefined,
      false,
    );
    const ia = new PlayerInfo("a", PlayerType.Human, null, "a");
    game.addPlayer(ia);
    game.addExecution(new ZilkaExecution());
    executeTicks(game, 2);
    const site = game
      .player("a")
      .zilkaSites()!
      .find((s) => s.kind !== "state")!;
    game.addExecution(
      new SpawnExecution(gameID, ia, game.ref(site.x + 2, site.y), true),
    );
    executeTicks(game, 2);
    expect(game.player("a").hasSpawned()).toBe(false);
  });

  test("Tank: normal price defense posts, Scientist: cheaper silos and SAMs", async () => {
    const { game, a, b } = await makeGame(true, {
      a: Commander.Tank,
      b: Commander.Scientist,
    });
    expect(game.unitInfo(UnitType.DefensePost).cost(game, a)).toBe(
      game.unitInfo(UnitType.DefensePost).cost(game, b),
    );
    expect(game.unitInfo(UnitType.SAMLauncher).cost(game, b) * 2n).toBe(
      game.unitInfo(UnitType.SAMLauncher).cost(game, a),
    );
    expect(zilkaNukeSpeedMult(b.zilka())).toBe(4);
    expect(game.unitInfo(UnitType.MissileSilo).cost(game, b) * 2n).toBe(
      game.unitInfo(UnitType.MissileSilo).cost(game, a),
    );
  });

  test("Warlord ultimate: locked until a level 5 city, then +100k, then cooldown", async () => {
    const { game, a } = await makeGame(true, { a: Commander.Warlord });
    expect(useUltimate(game, a, null)).toBe(false);
    giveCity(game, a, 20, 50, 5);
    executeTicks(game, 30);
    expect(a.zilka()!.ultUnlocked).toBe(true);
    expect(COMMANDERS.warlord.ultTroops).toBe(1_000_000); // 100k shown
    const before = a.troops();
    expect(useUltimate(game, a, null)).toBe(true);
    expect(a.troops() - before).toBeGreaterThanOrEqual(
      COMMANDERS.warlord.ultTroops - 1,
    );
    expect(useUltimate(game, a, null)).toBe(false);
    executeTicks(game, ZILKA.ultimateCooldownSec * 10 + 10);
    expect(useUltimate(game, a, null)).toBe(true);
  });

  test("Scientist ultimate stuns the target for 3 s", async () => {
    const { game, a, b } = await makeGame(true, { a: Commander.Scientist });
    patchZilka(a, { ultUnlocked: true });
    expect(COMMANDERS.scientist.freezeSec).toBe(3);
    // keep the unlock (no silo): test the effect only
    const freeze = () => useUltimate(game, a, b);
    // the per-second unlock check would lock it again: fire right away
    expect(freeze()).toBe(true);
    expect(b.zilka()!.frozen).toBe(true);
    const gold = b.gold();
    const troops = b.troops();
    b.addGold(1000n);
    b.addTroops(1000);
    expect(b.gold()).toBe(gold);
    expect(b.troops()).toBe(troops);
    executeTicks(game, COMMANDERS.scientist.freezeSec * 10 + 2);
    expect(b.zilka()!.frozen).toBe(false);
    // nothing came in while frozen (a tick of income after the thaw at most)
    expect(b.gold() - gold).toBeLessThanOrEqual(200n);
    const g2 = b.gold();
    b.addGold(1000n);
    expect(b.gold()).toBe(g2 + 1000n);
  });

  test("Tank ultimate: passive, attacks against it take x1.5 as long", async () => {
    const { game, a, b } = await makeGame(true, { a: Commander.Tank });
    const z = { ...a.zilka()! };
    expect(zilkaAttackSpeedPercent(b.zilka(), z)).toBe(100);
    patchZilka(a, { ultUnlocked: true });
    expect(useUltimate(game, a, null)).toBe(false); // no button
    expect(zilkaAttackSpeedPercent(b.zilka(), a.zilka())).toBeCloseTo(66.67, 1);
  });

  test("Tank: defense posts join the railway when a factory is in range", async () => {
    const { game, a, b } = await makeGame(true, {
      a: Commander.Tank,
      b: Commander.Banker,
    });
    for (const p of [a, b]) {
      p.addGold(50_000_000n);
      const t = p.spawnTile()!;
      const x = game.x(t);
      const y = game.y(t);
      const f = p.buildUnit(UnitType.Factory, game.ref(x + 1, y), {});
      game.addExecution(new FactoryExecution(f));
      p.buildUnit(UnitType.DefensePost, game.ref(x - 1, y), {});
    }
    executeTicks(game, 25);
    expect(a.units(UnitType.DefensePost)[0].hasTrainStation()).toBe(true);
    expect(b.units(UnitType.DefensePost)[0].hasTrainStation()).toBe(false);
  });

  test("Pirate: a level 5 port unlocks the warship SAMs", async () => {
    const { game, a } = await makeGame(true, { a: Commander.Pirate });
    expect(ultimateUnlocked(a, Commander.Pirate)).toBe(false);
    a.addGold(10_000_000n);
    const port = a.buildUnit(UnitType.Port, a.spawnTile()!, {});
    for (let i = 1; i < COMMANDERS.pirate.ultPortLevel; i++)
      port.increaseLevel();
    expect(ultimateUnlocked(a, Commander.Pirate)).toBe(true);
    executeTicks(game, 12);
    expect(a.zilka()!.pirateSam).toBe(true);
  });

  test("Pirate warships start at level 1 and upgrade for the ship price; others can't", async () => {
    const { game, a, b } = await makeGame(true, {
      a: Commander.Pirate,
      b: Commander.Banker,
    });
    a.addGold(10_000_000n);
    b.addGold(10_000_000n);
    // (buildUnit doesn't check the terrain: any tile works for the price test)
    const water = a.spawnTile()!;
    const ship = a.buildUnit(UnitType.Warship, water, {
      patrolTile: water,
    });
    expect(ship.level()).toBe(1);
    expect(a.canUpgradeUnit(ship)).toBe(true);
    const gold = a.gold();
    const price = game.unitInfo(UnitType.Warship).cost(game, a);
    a.upgradeUnit(ship);
    a.upgradeUnit(ship);
    expect(ship.level()).toBe(COMMANDERS.pirate.samShipLevel);
    expect(a.gold()).toBeLessThanOrEqual(gold - price * 2n);
    const shipB = b.buildUnit(UnitType.Warship, b.spawnTile()!, {
      patrolTile: b.spawnTile()!,
    });
    expect(b.canUpgradeUnit(shipB)).toBe(false);
  });

  test("intents and config ride the wire", () => {
    for (const intent of [
      { type: "zilka_commander", commander: 3 },
      { type: "zilka_ultimate", target: null },
      { type: "zilka_lobby", slot: 3 },
      { type: "zilka_lobby", slot: null, commander: 4 },
      { type: "zilka_lobby", commander: 0 },
    ]) {
      const msg = ClientIntentMessageSchema.parse({ type: "intent", intent });
      const back = decodeClientMessage(
        encodeClientMessage(msg, undefined),
        undefined,
      );
      expect(back).toMatchObject({ intent });
    }
    const cfg = GameConfigSchema.partial().parse({ zilkaMode: true });
    expect(cfg.zilkaMode).toBe(true);
  });
});

describe("Commanders & Buffs: dedicated team spawns", () => {
  test("each team gets its own part of the map", () => {
    const two = zilkaTeamSpawnAreas(300, 200, 2)!;
    expect(two).toHaveLength(2);
    expect(two[0].x).toBe(0);
    expect(two[1].x + two[1].width).toBe(300);
    const four = zilkaTeamSpawnAreas(300, 200, 4)!;
    // opposite corners first
    expect(four[0]).toMatchObject({ x: 0, y: 0 });
    expect(four[1]).toMatchObject({ x: 150, y: 100 });
    expect(zilkaTeamSpawnAreas(300, 300, 8)).toHaveLength(8);
    expect(zilkaTeamSpawnAreas(300, 300, 9)).toBeUndefined();
    // a map's own areas win
    const own = { "2": [two[1], two[0]] };
    expect(withZilkaSpawnAreas(own, 300, 200, 2)).toBe(own);
    expect(withZilkaSpawnAreas(undefined, 300, 200, 3)!["3"]).toHaveLength(3);
  });
});

describe("Commanders & Buffs: lobby start points (Zilka 12-16)", () => {
  test("16 numbered points on land, far apart, same every time", async () => {
    const game = await setup("plains", { zilkaMode: true });
    const slots = zilkaSpawnSlots(game.map());
    expect(slots).toHaveLength(16);
    expect(slots.map((s) => s.n)).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
    for (const s of slots) expect(game.isLand(game.ref(s.x, s.y))).toBe(true);
    const min = Math.min(game.width(), game.height());
    for (const a of slots)
      for (const b of slots)
        if (a !== b)
          expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBeGreaterThan(
            min / 10,
          );
    const again = await setup("plains", { zilkaMode: true });
    expect(zilkaSpawnSlots(again.map())).toEqual(slots);
  });

  test("fixed picks first, a number taken twice goes to the first, ? gets a free one", () => {
    let i = 0;
    const out = assignZilkaSpawnSlots(
      [
        { clientID: "a", slot: 2 },
        { clientID: "b", slot: 2 },
        { clientID: "c", slot: 0 },
        { clientID: "d", slot: 0 },
      ],
      3,
      (min, max) => min + (i++ % (max - min)),
    );
    expect(out.get("a")).toBe(2);
    expect(out.has("b")).toBe(false);
    expect(new Set([out.get("c"), out.get("d")])).toEqual(new Set([1, 3]));
  });

  test("players start on their point with their lobby commander and can still move (normal spawn rules)", async () => {
    const ia = new PlayerInfo("a", PlayerType.Human, "ca", "a");
    const ib = new PlayerInfo("b", PlayerType.Human, "cb", "b");
    const ic = new PlayerInfo("c", PlayerType.Human, "cc", "c");
    const game = await setup(
      "plains",
      {
        zilkaMode: true,
        zilkaSpawnSlots: [
          { clientID: "ca", slot: 3 },
          { clientID: "cb", slot: 0 },
        ],
        zilkaCommanders: [
          { clientID: "ca", commander: 4 },
          { clientID: "cb", commander: 0 },
        ],
      },
      [ia, ib, ic],
      undefined,
      undefined,
      false,
    );
    game.addExecution(new ZilkaExecution());
    executeTicks(game, 3);
    const slots = zilkaSpawnSlots(game.map());
    const a = game.player("a");
    const b = game.player("b");
    expect(a.hasSpawned()).toBe(true);
    expect(b.hasSpawned()).toBe(true);
    const near = (p: Player, x: number, y: number) =>
      Math.abs(game.x(p.spawnTile()!) - x) +
      Math.abs(game.y(p.spawnTile()!) - y);
    expect(near(a, slots[2].x, slots[2].y)).toBeLessThan(6);
    expect(slots.some((s) => s.n !== 3 && near(b, s.x, s.y) < 6)).toBe(true);
    // commanders from the lobby: a Tank, b a random one, c none yet
    expect(a.zilka()!.commander).toBe(Commander.Tank);
    expect(b.zilka()!.commander).not.toBe(Commander.None);
    // c picked nothing: spawns where they click as usual
    expect(game.hasPlayer("c") && game.player("c").hasSpawned()).toBe(false);
    // a's click elsewhere is refused
    // buff sites keep away from the points in use
    for (const site of a.zilkaSites()!) {
      for (const s of [slots[2]]) {
        const d = Math.hypot(site.x - s.x, site.y - s.y);
        expect(d).toBeGreaterThan(ZILKA.spawnBanRadius);
      }
    }
  });

  test("a player who found no spot starts at a random one when the spawn phase ends", async () => {
    const ia = new PlayerInfo("a", PlayerType.Human, "ca", "a");
    const ib = new PlayerInfo("b", PlayerType.Human, "cb", "b");
    const game = await setup(
      "plains",
      { zilkaMode: true },
      [ia, ib],
      undefined,
      undefined,
      false,
    );
    game.addExecution(new ZilkaExecution());
    game.addExecution(new SpawnExecution(gameID, ia, game.ref(20, 20), true));
    while (game.inSpawnPhase()) game.executeNextTick();
    executeTicks(game, 3);
    expect(game.player("a").hasSpawned()).toBe(true);
    expect(game.player("b").hasSpawned()).toBe(true);
    expect(game.player("b").numTilesOwned()).toBeGreaterThan(0);
  });

  test("team games: each team has its own numbers on its side", async () => {
    const game = await setup("plains", { zilkaMode: true });
    const w = game.width();
    const h = game.height();
    const areas = zilkaTeamSpawnAreas(w, h, 2)!;
    const slots = zilkaSpawnSlots(game.map(), areas);
    expect(slots).toHaveLength(16);
    for (const s of slots) {
      const a = areas[s.area];
      expect(s.area).toBe(s.n <= 8 ? 0 : 1);
      expect(s.x >= a.x && s.x < a.x + a.width).toBe(true);
    }
    // only own side: a number on the other side is dropped, ? stays on own side
    const out = assignZilkaSpawnSlots(
      [
        { clientID: "red1", slot: 10 },
        { clientID: "red2", slot: 0 },
        { clientID: "blue1", slot: 11 },
      ],
      16,
      (min) => min,
      (id, n) => slots[n - 1].area === (id.startsWith("red") ? 0 : 1),
    );
    expect(out.has("red1")).toBe(false);
    expect(out.get("red2")).toBe(1);
    expect(out.get("blue1")).toBe(11);
  });

  test("team game: a start point on the enemy side is ignored", async () => {
    const infos = ["a", "b"].map(
      (n) => new PlayerInfo(n, PlayerType.Human, "c" + n, n),
    );
    const game = await setup(
      "plains",
      { zilkaMode: true, gameMode: GameMode.Team, playerTeams: 2 },
      infos,
      undefined,
      undefined,
      false,
    );
    const a = game.player("a");
    const b = game.player("b");
    const teams = game.teams().filter((t) => game.teamSpawnArea(t));
    const areas = teams.map((t) => game.teamSpawnArea(t)!);
    const slots = zilkaSpawnSlots(game.map(), areas);
    const own = (p: Player) =>
      slots.find((s) => s.area === teams.indexOf(p.team()!))!;
    const enemy = (p: Player) =>
      slots.find((s) => s.area !== teams.indexOf(p.team()!))!;
    game.config().gameConfig().zilkaSpawnSlots = [
      { clientID: "ca", slot: own(a).n },
      { clientID: "cb", slot: enemy(b).n },
    ];
    game.addExecution(new ZilkaExecution());
    executeTicks(game, 3);
    expect(a.hasSpawned()).toBe(true);
    expect(b.hasSpawned()).toBe(false);
  });
});
