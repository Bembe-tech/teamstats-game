// Statistics of the matches against our bot (Bembe 2026-12-29), used by trainer.cjs. Every finished match is played
// again by scripts/trainer/analyse.ts in a child process of the lowest priority, one at a time, and leaves next to
// its record:
//   <gameID>.full.json.gz   the file soothxng tool on teamstats.pro opens
//   <gameID>.stats.json     what the window in the game shows
// A replay is only right on the build the match was played on, so it runs as soon as the match ends. A match kept
// from an older build is tried once too: the recorded hashes tell at once if this engine still plays it the same way.
// The answer stays in the index as game.stats: 1 = ready, "old" = another build, "short" = nothing was played,
// "failed"; no field = not counted yet.
const { fork } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { score, tips, rowAt, VERSION, MAX } = require("./trainer-score.cjs");

const ROOT = path.join(__dirname, "..");
const script = (name) => path.join(ROOT, "scripts", "trainer", name);
const TIMEOUT_MS = 15 * 60 * 1000;
const MAX_HEAP_MB = 1536;
const EXIT = { 0: 1, 3: "old", 4: "short" };

/** One replay by a script of scripts/trainer/; resolves with the value of game.stats. */
function replay(name, record, ...out) {
  return new Promise((resolve) => {
    let err = "";
    const child = fork(script(name), [record, ...out], {
      cwd: ROOT,
      execArgv: ["--import", "tsx", `--max-old-space-size=${MAX_HEAP_MB}`],
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    try {
      os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW);
    } catch {
      // it runs at the normal priority
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    const done = (result) => {
      clearTimeout(timer);
      resolve(result);
    };
    child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    child.on("error", (e) => {
      console.error("Trainer statistics:", e.message);
      done("failed");
    });
    child.on("close", (code) => {
      if (EXIT[code] === undefined)
        console.error(
          "Trainer statistics failed:",
          path.basename(record),
          err.trim().slice(0, 600) || code,
        );
      done(EXIT[code] ?? "failed");
    });
  });
}

// The chart "Taking over bots", counted as on teamstats.pro (ranked-style-worker.js there, drawn from the same shape):
// { n: matches, k: attacks, x: exactly twice, m: more, l: less, mul: usual sent / the tribe's troops,
//   use: [percent sent most often, its attacks], c: [needed, sent, attacks, ...] in whole percent }
function chart(matches) {
  const cells = new Map();
  const mul = new Map();
  const use = new Map();
  const count = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  const out = { n: matches.length, k: 0, x: 0, m: 0, l: 0 };
  for (const a of matches)
    for (let i = 0; i < a.length; i += 3) {
      const need = Math.min(101, Math.ceil(a[i] / 10));
      const sent = Math.round(a[i + 1] / 100);
      out.k++;
      out[sent === need ? "x" : sent > need ? "m" : "l"]++;
      count(cells, need * 128 + sent);
      count(use, sent);
      if (a[i]) count(mul, Math.min(200, Math.round((2 * a[i + 1]) / a[i])));
    }
  const total = [...mul.values()].reduce((x, y) => x + y, 0);
  let half = 0;
  let usual = null;
  for (const [k, v] of [...mul].sort((a, b) => a[0] - b[0])) {
    half += v;
    if (half * 2 >= total) {
      usual = k / 10;
      break;
    }
  }
  return {
    ...out,
    mul: usual,
    use: [...use].sort((a, b) => b[1] - a[1])[0] || null,
    c: [...cells].flatMap(([k, v]) => [k >> 7, k & 127, v]),
  };
}

// A match left before this second of play is "left early" and does not count; later it always has a winner (Bembe
// 2026-12-31).
const LEFT_EARLY = 90;

/**
 * The second of play at which the player went. A match runs on without its player: about 20 s when nobody watches, else
 * until the last one goes, and the server notes the player as gone after 30 s.
 */
function leftAt(rec, s) {
  const all = Number(rec.info.num_turns) || 0;
  let left = all - 200;
  let last = 0;
  for (const t of rec.turns || [])
    for (const i of t.intents || [])
      if (i.type !== "mark_disconnected") last = t.turnNumber;
      else left = i.isDisconnected ? t.turnNumber - 300 : all - 200;
  return Math.max(0, Math.max(left, last) / 10 - (all / 10 - s.length));
}

/**
 * Who won a match that the player left at this second: the side with more land then. In 22 finished matches of 12-29 and
 * 12-30 that side won in the end 9 times out of 10, and always in the last minute; troops told much less.
 */
function judge(s, second) {
  if (second < LEFT_EARLY) return "left";
  const at = rowAt(s, second);
  return at >= 0 && s.line[at + 1] > s.line[at + 3] ? "win" : "loss";
}

module.exports = function analysis({ dir, recordFile, save }) {
  const fullFile = (id) => path.join(dir, `${id}.full.json.gz`);
  const shortFile = (id) => path.join(dir, `${id}.stats.json`);
  const queue = [];
  const kept = new Map(); // gameID -> what is in its .stats.json, which never changes
  let busy = false;

  async function run() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const g = queue.shift();
      if (typeof g === "function") {
        await g().catch((e) => console.error("Trainer statistics:", e.message));
        continue;
      }
      const id = g.gameID;
      const tmp = [fullFile(id) + ".tmp", shortFile(id) + ".tmp"];
      let result = await replay("analyse.ts", recordFile(id), ...tmp);
      if (result === 1)
        try {
          await fs.promises.rename(tmp[0], fullFile(id));
          await fs.promises.rename(tmp[1], shortFile(id));
        } catch (e) {
          console.error("Trainer statistics:", e.message);
          result = "failed";
        }
      for (const f of tmp) fs.promises.unlink(f).catch(() => {});
      // its record went away meanwhile (too many are kept): so do these
      if (!fs.existsSync(recordFile(id))) forget(id);
      if (g.deleted) remove(id);
      g.stats = result;
      await check(g);
      await save();
    }
    busy = false;
  }

  /** The big file goes away with the record; the few numbers stay, the player's statistics count them. */
  function forget(id) {
    fs.promises.unlink(fullFile(id)).catch(() => {});
  }
  /** A match deleted for good. */
  function remove(id) {
    forget(id);
    kept.delete(id);
    fs.promises.unlink(shortFile(id)).catch(() => {});
  }
  /** What only the numbers tell: did the player spawn (a click can miss), who won a match that was left, and how well
   *  the player did (trainer-score.cjs). */
  async function check(g) {
    if (g.stats !== 1 || g.noSpawn) return;
    const s = await read(g.gameID);
    if (!s) return;
    if (s.sides[0].peak === 0) g.noSpawn = true;
    else if (g.result === "left" || g.leftEarly)
      try {
        if (g.leftAt === undefined) {
          const data = await fs.promises.readFile(recordFile(g.gameID));
          const rec = JSON.parse(zlib.gunzipSync(data).toString());
          g.leftAt = Math.round(leftAt(rec, s));
        }
        g.result = judge(s, g.leftAt);
        g.leftEarly = true; // before the end; "left early" for players is the result "left"
      } catch (e) {
        console.error("Trainer statistics:", e.message);
      }
    g.score = g.noSpawn ? null : score(g, s);
    g.scored = VERSION;
  }
  const read = async (id) => {
    try {
      return JSON.parse(await fs.promises.readFile(shortFile(id), "utf8"));
    } catch {
      return null;
    }
  };

  return {
    /** A finished match that has no statistics yet; the newest one goes first. */
    add(g, first = true) {
      if (g.stats !== undefined || queue.includes(g)) return;
      if (first) queue.unshift(g);
      else queue.push(g);
      void run();
    },
    /** Another replay that waits in the same line, before the matches: an async function. */
    first(job) {
      queue.unshift(job);
      void run();
    },
    forget,
    remove,
    check,
    fullFile,

    /** One match: { state } or its numbers, the player's side first and the bot's second. */
    async match(g) {
      if (g.stats === undefined) return { state: "waiting" };
      const s = g.stats === 1 ? await read(g.gameID) : null;
      if (!s) return { state: g.stats === 1 ? "failed" : g.stats };
      return {
        state: "ready",
        ...s,
        score: g.score && { ...g.score, max: MAX },
        tips: g.noSpawn ? [] : tips(g, s),
        sides: s.sides.map(({ attacks, ...side }) => ({
          ...side,
          chart: chart([attacks]),
        })),
      };
    },

    /** The numbers of one counted match as they are kept, or null. */
    async numbers(id) {
      if (!kept.has(id)) {
        const s = await read(id);
        if (!s) return null;
        if (kept.size >= 1000) kept.clear();
        kept.set(id, s);
      }
      return kept.get(id);
    },
  };
};
module.exports.chart = chart;
module.exports.judge = judge;
module.exports.leftAt = leftAt;
module.exports.replay = replay;
