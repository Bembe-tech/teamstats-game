// 2v2 against two of our bots (TrainerDuo.ts), on the real map with the settings of teamstats/trainer-duo.cjs.
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  DonateEventUpdate,
  GameUpdateType,
} from "@openfront/engine-api/game/GameUpdates";
import { GameStartInfo } from "@openfront/engine-api/Schemas";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import {
  duoArmy,
  duoEnemies,
  duoKeep,
  duoPartner,
  duoTarget,
} from "@openfront/engine/execution/nation/TrainerDuo";
import { trainerOpponentOf } from "@openfront/engine/execution/nation/TrainerPolicy";
import { Game, Player } from "@openfront/engine/game/Game";
import { createGameRunner, GameRunner } from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import { createRequire } from "module";
import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { NodeGameMapLoader } from "./perf/fullgame/NodeGameMapLoader";
import { trainerConfig } from "./util/TrainerMatch";

const require = createRequire(import.meta.url);
const { duoConfig } = require("../teamstats/trainer-duo.cjs");
const numbers = require("../teamstats/trainer-bot.json").maps.Australia;
const CLIENTS = ["PLAYER01", "PLAYER02"];

async function match(config: object, clients: string[]) {
  const info = {
    gameID: "duoTest1",
    lobbyCreatedAt: 0,
    config,
    players: clients.map((clientID, i) => ({
      clientID,
      username: `Human${i}`,
      clanTag: null,
    })),
  } as unknown as GameStartInfo;
  let error = "";
  const donations: DonateEventUpdate[] = [];
  const runner = await createGameRunner(
    info,
    undefined,
    await loadMapFiles(
      new NodeGameMapLoader(path.join(__dirname, "../resources/maps")),
      info.config.gameMap,
      info.config.gameMapSize,
    ),
    (u) => {
      if ("errMsg" in u) error = u.errMsg;
      else donations.push(...u.updates[GameUpdateType.DonateEvent]);
    },
  );
  let turnNumber = 0;
  const step = (intents: object[] = []) => {
    runner.addTurn({ turnNumber: turnNumber++, intents } as never);
    runner.executeNextTick();
    expect(error).toBe("");
  };
  return { runner, step, donations };
}
/** Both players spawn next to each other in the middle, where everybody starts. */
function spawns(game: Game, clients: string[]) {
  return clients.map((clientID, i) => {
    let tile = game.ref(
      Math.floor(game.width() * (0.48 + i * 0.06)),
      Math.floor(game.height() * 0.5),
    );
    while (!game.isLand(tile) || game.hasOwner(tile)) tile++;
    return { type: "spawn", tile, clientID };
  });
}

describe("two players against two bots", () => {
  let runner: GameRunner;
  let step: (intents?: object[]) => void;
  let donations: DonateEventUpdate[];
  let game: Game;
  let bots: Player[];
  let humans: Player[];

  beforeAll(async () => {
    ({ runner, step, donations } = await match(
      duoConfig("Australia", true, { numbers }),
      CLIENTS,
    ));
    game = runner.game;
    for (let i = 0; i < 5; i++) step();
    step(spawns(game, CLIENTS));
    while (game.inSpawnPhase()) step();
    step();
    const all = game.allPlayers();
    bots = all.filter((p) => p.type() === PlayerType.Nation);
    humans = all.filter((p) => p.type() === PlayerType.Human);
  }, 60_000);

  it("is two named bots on one team, both on the map and apart", () => {
    expect(bots.map((p) => p.name())).toEqual(["Gucio 1", "Gucio 2"]);
    expect(humans).toHaveLength(2);
    expect(bots[0].isOnSameTeam(bots[1])).toBe(true);
    expect(humans[0].isOnSameTeam(humans[1])).toBe(true);
    expect(bots[0].isOnSameTeam(humans[0])).toBe(false);
    for (const p of [...bots, ...humans]) expect(p.hasSpawned()).toBe(true);
    const reach = Math.min(game.width(), game.height()) / 12;
    const apart = (a: Player, b: Player) =>
      Math.sqrt(game.euclideanDistSquared(a.spawnTile()!, b.spawnTile()!));
    expect(apart(bots[0], bots[1])).toBeGreaterThan(reach * 1.5);
    for (const b of bots)
      for (const h of humans) expect(apart(b, h)).toBeGreaterThan(reach);
  });

  it("knows the partner and only fights the players", () => {
    for (const [i, b] of bots.entries()) {
      expect(duoPartner(game, b)).toBe(bots[1 - i]);
      expect(duoEnemies(game, b)).toEqual(humans);
      expect(humans).toContain(duoTarget(game, b));
      expect(trainerOpponentOf(game, b)).toBe(duoTarget(game, b));
    }
  });

  it("plays on without ever attacking the partner, and helps it when it is overrun", () => {
    for (let i = 0; i < 900; i++) {
      step();
      for (const [k, b] of bots.entries())
        expect(
          b.outgoingAttacks().some((a) => a.target() === bots[1 - k]),
        ).toBe(false);
    }
    for (const b of bots) expect(b.numTilesOwned()).toBeGreaterThan(1000);
    // a player next to one of the bots goes all in: the other one sends troops
    const pair = bots.flatMap((b, k) =>
      humans
        .filter((h) => h.sharesBorderWith(b))
        .map((h) => ({ b, h, other: bots[1 - k] })),
    )[0];
    expect(pair).toBeDefined();
    const { b, h, other } = pair;
    b.removeTroops(b.troops() * 0.95);
    h.addTroops(b.troops() * 4);
    game.addExecution(new AttackExecution(h.troops() * 0.9, h, b.id()));
    other.addTroops(game.config().maxTroops(other) * 0.5);
    donations.length = 0;
    for (let i = 0; i < 40; i++) step();
    expect(donations).toContainEqual(
      expect.objectContaining({
        donationType: "troops",
        senderId: other.id(),
        recipientId: b.id(),
      }),
    );
  }, 60_000);

  it("ends when both of a side are gone", () => {
    for (const h of humans) {
      for (const t of [...h.tiles()]) bots[0].conquer(t);
    }
    for (let i = 0; i < 20 && game.getWinner() === null; i++) step();
    expect(game.getWinner()).toBe("Nations");
  });
});

it("changes nothing in a 1v1", async () => {
  const { runner, step } = await match(trainerConfig("Australia", true), [
    CLIENTS[0],
  ]);
  const { game } = runner;
  for (let i = 0; i < 5; i++) step();
  step(spawns(game, [CLIENTS[0]]));
  while (game.inSpawnPhase()) step();
  step();
  const bot = game.players().find((p) => p.type() === PlayerType.Nation)!;
  const human = game.players().find((p) => p.type() === PlayerType.Human)!;
  expect(bot.name()).toBe("Teamstats.PRO");
  expect(trainerOpponentOf(game, bot)).toBe(human);
  expect(duoPartner(game, bot)).toBeNull();
  expect(duoArmy(game, bot, human)).toBe(human.troops());
  expect(duoKeep(game, bot, human)).toBe(0);
}, 60_000);
