import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  Config,
  NukeMagnitude,
} from "@openfront/engine-lib/configuration/Config";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { NationAllianceBehavior } from "@openfront/engine/execution/nation/NationAllianceBehavior";
import { NationAttackBehavior } from "@openfront/engine/execution/nation/NationAttackBehavior";
import { NationEmojiBehavior } from "@openfront/engine/execution/nation/NationEmojiBehavior";
import { NationNukeBehavior } from "@openfront/engine/execution/nation/NationNukeBehavior";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { TestConfig } from "./util/TestConfig";

class RealNukeRadiusConfig extends TestConfig {
  nukeMagnitudes(unitType: UnitType): NukeMagnitude {
    return Config.prototype.nukeMagnitudes.call(this, unitType);
  }
}

function conquerRect(game: Game, p: Player, x0: number, x1: number) {
  for (let x = x0; x < x1; x++) {
    for (let y = 0; y < 200; y++) p.conquer(game.ref(x, y));
  }
}

// TRAINER.PRO 1v1 on the all-land map: our bot left, the human right.
async function trainerGame(gold: bigint) {
  const game = await setup(
    "big_plains",
    { difficulty: Difficulty.Impossible, trainerBotName: "Teamstats.PRO" },
    [
      new PlayerInfo("bot", PlayerType.Nation, null, "bot_id"),
      new PlayerInfo("human", PlayerType.Human, null, "human_id"),
    ],
    undefined,
    RealNukeRadiusConfig,
  );
  const bot = game.player("bot_id");
  const human = game.player("human_id");
  conquerRect(game, bot, 0, 100);
  conquerRect(game, human, 100, 200);
  bot.buildUnit(UnitType.MissileSilo, game.ref(5, 5), {});
  bot.addGold(gold);
  const random = () => new PseudoRandom(1);
  const emoji = new NationEmojiBehavior(random(), game, bot);
  const alliance = new NationAllianceBehavior(random(), game, bot, emoji);
  const attack = new NationAttackBehavior(
    random(),
    game,
    bot,
    0.5,
    0.3,
    0.2,
    alliance,
    emoji,
    {} as never,
  );
  const nukes = new NationNukeBehavior(random(), game, bot, attack, emoji);
  return { game, bot, human, nukes, alliance };
}

function bombs(game: Game, bot: Player, type: UnitType) {
  for (let i = 0; i < 3; i++) game.executeNextTick();
  return bot.units(type);
}

describe("TRAINER.PRO bot", () => {
  test("nukes the opponent's missile silo", async () => {
    const { game, bot, human, nukes } = await trainerGame(5_000_000n);
    const silo = human.buildUnit(UnitType.MissileSilo, game.ref(180, 150), {});
    nukes.maybeSendNuke();
    const sent = bombs(game, bot, UnitType.AtomBomb);
    expect(sent).toHaveLength(1);
    expect(sent[0].targetTile()).toBe(silo.tile());
  });

  test("hydrogen bomb on the most cities once it has 5M gold and they have no silo", async () => {
    const { game, bot, human, nukes } = await trainerGame(5_000_000n);
    human.buildUnit(UnitType.City, game.ref(190, 20), {});
    for (const [x, y] of [
      [150, 150],
      [152, 152],
      [148, 151],
    ]) {
      human.buildUnit(UnitType.City, game.ref(x, y), {});
    }
    nukes.maybeSendNuke();
    const sent = bombs(game, bot, UnitType.HydrogenBomb);
    expect(sent).toHaveLength(1);
    const target = sent[0].targetTile()!;
    expect(game.x(target)).toBeLessThan(160);
    expect(game.y(target)).toBeGreaterThan(140);
  });

  test("no hydrogen bomb below 5M gold", async () => {
    const { game, bot, human, nukes } = await trainerGame(4_000_000n);
    human.buildUnit(UnitType.City, game.ref(150, 150), {});
    nukes.maybeSendNuke();
    expect(bombs(game, bot, UnitType.HydrogenBomb)).toHaveLength(0);
    expect(bot.units(UnitType.AtomBomb)).toHaveLength(0);
  });

  test("rejects every alliance request", async () => {
    const { game, bot, human, alliance } = await trainerGame(0n);
    for (let i = 0; i < 200; i++) game.executeNextTick();
    const request = human.createAllianceRequest(bot);
    expect(request).not.toBeNull();
    alliance.handleAllianceRequests();
    expect(bot.isAlliedWith(human)).toBe(false);
    expect(bot.incomingAllianceRequests()).toHaveLength(0);
  });
});

describe("TRAINER.PRO bot boats", () => {
  test("boats far across the water to free land", async () => {
    const game = await setup(
      "world",
      { difficulty: Difficulty.Impossible, trainerBotName: "Teamstats.PRO" },
      [new PlayerInfo("bot", PlayerType.Nation, null, "bot_id")],
    );
    const bot = game.player("bot_id");
    // A small coastal patch
    let shore = -1;
    game.forEachTile((t) => {
      if (shore < 0 && game.isShore(t) && game.isLand(t)) shore = t;
    });
    const sx = game.x(shore);
    const sy = game.y(shore);
    for (let x = sx - 3; x <= sx + 3; x++) {
      for (let y = sy - 3; y <= sy + 3; y++) {
        if (game.isValidCoord(x, y) && game.isLand(game.ref(x, y))) {
          bot.conquer(game.ref(x, y));
        }
      }
    }
    bot.addTroops(100_000);
    const random = () => new PseudoRandom(1);
    const emoji = new NationEmojiBehavior(random(), game, bot);
    const alliance = new NationAllianceBehavior(random(), game, bot, emoji);
    const attack = new NationAttackBehavior(
      random(),
      game,
      bot,
      0.5,
      0.3,
      0.2,
      alliance,
      emoji,
      {} as never,
    );
    attack.maybeAttack();
    for (let i = 0; i < 3; i++) game.executeNextTick();
    const boats = bot.units(UnitType.TransportShip);
    expect(boats.length).toBeGreaterThan(0);
    // Sent far from home, not just to the next coast
    const far = boats.some(
      (b) =>
        b.targetTile() !== undefined &&
        game.manhattanDist(shore, b.targetTile()!) > 50,
    );
    expect(far).toBe(true);
  });
});
