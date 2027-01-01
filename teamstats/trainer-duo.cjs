// 2v2 against two of our bots (Bembe 2027-01-01), a part of trainer.cjs: same bot, same permission, but rooms for two
// players and a list of matches of its own, so nothing here reaches the 1v1 statistics, rating and ranking.
//   GET  /api/tsp/trainer/duo        the open rooms and my matches (an admin gets everybody's)
//   POST /api/tsp/trainer/duo/start  { map, compact } -> { gameID }: a room that waits for a second player
// The second player joins like any lobby, from the list or by the invite link of the lobby; the match starts by itself
// with both in. The worker says which accounts played (x-tsp-users), so a friend with the link needs no permission.
// Kept next to the 1v1 games: <dir>/duo.json and <dir>/<gameID>.json.gz.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const BOT_NAME = "Gucio";
// a room without a match after this long is forgotten; its lobby is long gone
const UNPLAYED_MS = 4 * 3600 * 1000;

/** The rules of OpenFront's ranked 2v2; the nations' side is two nations, which the engine turns into our bots. */
function duoConfig(map, compact, { numbers, pattern } = {}) {
  return {
    gameMap: map,
    gameMapSize: compact ? "Compact" : "Normal",
    gameType: "Private",
    gameMode: "Team",
    playerTeams: "Humans Vs Nations",
    difficulty: "Impossible",
    maxPlayers: 2,
    nations: 2,
    bots: compact ? 100 : 400,
    maxTimerValue: compact ? 10 : 15,
    spawnImmunityDuration: 30 * 10,
    infiniteGold: false,
    infiniteTroops: false,
    donateGold: true,
    donateTroops: true,
    instantBuild: false,
    randomSpawn: false,
    disabledUnits: [],
    trainerBotName: BOT_NAME,
    ...(numbers ? { trainerPolicy: JSON.stringify(numbers) } : {}),
    ...(pattern ? { trainerBotPattern: pattern } : {}),
  };
}

/** front.lobbyRows(rooms) is the front's list of open lobbies; `bot` and `pattern` come from trainer.cjs. */
module.exports = function duo({ dir, bot, pattern, maxKept, front, replays }) {
  let index = []; // newest first
  const file = dir && path.join(dir, "duo.json");
  if (dir && fs.existsSync(file)) {
    try {
      index = JSON.parse(fs.readFileSync(file, "utf8")).games;
    } catch (e) {
      // never written over: the comments in it can still be saved by hand
      fs.renameSync(file, `${file}.broken-${Date.now()}`);
      console.error("2v2 games: the index was damaged:", e.message);
    }
  }
  let writing = Promise.resolve();
  function save() {
    const data = JSON.stringify({ games: index });
    writing = writing.then(async () => {
      try {
        await fs.promises.writeFile(file + ".tmp", data);
        await fs.promises.rename(file + ".tmp", file);
      } catch (e) {
        console.error("Cannot save the 2v2 index:", e.message);
      }
    });
    return writing;
  }

  const rooms = new Map(); // gameID -> what lobbyRows needs; a room leaves it once its match starts or nobody is there
  const finished = () => index.filter((g) => g.end);
  const played = (g, uid) => g.players.some((p) => p.user === uid);

  async function openRooms(uid) {
    if (rooms.size === 0) return [];
    const rows = await front.lobbyRows(rooms);
    return rows
      .filter((r) => r.players === 1)
      .map((r) => {
        const room = rooms.get(r.gameID);
        const g = index.find((x) => x.gameID === r.gameID);
        return {
          gameID: r.gameID,
          host: r.host,
          map: r.map,
          compact: g?.compact === true,
          since: r.since,
          mine: room?.owner === uid,
        };
      });
  }

  return {
    /** Matches going on now, for the limit that 1v1 and 2v2 share. */
    running: (now) =>
      index.filter((g) => !g.end && now - g.start < 20 * 60 * 1000).length,

    async start(uid, name, { map, compact }) {
      const made = await front.createGame(
        duoConfig(map, compact, { numbers: bot.maps?.[map], pattern }),
        true,
      );
      if (!made) return null;
      const now = Date.now();
      // one waiting room per player: an older one leaves the list
      for (const [id, r] of rooms) if (r.owner === uid) rooms.delete(id);
      rooms.set(made.gameID, {
        gameID: made.gameID,
        port: made.port,
        owner: uid,
        host: name,
        avatar: "",
        at: now,
      });
      index = index.filter((g) => g.end || now - g.start < UNPLAYED_MS);
      index.unshift({
        gameID: made.gameID,
        players: [{ user: uid, name }],
        map,
        compact,
        bot: String(bot.version),
        start: now,
        end: 0,
      });
      void save();
      return made.gameID;
    },

    async list(uid, admin) {
      return {
        rooms: await openRooms(uid),
        games: finished()
          .filter((g) => admin || played(g, uid))
          .slice(0, 200)
          .map(({ commit, size, gone, players, ...g }) => ({
            ...g,
            mine: played({ players }, uid),
            players: players.map((p) => p.name),
            replay: replays({ commit, gone }),
          })),
      };
    },

    /** One match of this player, to write its comment. */
    mine: (gameID, uid) =>
      index.find((g) => g.gameID === gameID && played(g, uid)),
    save,
    finished,

    /** May this account watch the match? */
    allowed: (gameID, uid) => {
      const g = index.find((x) => x.gameID === gameID && x.end);
      return g === undefined ? null : played(g, uid);
    },

    /** The finished match from the worker, false when it is not one of ours. `users`: account by clientID. */
    async store(rec, users, recordFile) {
      const g = index.find((x) => x.gameID === String(rec.info.gameID));
      if (!g) return false;
      rooms.delete(g.gameID);
      const data = zlib.gzipSync(JSON.stringify(rec));
      await fs.promises.writeFile(recordFile(g.gameID), data);
      const w = Array.isArray(rec.info.winner) ? rec.info.winner : null;
      Object.assign(g, {
        players: (rec.info.players || []).slice(0, 2).map((p) => ({
          user: String(users[p.clientID] || ""),
          name: String(p.username || "?").slice(0, 30),
        })),
        start: Number(rec.info.start) || g.start,
        end: Date.now(),
        duration: Number(rec.info.duration) || 0,
        result:
          w === null
            ? "left"
            : w[0] === "team" && w[1] === "Humans"
              ? "win"
              : "loss",
        commit: String(rec.gitCommit || "").slice(0, 40),
        size: data.length,
      });
      for (const old of finished()
        .filter((x) => !x.gone)
        .slice(maxKept)) {
        old.gone = true;
        fs.promises.unlink(recordFile(old.gameID)).catch(() => {});
      }
      await save();
      return true;
    },
  };
};

module.exports.duoConfig = duoConfig;
