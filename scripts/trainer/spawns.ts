// Where should the 1v1 bot spawn when the opponent stands at a spot? Plays dozens of spots
// around it, bot against bot with the numbers in the game, and prints them best first:
//   node --import tsx scripts/trainer/spawns.ts Australia 1224 760 [--workers 4] [--also 1300,900]
// The best one goes into the map's "spawnReplies" in teamstats/trainer-bot.json:
// [their x, their y, our x, our y]. Only our own engine, no games of OpenFront's players.
import { TrainerPolicy } from "@openfront/engine/execution/nation/TrainerPolicy";
import { ChildProcess, fork } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { runSelfPlayGame } from "./SelfPlayGame";

const FILE = path.join(import.meta.dirname, "../../teamstats/trainer-bot.json");
const STOP = 3000; // ticks: far spots look good at 3 minutes and are cut off at 5
const ROUNDS = [
  { spots: Infinity, games: 2 },
  { spots: 5, games: 8 },
];

interface Job {
  policy: TrainerPolicy;
  map: string;
  them: number[];
  us: number[] | null; // null: where the numbers put the bot by themselves
  seed: number;
}
interface Result {
  lead: number; // land over theirs at the end, thousands of tiles
  won: number;
}

/** A policy that spawns at a spot whatever the opponent does. */
function standing(policy: TrainerPolicy, spot: number[], all: number[][]) {
  return {
    ...policy,
    spawnReplies: all.map(([x, y]) => [x, y, spot[0], spot[1]]),
  };
}

async function play(job: Job): Promise<Result> {
  const { policy, map, seed } = job;
  // The opponent not always on the very same spot, as people are not
  const them = [
    job.them[0] - 30 + ((seed * 37) % 60),
    job.them[1] - 30 + ((seed * 53) % 60),
  ];
  const { us } = job;
  // A picks first, without a rival to answer: its spot comes as "firstSpawn"
  const r = await runSelfPlayGame({
    map,
    compact: false,
    seed: `spawn${seed}`,
    stopAfter: STOP,
    a: { ...policy, firstSpawn: them },
    b: us === null ? policy : standing(policy, us, [them]),
  });
  const land = (side: "A" | "B") => (r.land[side].at(-1) ?? 0) / 1000;
  return {
    lead: land("B") - land("A"),
    won: r.winner === "B" ? 1 : r.winner === "draw" ? 0.5 : 0,
  };
}

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;

async function search(
  map: string,
  them: number[],
  workers: number,
  also: number[][],
) {
  const say = (s: string) => process.stdout.write(s + "\n");
  const policy = (
    JSON.parse(fs.readFileSync(FILE, "utf8")) as {
      maps: Record<string, TrainerPolicy>;
    }
  ).maps[map];
  if (policy === undefined) throw new Error(`no numbers for ${map}`);
  delete policy.spawnReplies;
  let spots: (number[] | null)[] = [null, ...also];
  for (const far of [125, 175, 235]) {
    for (let i = 0; i < 8; i++) {
      const angle = ((i + (far % 2) / 2) * Math.PI) / 4;
      spots.push([
        Math.round(them[0] + far * Math.cos(angle)),
        Math.round(them[1] + far * Math.sin(angle)),
      ]);
    }
  }
  const children = Array.from({ length: workers }, () =>
    fork(import.meta.filename, ["--child"], { execArgv: ["--import", "tsx"] }),
  );
  let seed = 1;
  for (const { spots: most, games } of ROUNDS) {
    const kept = spots.slice(0, most);
    // The bot's own choice stays in as the one to beat
    if (!kept.includes(null)) kept.push(null);
    const results = kept.map((): Result[] => []);
    const jobs: { at: number; job: Job }[] = [];
    for (let g = 0; g < games; g++, seed++) {
      kept.forEach((us, at) =>
        jobs.push({ at, job: { policy, map, them, us, seed } }),
      );
    }
    const work = async (child: ChildProcess) => {
      for (let next = jobs.shift(); next; next = jobs.shift()) {
        const { at, job } = next;
        const result = await new Promise<Result | null>((done) => {
          child.once("message", (r) => done(r as Result | null));
          child.send(job);
        });
        // No room to spawn there: worst
        results[at].push(result ?? { lead: -1000, won: 0 });
      }
    };
    await Promise.all(children.map(work));
    const ranked = kept
      .map((spot, i) => ({
        spot,
        lead: mean(results[i].map((r) => r.lead)),
        won: mean(results[i].map((r) => r.won)),
      }))
      .sort((a, b) => b.lead - a.lead);
    say(`${map}, opponent at ${them.join(",")}, ${games} games a spot:`);
    for (const { spot, lead, won } of ranked.slice(0, 10)) {
      say(
        `  ${spot?.join(",") ?? "own choice"}: ${lead.toFixed(0)}k more land, won ${Math.round(won * 100)}%`,
      );
    }
    spots = ranked.map((r) => r.spot);
  }
  for (const c of children) c.kill();
}

console.log = console.warn = console.debug = console.info = () => {};
if (process.argv.includes("--child")) {
  process.on("message", (job: Job) => {
    void play(job).then(
      (r) => process.send!(r),
      () => process.send!(null),
    );
  });
} else {
  const [map, x, y] = process.argv.slice(2);
  const option = (name: string) => {
    const i = process.argv.indexOf(name);
    return i < 0 ? undefined : process.argv[i + 1];
  };
  const also = option("--also");
  await search(
    map,
    [Number(x), Number(y)],
    Number(option("--workers") ?? os.availableParallelism()),
    also ? [also.split(",").map(Number)] : [],
  );
  process.exit(0);
}
