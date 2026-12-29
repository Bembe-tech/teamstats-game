// Finds better speedrun numbers for the bot ("speedrun" in teamstats/trainer-bot.json):
//   node --import tsx scripts/trainer/train-speedrun.ts [--minutes 60] [--workers 4]
//     [--state FILE]   another file than the one in the game (the home server's nights)
// One or two numbers change at a time; the change stays when the bot is faster on the same
// starts. Every improvement is saved at once, so it can be stopped any time. Then record the
// runs again (speedrun.ts --record). Only our own engine, no games of OpenFront's players.
import { TrainerPolicy } from "@openfront/engine/execution/nation/TrainerPolicy";
import { ChildProcess, fork } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { runSpeedrun } from "./speedrun";

const GAME = path.join(import.meta.dirname, "../../teamstats/trainer-bot.json");
const POOL = 24; // starts every new best is measured on
const STEPS = [4, 8, 16, 24]; // a slower change is dropped after the first of these
const NEVER = 900; // seconds, for a run that does not finish

// [name, lowest, highest, usual step, whole number]
const PARAMS: [string, number, number, number, boolean?][] = [
  ["speedrun.stopShare", 0.1, 0.6, 0.05],
  ["speedrun.finishShare", 0.1, 0.8, 0.06],
  ["speedrun.finishHome", 0.02, 0.3, 0.02],
  ["speedrun.silos", 1, 5, 1, true],
  ["speedrun.bombs", 0, 8, 1, true],
  ["attack.homeShare", 0.1, 0.45, 0.03],
  ["attack.tribeRatio", 1.2, 4, 0.25],
  ["attack.tribeTopUp", 0, 3, 0.3],
  ["attack.opening", 0.01, 0.2, 0.01],
  ["attack.openingLate", 0.02, 0.2, 0.01],
  ["attack.openingTribes", 0, 600, 60, true],
  ["attack.tribeEvery", 5, 30, 4, true],
  ["attack.lookahead", 0, 1.5, 0.2],
  ["attack.attackRate", 15, 80, 8, true],
  ["boats.every", 60, 1800, 150, true],
];

type Json = Record<string, any>;
const get = (o: Json, name: string): number | undefined =>
  name.split(".").reduce<any>((x, k) => x?.[k], o);
function set(o: Json, name: string, value: number): void {
  const keys = name.split(".");
  const last = keys.pop()!;
  keys.reduce((x, k) => x[k], o)[last] = value;
}

function mutate(policy: Json): { policy: Json; what: string } {
  const p = structuredClone(policy);
  const what: string[] = [];
  const known = PARAMS.filter(([name]) => get(p, name) !== undefined);
  for (let i = Math.random() < 0.5 ? 1 : 2; i > 0; i--) {
    const [name, lo, hi, step, whole] =
      known[Math.floor(Math.random() * known.length)];
    const old = get(p, name)!;
    let v = old + step * (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random());
    v = Math.min(hi, Math.max(lo, v));
    v = whole ? Math.round(v) : Math.round(v * 1000) / 1000;
    if (v === old) continue;
    set(p, name, v);
    what.push(`${name} ${old} -> ${v}`);
  }
  return { policy: p, what: what.join(", ") };
}

/** Child processes that each play one run at a time. */
class Runners {
  private idle: ChildProcess[] = [];
  private waiting: ((c: ChildProcess) => void)[] = [];
  private all: ChildProcess[];
  constructor(n: number) {
    this.all = Array.from({ length: n }, () =>
      fork(import.meta.filename, ["--child"], {
        execArgv: ["--import", "tsx"],
      }),
    );
    this.idle = [...this.all];
  }
  async run(policy: Json, seed: string): Promise<number> {
    const child =
      this.idle.pop() ??
      (await new Promise<ChildProcess>((r) => this.waiting.push(r)));
    const time = await new Promise<number>((done, fail) => {
      const gone = () => fail(new Error("a runner stopped"));
      child.once("exit", gone);
      child.once("message", (t) => {
        child.off("exit", gone);
        done(t as number);
      });
      child.send({ policy, seed });
    });
    const next = this.waiting.shift();
    if (next) next(child);
    else this.idle.push(child);
    return time;
  }
  stop(): void {
    for (const c of this.all) c.kill();
  }
}

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;

async function train(
  minutes: number,
  workers: number,
  file: string,
): Promise<void> {
  const say = (s: string) => process.stdout.write(s + "\n");
  const until = Date.now() + minutes * 60_000;
  const runners = new Runners(workers);
  const read = (from = file) =>
    JSON.parse(fs.readFileSync(from, "utf8")) as Json;
  const tag = Date.now().toString(36);
  const seeds = Array.from({ length: POOL }, (_, i) => `t${tag}${i}`);
  const play = (p: Json, list: string[]) =>
    Promise.all(list.map((s) => runners.run(p, s)));
  let best = (read().speedrun ?? read(GAME).speedrun) as Json;
  let times = await play(best, seeds);
  say(`start: ${mean(times).toFixed(1)} s`);
  for (let round = 1; Date.now() < until; round++) {
    const { policy, what } = mutate(best);
    if (what === "") continue;
    const mine: number[] = [];
    let better = true;
    for (const n of STEPS) {
      mine.push(...(await play(policy, seeds.slice(mine.length, n))));
      const diff = mine.map((t, i) => t - times[i]);
      const m = mean(diff);
      const se = Math.sqrt(mean(diff.map((d) => (d - m) ** 2)) / (n - 1));
      // At first only what is clearly no better goes, at the end only a clear gain stays
      better = n === POOL ? m < -se : m < 0.3 * se;
      if (!better) break;
    }
    if (!better) continue;
    say(
      `round ${round}: ${mean(times).toFixed(1)} -> ${mean(mine).toFixed(1)} s, ${what}`,
    );
    best = policy;
    times = mine;
    const saved = read();
    saved.speedrun = best;
    fs.writeFileSync(file + ".tmp", JSON.stringify(saved, null, 2) + "\n");
    fs.renameSync(file + ".tmp", file);
  }
  say(`end: ${mean(times).toFixed(1)} s`);
  runners.stop();
}

console.log = console.warn = console.debug = console.info = () => {};
if (process.argv.includes("--child")) {
  const { speedrunConfig } = await import("./speedrun");
  process.on("message", (m: { policy: TrainerPolicy; seed: string }) => {
    const config = {
      ...speedrunConfig(),
      trainerPolicy: JSON.stringify(m.policy),
    };
    void runSpeedrun(m.seed, config).then((r) =>
      process.send!(r?.time ?? NEVER),
    );
  });
} else {
  const arg = <T>(name: string, start: T, as: (s: string) => T): T => {
    const i = process.argv.indexOf(name);
    return i < 0 ? start : as(process.argv[i + 1]);
  };
  await train(
    arg("--minutes", 60, Number),
    arg("--workers", os.availableParallelism(), Number),
    arg("--state", GAME, String),
  );
  process.exit(0);
}
