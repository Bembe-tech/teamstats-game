import {
  Difficulty,
  GameMapSize,
  GameMode,
  GameType,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import {
  GameUpdateType,
  WinUpdate,
} from "@openfront/engine-api/game/GameUpdates";
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import { GameConfig, GameStartInfo } from "@openfront/engine-api/Schemas";
import { commanderKey } from "@openfront/engine-lib/game/ZilkaMode";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { simpleHash } from "@openfront/engine-lib/Util";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { Executor } from "@openfront/engine/execution/ExecutionManager";
import { createGame } from "@openfront/engine/game/GameImpl";
import { createNationsForGame } from "@openfront/engine/game/NationCreation";
import { GameRunner } from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
/**
 * TeamStats.Pro "Commanders & Buffs" (zilkaMode, created by Zilka) sim:
 * nations only (each gets a random commander), FFA. Prints buff site
 * captures, The State, ultimates fired and the final standings by commander.
 *
 *   npx tsx tests/perf/fullgame/ZilkaSim.ts --map europe --nations 12 \
 *        --minutes 30 --seeds 2
 */
import path from "path";
import { fileURLToPath } from "url";
import { NodeGameMapLoader } from "./NodeGameMapLoader";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}
const MAP = arg("map", "europe");
const NATIONS = parseInt(arg("nations", "12"), 10);
const SEEDS = parseInt(arg("seeds", "1"), 10);
const MINUTES = parseInt(arg("minutes", "30"), 10);
const SEED0 = parseInt(arg("seed0", "1"), 10);
const BOTS = parseInt(arg("bots", "100"), 10);

async function runOne(seed: string) {
  const key = Object.keys(GameMapType).find(
    (k) => k.toLowerCase() === MAP.toLowerCase(),
  )!;
  const gameConfig: GameConfig = {
    gameMap: GameMapType[key as keyof typeof GameMapType],
    gameMapSize: GameMapSize.Normal,
    gameMode: GameMode.FFA,
    gameType: GameType.Private,
    difficulty: Difficulty.Hard,
    nations: NATIONS,
    donateGold: false,
    donateTroops: false,
    bots: BOTS,
    infiniteGold: false,
    infiniteTroops: false,
    instantBuild: false,
    randomSpawn: false,
    zilkaMode: true,
  };
  const gameStart = {
    gameID: seed,
    lobbyCreatedAt: 0,
    config: gameConfig,
    players: [],
  } as unknown as GameStartInfo;
  const config = new EngineConfig(gameConfig, false);
  (
    config as unknown as { percentageTilesOwnedToWinTenths(): number }
  ).percentageTilesOwnedToWinTenths = () => 1010;
  const { loadTerrainMap } = (await import(
    `../../../packages/engine-lib/src/game/TerrainMapLoader.ts?game=${seed}`
  )) as typeof import("@openfront/engine-lib/game/TerrainMapLoader");
  const terrain = await loadTerrainMap(
    await loadMapFiles(
      new NodeGameMapLoader(path.join(ROOT, "resources/maps")),
      gameConfig.gameMap,
      gameConfig.gameMapSize,
    ),
  );
  const random = new PseudoRandom(simpleHash(seed));
  const nations = createNationsForGame(
    gameStart,
    terrain.nations,
    terrain.additionalNations,
    0,
    random,
  );
  const game = createGame(
    [],
    nations,
    terrain.gameMap,
    terrain.miniGameMap,
    config,
    terrain.teamGameSpawnAreas,
  );
  let winner = "none";
  const runner = new GameRunner(
    game,
    new Executor(game, seed, "NONE0000"),
    (gu) => {
      if ("errMsg" in gu) throw new Error(gu.errMsg);
      for (const w of gu.updates[GameUpdateType.Win] as WinUpdate[]) {
        winner = JSON.stringify(w.winner);
      }
    },
  );
  runner.init();
  const seenSites = new Map<number, string>();
  const captures: string[] = [];
  const ults = new Map<string, number>();
  const lastReady = new Map<string, number>();
  const t0 = performance.now();
  let turn = 0;
  for (let i = 0; i < MINUTES * 600 + 600 && winner === "none"; i++) {
    runner.addTurn({ turnNumber: turn++, intents: [] });
    runner.executeNextTick();
    if (game.inSpawnPhase() || game.ticks() % 10 !== 0) continue;
    const any = game.players().find((p) => p.zilkaSites() !== null);
    for (const s of any?.zilkaSites() ?? []) {
      const prev = seenSites.get(s.id);
      if (prev === undefined) {
        seenSites.set(s.id, "spawned");
        if (s.kind === "state") {
          const ranked = game
            .players()
            .filter((p) => p.type() !== PlayerType.Bot)
            .sort((a, b) => b.numTilesOwned() - a.numTilesOwned());
          const rank = ranked.findIndex((p) => p === game.owner(s.tile)) + 1;
          captures.push(
            `${Math.floor(game.elapsedGameSeconds() / 60)}m STATE appears on the land of #${rank}, sizes ${ranked
              .slice(0, 3)
              .map((p) => p.displayName() + " " + p.numTilesOwned())
              .join(", ")}`,
          );
        }
      }
      if (s.holder !== 0 && prev !== `held:${s.holder}`) {
        seenSites.set(s.id, `held:${s.holder}`);
        const p = game.playerBySmallID(s.holder) as never as {
          displayName(): string;
        };
        captures.push(
          `${Math.floor(game.elapsedGameSeconds() / 60)}m ${s.kind}#${s.id} -> ${p.displayName()}`,
        );
      }
    }
    for (const p of game.players()) {
      const z = p.zilka();
      if (z === null) continue;
      if (z.stateOn && !captures.some((c) => c.includes(`STATE ${p.id()}`))) {
        captures.push(
          `${Math.floor(game.elapsedGameSeconds() / 60)}m STATE ${p.id()} ${p.displayName()}`,
        );
      }
      const prev = lastReady.get(p.id()) ?? 0;
      if (z.ultReadyTick !== prev) {
        lastReady.set(p.id(), z.ultReadyTick);
        const key = commanderKey(z.commander);
        ults.set(key, (ults.get(key) ?? 0) + 1);
      }
    }
  }
  const standings = game
    .players()
    .filter((p) => p.type() === PlayerType.Nation)
    .sort((a, b) => b.numTilesOwned() - a.numTilesOwned())
    .map(
      (p) =>
        `${p.displayName()}[${commanderKey(p.zilka()?.commander ?? 0)}${p.zilka()?.ultUnlocked ? "*" : ""}${p.zilka()?.pirateSam ? " SAM" : ""}] ${p.isAlive() ? p.numTilesOwned() : "dead"} ${[
          "City",
          "Port",
          "Factory",
          "Missile Silo",
          "SAM Launcher",
          "Defense Post",
          "Radar",
          "Warship",
        ]
          .map((t) => {
            const u = p.units(t as never);
            return u.length
              ? `${t.split(" ")[0]}${u.length}/L${Math.max(...u.map((x) => x.level()))}`
              : "";
          })
          .filter(Boolean)
          .join(" ")}`,
    );
  console.log(
    JSON.stringify(
      {
        seed,
        minutes: Math.round(game.elapsedGameSeconds() / 60),
        wallS: Math.round((performance.now() - t0) / 1000),
        sitesSpawned: seenSites.size,
        captures,
        ultimatesFired: Object.fromEntries(ults),
        standings,
      },
      null,
      1,
    ),
  );
}

for (let s = SEED0; s < SEED0 + SEEDS; s++) await runOne(`zilka${s}`);
