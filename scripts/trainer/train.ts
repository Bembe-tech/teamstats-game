// 1v1 Trainer: makes our bot stronger by letting versions of it play each other (headless, many
// games at once) and keeping the winner. Only our own engine: the numbers start from the hand
// written defaults, nothing comes from OpenFront's game data.
//   node --import tsx scripts/trainer/train.ts [--workers N] [--games N] [--minutes M] [--maps Australia,Iceland]
//     [--state FILE] [--check N]
// (TRENING-BOTA.bat runs this; the home server every night, home-server/trening-bota.sh.) Every new champion is saved at once in teamstats/trainer-bot.json,
// so training can be stopped at any moment; the game uses that file after the next push.
// Each map has its own champion. Each round takes the next map: a challenger (the champion with
// a few numbers changed, one in five with a whole different style) plays --games games there,
// normal and compact, both sides. It takes over when it wins 65% of them, keeps 60% in a second
// batch, and wins at least half its games against old champions and sparring styles.
import type { TrainerPolicy } from "@openfront/engine/execution/nation/TrainerPolicy";
import { ChildProcess, fork } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { runSelfPlayGame, SelfPlayGame, SelfPlayResult } from "./SelfPlayGame";

// --state keeps the training elsewhere (the home server's clone stays clean); it goes on from
// there, the first time from the bot in the game. --check N ends with N games a map against the
// bot in the game now, and writes <state>.wynik.md: is the trained one better, and by how much.
const FILE = path.join(import.meta.dirname, "../../teamstats/trainer-bot.json");
const MAPS = ["Australia", "Iceland", "Asia", "Europe Classic"];
const WIN_SHARE = 0.65;
const CONFIRM_SHARE = 0.6;
const POOL_SIZE = 4;
const POOL_SHARE = 0.5;
const STYLE_CHANCE = 0.2;

type Numbers = Record<string, number>; // "attack.pressRatio" -> value
interface Saved {
  version: string;
  note: string;
  trainings: number;
  round: number;
  games: number;
  maps: Record<string, TrainerPolicy>;
  pool: Record<string, Numbers[]>;
  speedrun?: TrainerPolicy; // train-speedrun.ts looks after these
}

// The numbers training may change: [name, lowest, highest, start, whole number]
const PARAMS: [string, number, number, number, boolean?][] = [
  ["attack.triggerRatio", 0.05, 0.95, 0.5],
  ["attack.reserveRatio", 0.02, 0.9, 0.3],
  ["attack.expandRatio", 0.02, 0.8, 0.1],
  ["attack.attackRate", 15, 150, 40, true],
  ["attack.homeShare", 0.15, 0.6, 0.3],
  ["attack.growthRatio", 0.2, 0.7, 0.42],
  ["attack.punchRatio", 0.02, 0.2, 0.07],
  ["attack.crushRatio", 1.2, 5, 2],
  ["attack.raidEvery", 0, 3000, 0, true],
  ["attack.raidTicks", 10, 100, 30, true],
  ["attack.cutoffWeight", -1, 1, 0.2],
  ["attack.breakOut", 0.05, 0.6, 0.3],
  ["attack.pressRatio", 1.2, 3, 1.2],
  ["attack.stackEvery", 0, 3000, 0, true],
  ["attack.stackRatio", 0.2, 0.6, 0.4],
  ["attack.snipeTiles", 0, 1000, 400, true],
  ["attack.botRamp", 100, 3000, 100, true],
  ["attack.lookahead", 0, 2, 0],
  ["attack.braceTicks", 0, 600, 150, true],
  ["attack.atomGold", 0, 5_000_000, 0, true],
  ["attack.defend", 0, 1, 1, true],
  ["attack.defendEdge", 1, 2.5, 1.5],
  ["attack.hydroEdge", 1, 2.5, 1.5],
  // Bane and Bembe, 2026-12-30
  ["attack.pullOut", 20, 150, 50],
  ["attack.pullFast", 1, 6, 2],
  ["attack.failCare", 0, 1, 0.3],
  // Bembe, 2026-12-30: never into contaminated land
  ["attack.noFallout", 1, 1, 1],
  ["attack.ownCare", 1, 1, 1],
  ["attack.spent", 0.3, 0.9, 0.7],
  ["attack.shave", 1, 1, 1],
  ["attack.coast", 0, 4, 1],
  ["attack.postCare", 0, 2, 1],
  ["attack.siloRace", 0.1, 0.35, 0.2],
  ["attack.deny", 0, 1, 0.3],
  ["attack.tribeNeed", 0.8, 1.5, 1.1],
  ["attack.tribeLand", 0, 2, 1],
  ["attack.tribeEvery", 5, 40, 10, true],
  ["attack.tribeRatio", 1.2, 3, 2.2],
  ["attack.tribeTopUp", 0, 2, 1.5],
  ["attack.opening", 0.02, 0.15, 0.03],
  ["attack.openingTicks", 0, 600, 180, true],
  ["attack.openingLate", 0.02, 0.3, 0.03],
  ["attack.openingTribes", 0, 600, 250, true],
  ["attack.landFirst", 1, 1, 1],
  ["attack.contactShare", 0.2, 0.7, 0.4],
  ["attack.compactShare", 0.2, 0.7, 0.5],
  ["attack.holdForHydro", 0, 1, 1, true],
  ["attack.contactRatio", 0, 1.5, 0],
  ["attack.cutTiles", 2000, 60_000, 10_000, true],
  ["attack.strike", 1, 1, 1],
  ["attack.endgame", 1, 1, 1],
  ["boats.every", 100, 1800, 300, true],
  ["boats.early", 1, 1, 1],
  ["boats.safe", 1, 1, 1],
  ["boats.atOnce", 1, 1, 1],
  ["boats.islands", 60, 600, 150, true],
  ["structures.navy", 1, 1, 1],
  ["structures.postDepth", 0.7, 1, 0.85],
  // No ports: nobody to trade with in a 1v1 (Franquito, 2026-12-29)
  ["structures.ratioPerCity.port", 0, 0, 0],
  ["structures.maxCities", 2, 8, 3, true],
  ["spawn", 2, 2, 2],
  ["spawnRoom", 0.8, 2, 1.3],
  ["structures.siloCities", 1, 10, 2, true],
  ["structures.siloWar", 1, 1, 1],
  ["structures.spread", 1, 1, 1],
  // Bots hardly ever throw their whole army at each other, humans do: self-play would find
  // that posts are a waste (Kris's win, 2026-12-30), so training keeps what is there
  ["structures.posts", 0, 6, 3, true],
  ["structures.hydroGuard", 0, 2_500_000, 0],
  ["structures.siloPair", 1, 1, 1],
  ["structures.portGap", 0, 120, 90],
];

const FREE = PARAMS.filter(
  ([k, lo, hi]) => hi > lo && k !== "structures.posts",
);

// Whole ways of playing 1v1: training can leave a style that is only locally best, and a
// challenger must hold up against them (beating only itself goes round in circles).
const STYLES: Record<string, Numbers> = {
  cap: {
    "attack.growthRatio": 0.42,
    "attack.pressRatio": 1.5,
    "attack.crushRatio": 2.5,
    "attack.braceTicks": 150,
    "attack.botRamp": 600,
    "attack.stackEvery": 0,
    "attack.atomGold": 0,
  },
  rush: {
    "attack.growthRatio": 0.3,
    "attack.pressRatio": 1.2,
    "attack.crushRatio": 1.4,
    "attack.braceTicks": 0,
    "attack.raidEvery": 600,
    "attack.punchRatio": 0.12,
  },
  encircle: {
    "attack.cutoffWeight": 1,
    "attack.lookahead": 1,
    "attack.breakOut": 0.4,
    "attack.botRamp": 600,
  },
  greedy: {
    "attack.botRamp": 300,
    "attack.lookahead": 1.5,
    "attack.snipeTiles": 700,
    "attack.growthRatio": 0.35,
  },
  nuke: { "structures.siloCities": 2, "attack.atomGold": 1_500_000 },
  boats: {
    "attack.stackEvery": 900,
    "attack.stackRatio": 0.4,
    "attack.punchRatio": 0.12,
  },
};

// `spawnReplies` come from spawns.ts, training only passes them on
function toPolicy(
  n: Numbers,
  spawnReplies?: TrainerPolicy["spawnReplies"],
): TrainerPolicy {
  const out: Record<string, unknown> = {
    v: 1,
    ...(spawnReplies && { spawnReplies }),
  };
  for (const [k] of PARAMS) {
    const parts = k.split(".");
    let x = out;
    for (const p of parts.slice(0, -1))
      x = (x[p] ??= {}) as Record<string, unknown>;
    x[parts.at(-1)!] = n[k];
  }
  return out as unknown as TrainerPolicy;
}
function toNumbers(p: TrainerPolicy | undefined): Numbers {
  const n: Numbers = {};
  for (const [k, lo, hi, start] of PARAMS) {
    const v = k
      .split(".")
      .reduce<unknown>(
        (x, part) => (x as Record<string, unknown> | undefined)?.[part],
        p,
      );
    n[k] = Math.min(hi, Math.max(lo, typeof v === "number" ? v : start));
  }
  return n;
}
function mutate(n: Numbers): Numbers {
  const c = { ...n };
  const changes = 1 + Math.floor(Math.random() * 3);
  for (let i = 0; i < changes; i++) {
    const [k, lo, hi, , whole] = FREE[Math.floor(Math.random() * FREE.length)];
    if (k === "attack.defend" || k === "attack.holdForHydro") {
      c[k] = 1 - c[k];
      continue;
    }
    const v = c[k] + (hi - lo) * 0.15 * (Math.random() * 2 - 1);
    const kept = Math.min(hi, Math.max(lo, v));
    c[k] = whole ? Math.round(kept) : Math.round(kept * 1000) / 1000;
  }
  return c;
}

type Answer = { id: number; result?: SelfPlayResult; error?: string };

function worker() {
  for (const k of ["log", "warn", "info", "debug"] as const)
    console[k] = () => {}; // the engine's own chatter
  process.on("message", (job: { id: number; game: SelfPlayGame }) => {
    runSelfPlayGame(job.game).then(
      (result) => process.send!({ id: job.id, result }),
      (e) =>
        process.send!({
          id: job.id,
          error: String(e?.stack ?? e).slice(0, 500),
        }),
    );
  });
}

function option(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const workers = Number(
    option("--workers") ?? Math.max(1, os.availableParallelism() - 1),
  );
  const perBatch = Number(option("--games") ?? 24);
  const minutes = Number(option("--minutes") ?? 0);
  const wanted = option("--maps")?.toLowerCase().split(",");
  const maps = MAPS.filter((m) => !wanted || wanted.includes(m.toLowerCase()));
  if (maps.length === 0) throw new Error(`maps: ${MAPS.join(", ")}`);

  const state = option("--state") ?? FILE;
  const check = Number(option("--check") ?? 0);
  const load = (file: string): Saved | null =>
    fs.existsSync(file)
      ? (JSON.parse(fs.readFileSync(file, "utf8")) as Saved)
      : null;
  const inGame = load(FILE);
  const saved = load(state) ?? inGame;
  const replies = (map: string) => (inGame ?? saved)?.maps[map]?.spawnReplies;
  const champions: Record<string, Numbers> = {};
  for (const m of MAPS) champions[m] = toNumbers(saved?.maps[m]);
  const pool = saved?.pool ?? {};
  const trainings = (saved?.trainings ?? 0) + 1;
  let round = saved?.round ?? 0;
  let games = saved?.games ?? 0;
  const save = () => {
    const out: Saved = {
      version: (2 + trainings / 100).toFixed(2),
      note: "Bot of the 1v1 Trainer: numbers found by bot against bot games (scripts/trainer/train.ts).",
      trainings,
      round,
      games,
      maps: Object.fromEntries(
        MAPS.map((m) => [m, toPolicy(champions[m], replies(m))]),
      ),
      pool,
      speedrun: saved?.speedrun ?? inGame?.speedrun,
    };
    fs.writeFileSync(state + ".tmp", JSON.stringify(out, null, 2) + "\n");
    fs.renameSync(state + ".tmp", state);
  };

  const children = Array.from({ length: workers }, () =>
    fork(fileURLToPath(import.meta.url), ["--worker"], {
      execArgv: ["--import", "tsx"],
    }),
  );
  const idle = [...children];
  const waiting: (() => void)[] = [];
  const pending = new Map<number, (a: Answer) => void>();
  const free = (c: ChildProcess) => {
    idle.push(c);
    waiting.shift()?.();
  };
  for (const c of children) {
    c.on("message", (a: Answer) => {
      pending.get(a.id)?.(a);
      pending.delete(a.id);
      free(c);
    });
  }
  let nextId = 0;
  const play = async (game: SelfPlayGame): Promise<Answer> => {
    while (idle.length === 0) await new Promise<void>((r) => waiting.push(r));
    const c = idle.pop()!;
    const id = nextId++;
    return new Promise((resolve) => {
      pending.set(id, resolve);
      c.send({ id, game });
    });
  };

  console.log(
    `Training on ${maps.join(", ")}: ${workers} games at once, ${perBatch} per challenger. Stop at any moment (Ctrl+C).`,
  );
  const deadline = minutes > 0 ? Date.now() + minutes * 60_000 : Infinity;
  while (Date.now() < deadline) {
    const map = maps[round % maps.length];
    const champion = champions[map];
    const names = Object.keys(STYLES);
    const style =
      Math.random() < STYLE_CHANCE
        ? names[Math.floor(Math.random() * names.length)]
        : null;
    const challenger =
      style === null ? mutate(champion) : { ...champion, ...STYLES[style] };
    const sparring: (Numbers | null)[] = [
      ...(pool[map] ?? []),
      { ...champion, ...STYLES.cap },
      { ...champion, ...STYLES.rush },
      { ...champion, ...STYLES.nuke },
      null,
    ];
    const vsPool = Math.floor(perBatch / 3);
    const tally = { champion: [0, 0], pool: [0, 0] }; // [won, played]
    const batch = async () => {
      await Promise.all(
        Array.from({ length: perBatch }, async (_, i) => {
          const old = i >= perBatch - vsPool;
          const other = old
            ? sparring[Math.floor(Math.random() * sparring.length)]
            : champion;
          const us = toPolicy(challenger, replies(map));
          const them = other === null ? null : toPolicy(other, replies(map));
          const first = i % 2 === 0;
          const a = await play({
            map,
            compact: i % 4 >= 2,
            seed: `t${round}-${i}-${Math.floor(Math.random() * 1e9)}`,
            a: first ? us : them,
            b: first ? them : us,
          });
          if (a.result === undefined) {
            console.log(`  game failed: ${a.error?.split("\n")[0]}`);
            return;
          }
          const t = old ? tally.pool : tally.champion;
          t[1]++;
          games++;
          if (a.result.winner === "draw") t[0] += 0.5;
          else if (a.result.winner === (first ? "A" : "B")) t[0]++;
        }),
      );
    };
    const share = (t: number[]) => (t[1] === 0 ? 0 : t[0] / t[1]);
    const passes = (need: number) =>
      share(tally.champion) >= need &&
      (tally.pool[1] === 0 || share(tally.pool) >= POOL_SHARE);
    const t0 = Date.now();
    await batch();
    let better = false;
    if (passes(WIN_SHARE)) {
      await batch();
      better = passes(CONFIRM_SHARE);
    }
    round++;
    if (better) {
      pool[map] = [champion, ...(pool[map] ?? [])].slice(0, POOL_SIZE);
      champions[map] = challenger;
    }
    save();
    const changed = PARAMS.map(([k]) => k)
      .filter((k) => challenger[k] !== champion[k])
      .map((k) => `${k.split(".").at(-1)} ${champion[k]} -> ${challenger[k]}`);
    console.log(
      `Round ${round} (${map})${style ? ` [${style}]` : ""}: ${Math.round(share(tally.champion) * 100)}% vs champion, ${Math.round(share(tally.pool) * 100)}% vs others (${Math.round((Date.now() - t0) / 1000)} s)${better ? "  NEW CHAMPION: " + changed.join(", ") : ""}`,
    );
  }
  if (check > 0) {
    const lines = [
      `Trening bota ${new Date().toISOString().slice(0, 16)} UTC, prób razem: ${round}, gier razem: ${games}`,
      `Wytrenowana wersja przeciwko tej z gry (${inGame?.version ?? "liczby startowe"}), po ${check} gier na mapę:`,
    ];
    for (const map of maps) {
      let won = 0;
      let played = 0;
      const trained = toPolicy(champions[map], replies(map));
      const old = inGame?.maps[map] ?? null;
      await Promise.all(
        Array.from({ length: check }, async (_, i) => {
          const first = i % 2 === 0;
          const a = await play({
            map,
            compact: i % 4 >= 2,
            seed: `check-${round}-${i}`,
            a: first ? trained : old,
            b: first ? old : trained,
          });
          if (a.result === undefined) return;
          played++;
          if (a.result.winner === "draw") won += 0.5;
          else if (a.result.winner === (first ? "A" : "B")) won++;
        }),
      );
      const pct = played === 0 ? 0 : Math.round((won / played) * 100);
      lines.push(
        `- ${map}: ${pct}% wygranych (${played} gier)${pct >= 60 ? ", LEPSZA" : ", bez wyraźnej różnicy albo gorsza"}`,
      );
    }
    console.log(lines.join("\n"));
    fs.writeFileSync(state + ".wynik.md", lines.join("\n") + "\n");
  }
  for (const c of children) c.kill();
}

if (process.argv.includes("--worker")) worker();
else
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
