/**
 * TeamStats.Pro "Strong nations" sim: two teams of nations (Red vs Blue) on
 * one map. Red can play with the strong team AI (StrongNationBehavior), Blue
 * with the normal nation AI, so the sim shows how much stronger the new AI
 * is. Win = the normal team land win, or the last team alive; on timeout the
 * team with more land wins.
 *
 *   npx tsx tests/perf/fullgame/StrongSim.ts --maps europe,world --size 4 \
 *        --seeds 3 [--minutes 40] [--bots 400] [--red strong|normal] \
 *        [--blue strong|normal] [--difficulty Hard] [--params '{"attackTrigger":0.6}']
 *
 * One JSON line per game, then a summary line.
 */
import path from "path";
import { fileURLToPath } from "url";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import { Executor } from "@openfront/engine/execution/ExecutionManager";
import {
  STRONG_AI,
  setStrongNationOverride,
} from "@openfront/engine/execution/nation/StrongNationBehavior";
import { ColoredTeams, Difficulty, GameMapSize, GameMode, GameType, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import { createGame } from "@openfront/engine/game/GameImpl";
import { GameUpdateType, WinUpdate } from "@openfront/engine-api/game/GameUpdates";
import { createNationsForGame } from "@openfront/engine/game/NationCreation";
import { GameRunner } from "@openfront/engine/GameRunner";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { GameConfig, GameStartInfo } from "@openfront/engine-api/Schemas";
import { simpleHash } from "@openfront/engine-lib/Util";
import { NodeGameMapLoader } from "./NodeGameMapLoader";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}
const MAPS = arg("maps", "europe").split(",");
const SIZE = parseInt(arg("size", "4"), 10);
const SEEDS = parseInt(arg("seeds", "3"), 10);
const SEED0 = parseInt(arg("seed0", "1"), 10);
const MINUTES = parseInt(arg("minutes", "40"), 10);
const BOTS = parseInt(arg("bots", "400"), 10);
const RED = arg("red", "strong");
const BLUE = arg("blue", "normal");
// Handicap: Blue nations get this troop cap multiplier (1.25 = Impossible-like)
const BLUE_BUFF = parseFloat(arg("blue-buff", "1"));
const TRACE = process.argv.includes("--trace");
const DIFF = arg("difficulty", "Hard") as keyof typeof Difficulty;
if (process.argv.includes("--params")) {
  Object.assign(STRONG_AI, JSON.parse(arg("params", "{}")));
}

export interface SimResult {
  seed: string;
  map: string;
  winner: string;
  how: string;
  minutes: number;
  redAlive: number;
  blueAlive: number;
  redLandPct: number;
  blueLandPct: number;
  landAt: Record<string, string>;
  /** Bombs launched/landed per team: abomb, hbomb, SAM kills. */
  bombs: string;
  wallS: number;
}

export async function runStrongGame(
  map: string,
  seed: string,
): Promise<SimResult> {
  const key = Object.keys(GameMapType).find(
    (k) => k.toLowerCase() === map.toLowerCase(),
  )!;
  const gameConfig: GameConfig = {
    gameMap: GameMapType[key as keyof typeof GameMapType],
    gameMapSize: GameMapSize.Normal,
    gameMode: GameMode.Team,
    playerTeams: 2,
    gameType: GameType.Private,
    difficulty: Difficulty[DIFF],
    nations: SIZE * 2,
    donateGold: true,
    donateTroops: true,
    bots: BOTS,
    infiniteGold: false,
    infiniteTroops: false,
    instantBuild: false,
    randomSpawn: false,
    // --tactics-impossible: the real mode (Impossible tactics for every
    // nation, troops like humans)
    ...(process.argv.includes("--tactics-impossible")
      ? { difficulty: Difficulty.Impossible, strongNations: true }
      : {}),
  };
  const gameStart: GameStartInfo = {
    gameID: seed,
    lobbyCreatedAt: 0,
    config: gameConfig,
    players: [],
  } as never;
  const config = new EngineConfig(gameConfig, false);
  if (BLUE_BUFF !== 1) {
    const orig = config.maxTroops.bind(config);
    config.maxTroops = (p) =>
      orig(p) *
      (p.type() === PlayerType.Nation &&
      (p as unknown as { team(): string | null }).team() === ColoredTeams.Blue
        ? BLUE_BUFF
        : 1);
  }
  const { loadTerrainMap } = (await import(
    `../../../packages/engine-lib/src/game/TerrainMapLoader.ts?game=${seed}`
  )) as typeof import("@openfront/engine-lib/game/TerrainMapLoader");
  const terrain = await loadTerrainMap(
    await loadMapFiles(new NodeGameMapLoader(path.join(ROOT, "resources/maps")), gameConfig.gameMap, gameConfig.gameMapSize),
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
  setStrongNationOverride((p) =>
    p.team() === ColoredTeams.Red ? RED === "strong" : BLUE === "strong",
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

  const teamOf = (t: string) =>
    game
      .allPlayers()
      .filter((p) => p.type() === PlayerType.Nation && p.team() === t);
  const land = (t: string) =>
    teamOf(t).reduce((a, p) => a + p.numTilesOwned(), 0);
  const alive = (t: string) => teamOf(t).filter((p) => p.isAlive()).length;

  const landAt: Record<string, string> = {};
  // Nukes seen in the air per team, and enemy SAMs destroyed
  const seenNukes = new Set<number>();
  const nukeCount: Record<string, Record<string, number>> = {};
  const samIds = new Map<number, string>();
  const t0 = performance.now();
  let turn = 0;
  let how = "win";
  for (let i = 0; winner === "none"; i++) {
    runner.addTurn({ turnNumber: turn++, intents: [] });
    runner.executeNextTick();
    if (game.inSpawnPhase()) continue;
    const sec = game.elapsedGameSeconds();
    if (game.ticks() % 5 === 0) {
      const alive = new Set<number>();
      for (const p of game.allPlayers()) {
        if (p.type() !== PlayerType.Nation) continue;
        const t = p.team()!;
        for (const u of p.units()) {
          const ty = u.type();
          if (ty === "Atom Bomb" || ty === "Hydrogen Bomb") {
            if (!seenNukes.has(u.id())) {
              seenNukes.add(u.id());
              nukeCount[t] ??= {};
              nukeCount[t][ty] = (nukeCount[t][ty] ?? 0) + 1;
            }
          } else if (ty === "SAM Launcher") {
            samIds.set(u.id(), t);
            alive.add(u.id());
          }
        }
      }
      for (const [id, t] of samIds) {
        if (!alive.has(id)) {
          samIds.delete(id);
          nukeCount[t] ??= {};
          nukeCount[t]["samLost"] = (nukeCount[t]["samLost"] ?? 0) + 1;
        }
      }
    }
    if (TRACE && game.ticks() % 600 === 0) {
      const k = (n: number) => `${Math.round(n / 1000)}k`;
      const row = (t: string) => {
        const ps = teamOf(t).filter((p) => p.isAlive());
        let tr = 0,
          cap = 0,
          gold = 0;
        const u: Record<string, number> = {};
        for (const p of ps) {
          tr += p.troops();
          cap += config.troopCap(p);
          gold += Number(p.gold());
          for (const x of p.units()) u[x.type()] = (u[x.type()] ?? 0) + 1;
        }
        const pct = Math.round((100 * land(t)) / game.numLandTiles());
        return `${t[0]} land${pct}% tr${k(tr)}/${k(cap)} g${k(gold)} ${JSON.stringify(u).replace(/"/g, "")}`;
      };
      if (process.argv.includes("--trace-players")) {
        for (const p of game
          .allPlayers()
          .filter((q) => q.type() === PlayerType.Nation && q.isAlive())) {
          const enemies = game
            .allPlayers()
            .filter(
              (q) =>
                q.type() === PlayerType.Nation &&
                q.isAlive() &&
                q.team() !== p.team() &&
                p.sharesBorderWith(q),
            )
            .map((q) => q.name().slice(0, 8));
          process.stderr.write(
            `   ${p.team()![0]} ${p.name().slice(0, 10).padEnd(10)} land${p.numTilesOwned()} tr${Math.round((100 * p.troops()) / config.troopCap(p))}% out${p.outgoingAttacks().length}(${p
              .outgoingAttacks()
              .map(
                (a) =>
                  (a.target().isPlayer()
                    ? (a.target() as any).name().slice(0, 6)
                    : "TN") +
                  ":" +
                  k(a.troops()),
              )
              .join(
                ",",
              )}) in${p.incomingAttacks().length} border[${enemies.join(",")}]\n`,
          );
        }
      }
      process.stderr.write(
        `${Math.round(sec / 60)}m ${row(ColoredTeams.Red)} || ${row(ColoredTeams.Blue)}\n`,
      );
    }
    if (game.ticks() % 600 === 0) {
      const min = Math.round(sec / 60);
      if (min % 5 === 0) {
        const pct = (n: number) => Math.round((100 * n) / game.numLandTiles());
        landAt[`${min}m`] =
          `R${pct(land(ColoredTeams.Red))}/B${pct(land(ColoredTeams.Blue))}`;
      }
      const ra = alive(ColoredTeams.Red);
      const ba = alive(ColoredTeams.Blue);
      if (ra === 0 || ba === 0) {
        winner = ra > 0 ? ColoredTeams.Red : ColoredTeams.Blue;
        how = "wipe";
        break;
      }
    }
    if (sec >= MINUTES * 60) {
      winner =
        land(ColoredTeams.Red) >= land(ColoredTeams.Blue)
          ? ColoredTeams.Red
          : ColoredTeams.Blue;
      how = "timeout";
      break;
    }
  }
  setStrongNationOverride(null);
  const bombs = (t: string) =>
    Object.entries(nukeCount[t] ?? {})
      .map(([k, v]) => `${k.replace(" Bomb", "")}:${v}`)
      .join(" ");
  const pct = (n: number) => Math.round((100 * n) / game.numLandTiles());
  return {
    seed,
    map,
    winner: winner.includes(ColoredTeams.Red)
      ? "RED"
      : winner.includes(ColoredTeams.Blue)
        ? "BLUE"
        : winner,
    how,
    minutes: +(game.elapsedGameSeconds() / 60).toFixed(1),
    redAlive: alive(ColoredTeams.Red),
    blueAlive: alive(ColoredTeams.Blue),
    redLandPct: pct(land(ColoredTeams.Red)),
    blueLandPct: pct(land(ColoredTeams.Blue)),
    landAt,
    bombs: `R[${bombs(ColoredTeams.Red)}] B[${bombs(ColoredTeams.Blue)}]`,
    wallS: +((performance.now() - t0) / 1000).toFixed(1),
  };
}

async function main() {
  console.debug = () => {};
  console.warn = () => {};
  const out = console.log;
  console.log = () => {};
  const results: SimResult[] = [];
  for (const map of MAPS) {
    for (let s = SEED0; s < SEED0 + SEEDS; s++) {
      const r = await runStrongGame(map, `strong-${map}-${SIZE}-${s}`);
      results.push(r);
      out(JSON.stringify(r));
    }
  }
  const count = (w: string) => results.filter((r) => r.winner === w).length;
  out(
    JSON.stringify({
      summary: true,
      red: RED,
      blue: BLUE,
      difficulty: DIFF,
      size: SIZE,
      maps: MAPS,
      games: results.length,
      redWins: count("RED"),
      blueWins: count("BLUE"),
      avgRedLand: Math.round(
        results.reduce((a, r) => a + r.redLandPct, 0) / results.length,
      ),
    }),
  );
}

if (process.argv[1] && process.argv[1].endsWith("StrongSim.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
