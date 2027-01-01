// TeamStats.Pro game: one public port in front of OpenFront's master (3000) and worker (3001),
// doing what nginx.conf does on OpenFront's own servers: /wN/... goes to worker N (path without
// the /wN prefix), /api/create_game to a worker, everything else to the master. WebSockets too.
// Also the gate: without the access cookie or a Discord login nobody can create a lobby (guests get the
// home page, join links and public lobbies); /?key=<ACCESS_KEY> sets the cookie and opens the host panel.
// Everyone logged in with Discord on teamstats.pro may host too: the site's /play hands over a short-lived
// ticket signed with the site's own Ed25519 key, checked here with the public half from
// PLAY_SITE/api/play/pubkey (no shared secret to set), and /?ticket=<ticket> turns it into a signed
// player cookie. Such a host has one lobby or game at a time (key holders have no limit).
// PLAY_SITE=off turns Discord hosts off.
// Site identity (Bembe 2026-11-15): the ticket also carries the player's name, clan tag and avatar from their
// teamstats.pro account; the player cookie keeps them, /api/tsp/me hands them to the page (UsernameInput fills
// the name and tag fields from it) and game sockets get an x-tsp-user header with the Discord id, so the
// worker knows which player is which site account. Finished games come back from the worker to
// /internal/game-result (loopback + API_KEY only), are signed here with a key made at start (public half at
// /api/tsp/pubkey) and POSTed to PLAY_SITE/api/play/game-result, which stores them on the player's profile.
const http = require("http");
const net = require("net");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { promisify } = require("util");
const brotliCompress = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const PORT = Number(process.env.PORT || 8080);
// other ports only in tests/server/Front.test.ts
const MASTER = Number(process.env.TSP_TEST_MASTER_PORT || 3000);
const WORKER_BASE = Number(process.env.TSP_TEST_WORKER_PORT || 3001);
const NUM_WORKERS = Number(process.env.NUM_WORKERS || 1);
const ACCESS_KEY = process.env.ACCESS_KEY || "";
const PLAY_SITE = String(process.env.PLAY_SITE || "https://teamstats.pro")
  .trim()
  .replace(/\/+$/, "");
// The site lets this User-Agent through its bot blocker for the game endpoints (JR-WEBPAGE bots.js).
const GAME_UA = "TeamStatsPro-Game/1.0 (+https://teamstats.pro/play)";
const COOKIE = "tsp_host";
const USER_COOKIE = "tsp_user";
const USER_COOKIE_MS = 30 * 24 * 3600 * 1000;
const cookieValue = ACCESS_KEY
  ? crypto
      .createHash("sha256")
      .update("tsp-host:" + ACCESS_KEY)
      .digest("hex")
      .slice(0, 32)
  : "";
const ticketsOn = PLAY_SITE !== "" && PLAY_SITE !== "off";
// The site's admin Traffic card (tab "TeamStats Game"): the page beats there from the player's browser
// (src/client/TspBeat.ts), finished games are reported by this front (/internal/game-record).
const BEAT_URL = ticketsOn ? `${PLAY_SITE}/api/play/beat?p=tsgame` : null;
// Bembe 2026-11-18: a Discord login is not needed to play or to host. Since 2026-12-30 only with PLAY_GATE=off (gateOn).
// Guests are limited per IP (one open lobby, LOBBIES_PER_HOUR); GUEST_HOSTS=off brings the old
// rule back (only key holders and Discord logins create lobbies, guests only join).
const guestHosts = String(process.env.GUEST_HOSTS || "on").trim() !== "off";
// Signs the player cookie: stable across restarts when ACCESS_KEY is set, otherwise new per start
// (hosts then just open /play again).
const COOKIE_KEY = ACCESS_KEY
  ? crypto
      .createHash("sha256")
      .update("tsp-user:" + ACCESS_KEY)
      .digest()
  : crypto.randomBytes(32);

// The site's public ticket key, fetched on demand and kept for 10 minutes.
let siteKey = { key: null, at: 0 };
async function sitePublicKey(force) {
  const age = Date.now() - siteKey.at;
  if (siteKey.key && age < (force ? 60 * 1000 : 10 * 60 * 1000))
    return siteKey.key;
  try {
    const r = await fetch(`${PLAY_SITE}/api/play/pubkey`, {
      headers: { "User-Agent": GAME_UA },
      signal: AbortSignal.timeout(4000),
    });
    if (r.ok)
      siteKey = { key: crypto.createPublicKey(await r.text()), at: Date.now() };
  } catch (e) {
    console.error("Cannot fetch the site's ticket key:", e.message);
  }
  return siteKey.key;
}

// Whether teamstats.pro answers, asked at most every 20 s: nobody is sent there while it is down.
let siteSeen = { at: 0, up: null };
function siteUp() {
  if (siteSeen.up && Date.now() - siteSeen.at < 20000) return siteSeen.up;
  siteSeen = {
    at: Date.now(),
    up: fetch(`${PLAY_SITE}/api/play/pubkey`, {
      headers: { "User-Agent": GAME_UA },
      signal: AbortSignal.timeout(2500),
    })
      .then((r) => r.ok)
      .catch(() => false),
  };
  return siteSeen.up;
}

function route(url) {
  const m = /^\/w(\d+)(\/.*)?$/.exec(url.split("?")[0]);
  // only this game's own workers: /w99999/ is no port at all, and /w80/ would reach other programs here
  if (m && Number(m[1]) < NUM_WORKERS) {
    const q = url.includes("?") ? url.slice(url.indexOf("?")) : "";
    return { port: WORKER_BASE + Number(m[1]), path: (m[2] || "/") + q };
  }
  if (/^\/api\/create_game(\?|$)/.test(url))
    return {
      port: WORKER_BASE + Math.floor(Math.random() * NUM_WORKERS),
      path: url,
    };
  return { port: MASTER, path: url };
}

function cookies(req) {
  const out = {};
  for (const c of (req.headers.cookie || "").split(/;\s*/)) {
    const i = c.indexOf("=");
    if (i > 0) out[c.slice(0, i)] = c.slice(i + 1);
  }
  return out;
}
const sign = (s) =>
  crypto.createHmac("sha256", COOKIE_KEY).update(s).digest("base64url");
// By bytes: timingSafeEqual throws when the byte lengths differ, and letters outside ASCII take more than one byte.
const sameSig = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
// Signed value: base64url(JSON) + "." + HMAC(prefix + body). Returns the JSON when the signature fits and exp is ahead.
function readSigned(v, prefix) {
  if (!v) return null;
  const [body, sig] = String(v).split(".");
  if (!body || !sig || !sameSig(sig, sign(prefix + body))) return null;
  try {
    const d = JSON.parse(Buffer.from(body, "base64url").toString());
    return d && d.id && d.exp > Date.now() ? d : null;
  } catch {
    return null;
  }
}
// Ticket from the site's /play: base64url(JSON {id, name, aud, exp}) + "." + Ed25519 signature of the body.
async function readTicket(t, aud = "teamstats-game") {
  if (!ticketsOn || !t) return null;
  const [body, sig] = String(t).split(".");
  if (!body || !sig) return null;
  let d;
  try {
    d = JSON.parse(Buffer.from(body, "base64url").toString());
  } catch {
    return null;
  }
  if (!d || !d.id || d.aud !== aud || !(d.exp > Date.now())) return null;
  for (const force of [false, true]) {
    const key = await sitePublicKey(force);
    if (!key) return null;
    try {
      if (
        crypto.verify(
          null,
          Buffer.from(body),
          key,
          Buffer.from(sig, "base64url"),
        )
      )
        return d;
    } catch {
      return null;
    }
  }
  return null;
}
// Only testers play here (Bembe 2026-12-30): people who logged in with Discord and signed up themselves on the page
// below. The site keeps the list (JR-WEBPAGE auth.js playAccess); admins and TRAINER holders always get in.
// PLAY_GATE=off opens the game to everyone again.
const gateOn = ticketsOn && process.env.PLAY_GATE !== "off";
const access = new Map(); // Discord id -> { state, play, at }, for a minute: a permission taken away ends soon after
async function accessOf(uid, join) {
  if (!/^\d{5,25}$/.test(uid)) return { state: "guest", play: false };
  const old = access.get(uid);
  if (!join && old && Date.now() - old.at < (old.play ? 60 : 5) * 1000)
    return old;
  const r = await siteCall("/api/play/access", {
    user: uid,
    op: join ? "join" : "get",
  });
  // the site is down or restarts: what it said last still holds for a while
  if (r.status !== 200)
    return old && old.play && Date.now() - old.at < 30 * 60 * 1000
      ? old
      : { state: "down", play: false };
  const now = {
    state: String(r.body.state || "new"),
    play: r.body.play === true,
    at: Date.now(),
  };
  if (access.size > 2000) access.clear();
  access.set(uid, now);
  return now;
}
const mayPlay = async (req) =>
  !gateOn || hasKey(req) || (await accessOf(userId(req))).play;
// Open without that: the login, the legal pages, files of the build, what teamstats.pro asks (own signed tickets) and
// the workers (/internal, own key). Everything else is closed, so a new address is never open by accident.
const OPEN_PATH =
  /^\/(login|logout|host|tsp-move|join-test|robots\.txt|favicon\.ico|(terms-of-service|privacy-policy)\.html|api\/tsp\/(me|pubkey|admin\/games|trainer\/(admin|report|data\/[A-Za-z0-9]+))|internal\/[a-z-]+|(_assets|images)\/[A-Za-z0-9_./-]+\.(js|css|png|webp|svg|ico|jpe?g|gif|woff2?))$/;

// Discord id of a host who came with a ticket (the player cookie), or "".
const siteUser = (req) => readSigned(cookies(req)[USER_COOKIE], "u:");
const userId = (req) => String(siteUser(req)?.id || "");
const short = (v, n) => String(v ?? "").slice(0, n);
// Discord's standard pictures, or the site's own address of a picture (no Discord id in it, since 2026-12-26)
const AVATAR_URL = /^https:\/\/(cdn\.discordapp\.com|teamstats\.pro\/avatar)\//;
function userCookie(who) {
  const body = Buffer.from(
    JSON.stringify({
      id: String(who.id),
      name: short(who.name, 20),
      tag: /^[A-Za-z0-9]{2,5}$/.test(String(who.tag || "")) ? who.tag : "",
      avatar: AVATAR_URL.test(String(who.avatar || ""))
        ? short(who.avatar, 200)
        : "",
      exp: Date.now() + USER_COOKIE_MS,
    }),
  ).toString("base64url");
  return `${USER_COOKIE}=${body}.${sign("u:" + body)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${USER_COOKIE_MS / 1000}`;
}
const hasKey = (req) => !!ACCESS_KEY && cookies(req)[COOKIE] === cookieValue;
function hasAccess(req) {
  if (guestHosts || (!ACCESS_KEY && !ticketsOn)) return true;
  return hasKey(req) || !!userId(req);
}
// Who owns a lobby for the limits: the Discord id, or "guest:<ip>" for a guest.
const hostId = (req) =>
  userId(req) || (guestHosts ? "guest:" + clientIp(req) : "");
// Making a lobby needs the key or a Discord login. The home page itself is open (Bembe 2026-11-18:
// guests without Discord could not get into the game at all): guests see Join, the public lobbies
// and "Host a lobby" (-> log in), but no Create Lobby (GameModeSelector.ts reads tsp_host_ui).
// Join links, the game's files and the game sockets are open too.
// Express also answers /API/create_game, /api/create_game/ and %-coded letters, so any spelling counts.
function isCreateGame(url) {
  let p = url.split("?")[0];
  try {
    p = decodeURIComponent(p);
  } catch {}
  return /create_game/i.test(p);
}
function isHostOnly(req) {
  const p = req.url.split("?")[0];
  // /streamer-mode is the host's address bar in streamer mode (code hidden):
  // a guest who got it pastes the real invite link instead
  if (p === "/streamer-mode") return true;
  return isCreateGame(req.url);
}

// Readable hint for the page (not a secret, the real check is the cookies above): this browser
// is a host, so the home page shows Create Lobby. Guests who end up on the home page only see Join.
const HOST_UI_COOKIE = "tsp_host_ui=1; Path=/; SameSite=Lax; Max-Age=31536000";

// One open lobby or running game per ticket host: their last game id and its worker port.
const lastGame = new Map();
// Against abuse (Bembe 2026-11-15: every Discord login may host, guests only join): at most
// MAX_DISCORD_LOBBIES open lobbies/games of Discord hosts at once (server resources), and at most
// LOBBIES_PER_HOUR new lobbies per account and per IP in an hour. Key holders are not limited.
const MAX_DISCORD_LOBBIES = Number(process.env.MAX_DISCORD_LOBBIES || 25);
const LOBBIES_PER_HOUR = Number(process.env.LOBBIES_PER_HOUR || 12);
const recentCreates = new Map(); // account id or "ip:<addr>" -> times of new lobbies in the last hour
function tooManyCreates(keys) {
  const cutoff = Date.now() - 3600 * 1000;
  for (const k of keys) {
    const list = (recentCreates.get(k) || []).filter((t) => t > cutoff);
    recentCreates.set(k, list);
    if (list.length >= LOBBIES_PER_HOUR) return true;
  }
  return false;
}
function noteCreate(keys) {
  for (const k of keys) recentCreates.get(k)?.push(Date.now());
  if (recentCreates.size > 5000)
    for (const [k, v] of recentCreates) if (!v.length) recentCreates.delete(k);
}
async function openDiscordLobbies(exceptUid) {
  let n = 0;
  for (const [id, g] of lastGame) {
    if (id === exceptUid) continue;
    if (await gameExists(g)) n++;
    else lastGame.delete(id);
  }
  return n;
}
// The visitor's address. Railway's edge writes X-Real-IP; cf-connecting-ip and the first x-forwarded-for can be sent
// by the visitor, so they are never believed. Without an edge in front (local), the socket is the visitor.
const BEHIND_EDGE =
  !!process.env.RAILWAY_PROJECT_ID || process.env.TRUST_X_REAL_IP === "1";
const clientIp = (req) => {
  if (BEHIND_EDGE) {
    const real = String(req.headers["x-real-ip"] || "").trim();
    if (net.isIP(real)) return real;
    // the last one was added by the proxy next to us
    const last = String(req.headers["x-forwarded-for"] || "")
      .split(",")
      .pop()
      .trim();
    if (net.isIP(last)) return last;
  }
  return req.socket.remoteAddress || "";
};
// Headers only this front may set for the master and the workers.
const FRONT_HEADERS =
  /^(x-tsp-.*|cf-connecting-ip|x-real-ip|x-forwarded-for|forwarded|true-client-ip)$/i;
// The address the game server sees (Worker.ts getClientIp, Express req.ip): one value, set here.
const ipHeaders = (req) => {
  const ip = clientIp(req);
  return ip ? { "cf-connecting-ip": ip, "x-forwarded-for": ip } : {};
};
function gameExists(g, freeWhenHostGone) {
  return new Promise((resolve) => {
    const r = http.get(
      {
        host: "127.0.0.1",
        port: g.port,
        path: `/api/game/${g.id}/exists`,
        timeout: 1500,
      },
      (res) => {
        let b = "";
        res.on("data", (c) => {
          b += c;
        });
        res.on("end", () => {
          try {
            const j = JSON.parse(b);
            // "open" (newer workers): finished, won or host-left games free the slot
            resolve(
              !!j.exists &&
                j.open !== false &&
                !(freeWhenHostGone && j.hostGone),
            );
          } catch {
            resolve(false);
          }
        });
      },
    );
    r.on("timeout", () => r.destroy());
    r.on("error", () => resolve(false));
  });
}

// Public lobbies (Bembe 2026-11-16): a host logged in with Discord (or with the key) flips "Public game"
// in the lobby (HostLobbyModal.ts) and the lobby shows on the home page (TspPublicLobbies.ts) until it
// starts or closes. One public lobby per account; MAX_PUBLIC_LOBBIES in all.
const MAX_PUBLIC_LOBBIES = Number(process.env.MAX_PUBLIC_LOBBIES || 30);
const publicLobbies = new Map(); // gameID -> { gameID, port, owner, host, avatar, at }
function getJsonLocal(port, path) {
  return new Promise((resolve) => {
    const r = http.get(
      { host: "127.0.0.1", port, path, timeout: 1500 },
      (res) => {
        let b = "";
        res.on("data", (c) => {
          if (b.length < 200000) b += c;
        });
        res.on("end", () => {
          try {
            resolve(res.statusCode === 200 ? JSON.parse(b) : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    r.on("timeout", () => r.destroy());
    r.on("error", () => resolve(null));
  });
}
async function findGamePort(gameID) {
  for (let i = 0; i < NUM_WORKERS; i++) {
    const e = await getJsonLocal(WORKER_BASE + i, `/api/game/${gameID}/exists`);
    if (e && e.exists) return WORKER_BASE + i;
  }
  return 0;
}
let publicCache = { at: 0, list: [] };
async function publicLobbyList() {
  if (Date.now() - publicCache.at < 4000) return publicCache.list;
  const list = await openLobbyRows(publicLobbies);
  publicCache = { at: Date.now(), list };
  return list;
}
// The lobbies of a map (gameID -> { port, host, avatar, at }) still waiting for players, as the home page shows them.
async function openLobbyRows(lobbies) {
  const list = [];
  for (const [id, l] of lobbies) {
    if (Date.now() - l.at > 3 * 3600 * 1000) {
      lobbies.delete(id);
      continue;
    }
    const e = await getJsonLocal(l.port, `/api/game/${id}/exists`);
    // no answer from a busy game server says nothing about the lobby
    if (!e) {
      if (l.row) list.push(l.row);
      continue;
    }
    // gone, finished, started or left by its host: off the list
    if (!e.exists || e.open === false || e.started) {
      lobbies.delete(id);
      continue;
    }
    const info = await getJsonLocal(l.port, `/api/game/${id}`);
    if (!info) {
      if (l.row) list.push(l.row);
      continue;
    }
    const cfg = info.gameConfig || {};
    const players = (info.clients || []).filter((c) => !c.spectator).length;
    l.row = {
      gameID: id,
      host: l.host,
      avatar: l.avatar,
      map: String(cfg.gameMap || ""),
      scenario: info.scenario?.id ? String(info.scenario.id) : null,
      mode: String(cfg.gameMode || ""),
      teams: cfg.playerTeams == null ? null : String(cfg.playerTeams),
      fog: cfg.fogOfWar === true,
      players,
      maxPlayers: Number(cfg.maxPlayers) || null,
      since: l.at,
    };
    list.push(l.row);
  }
  return list;
}

// Clans (Bembe 2026-12-22): the clans, members and ranks live on the site (JR-WEBPAGE play-clans.js); this front asks
// with signed requests naming the account from the signed cookie. "Call clan": the host of a lobby calls their clan and
// every member sees the lobby on the home page until it starts or closes. Calls are kept here, in memory only.
const CLAN_OPS = new Set([
  "join",
  "withdraw",
  "create",
  "leave",
  "accept",
  "decline",
  "remove",
  "role",
  "settings",
]);
const CLAN_KEEP_MS = 60 * 1000;
const clanMembers = new Map(); // account -> { at, tag }: the clan the account is in, "" = none
const clanCalls = new Map(); // gameID -> { tag, port, owner, host, avatar, at }
let clanListCache = { at: 0, r: null };
let clanListRun = null;
function rememberClan(uid, tag) {
  clanMembers.delete(uid);
  clanMembers.set(uid, { at: Date.now(), tag: tag || "" });
  if (clanMembers.size > 5000)
    clanMembers.delete(clanMembers.keys().next().value);
}
async function siteClan(op, uid, more) {
  const r = await siteCall("/api/play/clan", {
    ...more,
    op,
    ...(uid ? { user: uid } : {}),
  });
  if (r.status === 200 && uid) {
    if (op === "me" || op === "leave") rememberClan(uid, r.body.tag);
    else if (r.body.myRole) rememberClan(uid, r.body.tag);
  }
  // someone was let in, removed or given a rank: their clan is asked again
  if (more?.target) clanMembers.delete(String(more.target));
  return r;
}
async function clanTagOf(uid) {
  if (!uid || !ticketsOn) return "";
  const hit = clanMembers.get(uid);
  if (hit && Date.now() - hit.at < CLAN_KEEP_MS) return hit.tag;
  const r = await siteClan("me", uid);
  // the site does not answer: what was known last
  return r.status === 200 ? r.body.tag || "" : hit?.tag || "";
}
function clanList() {
  if (clanListCache.r && Date.now() - clanListCache.at < 30000)
    return Promise.resolve(clanListCache.r);
  clanListRun ??= siteClan("list", "")
    .then((r) => {
      if (r.status === 200) clanListCache = { at: Date.now(), r };
      // the site is away for a moment: the list as it was
      return r.status === 200 ? r : clanListCache.r || r;
    })
    .finally(() => (clanListRun = null));
  return clanListRun;
}
async function handleClan(req, res, u) {
  const uid = userId(req);
  if (!ticketsOn) return sendJson(res, 503, { error: "Clans are off here." });
  if (u.pathname === "/api/tsp/clans" && req.method === "GET") {
    const r = await clanList();
    return sendJson(res, r.status, r.body);
  }
  if (u.pathname === "/api/tsp/clan" && req.method === "GET") {
    const r = await siteClan("clan", uid, {
      tag: short(u.searchParams.get("tag"), 10),
    });
    return sendJson(res, r.status, r.body);
  }
  if (!uid) return sendJson(res, 401, { error: "Log in with Discord first." });
  // The home page asks this every few seconds: who am I in which clan, and who calls it.
  if (u.pathname === "/api/tsp/clan/me" && req.method === "GET") {
    const r = await siteClan("me", uid);
    return sendJson(res, r.status, r.body);
  }
  if (u.pathname === "/api/tsp/clan/calls" && req.method === "GET") {
    const tag = await clanTagOf(uid);
    const mine = new Map(
      [...clanCalls].filter(([, c]) => tag && c.tag === tag),
    );
    const calls = await openLobbyRows(mine);
    // openLobbyRows took the closed ones out of the copy
    for (const [id, c] of clanCalls)
      if (tag && c.tag === tag && !mine.has(id)) clanCalls.delete(id);
    return sendJson(res, 200, {
      tag,
      calls: calls.map((c) => ({
        ...c,
        mine: mine.get(c.gameID)?.owner === uid,
      })),
    });
  }
  if (req.method !== "POST") return sendJson(res, 405, { error: "POST only" });
  const b = await readJson(req, 4000);
  if (!b || typeof b !== "object")
    return sendJson(res, 400, { error: "Bad request." });
  if (u.pathname === "/api/tsp/clan/call") {
    const gameID = String(b.gameID || "");
    if (!/^[A-Za-z0-9]{4,16}$/.test(gameID))
      return sendJson(res, 400, { error: "Bad lobby." });
    if (!hasKey(req) && lastGame.get(uid)?.id !== gameID)
      return sendJson(res, 403, {
        error: "Only the host of this lobby can call the clan.",
      });
    if (b.call !== true) {
      clanCalls.delete(gameID);
      return sendJson(res, 200, { called: false });
    }
    const tag = await clanTagOf(uid);
    if (!tag)
      return sendJson(res, 409, {
        error: "You are not in a clan yet. Join one in Clans on the home page.",
      });
    const known = lastGame.get(uid);
    const port = known?.id === gameID ? known.port : await findGamePort(gameID);
    const e = port
      ? await getJsonLocal(port, `/api/game/${gameID}/exists`)
      : null;
    if (!e || !e.exists || e.started)
      return sendJson(res, 409, {
        error: "This lobby has already started or closed.",
      });
    // one call per account: an older lobby of the same host is not called any more
    for (const [id, c] of clanCalls)
      if (id !== gameID && c.owner === uid) clanCalls.delete(id);
    const me = siteUser(req);
    clanCalls.set(gameID, {
      tag,
      port,
      owner: uid,
      host: short(me?.name || "Host", 20),
      avatar: me?.avatar || "",
      at: clanCalls.get(gameID)?.at || Date.now(),
    });
    console.log(new Date().toISOString(), "clan call", tag, gameID, uid);
    return sendJson(res, 200, { called: true, tag });
  }
  if (u.pathname !== "/api/tsp/clan" || !CLAN_OPS.has(b.op))
    return sendJson(res, 404, { error: "Not found" });
  const { op, tag, name, about, discord, open, text, target, role } = b;
  const r = await siteClan(op, uid, {
    tag,
    name,
    about,
    discord,
    open,
    text,
    target,
    role,
  });
  if (r.status === 200) clanListCache.at = 0;
  return sendJson(res, r.status, r.body);
}

// Signs finished games for the site (new key per start; the site fetches /api/tsp/pubkey).
const resultKeys = crypto.generateKeyPairSync("ed25519");
const RESULT_PUB = resultKeys.publicKey.export({ type: "spki", format: "pem" });
const INTERNAL_KEY = process.env.API_KEY || "";
const resultQueue = []; // games the site has not taken yet, retried with a growing wait
let sending = false;
async function sendResults() {
  if (sending) return;
  sending = true;
  while (resultQueue.length) {
    const item = resultQueue[0];
    if (item.next > Date.now()) {
      setTimeout(sendResults, item.next - Date.now());
      break;
    }
    const body = Buffer.from(JSON.stringify(item.game)).toString("base64url");
    const sig = crypto
      .sign(null, Buffer.from(body), resultKeys.privateKey)
      .toString("base64url");
    let ok = false;
    try {
      const r = await fetch(`${PLAY_SITE}/api/play/game-result`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": GAME_UA },
        body: JSON.stringify({ body, sig }),
        signal: AbortSignal.timeout(10000),
      });
      // 4xx other than a bad signature will not get better with a retry
      ok = r.ok || (r.status >= 400 && r.status < 500 && r.status !== 403);
      console.log(
        new Date().toISOString(),
        "game result",
        item.game.gameID,
        "->",
        r.status,
      );
    } catch (e) {
      console.error("Cannot send game result:", e.message);
    }
    if (ok || ++item.tries >= 8) resultQueue.shift();
    else item.next = Date.now() + Math.min(30 * 60000, 15000 * 2 ** item.tries);
  }
  sending = false;
}
// The Skin Gallery's public patterns (no private skin is ever listed by the site), kept 10 minutes.
// SKIN_GALLERY_SITE (default PLAY_SITE) is where they come from; src/server/SiteLink.ts reads the same.
const GALLERY_SITE = String(process.env.SKIN_GALLERY_SITE || PLAY_SITE)
  .trim()
  .replace(/\/+$/, "");
let galleryCache = { at: 0, items: [] };
async function gallerySkins() {
  if (Date.now() - galleryCache.at < 10 * 60 * 1000) return galleryCache.items;
  if (GALLERY_SITE === "off" || !GALLERY_SITE) return [];
  try {
    const r = await fetch(`${GALLERY_SITE}/api/skins`, {
      headers: { "User-Agent": GAME_UA },
      signal: AbortSignal.timeout(6000),
    });
    // an outage must not empty the list: the last one stays until it is over
    if (!r.ok) throw new Error(`the site answered ${r.status}`);
    const d = await r.json();
    const items = (d.items || [])
      .filter(
        (s) =>
          !s.private &&
          typeof s.code === "string" &&
          /^[A-Za-z0-9_-]{4,20}$/.test(String(s.id)),
      )
      .map((s) => ({
        id: s.id,
        pattern:
          "tsp_" + Buffer.from(s.id, "base64url").toString("hex").slice(0, 28),
        name: short(s.name || "Skin", 60),
        code: s.code,
        primary: /^#[0-9a-f]{6}$/i.test(s.primary) ? s.primary : "#ffffff",
        secondary: /^#[0-9a-f]{6}$/i.test(s.secondary)
          ? s.secondary
          : "#000000",
        owner: short(s.owner?.name || "", 40),
        rating: Number(s.rating) || 0,
        ratings: Number(s.ratings) || 0,
        created: short(s.createdAt || "", 30),
      }))
      .sort((a, b) => b.rating - a.rating);
    galleryCache = { at: Date.now(), items };
  } catch (e) {
    console.error("Cannot load the skin gallery:", e.message);
    galleryCache.at = Date.now() - 9 * 60 * 1000;
  }
  return galleryCache.items;
}
// TeamStats maps (Bembe 2026-11-18): public maps of the teamstats.pro Map Gallery for the map picker
// (src/core/game/TspMaps.ts). The list is kept 2 minutes. The map files of one version
// (/api/play/maps/<id>/<v>/<file>, built by the site from the gallery) never change, so the front
// fetches each one once and keeps it in TSP_MAPS_DIR (default next to the game records, on the
// /data volume on Railway): games and replays keep working after the creator edits or hides the map.
const TSP_MAP_FILES = new Set([
  "manifest.json",
  "map.bin",
  "map4x.bin",
  "map16x.bin",
  "thumbnail.webp",
]);
const TSP_MAPS_DIR = (() => {
  const v = String(process.env.TSP_MAPS_DIR || "").trim();
  if (v) return v;
  return fs.existsSync("/data")
    ? "/data/tsp-maps"
    : path.join(__dirname, "..", "data", "tsp-maps");
})();
let tspMapsCache = { at: 0, items: [] };
async function tspMapList() {
  if (Date.now() - tspMapsCache.at < 2 * 60 * 1000) return tspMapsCache.items;
  if (GALLERY_SITE === "off" || !GALLERY_SITE) return [];
  try {
    const r = await fetch(`${GALLERY_SITE}/api/play/maps`, {
      headers: { "User-Agent": GAME_UA },
      signal: AbortSignal.timeout(6000),
    });
    // an outage must not empty the list: the last one stays until it is over
    if (!r.ok) throw new Error(`the site answered ${r.status}`);
    const d = await r.json();
    const items = (d.items || [])
      .filter(
        (m) =>
          /^[A-Za-z0-9_-]{4,20}$/.test(String(m.id)) &&
          Number.isInteger(m.v) &&
          m.v >= 0,
      )
      .map((m) => ({
        id: m.id,
        v: m.v,
        name: short(m.name || "Map", 60),
        description: short(m.description || "", 300),
        owner: short(m.owner || "", 40),
        type: m.type === "real" ? "real" : "fictional",
        w: Number(m.w) || 0,
        h: Number(m.h) || 0,
        nations: Number(m.nations) || 0,
        rating: Number(m.rating) || 0,
        ratings: Number(m.ratings) || 0,
      }));
    tspMapsCache = { at: Date.now(), items };
  } catch (e) {
    console.error("Cannot load the map gallery:", e.message);
    tspMapsCache.at = Date.now() - 90 * 1000;
  }
  return tspMapsCache.items;
}
const tspMapFetches = new Map(); // "<id>/<v>/<file>" -> Promise<Buffer>
async function tspMapFile(id, v, file) {
  const key = `${id}/${v}/${file}`;
  const local = path.join(TSP_MAPS_DIR, `${id}.${v}`, file);
  try {
    return await fs.promises.readFile(local);
  } catch {}
  if (GALLERY_SITE === "off" || !GALLERY_SITE) return null;
  if (!tspMapFetches.has(key)) {
    const p = (async () => {
      // the first request of a map version makes the site build it: allow some time
      const r = await fetch(`${GALLERY_SITE}/api/play/maps/${key}`, {
        headers: { "User-Agent": GAME_UA },
        signal: AbortSignal.timeout(file === "thumbnail.webp" ? 10000 : 90000),
      });
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      try {
        fs.mkdirSync(path.dirname(local), { recursive: true });
        fs.writeFileSync(local + ".tmp", buf);
        fs.renameSync(local + ".tmp", local);
      } catch (e) {
        console.error("Cannot keep TeamStats map file", key, e.message);
      }
      return buf;
    })().finally(() => tspMapFetches.delete(key));
    tspMapFetches.set(key, p);
  }
  try {
    return await tspMapFetches.get(key);
  } catch (e) {
    console.error("Cannot fetch TeamStats map file", key, e.message);
    return null;
  }
}
// Scenarios of the teamstats.pro Scenario Gallery for the lobby's Scenario mode (src/client/TspScenariosClient.ts),
// kept like the maps above: the list for a minute, the files of one version (/api/play/scenarios/<id>/<v>/<file>)
// for good in TSP_SCENARIOS_DIR, so running games and replays outlive an edit or a hidden scenario. The players'
// own browsers check the document and build the game from it; this server only passes it on.
const SCENARIO_FILES = new Map([
  ["scenario.json", 64 * 1024 * 1024], // size limits; the same as MAX_DOCUMENT_JSON_BYTES in TspScenario.ts
  ["thumb", 2 * 1024 * 1024],
]);
const TSP_SCENARIOS_DIR =
  String(process.env.TSP_SCENARIOS_DIR || "").trim() ||
  (fs.existsSync("/data")
    ? "/data/tsp-scenarios"
    : path.join(__dirname, "..", "data", "tsp-scenarios"));
const scenarioSite = () =>
  GALLERY_SITE && GALLERY_SITE !== "off" ? GALLERY_SITE : null;
let scenarioCache = { at: 0, items: [], failed: false };
let scenarioListing = null; // the request under way
// `maxAge` 5 s: for a player who has just published one
async function scenarioList(maxAge = 60 * 1000) {
  if (!scenarioSite()) return { items: [], failed: false };
  if (Date.now() - scenarioCache.at < maxAge) return scenarioCache;
  scenarioListing ??= loadScenarioList().finally(
    () => (scenarioListing = null),
  );
  await scenarioListing;
  return scenarioCache;
}
async function loadScenarioList() {
  try {
    const r = await fetch(`${GALLERY_SITE}/api/play/scenarios`, {
      headers: { "User-Agent": GAME_UA },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error(`the site answered ${r.status}`);
    const d = await r.json();
    const num = (v) => Number(v) || 0;
    const items = (Array.isArray(d.items) ? d.items : [])
      .filter(
        (m) =>
          /^[A-Za-z0-9_-]{4,20}$/.test(String(m.id)) &&
          Number.isInteger(m.v) &&
          m.v >= 0,
      )
      .map((m) => ({
        id: m.id,
        v: m.v,
        name: short(m.name || "Scenario", 64),
        description: short(m.description || "", 1000),
        owner: short(m.owner || "", 40),
        w: num(m.w),
        h: num(m.h),
        nations: num(m.nations),
        playable: num(m.playable),
        teams: num(m.teams),
        rating: num(m.rating),
        ratings: num(m.ratings),
        updatedAt: num(m.updatedAt),
      }));
    scenarioCache = { at: Date.now(), items, failed: false };
  } catch (e) {
    console.error("Cannot load the scenario gallery:", e.message);
    // the last list stays; asked again in 10 s
    scenarioCache = {
      at: Date.now() - 50 * 1000,
      items: scenarioCache.items,
      failed: scenarioCache.items.length === 0,
    };
  }
}
// The body of an answer, or null past the limit.
async function readLimited(r, max) {
  if (Number(r.headers.get("content-length")) > max) {
    await r.body?.cancel();
    return null;
  }
  const parts = [];
  let size = 0;
  for await (const part of r.body) {
    size += part.length;
    if (size > max) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}
const scenarioFetches = new Map(); // "<id>/<v>/<file>" -> Promise<Buffer | null>
// The file as it is kept: the document gzipped, the picture as it came. null: not there, throws: no answer.
async function scenarioFile(id, v, file) {
  const key = `${id}/${v}/${file}`;
  const doc = file === "scenario.json";
  const local = path.join(
    TSP_SCENARIOS_DIR,
    `${id}.${v}`,
    doc ? file + ".gz" : file,
  );
  try {
    return await fs.promises.readFile(local);
  } catch {}
  if (!scenarioSite()) return null;
  // Only what the gallery lists is asked for, so made-up ids stop here.
  const listed = (l) => l.failed || l.items.some((m) => m.id === id);
  if (!listed(await scenarioList()) && !listed(await scenarioList(5000)))
    return null;
  if (!scenarioFetches.has(key))
    scenarioFetches.set(
      key,
      (async () => {
        const r = await fetch(`${GALLERY_SITE}/api/play/scenarios/${key}`, {
          headers: { "User-Agent": GAME_UA },
          signal: AbortSignal.timeout(30000),
        });
        if (r.status === 404 || r.status === 410) {
          await r.body?.cancel();
          // edited or hidden since the list was loaded
          scenarioCache.at = 0;
          return null;
        }
        if (!r.ok) throw new Error(`the site answered ${r.status}`);
        const raw = await readLimited(r, SCENARIO_FILES.get(file));
        if (!raw || !raw.length || (doc && raw[0] !== 0x7b))
          throw new Error("not a scenario file");
        const buf = doc ? await gzip(raw) : raw;
        try {
          await fs.promises.mkdir(path.dirname(local), { recursive: true });
          await fs.promises.writeFile(local + ".tmp", buf);
          await fs.promises.rename(local + ".tmp", local);
        } catch (e) {
          console.error("Cannot keep scenario file", key, e.message);
        }
        return buf;
      })().finally(() => scenarioFetches.delete(key)),
    );
  return scenarioFetches.get(key);
}
const IMAGE_TYPES = [
  ["image/png", (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47],
  ["image/jpeg", (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8],
  [
    "image/webp",
    (b) => b.length > 12 && b.toString("latin1", 8, 12) === "WEBP",
  ],
];
async function sendScenarioFile(req, res, [, id, v, file]) {
  let buf;
  try {
    buf = SCENARIO_FILES.has(file) ? await scenarioFile(id, v, file) : null;
  } catch (e) {
    console.error(
      "Cannot fetch scenario file",
      `${id}/${v}/${file}`,
      e.message,
    );
    return sendJson(res, 502, {
      error: "The scenario gallery does not answer.",
    });
  }
  if (!buf)
    return sendJson(res, 404, { error: "This scenario is not available." });
  const doc = file === "scenario.json";
  const type = doc
    ? "application/json"
    : IMAGE_TYPES.find(([, is]) => is(buf))?.[0];
  if (!type) return sendJson(res, 404, { error: "Not a picture." });
  const gzipped =
    doc && /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
  const body = doc && !gzipped ? await gunzip(buf) : buf;
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": body.length,
    ...(gzipped ? { "Content-Encoding": "gzip" } : {}),
    ...(doc ? { Vary: "Accept-Encoding" } : {}),
    "Cache-Control": "public, max-age=31536000, immutable",
  });
  return res.end(body);
}
// Finished games, whole (turns too), for "Last games" and replays (Bembe 2026-11-18). The workers hand
// each record to /internal/game-record; it is kept gzipped as <dir>/<gameID>.json.gz and listed in
// <dir>/index.json (newest first, MAX_GAME_RECORDS kept, the oldest files are deleted). On Railway the
// directory must be on a volume (mount it at /data), or the games are gone after every deploy.
// GAME_RECORDS_DIR=off turns it off.
const RECORDS_DIR = (() => {
  const v = String(process.env.GAME_RECORDS_DIR || "").trim();
  if (v === "off") return "";
  if (v) return v;
  return fs.existsSync("/data")
    ? "/data/game-records"
    : path.join(__dirname, "..", "data", "game-records");
})();
const MAX_GAME_RECORDS = Number(process.env.MAX_GAME_RECORDS || 3000);
let recordIndex = [];
if (RECORDS_DIR) {
  try {
    fs.mkdirSync(RECORDS_DIR, { recursive: true });
    recordIndex = JSON.parse(
      fs.readFileSync(path.join(RECORDS_DIR, "index.json"), "utf8"),
    );
    if (!Array.isArray(recordIndex)) recordIndex = [];
  } catch {
    recordIndex = [];
  }
  console.log(
    `Game records in ${RECORDS_DIR} (${recordIndex.length} kept, max ${MAX_GAME_RECORDS})`,
  );
}
const recordFile = (id) => path.join(RECORDS_DIR, `${id}.json.gz`);
let indexWrite = Promise.resolve();
function saveIndex() {
  const data = JSON.stringify(recordIndex);
  indexWrite = indexWrite.then(async () => {
    const f = path.join(RECORDS_DIR, "index.json");
    try {
      await fs.promises.writeFile(f + ".tmp", data);
      await fs.promises.rename(f + ".tmp", f);
    } catch (e) {
      console.error("Cannot save the game index:", e.message);
    }
  });
}
// What "Last games" shows of one game (no ids of accounts, no persistent ids).
function recordSummary(rec) {
  const info = rec.info || {};
  const cfg = info.config || {};
  const players = (info.players || []).map((p) => ({
    id: String(p.clientID || ""),
    name: short(p.username, 30),
    tag: p.clanTag ? short(p.clanTag, 5) : "",
  }));
  const w = Array.isArray(info.winner) ? info.winner : null;
  const winIds = new Set(
    w ? w.slice(w[0] === "player" ? 1 : 2).map(String) : [],
  );
  return {
    gameID: String(info.gameID),
    commit: short(rec.gitCommit, 40),
    map: short(cfg.gameMap, 40),
    ...(info.scenario?.id ? { scenario: short(info.scenario.id, 20) } : {}),
    mode: short(cfg.gameMode, 20),
    teams: cfg.playerTeams == null ? null : short(cfg.playerTeams, 20),
    fog: cfg.fogOfWar === true,
    start: Number(info.start) || 0,
    end: Number(info.end) || Date.now(),
    duration: Number(info.duration) || 0,
    winnerTeam: w && w[0] !== "player" ? short(w[1], 30) : null,
    winners: players.filter((p) => winIds.has(p.id)).map((p) => p.name),
    players: players.map((p) => (p.tag ? `[${p.tag}] ${p.name}` : p.name)),
  };
}
// Records kept before 2026-12-26 may still name who reported whom.
function withoutReports(gz) {
  const text = zlib.gunzipSync(gz).toString();
  if (!text.includes('"reports":')) return gz;
  const rec = JSON.parse(text);
  delete rec.info.reports;
  return zlib.gzipSync(JSON.stringify(rec));
}
// clientID -> site account of the players of a match against our bots (Archive.ts)
function usersOf(req) {
  try {
    return JSON.parse(String(req.headers["x-tsp-users"] || "{}")) || {};
  } catch {
    return {};
  }
}
async function storeRecord(rec, users) {
  const id = String(rec?.info?.gameID || "");
  if (!RECORDS_DIR || !/^[A-Za-z0-9]{4,16}$/.test(id)) return false;
  // persistent ids are private (OpenFront's API scrubs them too)
  for (const p of rec.info.players || []) if (p) p.persistentID = null;
  // who reported whom is for the admin only: next to the records, never in one (anyone can read those)
  if (rec.info.reports?.length)
    await fs.promises
      .appendFile(
        path.join(RECORDS_DIR, "reports.jsonl"),
        rec.info.reports
          .map(
            (r) => JSON.stringify({ gameID: id, at: Date.now(), ...r }) + "\n",
          )
          .join(""),
      )
      .catch((e) => console.error("Cannot keep player reports:", e.message));
  delete rec.info.reports;
  if (trainer.isTrainerRecord(rec)) return trainer.store(rec, users);
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(rec)));
  await fs.promises.writeFile(recordFile(id), gz);
  recordIndex = recordIndex.filter((g) => g.gameID !== id);
  recordIndex.unshift(recordSummary(rec));
  for (const old of recordIndex.splice(MAX_GAME_RECORDS))
    fs.promises.unlink(recordFile(old.gameID)).catch(() => {});
  saveIndex();
  console.log(
    new Date().toISOString(),
    "game record",
    id,
    Math.round(gz.length / 1024) + " KB",
  );
  return true;
}

// May this build play the record of that commit? (JoinLobbyModal.checkArchivedGame asks with x-tsp-replay)
const playable = require("./engine.cjs").sameEngine({
  dir: RECORDS_DIR,
  build: String(process.env.GIT_COMMIT || ""),
});

// 1v1 training against our bot: games, comments and the report (trainer.cjs), next to the records.
const trainer = require("./trainer.cjs")({
  dir: RECORDS_DIR && ticketsOn ? path.join(RECORDS_DIR, "trainer") : "",
  build: String(process.env.GIT_COMMIT || ""),
  playable,
  userId: (req) => userId(req),
  userName: (req) => short(siteUser(req)?.name || "Player", 20),
  lobbyRows: (rooms) => openLobbyRows(rooms),
  siteCall: (p, body) => siteCall(p, body),
  readTicket: (t, aud) => readTicket(t, aud),
  readJson: (req, max) => readJson(req, max),
  sendJson: (res, code, v) => sendJson(res, code, v),
  // A lobby without a host (it starts by itself when its one seat is taken), made by the admin bot's
  // door of a worker: the page itself can never set the bot's part of a game's settings.
  // With `where`, also the worker's port: { gameID, port }.
  async createGame(config, where = false) {
    const port = WORKER_BASE + Math.floor(Math.random() * NUM_WORKERS);
    try {
      const r = await fetch(
        `http://127.0.0.1:${port}/api/adminbot/create_game`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-admin-bot-key": process.env.ADMIN_BOT_API_KEY || INTERNAL_KEY,
          },
          body: JSON.stringify(config),
          signal: AbortSignal.timeout(8000),
        },
      );
      const j = await r.json();
      if (r.ok && j.gameID)
        return where ? { gameID: String(j.gameID), port } : String(j.gameID);
      console.error("Trainer game refused:", r.status, j.error);
    } catch (e) {
      console.error("Cannot make a trainer game:", e.message);
    }
    return null;
  },
});

// A signed request to the site ({ body: base64url(JSON), sig }), checked there with /api/tsp/pubkey.
async function siteCall(path, payload) {
  const body = Buffer.from(
    JSON.stringify({ ...payload, sentAt: Date.now() }),
  ).toString("base64url");
  const sig = crypto
    .sign(null, Buffer.from(body), resultKeys.privateKey)
    .toString("base64url");
  try {
    const r = await fetch(`${PLAY_SITE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": GAME_UA },
      body: JSON.stringify({ body, sig }),
      signal: AbortSignal.timeout(8000),
    });
    let j = null;
    try {
      j = await r.json();
    } catch {}
    return { status: r.status, body: j || { error: "site error" } };
  } catch (e) {
    return { status: 502, body: { error: "site unreachable: " + e.message } };
  }
}
function readJson(req, max) {
  return new Promise((resolve) => {
    // chunks joined as bytes, so a character split between two chunks stays whole
    const parts = [];
    let size = 0;
    req.on("data", (c) => {
      parts.push(c);
      size += c.length;
      if (size > max) {
        resolve(null);
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString("utf8")));
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}
const isLoopback = (req) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
    String(req.socket.remoteAddress || ""),
  );
const sendJson = (res, code, v) => {
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(v));
};
// Only an invite link of this game or the home page, so a login never bounces the player elsewhere.
const safeNext = (n) =>
  /^\/game\/[A-Za-z0-9]{4,16}$/.test(String(n || "")) ? n : "/";

// The login goes through teamstats.pro.
const noLoginPage = (
  next,
) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TeamStats.Pro</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 Inter,system-ui,sans-serif;color:#edf2f7;background:#05060a}
div{width:min(88vw,420px)}h1{margin:0 0 8px;font-size:24px}p{margin:0 0 20px;color:#b9c4d6}
a{display:inline-block;padding:12px 18px;border-radius:6px;background:#57e6ff;color:#05222a;font-weight:700;text-decoration:none}
</style></head><body><div><h1>Login does not work right now</h1><p>teamstats.pro does not answer. Try again in a few minutes.</p><a href="${next}">Back</a></div></body></html>`;

// Shown to guests on host-only addresses (/streamer-mode, /host without tickets): paste the invite link or code.
const INVITE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TeamStats.Pro</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px Inter,system-ui,sans-serif;color:#edf2f7;
background:radial-gradient(circle at 15% -10%,rgba(87,230,255,.10),transparent 40%),radial-gradient(circle at 88% 8%,rgba(176,108,255,.12),transparent 42%),radial-gradient(circle at 50% -10%,#172238 0,#05060a 52%)}
.c{width:min(92vw,440px);padding:28px;border-radius:20px;background:linear-gradient(180deg,rgba(18,26,38,.92),rgba(9,12,18,.95));border:1px solid rgba(110,168,255,.25);box-shadow:0 24px 80px rgba(0,0,0,.5)}
h1{margin:0 0 6px;font-size:26px;letter-spacing:.04em}h1 b{color:#57e6ff}p{margin:0 0 18px;color:#8f9bab;font-size:14px;line-height:1.5}
form{display:flex;gap:8px}input{flex:1;min-width:0;padding:12px;border-radius:10px;border:1px solid #232c3c;background:#05060a;color:#fff;font-size:15px}
input:focus{outline:none;border-color:#57e6ff}button{padding:12px 16px;border:0;border-radius:10px;background:#3d7dff;color:#fff;font-weight:700;cursor:pointer}
.e{color:#ff5d6c;font-size:13px;margin-top:10px;min-height:1em}
.host{display:block;margin:18px 0 0;padding:12px;border-radius:10px;border:1px solid rgba(87,230,255,.35);background:rgba(87,230,255,.08);color:#57e6ff;font-weight:700;text-align:center;text-decoration:none}
.host:hover{background:rgba(87,230,255,.16)}</style></head><body><div class="c">
<h1>TEAMSTATS<b>.PRO</b></h1><p>Paste the invite link (or the lobby code) you got from the host. A link ending in <b>/streamer-mode</b> has no code: ask the host to use <b>Copy invite link</b>.</p>
<form id="f"><input id="i" placeholder="https://…/game/AbCd1234 or AbCd1234" autofocus><button>Join</button></form><div class="e" id="e"></div>
${ticketsOn ? `<a class="host" href="${PLAY_SITE}/play?login=1">Host your own lobby: log in with Discord</a>` : ""}
<p style="margin:18px 0 0;font-size:12px">Unofficial fan project by TeamStats.pro, not affiliated with or endorsed by OpenFront.<br><a href="/terms-of-service.html" style="color:#6ea8ff">Terms</a> · <a href="/privacy-policy.html" style="color:#6ea8ff">Privacy</a> · <a href="https://github.com/Bembe-tech/teamstats-game" style="color:#6ea8ff">Source code (AGPL-3.0)</a> · © OpenFront and Contributors</p></div>
<script>document.getElementById("f").onsubmit=function(ev){ev.preventDefault();var v=document.getElementById("i").value.trim();
var m=/(?:game[/])?([A-Za-z0-9]{8,12})(?:[?#/].*)?$/.exec(v);if(!m){document.getElementById("e").textContent="That does not look like a lobby link or code.";return;}
location.href="/game/"+m[1];};</script></body></html>`;

// What people without access see instead of the game (accessOf). Polish for browsers in Polish, else English.
const GATE_TEXT = {
  en: {
    title: "Test access only",
    about:
      "This is where TeamStats.pro tries out new game modes. Only testers who signed up can play.",
    guest: "Log in with Discord first, then you can sign up.",
    login: "Log in with Discord",
    new: "Do you want to help test? Sign up with the button below.",
    join: "I want to test new modes",
    wait: "Thanks, your request is in. An admin has to approve it. Come back later.",
    no: "This account has no access to the tests.",
    down: "teamstats.pro does not answer right now. Try again in a few minutes.",
    again: "Try again",
    as: "Logged in as",
    out: "Log out",
    legal:
      "Unofficial fan project by TeamStats.pro, not affiliated with or endorsed by OpenFront.",
    terms: "Terms",
    privacy: "Privacy",
    source: "Source code (AGPL-3.0)",
  },
  pl: {
    title: "Dostęp tylko dla testerów",
    about:
      "Tutaj TeamStats.pro testuje nowe tryby gry. Grać mogą tylko testerzy, którzy się zgłosili.",
    guest: "Najpierw zaloguj się przez Discorda, potem możesz się zgłosić.",
    login: "Zaloguj się przez Discorda",
    new: "Chcesz pomóc w testach? Zgłoś się przyciskiem poniżej.",
    join: "Chcę testować nowe tryby",
    wait: "Dzięki, zgłoszenie wysłane. Musi je zatwierdzić administrator. Zajrzyj później.",
    no: "To konto nie ma dostępu do testów.",
    down: "teamstats.pro teraz nie odpowiada. Spróbuj za kilka minut.",
    again: "Spróbuj ponownie",
    as: "Zalogowano jako",
    out: "Wyloguj",
    legal:
      "Nieoficjalny projekt fanowski TeamStats.pro. Nie jest powiązany z OpenFront ani przez OpenFront wspierany.",
    terms: "Regulamin",
    privacy: "Prywatność",
    source: "Kod źródłowy (AGPL-3.0)",
  },
};
const escHtml = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function gatePage(req, state, next) {
  const pl = /^\s*pl\b/i.test(String(req.headers["accept-language"] || ""));
  const t = GATE_TEXT[pl ? "pl" : "en"];
  const st = ["guest", "new", "wait", "no"].includes(state) ? state : "down";
  const q = next === "/" ? "" : "?next=" + encodeURIComponent(next);
  const action = {
    guest: `<a class="b" href="/login${q}">${t.login}</a>`,
    new: `<form method="post" action="/join-test${q}"><button class="b">${t.join}</button></form>`,
    down: `<a class="b" href="${next}">${t.again}</a>`,
  }[st];
  const me = siteUser(req);
  return `<!doctype html><html lang="${pl ? "pl" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>TeamStats.Pro</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 Inter,system-ui,sans-serif;color:#edf2f7;background:#05060a}
main{box-sizing:border-box;width:min(92vw,460px);padding:28px 0}h1{margin:0 0 10px;font-size:28px;line-height:1.2}p{margin:0 0 18px;color:#b9c4d6}
form{margin:0}.b{display:inline-block;padding:13px 20px;border:0;border-radius:6px;background:#57e6ff;color:#05222a;font-family:inherit;font-size:16px;font-weight:700;line-height:1.3;text-decoration:none;cursor:pointer}
.b:hover{background:#8beeff}.b:focus-visible,a:focus-visible{outline:2px solid #fff;outline-offset:2px}
.s{margin:28px 0 0;font-size:13px;color:#8f9bab}.s a{color:#8fbcff}
</style></head><body><main><h1>${t.title}</h1><p>${t.about}</p><p>${t[st]}</p>${action || ""}
${me ? `<p class="s">${t.as} ${escHtml(me.name || "Discord")}. <a href="/logout">${t.out}</a></p>` : ""}
<p class="s">${t.legal}<br><a href="/terms-of-service.html">${t.terms}</a> · <a href="/privacy-policy.html">${t.privacy}</a> · <a href="https://github.com/Bembe-tech/teamstats-game">${t.source}</a> · © OpenFront and Contributors</p></main></body></html>`;
}
function sendGate(req, res, u, state) {
  const next = safeNext(u.pathname);
  if (
    (req.method !== "GET" && req.method !== "HEAD") ||
    /^\/(w\d+\/)?api\//i.test(u.pathname)
  )
    return sendJson(res, 403, {
      error: "Only testers can play here.",
      login: "/login",
    });
  // 200 on the home page: the host may ask it whether the game is alive
  res.writeHead(u.pathname === "/" ? 200 : 403, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    Vary: "Accept-Language, Cookie",
  });
  res.end(req.method === "HEAD" ? undefined : gatePage(req, state, next));
}

// Map files are big and packed well (World 10000: 50 MB raw), but the server sends binary files unpacked. The build
// leaves a .br next to each one (teamstats/compress-maps.cjs); without it the request goes on as before.
const STATIC_DIR = path.join(__dirname, "..", "static");
const takesBrotli = (req) =>
  /(^|[\s,])br(?!\s*;\s*q=0(\.0*)?\s*(,|$))/.test(
    String(req.headers["accept-encoding"] || ""),
  );
async function sendPackedMap(req, res, u) {
  if (req.method !== "GET" || req.headers.range || !takesBrotli(req))
    return false;
  if (
    !/^\/_assets\/([A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.bin$/.test(
      u.pathname,
    )
  )
    return false;
  const file = path.join(STATIC_DIR, u.pathname) + ".br";
  let size;
  try {
    size = (await fs.promises.stat(file)).size;
  } catch {
    return false;
  }
  res.writeHead(200, {
    "Content-Type": "application/octet-stream",
    "Content-Encoding": "br",
    "Content-Length": size,
    "Cache-Control": "public, max-age=31536000, immutable",
    Vary: "Accept-Encoding",
  });
  const stream = fs.createReadStream(file);
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
  return true;
}
// The same for a map of the site's gallery: packed once, kept next to its file.
const mapPacking = new Map(); // path of the .br file -> Promise<Buffer>
async function packedTspMap(id, v, file, buf) {
  const local = path.join(TSP_MAPS_DIR, `${id}.${v}`, file + ".br");
  try {
    return await fs.promises.readFile(local);
  } catch {}
  if (!mapPacking.has(local))
    mapPacking.set(
      local,
      brotliCompress(buf, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
      })
        .then(async (br) => {
          try {
            await fs.promises.writeFile(local + ".tmp", br);
            await fs.promises.rename(local + ".tmp", local);
          } catch (e) {
            console.error("Cannot keep packed map file", local, e.message);
          }
          return br;
        })
        .finally(() => mapPacking.delete(local)),
    );
  return mapPacking.get(local);
}

// Passes the request on; with onDone the answer is buffered and handed over before it is sent.
function proxy(req, res, t, onDone) {
  const up = http.request(
    {
      host: "127.0.0.1",
      port: t.port,
      path: t.path,
      method: req.method,
      headers: {
        ...Object.fromEntries(
          Object.entries(req.headers).filter(([k]) => !FRONT_HEADERS.test(k)),
        ),
        ...ipHeaders(req),
      },
    },
    (r) => {
      if (!onDone) {
        res.writeHead(r.statusCode, r.headers);
        return r.pipe(res);
      }
      const parts = [];
      r.on("data", (c) => parts.push(c));
      r.on("end", () => {
        const body = Buffer.concat(parts);
        onDone(r.statusCode, body);
        res.writeHead(r.statusCode, r.headers);
        res.end(body);
      });
    },
  );
  up.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  // a download the visitor broke off must not stay open on the game's side
  res.on("close", () => {
    if (!res.writableFinished) up.destroy();
  });
  req.pipe(up);
}

// One bad request must never stop the front (and the game with it) for everybody.
process.on("uncaughtException", (e) =>
  console.error(new Date().toISOString(), "front error:", e),
);
process.on("unhandledRejection", (e) =>
  console.error(new Date().toISOString(), "front rejection:", e),
);
const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    const bad = e instanceof URIError || e?.code === "ERR_INVALID_URL";
    if (!bad) console.error(new Date().toISOString(), "request error:", e);
    if (res.headersSent) return res.destroy();
    res.writeHead(bad ? 400 : 500, { "Content-Type": "text/plain" });
    res.end(bad ? "Bad request" : "Server error");
  });
});
// JSON for the inside of an inline <script>: "<" could otherwise end the script and start a new one.
const scriptJson = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
// What /tsp-move may bring into this browser: looks, name and language. Anyone can make a link to that page, so
// nothing that says who the player is (player_persistent_id, sync account).
const MOVE_KEYS =
  /^(settings\.[A-Za-z0-9_.:-]{1,80}|username|clanTag|tspClanTag|usernameIsGenerated|flag|crown|territoryPattern|lang)$/;
async function handle(req, res) {
  const u = new URL(req.url, "http://x");
  // Move from the old Railway address to play.teamstats.pro (Bembe 2026-12-15). The browser keeps the game's
  // settings, skin, effects and name per address, so a page opened on the old address hands them over in the
  // link's #part (never sent to a server) to /tsp-move on the new one, which keeps what that browser already has
  // there and opens the same page. API calls and game sockets on the old address keep working.
  // PLAY_DOMAIN (default DOMAIN) is the new address; MOVE_OLD_HOST=off turns the move off.
  const moveTo = String(
    process.env.PLAY_DOMAIN || process.env.DOMAIN || "",
  ).toLowerCase();
  const reqHost = String(req.headers.host || "")
    .split(":")[0]
    .toLowerCase();
  if (
    process.env.MOVE_OLD_HOST !== "off" &&
    moveTo.includes(".") &&
    moveTo !== "localhost" &&
    reqHost.endsWith(".up.railway.app") &&
    req.method === "GET" &&
    (u.pathname === "/" || /^\/game\/[A-Za-z0-9]{4,16}$/.test(u.pathname)) &&
    /text\/html/.test(String(req.headers.accept || ""))
  ) {
    const target = scriptJson(
      `https://${moveTo}/tsp-move?to=` +
        encodeURIComponent(u.pathname + u.search),
    );
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    return res.end(`<!doctype html><meta charset="utf-8"><title>TeamStats.Pro</title><body style="background:#0b1018;color:#cfe;font:16px sans-serif;text-align:center;padding-top:20vh">Moving to play.teamstats.pro…<script>
var d={},n=0;try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i),v=localStorage.getItem(k);if(k&&v!==null&&v.length<60000&&n<400000){d[k]=v;n+=k.length+v.length;}}}catch(e){}
var h="";try{h=btoa(unescape(encodeURIComponent(JSON.stringify(d)))).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");}catch(e){}
location.replace(${target}+(h?"#"+h:"")+(location.hash&&!h?location.hash:""));
</script></body>`);
  }
  if (u.pathname === "/tsp-move" && req.method === "GET") {
    const to = String(u.searchParams.get("to") || "/");
    // Printed inside a script below: only plain query characters, and "<" escaped on top (scriptJson).
    const safeTo =
      /^\/(game\/[A-Za-z0-9]{4,16})?(\?[A-Za-z0-9_.~%&=+-]*)?$/.test(to)
        ? to
        : "/";
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    return res.end(`<!doctype html><meta charset="utf-8"><title>TeamStats.Pro</title><body style="background:#0b1018"><script>
try{var h=location.hash.slice(1);if(h){var d=JSON.parse(decodeURIComponent(escape(atob(h.replace(/-/g,"+").replace(/_/g,"/")))));
for(var k in d)if(${MOVE_KEYS}.test(k)&&typeof d[k]==="string"&&localStorage.getItem(k)===null)localStorage.setItem(k,d[k]);}}catch(e){}
location.replace(${scriptJson(safeTo)});
</script></body>`);
  }
  if (
    ACCESS_KEY &&
    u.pathname === "/" &&
    u.searchParams.get("key") === ACCESS_KEY
  ) {
    const who = u.searchParams.has("ticket")
      ? await readTicket(u.searchParams.get("ticket"))
      : null;
    res.writeHead(302, {
      "Set-Cookie": [
        `${COOKIE}=${cookieValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`,
        HOST_UI_COOKIE,
        ...(who ? [userCookie(who)] : []),
      ],
      Location: safeNext(u.searchParams.get("next")),
    });
    return res.end();
  }
  // Auto login (Bembe 2026-12-15): someone logged in on teamstats.pro brings its tsp_in cookie (Domain=teamstats.pro)
  // here. Without a game login yet, fetch a ticket from the site once, no click needed. tsp_auto stops loops (10 min)
  // and, after "Log out" here, keeps the game logged out (30 days) until "Log in" is clicked.
  if (
    ticketsOn &&
    req.method === "GET" &&
    (u.pathname === "/" || /^\/game\/[A-Za-z0-9]{4,16}$/.test(u.pathname)) &&
    !u.searchParams.has("ticket") &&
    !siteUser(req) &&
    // tsp_in: the site's sign (no login in it) that this browser is logged in there; tsp_session: before 2026-12-22
    (cookies(req).tsp_in || cookies(req).tsp_session) &&
    !cookies(req).tsp_auto &&
    (await siteUp())
  ) {
    const next =
      u.pathname === "/" ? "" : "&next=" + encodeURIComponent(u.pathname);
    res.writeHead(302, {
      "Set-Cookie": "tsp_auto=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=600",
      "Cache-Control": "no-store",
      Location: `${PLAY_SITE}/play?login=1&auto=1${next}`,
    });
    return res.end();
  }
  // The sign-up button of the page for people without access. The cookie is SameSite=Lax, so no other site can press it.
  if (u.pathname === "/join-test") {
    const uid = userId(req);
    if (gateOn && req.method === "POST" && uid) await accessOf(uid, true);
    res.writeHead(303, {
      Location: safeNext(u.searchParams.get("next")),
      "Cache-Control": "no-store",
    });
    return res.end();
  }
  if (
    gateOn &&
    !OPEN_PATH.test(u.pathname) &&
    !(u.pathname === "/" && u.searchParams.has("ticket")) &&
    !(await mayPlay(req))
  )
    return sendGate(req, res, u, (await accessOf(userId(req))).state);
  // Who this browser is on teamstats.pro (from the player cookie), for the name / tag fields.
  if (u.pathname === "/api/tsp/me") {
    const me = siteUser(req);
    return sendJson(
      res,
      200,
      me
        ? {
            loggedIn: true,
            id: String(me.id),
            name: me.name || "",
            tag: me.tag || "",
            avatar: me.avatar || "",
            site: GALLERY_SITE,
            beat: BEAT_URL,
          }
        : {
            loggedIn: false,
            login: ticketsOn ? "/login" : null,
            site: GALLERY_SITE,
            beat: BEAT_URL,
            beat: BEAT_URL,
          },
    );
  }
  if (u.pathname === "/api/tsp/pubkey") {
    res.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    });
    return res.end(RESULT_PUB);
  }
  // Log in with teamstats.pro: the site's /play logs in with Discord and comes back with a ticket.
  if (u.pathname === "/login" && ticketsOn) {
    const next = safeNext(u.searchParams.get("next"));
    if (!(await siteUp())) {
      res.writeHead(503, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": "30",
      });
      return res.end(noLoginPage(next));
    }
    res.writeHead(302, {
      "Set-Cookie": "tsp_auto=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
      // login=1: the site's /play sends guests without it straight back to the game (no login wall)
      Location: `${PLAY_SITE}/play?login=1${next !== "/" ? "&next=" + encodeURIComponent(next) : ""}`,
    });
    return res.end();
  }
  if (u.pathname === "/logout") {
    res.writeHead(302, {
      "Set-Cookie": [
        `${USER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
        "tsp_auto=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000",
      ],
      Location: "/",
    });
    return res.end();
  }
  // TeamStats maps for the map picker (TspMaps.ts): the list, then the files of one map version.
  if (u.pathname === "/api/tsp/maps" && req.method === "GET") {
    // no links to teamstats.pro here (Bembe 2026-12-30: the site and the game stay apart)
    return sendJson(res, 200, { items: await tspMapList() });
  }
  {
    const m = u.pathname.match(
      /^\/api\/tsp\/maps\/([A-Za-z0-9_-]{4,20})\/(\d{1,9})\/([a-z0-9.]+)$/,
    );
    if (m && req.method === "GET") {
      if (!TSP_MAP_FILES.has(m[3]))
        return sendJson(res, 404, { error: "Not found" });
      const buf = await tspMapFile(m[1], m[2], m[3]);
      if (!buf)
        return sendJson(res, 404, { error: "This map is not available." });
      const type = m[3].endsWith(".json")
        ? "application/json"
        : m[3].endsWith(".bin")
          ? "application/octet-stream"
          : buf.length >= 4 && buf.readUInt32BE(0) === 0x89504e47
            ? "image/png"
            : "image/webp";
      const packed =
        !type.startsWith("image/") && takesBrotli(req)
          ? await packedTspMap(m[1], m[2], m[3], buf).catch(() => null)
          : null;
      const body = packed || buf;
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Length": body.length,
        ...(packed ? { "Content-Encoding": "br" } : {}),
        Vary: "Accept-Encoding",
        "Cache-Control": "public, max-age=31536000, immutable",
      });
      return res.end(body);
    }
  }
  // Scenarios of the Scenario Gallery: the list, then the files of one version.
  if (u.pathname === "/api/tsp/scenarios" && req.method === "GET") {
    const { items, failed } = await scenarioList(
      u.searchParams.has("fresh") ? 5000 : undefined,
    );
    return sendJson(res, 200, {
      items,
      failed,
    });
  }
  {
    const m = u.pathname.match(
      /^\/api\/tsp\/scenarios\/([A-Za-z0-9_-]{4,20})\/(\d{1,9})\/([a-z.]+)$/,
    );
    if (m && req.method === "GET") return sendScenarioFile(req, res, m);
  }
  // Public patterns of the teamstats.pro Skin Gallery for the picker in "Your Profile" (TspPattern.ts).
  if (u.pathname === "/api/tsp/skins" && req.method === "GET") {
    return sendJson(res, 200, { items: await gallerySkins() });
  }
  // Star ratings of the Skin Gallery from inside the game (TspProfile.ts, Bembe 2026-11-18). Same rule as
  // skin-gallery.html: only players logged in with teamstats.pro (Discord) rate; guests get the login link.
  // GET: this account's own stars and own skins. POST { skin, stars }: rate (0 takes the rating back).
  // The front signs the request naming the account from its signed cookie (siteCall), like the settings.
  if (u.pathname === "/api/tsp/skin-rate") {
    const uid = userId(req);
    if (!uid || !ticketsOn)
      return sendJson(res, req.method === "GET" ? 200 : 401, {
        loggedIn: false,
        login: ticketsOn ? "/login" : null,
        error: "Log in with Discord to rate skins.",
      });
    if (req.method === "GET") {
      const r = await siteCall("/api/play/skin-rate", { op: "get", user: uid });
      return sendJson(res, r.status, { loggedIn: true, ...r.body });
    }
    if (req.method !== "POST")
      return sendJson(res, 405, { error: "GET or POST" });
    const b = await readJson(req, 2000);
    const skin = String(b?.skin || "");
    const stars = Number(b?.stars);
    if (
      !/^[A-Za-z0-9_-]{4,20}$/.test(skin) ||
      !Number.isInteger(stars) ||
      stars < 0 ||
      stars > 5
    )
      return sendJson(res, 400, { error: "Rate with 1 to 5 stars." });
    const r = await siteCall("/api/play/skin-rate", {
      op: "rate",
      user: uid,
      skin,
      stars,
    });
    // the new average shows at once for everyone (the list is cached 10 minutes)
    const it = r.status === 200 && r.body?.item;
    const c = it && galleryCache.items.find((x) => x.id === it.id);
    if (c) {
      c.rating = Number(it.rating) || 0;
      c.ratings = Number(it.ratings) || 0;
    }
    return sendJson(res, r.status, r.body);
  }
  // The home page's list of public lobbies (polled every few seconds by TspPublicLobbies.ts).
  if (u.pathname === "/api/tsp/public-lobbies" && req.method === "GET") {
    return sendJson(res, 200, { lobbies: await publicLobbyList() });
  }
  if (/^\/api\/tsp\/(clans|clan|clan\/(me|calls|call))$/.test(u.pathname))
    return handleClan(req, res, u);
  // "Public game" switch of a host: { gameID, public }.
  if (u.pathname === "/api/tsp/public" && req.method === "POST") {
    const me = siteUser(req);
    const uid = hostId(req);
    const key = hasKey(req);
    if (!uid && !key)
      return sendJson(res, 401, {
        error: "Log in with Discord to make a lobby public.",
      });
    const b = await readJson(req, 2000);
    const gameID = String(b?.gameID || "");
    if (!/^[A-Za-z0-9]{4,16}$/.test(gameID))
      return sendJson(res, 400, { error: "bad lobby" });
    const mine = key || lastGame.get(uid)?.id === gameID;
    if (!mine)
      return sendJson(res, 403, {
        error: "Only the host of this lobby can do that.",
      });
    if (!b.public) {
      publicLobbies.delete(gameID);
      publicCache.at = 0;
      return sendJson(res, 200, { public: false });
    }
    const port = lastGame.get(uid)?.port || (await findGamePort(gameID));
    const e = port
      ? await getJsonLocal(port, `/api/game/${gameID}/exists`)
      : null;
    if (!e || !e.exists || e.started)
      return sendJson(res, 409, {
        error: "This lobby has already started or closed.",
      });
    // one public lobby per account: an older one of the same host leaves the list
    for (const [id, l] of publicLobbies)
      if (id !== gameID && l.owner === (uid || "key")) publicLobbies.delete(id);
    if (!publicLobbies.has(gameID) && publicLobbies.size >= MAX_PUBLIC_LOBBIES)
      return sendJson(res, 503, {
        error:
          "The public list is full right now. Share the invite link instead.",
      });
    publicLobbies.set(gameID, {
      gameID,
      port,
      owner: uid || "key",
      host: short(
        me?.name || (uid.startsWith("guest:") ? "Guest" : "Host"),
        20,
      ),
      avatar: me?.avatar || "",
      at: publicLobbies.get(gameID)?.at || Date.now(),
    });
    publicCache.at = 0;
    console.log(new Date().toISOString(), "public lobby", gameID, uid || "key");
    return sendJson(res, 200, { public: true });
  }
  // Game settings of a logged-in player, kept on their teamstats.pro account (src/client/TspProfile.ts).
  // The page talks to this front only; the front asks the site with a signed request naming the account
  // from the signed cookie, so nobody can read or change another account's settings.
  if (u.pathname === "/api/tsp/settings") {
    const uid = userId(req);
    if (!uid || !ticketsOn)
      return sendJson(res, 401, { error: "not logged in" });
    if (req.method !== "GET" && req.method !== "PUT")
      return sendJson(res, 405, { error: "GET or PUT" });
    const put = req.method === "PUT" ? await readJson(req, 220 * 1024) : null;
    if (req.method === "PUT" && (!put || typeof put.settings !== "object"))
      return sendJson(res, 400, { error: "bad settings" });
    const r = await siteCall("/api/play/settings", {
      op: put ? "put" : "get",
      user: uid,
      ...(put ? { settings: put.settings } : {}),
    });
    return sendJson(res, r.status, r.body);
  }
  if (await trainer.handle(req, res, u)) return;
  // The whole finished game from a worker (Archive.ts sendRecordToFront), kept on disk.
  if (u.pathname === "/internal/game-record" && req.method === "POST") {
    if (
      !isLoopback(req) ||
      req.headers["x-forwarded-for"] ||
      !INTERNAL_KEY ||
      req.headers["x-tsp-internal"] !== INTERNAL_KEY
    )
      return sendJson(res, 403, { error: "forbidden" });
    const rec = await readJson(req, 64 * 1024 * 1024);
    if (!rec || !rec.info || !rec.info.gameID)
      return sendJson(res, 400, { error: "bad record" });
    if (ticketsOn)
      siteCall("/api/play/game-stat", {
        gameID: String(rec.info.gameID),
        players: (rec.info.players || []).length,
      }).then((r) => {
        if (r.status !== 200)
          console.error("Traffic game stat refused:", r.status, r.body?.error);
      });
    try {
      return sendJson(res, 200, { ok: await storeRecord(rec, usersOf(req)) });
    } catch (e) {
      console.error("Cannot store game record:", e.message);
      return sendJson(res, 500, { error: "cannot store" });
    }
  }
  // Admin panel of teamstats.pro (Traffic -> TeamStats Game, Bembe 2026-11-18): every open lobby and running
  // game of all workers + the last finished games. Only for the site's server: it sends a short-lived token
  // signed with the site's ticket key (aud "teamstats-game-admin") in x-tsp-admin, checked like a ticket.
  if (u.pathname === "/api/tsp/admin/games" && req.method === "GET") {
    const who = await readTicket(
      req.headers["x-tsp-admin"],
      "teamstats-game-admin",
    );
    if (!who) return sendJson(res, 403, { error: "forbidden" });
    const live = [];
    for (let i = 0; i < NUM_WORKERS; i++) {
      const j = await new Promise((resolve) => {
        const r = http.get(
          {
            host: "127.0.0.1",
            port: WORKER_BASE + i,
            path: "/api/tsp/live",
            timeout: 2000,
            headers: { "x-tsp-internal": INTERNAL_KEY },
          },
          (res2) => {
            let b = "";
            res2.on("data", (c) => {
              if (b.length < 2000000) b += c;
            });
            res2.on("end", () => {
              try {
                resolve(res2.statusCode === 200 ? JSON.parse(b) : null);
              } catch {
                resolve(null);
              }
            });
          },
        );
        r.on("timeout", () => r.destroy());
        r.on("error", () => resolve(null));
      });
      for (const g of j?.games || []) live.push({ ...g, worker: i });
    }
    // who hosts it (Discord hosts and public lobbies are known here)
    const hosts = new Map();
    for (const l of publicLobbies.values()) hosts.set(l.gameID, l.host);
    for (const [uid, g] of lastGame)
      if (!hosts.has(g.id))
        hosts.set(g.id, uid.startsWith("guest:") ? "Guest" : "Discord host");
    for (const g of live) g.host = hosts.get(g.gameID) || "";
    const n = Math.min(
      200,
      Math.max(1, Number(u.searchParams.get("limit")) || 50),
    );
    return sendJson(res, 200, {
      at: Date.now(),
      workers: NUM_WORKERS,
      recordsKept: RECORDS_DIR ? recordIndex.length : null,
      live,
      recent: recordIndex.slice(0, n).map(({ commit, ...g }) => ({
        ...g,
        replay: playable(commit),
      })),
    });
  }
  // "Last games" on the home page (TspLastGames.ts).
  if (u.pathname === "/api/tsp/last-games" && req.method === "GET") {
    const n = Math.min(
      100,
      Math.max(1, Number(u.searchParams.get("limit")) || 20),
    );
    return sendJson(res, 200, {
      games: recordIndex.slice(0, n).map(({ commit, ...g }) => ({
        ...g,
        replay: playable(commit),
      })),
    });
  }
  // One finished game, the same JSON OpenFront's archive gives; the game's replay reads it
  // (JoinLobbyModal.checkArchivedGame).
  const recM = /^\/api\/tsp\/game\/([A-Za-z0-9]{4,16})$/.exec(u.pathname);
  if (recM && (req.method === "GET" || req.method === "HEAD")) {
    if (!RECORDS_DIR) return sendJson(res, 404, { error: "not found" });
    const own = await trainer.read(recM[1], req); // a training game: only for its player and admins
    let gz = own;
    if (!gz) {
      try {
        gz = await fs.promises.readFile(recordFile(recM[1]));
      } catch {
        return sendJson(res, 404, { error: "not found" });
      }
      gz = withoutReports(gz);
    }
    const gzipOk = /gzip/.test(String(req.headers["accept-encoding"] || ""));
    const plain = zlib.gunzipSync(gz);
    const body = gzipOk ? gz : plain;
    res.writeHead(200, {
      "Content-Type": "application/json",
      "x-tsp-replay": playable(JSON.parse(plain.toString()).gitCommit)
        ? "1"
        : "0",
      "Cache-Control": own ? "private, no-store" : "public, max-age=3600",
      ...(gzipOk ? { "Content-Encoding": "gzip" } : {}),
      "Content-Length": body.length,
    });
    return res.end(req.method === "HEAD" ? undefined : body);
  }
  // A finished game from a worker (GameServer.archiveGame -> Archive.ts), passed on to the site.
  if (u.pathname === "/internal/game-result" && req.method === "POST") {
    if (
      !isLoopback(req) ||
      req.headers["x-forwarded-for"] ||
      !INTERNAL_KEY ||
      req.headers["x-tsp-internal"] !== INTERNAL_KEY
    )
      return sendJson(res, 403, { error: "forbidden" });
    const game = await readJson(req, 300000);
    if (!game || !game.gameID) return sendJson(res, 400, { error: "bad game" });
    if (ticketsOn && (game.players || []).some((p) => p.siteUser)) {
      game.sentAt = Date.now();
      resultQueue.push({ game, tries: 0, next: 0 });
      if (resultQueue.length > 500) resultQueue.shift();
      sendResults();
    }
    return sendJson(res, 200, { ok: true });
  }
  // "Host a lobby" on the home page for browsers that are not hosts yet
  if (u.pathname === "/host") {
    if (hasAccess(req)) {
      res.writeHead(302, { "Set-Cookie": HOST_UI_COOKIE, Location: "/" });
      return res.end();
    }
    if (ticketsOn) {
      res.writeHead(302, { Location: `${PLAY_SITE}/play?login=1` });
      return res.end();
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(
      INVITE_PAGE.replace(
        "Paste the invite link",
        "Hosting needs the host link (it ends with <b>?key=…</b>). Got an invite instead? Paste the invite link",
      ),
    );
  }
  if (u.pathname === "/" && u.searchParams.has("ticket")) {
    const who = await readTicket(u.searchParams.get("ticket"));
    if (who)
      console.log(
        new Date().toISOString(),
        "host login",
        who.id,
        who.name || "",
      );
    res.writeHead(
      302,
      who
        ? {
            "Set-Cookie": [userCookie(who), HOST_UI_COOKIE],
            Location: safeNext(u.searchParams.get("next")),
          }
        : { Location: "/" },
    );
    return res.end();
  }
  // Hosts without the hint cookie yet get it together with the page itself. (It was a redirect to the same address,
  // which never ended for visitors without cookies: link previews of Discord, Google, curl.)
  if (u.pathname === "/" && hasAccess(req) && cookies(req).tsp_host_ui !== "1")
    res.setHeader("Set-Cookie", HOST_UI_COOKIE);
  // A guest whose login ran out still has the hint cookie: take it away, so the page shows
  // "Host a lobby" (log in) instead of a Create Lobby that the server refuses.
  if (
    (u.pathname === "/" || u.pathname === "/index.html") &&
    !hasAccess(req) &&
    cookies(req).tsp_host_ui === "1"
  ) {
    res.writeHead(302, {
      "Set-Cookie": "tsp_host_ui=; Path=/; SameSite=Lax; Max-Age=0",
      Location: req.url,
    });
    return res.end();
  }
  if (isHostOnly(req) && !hasAccess(req)) {
    if (isCreateGame(req.url)) {
      console.log(
        new Date().toISOString(),
        "create_game refused: no host key or Discord login",
        req.socket.remoteAddress,
      );
      return sendJson(res, 403, {
        error: "Log in with Discord to create a lobby.",
        login: ticketsOn ? "/login" : null,
      });
    }
    res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(INVITE_PAGE);
  }
  if (await sendPackedMap(req, res, u)) return;
  if (/^\/(w\d+\/)?game\//.test(req.url))
    console.log(new Date().toISOString(), req.socket.remoteAddress, req.url);
  const t = route(req.url);
  const uid =
    req.method === "POST" && isCreateGame(req.url) && !hasKey(req)
      ? hostId(req)
      : "";
  if (!uid) return proxy(req, res, t);
  // A successor of a finished game (?previous=) takes its place, so it is never blocked.
  const prev = lastGame.get(uid);
  // Neither is a host whose lobby waits for them to come back (hostGone): the worker closes that lobby.
  if (
    prev &&
    !u.searchParams.has("previous") &&
    (await gameExists(prev, true))
  ) {
    res.writeHead(429, { "Content-Type": "application/json" });
    return res.end(
      JSON.stringify({
        error:
          "You already have an open lobby or game. Close it before you create another one.",
        gameID: prev.id,
      }),
    );
  }
  const limitKeys = [uid, "ip:" + clientIp(req)];
  if (!u.searchParams.has("previous") && tooManyCreates(limitKeys)) {
    res.writeHead(429, { "Content-Type": "application/json" });
    return res.end(
      JSON.stringify({
        error: `You made ${LOBBIES_PER_HOUR} lobbies in the last hour. Try again a bit later.`,
      }),
    );
  }
  if (lastGame.size >= MAX_DISCORD_LOBBIES) {
    if ((await openDiscordLobbies(uid)) >= MAX_DISCORD_LOBBIES) {
      console.log(
        new Date().toISOString(),
        "create_game refused: server full",
        uid,
      );
      res.writeHead(503, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          error:
            "All lobby slots are in use right now. Join a friend's lobby or try again in a few minutes.",
        }),
      );
    }
  }
  proxy(req, res, t, (status, body) => {
    if (status !== 200) return;
    try {
      const g = JSON.parse(body.toString());
      if (g.gameID) {
        lastGame.set(uid, { id: g.gameID, port: t.port });
        noteCreate(limitKeys);
      }
    } catch {}
  });
}

server.on("upgrade", async (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  let t, who;
  try {
    t = route(req.url);
    // The site account of this socket for the worker; the header is never taken from the browser.
    who = siteUser(req);
  } catch {
    return socket.destroy();
  }
  const uid = String(who?.id || "");
  if (!(await mayPlay(req).catch(() => false))) return socket.destroy();
  // The player's clan for the mark next to their tag in the lobby. A slow site must not hold up the join.
  const clan = uid
    ? await Promise.race([
        clanTagOf(uid).catch(() => ""),
        new Promise((r) =>
          setTimeout(() => r(clanMembers.get(uid)?.tag || ""), 1500),
        ),
      ])
    : "";
  if (socket.destroyed) return;
  const up = net.connect(t.port, "127.0.0.1", () => {
    let raw = `${req.method} ${t.path} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2)
      if (!FRONT_HEADERS.test(req.rawHeaders[i]))
        raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    for (const [k, v] of Object.entries(ipHeaders(req)))
      raw += `${k}: ${v}\r\n`;
    if (/^\d{5,25}$/.test(uid)) {
      raw += `x-tsp-user: ${uid}\r\n`;
      // the Discord avatar shown next to the name (SiteLink.siteAvatar); checked when the cookie was made
      if (who.avatar)
        raw += `x-tsp-avatar: ${String(who.avatar).replace(/[^\x21-\x7e]/g, "")}\r\n`;
      if (/^[A-Z0-9]{2,5}$/.test(clan)) raw += `x-tsp-clan: ${clan}\r\n`;
    }
    up.write(raw + "\r\n");
    if (head && head.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.destroy());
  up.on("close", () => socket.destroy());
  socket.on("close", () => up.destroy());
});

// e.g. the port is still taken: end here, start.sh starts the front again
server.on("error", (e) => {
  console.error(new Date().toISOString(), "front cannot listen:", e.message);
  process.exit(1);
});
server.listen(PORT, () =>
  console.log(
    `TeamStats.Pro front on :${PORT} (master ${MASTER}, ${NUM_WORKERS} worker(s)${ticketsOn ? ", Discord hosts on" : ""})`,
  ),
);
