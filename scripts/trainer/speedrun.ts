// The bot alone on Australia with teamstats.pro's Speedruns Solo rules, headless:
//   node --import tsx scripts/trainer/speedrun.ts [seed ...]     prints the times
//   node --import tsx scripts/trainer/speedrun.ts --record [n]   n runs (100) on all cores ->
//     teamstats/bot-speedruns.json, the times and the replay in the BOT window
//   node --import tsx scripts/trainer/speedrun.ts --chosen <seed> <numbers.json>   one run on a chosen
//     start with numbers of its own -> the record in that file, not part of the average
// Record again after every change of the engine or of the bot's speedrun numbers: a replay plays
// the game again, so it only shows the same run on the same rules (tests/Speedrun.test.ts).
// Only our own engine: no games of OpenFront's players are used anywhere here.
import { GameStartInfo } from "@openfront/engine-api/Schemas";
import { createGameRunner } from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import { spawn } from "child_process";
import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { NodeGameMapLoader } from "../../tests/perf/fullgame/NodeGameMapLoader";

const ROOT = path.join(import.meta.dirname, "../..");
export const { speedrunConfig, BOT_VERSION } = createRequire(import.meta.url)(
  "../../teamstats/trainer.cjs",
) as {
  speedrunConfig: (policy?: object) => GameStartInfo["config"];
  BOT_VERSION: string;
};
export const RUNS_FILE = path.join(ROOT, "teamstats/bot-speedruns.json");
const GIVE_UP = 15 * 600; // ticks

export interface SpeedrunResult {
  time: number; // seconds from the start of play to 80% of the land without fallout
  turns: number; // of the whole game, with the spawn phase
}

/** One run; the game's id is its seed. Null when it takes over 15 minutes. */
export async function runSpeedrun(
  gameID: string,
  config = speedrunConfig(),
): Promise<SpeedrunResult | null> {
  let error = "";
  const runner = await createGameRunner(
    { gameID, lobbyCreatedAt: 0, config, players: [] },
    undefined,
    await loadMapFiles(
      new NodeGameMapLoader(path.join(ROOT, "resources/maps")),
      config.gameMap,
      config.gameMapSize,
    ),
    (u) => {
      if ("errMsg" in u) error = u.errMsg;
    },
  );
  const game = runner.game;
  let turn = 0;
  let start = 0;
  while (game.ticks() - start < GIVE_UP) {
    runner.addTurn({ turnNumber: turn++, intents: [] });
    runner.executeNextTick();
    if (error) throw new Error(error);
    if (game.inSpawnPhase()) start = game.ticks();
    if (game.getWinner() !== null) {
      return { time: (game.ticks() - start) / 10, turns: turn };
    }
  }
  return null;
}

/** All runs, shared out over child processes. */
async function record(n: number): Promise<void> {
  const ids = Array.from(
    { length: n },
    (_, i) =>
      `Bot${BOT_VERSION.replace(/\D/g, "")}r${String(i + 1).padStart(3, "0")}`,
  );
  const workers = Math.min(n, os.availableParallelism());
  const runs: Record<string, SpeedrunResult> = {};
  await Promise.all(
    Array.from({ length: workers }, (_, w) => {
      const mine = ids.filter((_, i) => i % workers === w);
      return new Promise<void>((done, fail) => {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", import.meta.filename, ...mine],
          { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] },
        );
        let out = "";
        child.stdout.on("data", (d) => (out += d));
        child.on("close", (code) => {
          if (code !== 0) return fail(new Error(`exit ${code}`));
          for (const line of out.trim().split("\n")) {
            const [id, time, turns] = line.split(" ");
            if (time === "-") return fail(new Error(`${id} did not finish`));
            runs[id] = { time: Number(time), turns: Number(turns) };
          }
          done();
        });
      });
    }),
  );
  fs.writeFileSync(
    RUNS_FILE,
    JSON.stringify(
      {
        version: BOT_VERSION,
        made: new Date().toISOString().slice(0, 10),
        runs: ids.map((id) => ({ id, ...runs[id] })),
      },
      null,
      1,
    ) + "\n",
  );
  const times = ids.map((id) => runs[id].time);
  const avg = times.reduce((a, b) => a + b, 0) / n;
  process.stdout.write(
    `${n} runs: average ${avg.toFixed(1)}, best ${Math.min(...times)}, worst ${Math.max(...times)}\n`,
  );
}

/** One run on a chosen start, kept next to the runs on random ones. */
async function recordChosen(id: string, numbers: string): Promise<void> {
  const policy = JSON.parse(fs.readFileSync(numbers, "utf8"));
  const run = await runSpeedrun(id, speedrunConfig(policy));
  if (run === null) throw new Error(`${id} did not finish`);
  const file = JSON.parse(fs.readFileSync(RUNS_FILE, "utf8"));
  file.record = { id, ...run, policy };
  fs.writeFileSync(RUNS_FILE, JSON.stringify(file, null, 1) + "\n");
  process.stdout.write(`${id} ${run.time} ${run.turns}\n`);
}

if (process.argv[1] === import.meta.filename) {
  console.log = console.warn = console.debug = console.info = () => {};
  const args = process.argv.slice(2);
  if (args[0] === "--record") {
    await record(Number(args[1] ?? 100));
  } else if (args[0] === "--chosen") {
    await recordChosen(args[1], args[2]);
  } else {
    for (const seed of args.length > 0 ? args : ["1"]) {
      const r = await runSpeedrun(seed);
      process.stdout.write(`${seed} ${r?.time ?? "-"} ${r?.turns ?? "-"}\n`);
    }
  }
  process.exit(0);
}
