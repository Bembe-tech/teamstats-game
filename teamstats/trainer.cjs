// 1v1 training against our bot (Bembe 2026-12-28), used by front.cjs. Players with the permission
// TRAINER on teamstats.pro (admins always) get a window on the home page (src/client/TspTrainer.ts):
// pick a 1v1 map and Normal or Compact, play the bot, then write what it did wrong.
//   GET  /api/tsp/trainer          may I see it, the maps, my games (an admin's own too)
//   ...?of=<account>               here and on /stats, admin only: the same as that player gets it (Bembe 2027-01-01)
//   POST /api/tsp/trainer/start    { map, compact } -> { gameID }; the lobby starts when the player is in
//   POST /api/tsp/trainer/comment  { gameID, text }
//   GET  /api/tsp/trainer also tells how fast the bot is in speedruns (bot-speedruns.json, below)
//   GET  /api/tsp/trainer/stats    my panel: skill rating, statistics, ranking (trainer-stats.cjs),
//        or one match of mine: ?game=<gameID> (trainer-analysis.cjs)
//   GET  /api/tsp/trainer/admin    everybody's games for the admin panel of teamstats.pro, ticket in x-tsp-admin
//   POST /api/tsp/trainer/admin    { do: "exclude"|"include"|"delete", ids }, the same ticket: matches out of the player's
//        statistics, back in, or gone for good
//   GET  /api/tsp/trainer/data/<gameID>   for soothxng tool on teamstats.pro, with a ticket signed by the site;
//        with the id of the best speedrun: the file of the site's Replay Player (speedrun-replay.cjs)
//   GET  /api/tsp/trainer/report   ?what=new|all or ?ids=<gameID>,..., admin or that ticket: one .zip with the games and the comments
//   GET  /api/tsp/trainer/duo, POST .../duo/start    2v2 with another player against two bots (trainer-duo.cjs)
// The games are kept apart from "Last games": <dir>/index.json and <dir>/<gameID>.json.gz. A report's
// games are watched again by the bot's developer with scripts/trainer/ReplayTrainerGame.ts.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const panel = require("./trainer-stats.cjs");
const makeDuo = require("./trainer-duo.cjs");

const { chart } = require("./trainer-analysis.cjs");
const { total, VERSION: SCORE_VERSION } = require("./trainer-score.cjs");

const BOT_NAME = "Teamstats.PRO";
// the maps of OpenFront's ranked 1v1 (src/server/MapPlaylist.ts get1v1Config)
const MAPS = ["Australia", "Iceland", "Asia", "Europe Classic"];
const MAX_KEPT = Number(process.env.MAX_TRAINER_GAMES || 1000);
const MAX_AT_ONCE = Number(process.env.MAX_TRAINER_GAMES_AT_ONCE || 15);
const STARTS_PER_HOUR = 30;
const MAX_COMMENT = 3000;
// a game without a record after this long was never played (or an update cut it off)
const UNPLAYED_MS = 4 * 3600 * 1000;

// The bot's numbers, made by scripts/trainer/train.ts.
let bot = { version: "2.00", maps: {} };
try {
  bot = JSON.parse(
    fs.readFileSync(path.join(__dirname, "trainer-bot.json"), "utf8"),
  );
} catch {
  // the defaults of the engine's TrainerPolicy.ts
}

// What its land looks like: the gallery skin "Hell Yeah" by Bembe, copied so that replays keep it.
let botPattern = null;
try {
  botPattern = JSON.parse(
    fs.readFileSync(path.join(__dirname, "trainer-skin.json"), "utf8"),
  );
} catch {
  // a plain colour
}

// The same rules as ranked 1v1; the second player is one nation, which the engine turns into our bot.
function gameConfig(map, compact) {
  const numbers = bot.maps?.[map];
  return {
    gameMap: map,
    gameMapSize: compact ? "Compact" : "Normal",
    gameType: "Private",
    gameMode: "Free For All",
    difficulty: "Impossible",
    maxPlayers: 1,
    nations: 1,
    bots: compact ? 100 : 400,
    maxTimerValue: compact ? 10 : 15,
    spawnImmunityDuration: 30 * 10,
    infiniteGold: false,
    infiniteTroops: false,
    donateGold: false,
    donateTroops: false,
    instantBuild: false,
    randomSpawn: false,
    disabledUnits: [],
    trainerBotName: BOT_NAME,
    ...(numbers ? { trainerPolicy: JSON.stringify(numbers) } : {}),
    ...(botPattern ? { trainerBotPattern: botPattern } : {}),
  };
}

// The bot alone against 400 tribes, by the rules of Speedruns Solo on teamstats.pro. Nobody plays
// these games on the server: scripts/trainer/speedrun.ts did, and a replay plays them again.
function speedrunConfig(policy = bot.speedrun) {
  return {
    gameMap: "Australia",
    gameMapSize: "Normal",
    gameType: "Private",
    gameMode: "Free For All",
    difficulty: "Impossible",
    nations: 1,
    bots: 400,
    infiniteGold: false,
    infiniteTroops: false,
    donateGold: false,
    donateTroops: false,
    instantBuild: false,
    randomSpawn: false,
    disabledUnits: [],
    trainerBotName: BOT_NAME,
    trainerPolicy: JSON.stringify(policy ?? { v: 1 }),
    ...(botPattern ? { trainerBotPattern: botPattern } : {}),
  };
}

// The runs of this version of the bot: { version, made, runs: [{ id, time, turns }], record? }
// runs are on random starts, by bot.speedrun. record is one run on a chosen start, with numbers found
// for that start alone (Bembe 2026-12-30): { id, time, turns, policy }. It never counts in the average.
let speedruns = null;
try {
  const d = JSON.parse(
    fs.readFileSync(path.join(__dirname, "bot-speedruns.json"), "utf8"),
  );
  if (d.version === String(bot.version) && d.runs.length > 0) speedruns = d;
} catch {
  // none recorded
}

const bestRun = () =>
  speedruns
    ? [...speedruns.runs, speedruns.record ?? speedruns.runs[0]].reduce(
        (a, b) => (b.time < a.time ? b : a),
      )
    : null;
const speedrunById = (id) =>
  speedruns
    ? [...speedruns.runs, speedruns.record].find((r) => r?.id === id)
    : undefined;

function speedrunStats() {
  if (!speedruns) return null;
  const { runs, version, made } = speedruns;
  const best = bestRun();
  return {
    map: "Australia",
    version,
    made,
    runs: runs.length,
    average: runs.reduce((sum, r) => sum + r.time, 0) / runs.length,
    best: best.time,
    replay: best.id,
  };
}

/** The record of one of those runs: nobody gives an order in it, so its turns are empty. */
function speedrunRecord(id, build) {
  const run = speedrunById(id);
  if (!run) return null;
  const start = Date.parse(speedruns.made);
  const duration = Math.round(run.turns / 10);
  return zlib.gzipSync(
    JSON.stringify({
      version: "v0.0.2",
      gitCommit: build,
      info: {
        gameID: id,
        lobbyCreatedAt: start,
        lobbyFillTime: 0,
        config: speedrunConfig(run.policy),
        players: [],
        start,
        end: start + duration * 1000,
        duration,
        num_turns: run.turns,
        winner: ["nation", BOT_NAME],
      },
      turns: [],
    }),
  );
}

// A .zip of files that are not packed again (the records are gzip already).
function zip(files) {
  const parts = [];
  const list = [];
  let at = 0;
  const now = new Date();
  const time =
    (now.getUTCHours() << 11) |
    (now.getUTCMinutes() << 5) |
    (now.getUTCSeconds() >> 1);
  const date =
    ((now.getUTCFullYear() - 1980) << 9) |
    ((now.getUTCMonth() + 1) << 5) |
    now.getUTCDate();
  for (const { name, data } of files) {
    const n = Buffer.from(name, "utf8");
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x800, 2); // names in UTF-8
    common.writeUInt16LE(0, 4); // stored
    common.writeUInt16LE(time, 6);
    common.writeUInt16LE(date, 8);
    common.writeUInt32LE(zlib.crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from("PK\x03\x04", "latin1"), common, n, data);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    list.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), common, tail, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

/** Did the player choose a place to start? Nobody else in the match gives orders. */
const spawned = (rec) =>
  (rec.turns || []).some((t) =>
    (t.intents || []).some((i) => i.type === "spawn"),
  );

/** The server noted the player as gone, and they did not come back: watchers kept the match running. */
function gaveUp(rec) {
  let gone = false;
  for (const t of rec.turns || [])
    for (const i of t.intents || [])
      if (i.type === "mark_disconnected") gone = i.isDisconnected === true;
  return gone;
}

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const RESULT = {
  win: "gracz wygrał",
  loss: "bot wygrał",
  left: "gracz wyszedł w ciągu pierwszych 1:30, mecz się nie liczy",
};

/** The report for Bembe: readable summary, the same as data, and the games. */
function report(games, readRecord, duos = []) {
  const rows = [];
  const rows2 = [];
  const files = [];
  const md = [
    "# Raport z treningu 1v1 z botem",
    "",
    `Zrobiony: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
    `Gry: ${games.length} (gracz wygrał ${games.filter((g) => g.result === "win").length}, bot wygrał ${games.filter((g) => g.result === "loss").length}), z komentarzem: ${games.filter((g) => g.comment).length}`,
    "",
    "Wrzuć cały ten plik .zip do projektu, żeby poprawić bota. W folderze `gry` są zapisy meczów, w `gry.json` te same dane co niżej.",
    "",
  ];
  for (const g of games) {
    const data = readRecord(g.gameID);
    const file = data ? `gry/${g.gameID}.json.gz` : null;
    if (data) files.push({ name: file, data });
    const { user, ...row } = g;
    rows.push({ ...row, file });
    md.push(
      `## ${g.gameID}: ${g.map}${g.compact ? " (compact)" : ""}, ${g.player}`,
      "",
      `- Kiedy: ${new Date(g.start).toISOString().slice(0, 16).replace("T", " ")} UTC, długość ${clock(g.duration)}`,
      ...(g.score
        ? [`- Ocena gry gracza: ${Math.round(total(g.score))}/100`]
        : []),
      `- Wynik: ${RESULT[g.result]}${g.leftEarly && g.result !== "left" ? " (gracz wyszedł przed końcem, wygrywa ten, kto miał wtedy więcej lądu)" : ""}`,
      `- Wersja bota: ${g.bot}, wersja gry: ${g.commit}`,
      "",
      g.comment
        ? g.comment
            .split("\n")
            .map((l) => "> " + l)
            .join("\n")
        : "(bez komentarza)",
      "",
    );
  }
  if (duos.length > 0)
    md.push("# Mecze 2v2 (dwóch graczy przeciwko dwóm botom)", "");
  for (const g of duos) {
    const data = readRecord(g.gameID);
    const file = data ? `gry-2v2/${g.gameID}.json.gz` : null;
    if (data) files.push({ name: file, data });
    const names = g.players.map((p) => p.name);
    rows2.push({ ...g, players: names, file });
    md.push(
      `## ${g.gameID}: ${g.map}${g.compact ? " (compact)" : ""}, ${names.join(" + ")}`,
      "",
      `- Kiedy: ${new Date(g.start).toISOString().slice(0, 16).replace("T", " ")} UTC, długość ${clock(g.duration)}`,
      `- Wynik: ${{ win: "gracze wygrali", loss: "boty wygrały", left: "bez wyniku, gracze wyszli" }[g.result]}`,
      `- Wersja bota: ${g.bot}, wersja gry: ${g.commit}`,
      "",
      g.comment
        ? g.comment
            .split("\n")
            .map((l) => "> " + l)
            .join("\n")
        : "(bez komentarza)",
      "",
    );
  }
  return zip([
    { name: "raport.md", data: Buffer.from(md.join("\n")) },
    { name: "gry.json", data: Buffer.from(JSON.stringify(rows, null, 2)) },
    ...(duos.length > 0
      ? [
          {
            name: "gry-2v2.json",
            data: Buffer.from(JSON.stringify(rows2, null, 2)),
          },
        ]
      : []),
    ...files,
  ]);
}

/**
 * front.cjs gives its own tools:
 * userId(req), userName(req), siteCall(path, body), readJson(req, max), sendJson(res, code, body), createGame(config),
 * lobbyRows(rooms).
 */
module.exports = function trainer({ dir, build, ...front }) {
  let index = []; // newest first
  let lastReport = 0;
  let since = 0; // the panel's statistics count matches started from here on
  const indexFile = dir && path.join(dir, "index.json");
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(indexFile)) {
      try {
        const d = JSON.parse(fs.readFileSync(indexFile, "utf8"));
        index = d.games;
        lastReport = d.lastReport || 0;
        since = d.since || 0;
      } catch (e) {
        // never written over: the comments in it can still be saved by hand
        fs.renameSync(indexFile, `${indexFile}.broken-${Date.now()}`);
        console.error("Trainer games: the index was damaged:", e.message);
      }
    }
  }
  const firstStart = since === 0;
  if (firstStart) since = Date.now();
  const recordFile = (id) => path.join(dir, `${id}.json.gz`);
  const analysis = require("./trainer-analysis.cjs")({ dir, recordFile, save });
  const best = bestRun();
  const bestReplay = require("./speedrun-replay.cjs")({
    dir,
    run: best,
    record: best && speedrunRecord(best.id, build || "DEV"),
    analysis,
  });
  let writing = Promise.resolve();
  function save() {
    const data = JSON.stringify({ lastReport, since, games: index });
    writing = writing.then(async () => {
      try {
        await fs.promises.writeFile(indexFile + ".tmp", data);
        await fs.promises.rename(indexFile + ".tmp", indexFile);
      } catch (e) {
        console.error("Cannot save the trainer index:", e.message);
      }
    });
    return writing;
  }
  if (dir && firstStart) void save();

  // What the site says about an account, for a minute: a permission taken away ends soon after.
  const rights = new Map();
  async function rightsOf(uid) {
    if (!dir || !/^\d{5,25}$/.test(uid))
      return { trainer: false, admin: false };
    const old = rights.get(uid);
    if (old && Date.now() - old.at < 60 * 1000) return old;
    const r = await front.siteCall("/api/play/trainer", { user: uid });
    // the site is down or restarts: what it said last still holds for a while
    if (r.status !== 200)
      return old && Date.now() - old.at < 30 * 60 * 1000
        ? old
        : { trainer: false, admin: false };
    const now = {
      trainer: r.body.trainer === true,
      admin: r.body.admin === true,
      at: Date.now(),
    };
    if (rights.size > 2000) rights.clear();
    rights.set(uid, now);
    return now;
  }

  const starts = new Map(); // account -> times of its starts in the last hour
  const finished = () => index.filter((g) => g.end);
  const replays = (g) => !g.gone && front.playable(g.commit);
  const duo = makeDuo({
    dir,
    bot,
    pattern: botPattern,
    maxKept: MAX_KEPT,
    front,
    replays,
  });

  async function start(uid, req, res, twos = false) {
    const b = await front.readJson(req, 2000);
    if (!b || !MAPS.includes(b.map))
      return front.sendJson(res, 400, { error: "Unknown map." });
    const now = Date.now();
    const mine = (starts.get(uid) || []).filter((t) => t > now - 3600 * 1000);
    if (mine.length >= STARTS_PER_HOUR)
      return front.sendJson(res, 429, {
        error: "Too many games in an hour. Try again a bit later.",
      });
    const running =
      index.filter((g) => !g.end && now - g.start < 20 * 60 * 1000).length +
      duo.running(now);
    if (running >= MAX_AT_ONCE)
      return front.sendJson(res, 503, {
        error:
          "All lobby slots are in use right now. Join a friend's lobby or try again in a few minutes.",
      });
    starts.set(uid, [...mine, now]);
    const compact = b.compact === true;
    const gameID = twos
      ? await duo.start(uid, front.userName(req), { map: b.map, compact })
      : await front.createGame(gameConfig(b.map, compact));
    if (!gameID)
      return front.sendJson(res, 502, {
        error: "The game did not start. Try again.",
      });
    if (twos) return front.sendJson(res, 200, { gameID });
    index = index.filter(
      (g) => g.end || g.comment || now - g.start < UNPLAYED_MS,
    );
    index.unshift({
      gameID,
      user: uid,
      map: b.map,
      compact,
      bot: String(bot.version),
      start: now,
      end: 0,
    });
    void save();
    return front.sendJson(res, 200, { gameID });
  }

  // `guest`: without the permission only a 2v2 that a friend invited them to
  async function comment(uid, req, res, guest = false) {
    const b = await front.readJson(req, 20000);
    const two = b && duo.mine(b.gameID, uid);
    const g =
      two ||
      (!guest &&
        b &&
        index.find((x) => x.gameID === b.gameID && x.user === uid));
    if (!g || typeof b.text !== "string")
      return front.sendJson(res, 404, { error: "No such game." });
    const text = b.text
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0009\u000b-\u001f]/g, " ")
      .trim()
      .slice(0, MAX_COMMENT);
    if (text) {
      g.comment = text;
      g.commentAt = Date.now();
    } else {
      delete g.comment;
      delete g.commentAt;
    }
    await (two ? duo.save() : save());
    return front.sendJson(res, 200, { ok: true, comment: text });
  }

  // The site asks for one game of the player who opened soothxng tool there: { id, game, aud, exp }, signed.
  async function data(gameID, req, res) {
    const t = await front.readTicket(
      String(req.headers.authorization || "").replace(/^Bearer /, ""),
      "teamstats-bot-data",
    );
    if (best && t && t.game === gameID && gameID === best.id) {
      if (!(await rightsOf(String(t.id))).trainer)
        return front.sendJson(res, 404, { error: "not found" });
      return bestReplay.send(res, front.sendJson);
    }
    const g =
      t &&
      t.game === gameID &&
      index.find((x) => x.gameID === gameID && x.stats === 1);
    if (
      !g ||
      (g.user !== String(t.id) && !(await rightsOf(String(t.id))).admin)
    )
      return front.sendJson(res, 404, { error: "not found" });
    let body;
    try {
      body = await fs.promises.readFile(analysis.fullFile(gameID));
    } catch {
      return front.sendJson(res, 404, { error: "not found" });
    }
    res.writeHead(200, {
      "Content-Type": "application/gzip",
      "Cache-Control": "private, no-store",
      "Content-Length": body.length,
    });
    res.end(body);
  }

  bestReplay.prepare();
  // matches from before the statistics, or cut off by a restart
  for (const g of finished()) analysis.add(g, false);

  // Matches kept before spawns and leavers were looked at, or scored by an older formula (Bembe 2026-12-30).
  async function lookAgain() {
    let looked = 0;
    for (const g of finished()) {
      const first = g.noSpawn === undefined && !g.gone;
      if (first)
        try {
          const data = await fs.promises.readFile(recordFile(g.gameID));
          g.noSpawn = !spawned(JSON.parse(zlib.gunzipSync(data).toString()));
        } catch {
          continue;
        }
      else if (g.stats !== 1 || g.noSpawn || g.scored === SCORE_VERSION)
        continue;
      looked++;
      const before = g.result;
      await analysis.check(g);
      if (first ? g.noSpawn || g.leftEarly : g.result !== before)
        console.log(
          `Trainer game ${g.gameID}: ${g.noSpawn ? "never spawned" : `left early, ${g.result}`}`,
        );
    }
    if (looked) await save();
  }
  if (dir) void lookAgain();

  const isNew = (g) => Math.max(g.end, g.commentAt || 0) > lastReport;

  /** Everybody's games: for the admin panel of teamstats.pro, which signs a ticket for its admins. */
  function everything(res) {
    const games = finished();
    const counts = new Set(panel.counted(games, since).map((g) => g.gameID));
    front.sendJson(res, 200, {
      bot: String(bot.version),
      since,
      all: games.filter((g) => !g.gone).length,
      fresh: games.filter((g) => !g.gone && isNew(g)).length,
      players: panel.ranking(games, since),
      games: games.slice(0, 1000).map(({ size, ...g }) => ({
        ...g,
        counts: counts.has(g.gameID),
        replay: replays(g),
      })),
    });
  }

  /** Everybody else with a finished game, the last to play first: whose page an admin can open. */
  function players(uid) {
    const all = new Map();
    for (const g of finished().sort((a, b) => b.end - a.end))
      if (g.user !== uid && !all.has(g.user))
        all.set(g.user, { user: g.user, player: g.player });
    return [...all.values()];
  }

  /** Matches out of the statistics, back in, or deleted: the rating and the ranking are counted anew each time. */
  async function change(req, res) {
    const b = await front.readJson(req, 20000);
    const what = b?.do;
    if (
      !["exclude", "include", "delete"].includes(what) ||
      !Array.isArray(b.ids)
    )
      return front.sendJson(res, 400, { error: "Bad request." });
    const ids = new Set(b.ids);
    const picked = finished().filter((g) => ids.has(g.gameID));
    for (const g of picked) {
      if (what === "exclude") g.out = true;
      else if (what === "include") delete g.out;
      else {
        g.deleted = true; // for the analysis that may be running
        await fs.promises.unlink(recordFile(g.gameID)).catch(() => {});
        analysis.remove(g.gameID);
      }
    }
    if (what === "delete") index = index.filter((g) => !g.deleted);
    await save();
    return front.sendJson(res, 200, { changed: picked.length });
  }

  async function download(query, res) {
    const what = query.get("what");
    const ids = query.get("ids")?.split(",");
    const upTo = Date.now();
    const games = finished().filter(
      (g) =>
        !g.gone && (ids ? ids.includes(g.gameID) : what === "all" || isNew(g)),
    );
    const body = report(
      games,
      (id) => {
        try {
          return fs.readFileSync(recordFile(id));
        } catch {
          return null;
        }
      },
      ids
        ? []
        : duo.finished().filter((g) => !g.gone && (what === "all" || isNew(g))),
    );
    const day = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="trening-1v1-${day}.zip"`,
      "Content-Length": body.length,
      "Cache-Control": "no-store",
    });
    // "new" starts again only once the whole file is out; picked games change nothing
    res.end(body, () => {
      if (ids) return;
      lastReport = upTo;
      void save();
    });
  }

  return {
    isTrainerRecord: (rec) => rec?.info?.config?.trainerBotName !== undefined,

    /** The finished game from the worker; persistent ids and reports are already gone. */
    async store(rec, users = {}) {
      const id = String(rec.info.gameID);
      if (!dir || !/^[A-Za-z0-9]{4,16}$/.test(id)) return false;
      const g = index.find((x) => x.gameID === id);
      // Started through here or not at all: without an owner nobody could see it.
      if (!g) return duo.store(rec, users, recordFile);
      const w = Array.isArray(rec.info.winner) ? rec.info.winner : null;
      const p = (rec.info.players || [])[0];
      const data = zlib.gzipSync(JSON.stringify(rec));
      await fs.promises.writeFile(recordFile(id), data);
      Object.assign(g, {
        player: String(p?.username || "?").slice(0, 30),
        start: Number(rec.info.start) || g.start,
        end: Date.now(),
        duration: Number(rec.info.duration) || 0,
        // "left" until the statistics tell who had more land (trainer-analysis.cjs)
        result:
          w === null || gaveUp(rec)
            ? "left"
            : w[0] === "player"
              ? "win"
              : "loss",
        commit: String(rec.gitCommit || "").slice(0, 40),
        size: data.length,
        noSpawn: !spawned(rec),
      });
      // the replays of the oldest go away, their results stay for the statistics
      for (const old of finished()
        .filter((x) => !x.gone)
        .slice(MAX_KEPT)) {
        old.gone = true;
        fs.promises.unlink(recordFile(old.gameID)).catch(() => {});
        analysis.forget(old.gameID);
      }
      await save();
      analysis.add(g);
      return true;
    },

    /** The packed record for its player or an admin, else null. */
    async read(id, req) {
      if (speedrunById(id)) {
        const { trainer } = await rightsOf(front.userId(req));
        return trainer ? speedrunRecord(id, build || "DEV") : null;
      }
      const g = dir && index.find((x) => x.gameID === id && x.end);
      const uid = front.userId(req);
      const two = dir && uid ? duo.allowed(id, uid) : null;
      if (two !== null)
        return two || (await rightsOf(uid)).admin
          ? fs.promises.readFile(recordFile(id)).catch(() => null)
          : null;
      if (!g || !uid) return null;
      if (g.user !== uid && !(await rightsOf(uid)).admin) return null;
      return fs.promises.readFile(recordFile(id)).catch(() => null);
    },

    /** Answers /api/tsp/trainer...; false when the address is not one of these. */
    async handle(req, res, u) {
      if (!/^\/api\/tsp\/trainer(\/|$)/.test(u.pathname)) return false;
      const wanted = /^\/api\/tsp\/trainer\/data\/([A-Za-z0-9]{4,16})$/.exec(
        u.pathname,
      );
      if (wanted && req.method === "GET") {
        await data(wanted[1], req, res);
        return true;
      }
      const op = `${req.method} ${u.pathname.slice("/api/tsp/trainer".length)}`;
      const ticket = req.headers["x-tsp-admin"];
      if (dir && ticket && /^(GET \/(admin|report)|POST \/admin)$/.test(op)) {
        if (!(await front.readTicket(String(ticket), "teamstats-game-admin")))
          front.sendJson(res, 403, { error: "No permission." });
        else if (op === "GET /admin") everything(res);
        else if (op === "POST /admin") await change(req, res);
        else await download(u.searchParams, res);
        return true;
      }
      const uid = front.userId(req);
      const me = await rightsOf(uid);
      if (!me.trainer) {
        // everybody's home page asks this one
        if (op === "GET ") front.sendJson(res, 200, { trainer: false });
        else if (op === "POST /comment" && uid && dir)
          await comment(uid, req, res, true);
        else front.sendJson(res, 403, { error: "No permission." });
        return true;
      }
      // an admin looks at another player's page; it is only for reading, so POST knows nothing of it
      const of = req.method === "GET" ? u.searchParams.get("of") : null;
      if (of !== null && !me.admin) {
        front.sendJson(res, 403, { error: "No permission." });
        return true;
      }
      if (of !== null && !finished().some((g) => g.user === of)) {
        front.sendJson(res, 404, { error: "not found" });
        return true;
      }
      const whose = of ?? uid;
      if (op === "GET ") {
        const games = finished().filter((g) => g.user === whose);
        front.sendJson(res, 200, {
          trainer: true,
          admin: me.admin,
          ...(me.admin && { user: uid, players: players(uid) }),
          bot: String(bot.version),
          speedruns: speedrunStats(),
          maps: MAPS,
          games: games
            .slice(0, 500)
            .map(({ user, commit, size, gone, ...g }) => ({
              ...g,
              replay: replays({ commit, gone }),
            })),
        });
      } else if (op === "POST /start") await start(uid, req, res);
      else if (op === "GET /duo")
        front.sendJson(res, 200, await duo.list(uid, me.admin));
      else if (op === "POST /duo/start") await start(uid, req, res, true);
      else if (op === "POST /comment") await comment(uid, req, res);
      else if (op === "GET /stats") {
        const id = u.searchParams.get("game");
        const g = finished().find(
          (x) => x.gameID === id && (me.admin || x.user === uid),
        );
        if (id && !g) front.sendJson(res, 404, { error: "No such game." });
        else
          front.sendJson(
            res,
            200,
            g
              ? await analysis.match(g)
              : await panel.profile(
                  whose,
                  finished(),
                  since,
                  analysis.numbers,
                  chart,
                  me.admin,
                ),
          );
      } else if (op === "GET /report" && me.admin)
        await download(u.searchParams, res);
      else front.sendJson(res, 404, { error: "not found" });
      return true;
    },
  };
};

module.exports.speedrunConfig = speedrunConfig;
module.exports.BOT_VERSION = String(bot.version);
