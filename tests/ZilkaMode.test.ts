// TeamStats.Pro "Commanders & Buffs" (zilkaMode, created by Zilka): buff
// sites (capture the flag), The State, commanders and their ultimates.
import { CityExecution } from "@openfront/engine/execution/CityExecution";
import { SpawnExecution } from "@openfront/engine/execution/SpawnExecution";
import {
  ZilkaExecution,
  patchZilka,
  useUltimate,
} from "@openfront/engine/execution/ZilkaExecution";
import {
  ZilkaCommanderExecution,
  pickCommander,
} from "@openfront/engine/execution/ZilkaIntentExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { PlayerInfo, PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { COMMANDERS, Commander, ZILKA } from "@openfront/engine-lib/game/ZilkaMode";
import { GameConfigSchema, GameID } from "@openfront/engine-api/Schemas";
import { ClientIntentMessageSchema } from "@openfront/shared/WireSchemas";
import { decodeClientMessage, encodeClientMessage } from "@openfront/shared/ZbinWire";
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
    expect(game.unitInfo(UnitType.Warship).cost(game, b)).toBe(100_000n);
    // both pay half for a port (Banker: building, Pirate: port)
    expect(game.unitInfo(UnitType.Port).cost(game, b)).toBe(
      game.unitInfo(UnitType.Port).cost(game, a),
    );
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

  test("buff sites appear after 5 minutes and the tile owner captures them", async () => {
    const { game, a } = await makeGame(true);
    expect(a.zilkaSites() ?? []).toHaveLength(0);
    executeTicks(game, ZILKA.firstSiteSec * 10 + 10);
    const sites = a.zilkaSites()!;
    expect(sites.length).toBeGreaterThanOrEqual(2);
    expect(sites.some((s) => s.kind === "refinery")).toBe(true);
    expect(sites.some((s) => s.kind === "barracks")).toBe(true);
    // give player a the refinery tile and wait for the capture
    const ref = sites.find((s) => s.kind === "refinery")!;
    const base = game.config().goldAdditionRate(a);
    a.conquer(ref.tile);
    executeTicks(game, (ZILKA.captureHoldSec + 2) * 10);
    const now = a.zilkaSites()!.find((s) => s.id === ref.id)!;
    expect(now.holder).toBe(a.smallID());
    expect(a.zilka()!.refinery).toBe(true);
    expect(game.config().goldAdditionRate(a)).toBe(
      base * BigInt(ZILKA.refineryGoldMult),
    );
    // it moves away after its life time
    executeTicks(game, ZILKA.siteLifeSec * 10);
    expect(a.zilkaSites()!.some((s) => s.id === ref.id)).toBe(false);
    expect(a.zilka()!.refinery).toBe(false);
  });

  test("an uncaptured site is gone after the capture window", async () => {
    const { game, a } = await makeGame(true);
    executeTicks(game, ZILKA.firstSiteSec * 10 + 10);
    const free = a.zilkaSites()!.filter((s) => game.ownerID(s.tile) === 0);
    executeTicks(game, (ZILKA.captureWindowSec + 2) * 10);
    for (const s of free) {
      if (game.ownerID(s.tile) !== 0) continue;
      expect(a.zilkaSites()!.some((x) => x.id === s.id)).toBe(false);
    }
  });

  test("Tank: cheaper defense posts, Scientist: cheaper silos", async () => {
    const { game, a, b } = await makeGame(true, {
      a: Commander.Tank,
      b: Commander.Scientist,
    });
    expect(game.unitInfo(UnitType.DefensePost).cost(game, a) * 2n).toBe(
      game.unitInfo(UnitType.DefensePost).cost(game, b),
    );
    expect(game.unitInfo(UnitType.MissileSilo).cost(game, b) * 2n).toBe(
      game.unitInfo(UnitType.MissileSilo).cost(game, a),
    );
  });

  test("Warlord ultimate: locked until a level 5 city, then +250k, then cooldown", async () => {
    const { game, a } = await makeGame(true, { a: Commander.Warlord });
    expect(useUltimate(game, a, null)).toBe(false);
    giveCity(game, a, 20, 50, 5);
    executeTicks(game, 30);
    expect(a.zilka()!.ultUnlocked).toBe(true);
    const before = a.troops();
    expect(useUltimate(game, a, null)).toBe(true);
    expect(a.troops() - before).toBeGreaterThanOrEqual(
      COMMANDERS.warlord.ultTroops - 1,
    );
    expect(useUltimate(game, a, null)).toBe(false);
    executeTicks(game, ZILKA.ultimateCooldownSec * 10 + 10);
    expect(useUltimate(game, a, null)).toBe(true);
  });

  test("Scientist ultimate freezes the target for 10 s", async () => {
    const { game, a, b } = await makeGame(true, { a: Commander.Scientist });
    patchZilka(a, { ultUnlocked: true });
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

  test("Tank ultimate: shield with defending troops", async () => {
    const { game, a } = await makeGame(true, { a: Commander.Tank });
    patchZilka(a, { ultUnlocked: true });
    expect(useUltimate(game, a, null)).toBe(true);
    expect(a.zilka()!.shieldOn).toBe(true);
    expect(a.zilka()!.lockedTroops).toBe(COMMANDERS.tank.shieldTroops);
    executeTicks(game, COMMANDERS.tank.shieldSec * 10 + 2);
    expect(a.zilka()!.shieldOn).toBe(false);
    expect(a.zilka()!.lockedTroops).toBe(0);
  });

  test("intents and config ride the wire", () => {
    for (const intent of [
      { type: "zilka_commander", commander: 3 },
      { type: "zilka_ultimate", target: null },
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
