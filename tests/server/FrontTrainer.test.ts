// 1v1 training against our bot: the front (teamstats/trainer.cjs) between the site and a worker.
import { GameConfigSchema } from "@openfront/engine-api/Schemas";
import {
  GameRecordSchema,
  PlayerPatternSchema,
} from "@openfront/shared/WireSchemas";
import { CreateGameInputSchema } from "@openfront/shared/WorkerSchemas";
import { ChildProcess, execFileSync, spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import http from "http";
import { AddressInfo } from "net";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { gunzipSync } from "zlib";
import { playTrainerMatch } from "../util/TrainerMatch";

const PLAYER = "100000000000000001";
const OTHER = "100000000000000002";
const ADMIN = "100000000000000003";
const NOBODY = "100000000000000004";

const keys = crypto.generateKeyPairSync("ed25519");
const created: Record<string, unknown>[] = [];
let front: ChildProcess;
let base = "";
/** Players connected to the open 2v2 rooms. */
let inRoom = 1;
let dir = "";
const servers: http.Server[] = [];

const body = async (req: http.IncomingMessage) => {
  let s = "";
  for await (const c of req) s += c;
  return JSON.parse(s);
};
async function serve(on: http.RequestListener): Promise<number> {
  const s = http.createServer(on);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
}

const cookies = new Map<string, string>();
async function logIn(id: string): Promise<void> {
  const b = Buffer.from(
    JSON.stringify({
      id,
      name: "Player",
      aud: "teamstats-game",
      exp: Date.now() + 60_000,
    }),
  ).toString("base64url");
  const sig = crypto
    .sign(null, Buffer.from(b), keys.privateKey)
    .toString("base64url");
  const r = await fetch(`${base}/?ticket=${b}.${sig}`, { redirect: "manual" });
  cookies.set(
    id,
    r.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  );
}
const ask = (id: string, url: string, json?: object) =>
  fetch(base + url, {
    headers: {
      cookie: cookies.get(id) ?? "",
      "Content-Type": "application/json",
    },
    ...(json && { method: "POST", body: JSON.stringify(json) }),
  });
// as the admin panel of teamstats.pro asks
const adminTicket = (change: object = {}) => {
  const b = Buffer.from(
    JSON.stringify({
      id: "site-admin",
      aud: "teamstats-game-admin",
      exp: Date.now() + 60_000,
      ...change,
    }),
  ).toString("base64url");
  const sig = crypto
    .sign(null, Buffer.from(b), keys.privateKey)
    .toString("base64url");
  return `${b}.${sig}`;
};
const asAdminPanel = (url: string, ticket = adminTicket(), json?: object) =>
  fetch(`${base}/api/tsp/trainer${url}`, {
    headers: { "x-tsp-admin": ticket },
    ...(json && { method: "POST", body: JSON.stringify(json) }),
  });
const finish = (gameID: string, winner: unknown, spawn = true) =>
  fetch(base + "/internal/game-record", {
    method: "POST",
    headers: { "x-tsp-internal": "inner" },
    body: JSON.stringify({
      gitCommit: "DEV",
      info: {
        gameID,
        winner,
        duration: 300,
        start: Date.now(),
        config: created[0],
        players: [
          { clientID: "AAAA1111", username: "Tester", persistentID: "secret" },
        ],
      },
      turns: spawn
        ? [
            {
              turnNumber: 1,
              intents: [{ type: "spawn", tile: 5, clientID: "AAAA1111" }],
            },
          ]
        : [],
    }),
  });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "front-trainer-"));
  const site = await serve(async (req, res) => {
    if (req.url === "/api/play/pubkey")
      return res.end(keys.publicKey.export({ type: "spki", format: "pem" }));
    if (req.url !== "/api/play/trainer") return res.end("{}");
    const { body: b } = await body(req);
    const { user } = JSON.parse(Buffer.from(b, "base64url").toString());
    res.end(
      JSON.stringify({
        trainer: [PLAYER, OTHER, ADMIN].includes(user),
        admin: user === ADMIN,
      }),
    );
  });
  const worker = await serve(async (req, res) => {
    // a room of a 2v2, as the front asks for the list of open ones
    const room = /^\/api\/game\/(\w+)(\/exists)?$/.exec(req.url ?? "");
    if (room)
      return res.end(
        JSON.stringify(
          room[2]
            ? { exists: inRoom > 0, open: true, started: false }
            : {
                gameConfig: created[created.length - 1],
                clients: Array.from({ length: inRoom }, () => ({})),
              },
        ),
      );
    if (
      req.url !== "/api/adminbot/create_game" ||
      req.headers["x-admin-bot-key"] !== "inner"
    ) {
      res.writeHead(404);
      return res.end("{}");
    }
    created.push(await body(req));
    res.end(JSON.stringify({ gameID: `TRAIN${created.length}` }));
  });
  const probe = http.createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const port = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  front = spawn(
    process.execPath,
    [path.join(__dirname, "../../teamstats/front.cjs")],
    {
      env: {
        PATH: process.env.PATH,
        PORT: String(port),
        TSP_TEST_MASTER_PORT: "9",
        TSP_TEST_WORKER_PORT: String(worker),
        PLAY_GATE: "off", // who may play: FrontGate.test.ts
        PLAY_SITE: `http://127.0.0.1:${site}`,
        SKIN_GALLERY_SITE: "off",
        API_KEY: "inner",
        GIT_COMMIT: "DEV",
        GAME_RECORDS_DIR: path.join(dir, "records"),
        TSP_MAPS_DIR: dir,
      },
      stdio: "ignore",
    },
  );
  base = `http://127.0.0.1:${port}`;
  await vi.waitFor(
    async () => expect((await fetch(base + "/tsp-move")).status).toBe(200),
    { timeout: 10_000 },
  );
  for (const id of [PLAYER, OTHER, ADMIN, NOBODY]) await logIn(id);
}, 20_000);
afterAll(() => {
  front?.kill();
  for (const s of servers) s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("the 1v1 bot training", () => {
  it("is only for accounts with the permission", async () => {
    for (const id of [NOBODY, "guest"]) {
      const r = await ask(id, "/api/tsp/trainer");
      expect(await r.json()).toEqual({ trainer: false });
      const start = { map: "Australia", compact: false };
      expect((await ask(id, "/api/tsp/trainer/start", start)).status).toBe(403);
      expect((await ask(id, "/api/tsp/trainer/report")).status).toBe(403);
    }
    expect(created).toEqual([]);
  });

  it("makes a ranked 1v1 game with one bot", async () => {
    const r = await ask(PLAYER, "/api/tsp/trainer/start", {
      map: "Iceland",
      compact: true,
    });
    expect(await r.json()).toEqual({ gameID: "TRAIN1" });
    expect(created[0]).toMatchObject({
      gameMap: "Iceland",
      gameMapSize: "Compact",
      gameMode: "Free For All",
      nations: 1,
      maxPlayers: 1,
      bots: 100,
      maxTimerValue: 10,
      trainerBotName: "Teamstats.PRO",
    });
    expect(GameConfigSchema.safeParse(created[0]).success).toBe(true);
    const pattern = (created[0] as Record<string, unknown>).trainerBotPattern;
    expect(PlayerPatternSchema.parse(pattern)).toEqual(pattern);
    const wrong = await ask(PLAYER, "/api/tsp/trainer/start", { map: "World" });
    expect(wrong.status).toBe(400);
  });

  it("keeps the replay for its player and the admin", async () => {
    await finish("TRAIN1", ["nation", "Teamstats.PRO"]);
    for (const id of [PLAYER, ADMIN]) {
      const r = await ask(id, "/api/tsp/game/TRAIN1");
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toContain("no-store");
      expect(await r.text()).not.toContain("secret");
    }
    for (const id of [OTHER, NOBODY, "guest"])
      expect((await ask(id, "/api/tsp/game/TRAIN1")).status).toBe(404);
    const last = await (await fetch(base + "/api/tsp/last-games")).text();
    expect(last).not.toContain("TRAIN1");
  });

  it("takes a comment from the player of the game only", async () => {
    const c = { gameID: "TRAIN1", text: "Bot nie bronił się w 4. minucie" };
    const url = "/api/tsp/trainer/comment";
    expect((await ask(OTHER, url, c)).status).toBe(404);
    expect((await ask(PLAYER, url, c)).status).toBe(200);
    const mine = await (await ask(PLAYER, "/api/tsp/trainer")).json();
    expect(mine.games).toHaveLength(1);
    expect(mine.games[0]).toMatchObject({
      gameID: "TRAIN1",
      player: "Tester",
      result: "loss",
      comment: c.text,
      replay: true,
    });
    const others = await (await ask(OTHER, "/api/tsp/trainer")).json();
    expect(others.games).toEqual([]);
  });

  it("shows an admin, and nobody else, the page of a player", async () => {
    const get = async (id: string, url: string) => {
      const r = await ask(id, `/api/tsp/trainer${url}`);
      return { status: r.status, body: await r.json() };
    };
    const ids = (b: { games: { gameID: string }[] }) =>
      b.games.map((g) => g.gameID);

    const own = (await get(PLAYER, "")).body;
    expect(own.players).toBeUndefined();
    const me = (await get(ADMIN, "")).body;
    expect(me.players).toEqual([{ user: PLAYER, player: "Tester" }]);
    expect(ids(me)).toEqual([]);

    // the same as the player gets
    const seen = (await get(ADMIN, `?of=${PLAYER}`)).body;
    expect(ids(own).length).toBeGreaterThan(0);
    expect(seen.games).toEqual(own.games);
    const { ranking, ...stats } = (await get(PLAYER, "/stats")).body;
    const theirs = (await get(ADMIN, `/stats?of=${PLAYER}`)).body;
    expect(theirs).toMatchObject(stats);
    expect(theirs.ranking).toHaveLength(ranking.length);
    for (const p of ranking) expect(p).not.toHaveProperty("user");

    // not for another player, not even for the own account, and not for a player without games
    for (const url of ["", "/stats"]) {
      for (const id of [OTHER, PLAYER])
        expect((await get(id, `${url}?of=${PLAYER}`)).status).toBe(403);
      expect((await get(OTHER, `${url}?of=`)).status).toBe(403);
      expect((await get(ADMIN, `${url}?of=${OTHER}`)).status).toBe(404);
    }
    expect((await get(NOBODY, `?of=${PLAYER}`)).body).toEqual({
      trainer: false,
    });
    // looking only: a comment stays with the player of the game
    const c = { gameID: ids(own)[0], text: "not mine" };
    expect(
      (await ask(ADMIN, `/api/tsp/trainer/comment?of=${PLAYER}`, c)).status,
    ).toBe(404);
  });

  it("gives the admin a report that opens as a zip", async () => {
    expect((await ask(PLAYER, "/api/tsp/trainer/report")).status).toBe(404);
    const info = async () => (await asAdminPanel("/admin")).json();
    expect(await info()).toMatchObject({ all: 1, fresh: 1 });
    const r = await ask(ADMIN, "/api/tsp/trainer/report?what=new");
    const file = path.join(dir, "report.zip");
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    const out = path.join(dir, "report");
    execFileSync("python3", ["-m", "zipfile", "-e", file, out]);
    const md = fs.readFileSync(path.join(out, "raport.md"), "utf8");
    expect(md).toContain("> Bot nie bronił się w 4. minucie");
    const json = fs.readFileSync(path.join(out, "gry.json"), "utf8");
    expect(JSON.parse(json)[0].file).toBe("gry/TRAIN1.json.gz");
    expect(md + json).not.toContain(PLAYER);
    expect(fs.existsSync(path.join(out, "gry/TRAIN1.json.gz"))).toBe(true);
    await vi.waitFor(async () =>
      expect(await info()).toMatchObject({ all: 1, fresh: 0 }),
    );
  });

  it("gives the admin panel of the site everybody's games and the picked ones", async () => {
    const all = await (await asAdminPanel("/admin")).json();
    expect(all.games).toMatchObject([
      { gameID: "TRAIN1", user: PLAYER, player: "Tester", replay: true },
    ]);
    // nothing was played in it, so there are no points and no rating
    expect(all.players).toEqual([]);
    const zip = async (ids: string) =>
      Buffer.from(
        await (await asAdminPanel(`/report?ids=${ids}`)).arrayBuffer(),
      ).toString("latin1");
    expect(await zip("TRAIN1,OTHER1")).toContain("gry/TRAIN1.json.gz");
    expect(await zip("OTHER1")).not.toContain("gry/TRAIN1.json.gz");
    for (const ticket of [
      "x.y",
      adminTicket({ exp: 1 }),
      adminTicket({ aud: "teamstats-game" }),
    ])
      for (const url of ["/admin", "/report?what=all"])
        expect((await asAdminPanel(url, ticket)).status).toBe(403);
    // without a ticket there is no such list, and an admin's own window has only their own games
    expect((await ask(PLAYER, "/api/tsp/trainer/admin")).status).toBe(404);
    const own = await (await ask(ADMIN, "/api/tsp/trainer")).json();
    expect(own.games).toEqual([]);
  });
});

// as teamstats.pro asks for the file of a match or of the best speedrun
const data = (
  id: string,
  game: string,
  change: object = {},
  url = "TRAIN2",
) => {
  const b = Buffer.from(
    JSON.stringify({
      id,
      game,
      aud: "teamstats-bot-data",
      exp: Date.now() + 60_000,
      ...change,
    }),
  ).toString("base64url");
  const sig = crypto
    .sign(null, Buffer.from(b), keys.privateKey)
    .toString("base64url");
  return fetch(`${base}/api/tsp/trainer/data/${url}`, {
    headers: { Authorization: `Bearer ${b}.${sig}` },
  });
};

describe("the bot's speedruns", () => {
  it("shows the recorded runs and opens the best one", async () => {
    const { version, runs, record } = JSON.parse(
      fs.readFileSync("teamstats/bot-speedruns.json", "utf8"),
    ) as {
      version: string;
      runs: { id: string; time: number }[];
      record?: { id: string; time: number; policy: object };
    };
    const times = runs.map((r) => r.time);
    const { speedruns } = await (await ask(PLAYER, "/api/tsp/trainer")).json();
    expect(speedruns).toMatchObject({
      map: "Australia",
      version,
      runs: runs.length,
      best: Math.min(...times, record?.time ?? Infinity),
    });
    if (record) expect(speedruns.replay).toBe(record.id);
    expect(speedruns.average).toBeCloseTo(
      times.reduce((a, b) => a + b, 0) / times.length,
    );
    const url = `/api/tsp/game/${speedruns.replay}`;
    const r = await ask(PLAYER, url);
    expect(r.status).toBe(200);
    const played = GameRecordSchema.parse(await r.json());
    expect(played.info.players).toEqual([]);
    if (record)
      expect(played.info.config.trainerPolicy).toBe(
        JSON.stringify(record.policy),
      );
    for (const id of [NOBODY, "guest"])
      expect((await ask(id, url)).status).toBe(404);
  });

  it("gives teamstats.pro the best one for its Replay Player, from the start of play", async () => {
    const { speedruns } = await (await ask(PLAYER, "/api/tsp/trainer")).json();
    const run = (id: string) =>
      data(id, speedruns.replay, {}, speedruns.replay);
    // made by the server itself when it starts
    await vi.waitFor(async () => expect((await run(PLAYER)).status).toBe(200), {
      timeout: 120_000,
      interval: 1000,
    });
    const file = gunzipSync(
      Buffer.from(await (await run(PLAYER)).arrayBuffer()),
    );
    const header = JSON.parse(
      file.subarray(4, 4 + file.readUInt32LE(0)).toString(),
    );
    expect(header).toMatchObject({
      map: "Australia",
      spawnEnd: 0,
      ticks: speedruns.best * 10,
    });
    expect(header.frameTicks.at(-1)).toBe(header.ticks);
    expect((await run(NOBODY)).status).toBe(404);
  }, 150_000);
});

describe("the statistics of a match", () => {
  const stats = async (id: string, game = "") =>
    ask(id, "/api/tsp/trainer/stats" + (game && `?game=${game}`));

  it("are counted after it and only its player and the admin see them", async () => {
    vi.spyOn(console, "debug").mockImplementation(() => {});
    const { gameID } = await (
      await ask(OTHER, "/api/tsp/trainer/start", {
        map: "Iceland",
        compact: true,
      })
    ).json();
    expect(gameID).toBe("TRAIN2");
    const rec = await playTrainerMatch({
      gameID,
      map: "Iceland",
      compact: true,
      ticks: 1200,
    });
    // without one it would be a match that the player left
    rec.info.winner = ["nation", "Teamstats.PRO"];
    await fetch(base + "/internal/game-record", {
      method: "POST",
      headers: { "x-tsp-internal": "inner" },
      body: JSON.stringify(rec),
    });
    await vi.waitFor(
      async () =>
        expect(await (await stats(OTHER, gameID)).json()).toMatchObject({
          state: "ready",
          sides: [{ chart: { n: 1 } }, { chart: { n: 1 } }],
          score: { max: { land: 40 } },
        }),
      { timeout: 60_000, interval: 500 },
    );
    expect((await stats(ADMIN, gameID)).status).toBe(200);
    expect((await stats(PLAYER, gameID)).status).toBe(404);
    expect((await stats(NOBODY, gameID)).status).toBe(403);
    expect(await (await stats(OTHER)).json()).toMatchObject({
      games: 1,
      waiting: 0,
      measured: 1,
      average: { sides: [{ chart: { n: 1 } }, { chart: { n: 1 } }] },
      rating: { place: 1, history: [{ gameID, result: "loss" }] },
      ranking: [{ games: 1, losses: 1, me: true }],
    });
    // an admin's own total does not mix in the games of others
    expect(await (await stats(ADMIN)).json()).toMatchObject({ games: 0 });
    // TRAIN1 had no turns at all
    expect(await (await stats(PLAYER, "TRAIN1")).json()).toEqual({
      state: "short",
    });

    const file = await data(OTHER, gameID);
    expect(file.status).toBe(200);
    const full = JSON.parse(
      gunzipSync(Buffer.from(await file.arrayBuffer())).toString(),
    );
    expect(full.id).toBe(gameID);
    expect((await data(ADMIN, gameID)).status).toBe(200);
    expect((await data(PLAYER, gameID)).status).toBe(404);
    expect((await data(OTHER, "TRAIN1")).status).toBe(404);
    expect((await data(OTHER, gameID, { exp: 1 })).status).toBe(404);
    expect((await data(OTHER, gameID, { aud: "teamstats-game" })).status).toBe(
      404,
    );
    expect((await fetch(`${base}/api/tsp/trainer/data/TRAIN2`)).status).toBe(
      404,
    );
  }, 90_000);
});

describe("a match that should not count", () => {
  const change = (what: string, ids: string[], ticket = adminTicket()) =>
    asAdminPanel("/admin", ticket, { do: what, ids });
  const admin = async () => (await asAdminPanel("/admin")).json();
  const row = async (id: string) =>
    (await admin()).games.find((g: { gameID: string }) => g.gameID === id);
  const played = async () =>
    (await (await ask(PLAYER, "/api/tsp/trainer/stats")).json()).games;

  it("is left out when the player never spawned", async () => {
    const { gameID } = await (
      await ask(PLAYER, "/api/tsp/trainer/start", { map: "Asia" })
    ).json();
    await finish(gameID, null, false);
    expect(await row(gameID)).toMatchObject({ noSpawn: true, counts: false });
    expect(await row("TRAIN1")).toMatchObject({ noSpawn: false, counts: true });
    expect(await played()).toBe(1);
  });

  it("can be excluded by an admin and counted again", async () => {
    expect((await change("exclude", ["TRAIN1"], "x.y")).status).toBe(403);
    expect((await change("hide", ["TRAIN1"])).status).toBe(400);
    const r = await change("exclude", ["TRAIN1", "OTHER1"]);
    expect(await r.json()).toEqual({ changed: 1 });
    expect(await row("TRAIN1")).toMatchObject({ out: true, counts: false });
    expect(await played()).toBe(0);
    // the player still has the replay
    expect((await ask(PLAYER, "/api/tsp/game/TRAIN1")).status).toBe(200);
    await change("include", ["TRAIN1"]);
    expect(await played()).toBe(1);
  });

  it("can be deleted for good, with its files", async () => {
    expect((await change("delete", ["TRAIN2"])).status).toBe(200);
    expect(await row("TRAIN2")).toBeUndefined();
    expect(await row("TRAIN1")).toBeDefined();
    expect((await ask(OTHER, "/api/tsp/game/TRAIN2")).status).toBe(404);
    const kept = fs.readdirSync(path.join(dir, "records/trainer"));
    await vi.waitFor(() =>
      expect(
        fs
          .readdirSync(path.join(dir, "records/trainer"))
          .filter((f) => f.startsWith("TRAIN2")),
      ).toEqual([]),
    );
    expect(kept).toContain("TRAIN1.json.gz");
  });
});

describe("a normal lobby", () => {
  it("cannot be made with the training bot", () => {
    const parsed = CreateGameInputSchema.parse({
      ...created[0],
      gameType: "Private",
    });
    expect(parsed).not.toHaveProperty("trainerBotName");
    expect(parsed).not.toHaveProperty("trainerPolicy");
    expect(parsed).not.toHaveProperty("trainerBotPattern");
  });
});

describe("2v2 against two bots", () => {
  const url = "/api/tsp/trainer/duo";
  const list = async (id: string) => (await ask(id, url)).json();

  it("opens a room that other players with the permission see", async () => {
    expect((await ask(NOBODY, url)).status).toBe(403);
    const start = { map: "Asia", compact: true };
    expect((await ask(NOBODY, `${url}/start`, start)).status).toBe(403);
    const bad = await ask(PLAYER, `${url}/start`, { map: "World" });
    expect(bad.status).toBe(400);
    const { gameID } = await (await ask(PLAYER, `${url}/start`, start)).json();
    const config = created[created.length - 1]!;
    expect(config).toMatchObject({
      gameMap: "Asia",
      gameMapSize: "Compact",
      gameMode: "Team",
      playerTeams: "Humans Vs Nations",
      maxPlayers: 2,
      nations: 2,
      trainerBotName: "Gucio",
    });
    expect(GameConfigSchema.safeParse(config).success).toBe(true);
    const room = { gameID, host: "Player", map: "Asia", compact: true };
    expect((await list(OTHER)).rooms).toMatchObject([{ ...room, mine: false }]);
    expect((await list(PLAYER)).rooms).toMatchObject([{ ...room, mine: true }]);
    inRoom = 2; // full: about to start
    expect((await list(OTHER)).rooms).toEqual([]);
    inRoom = 1;
  });

  it("keeps the match for both players and out of everything of the 1v1", async () => {
    const before = await (await asAdminPanel("/admin")).json();
    const mine = await (await ask(PLAYER, "/api/tsp/trainer")).json();
    const gameID = `TRAIN${created.length}`;
    await fetch(base + "/internal/game-record", {
      method: "POST",
      headers: {
        "x-tsp-internal": "inner",
        "x-tsp-users": JSON.stringify({ AAAA1111: PLAYER, BBBB2222: OTHER }),
      },
      body: JSON.stringify({
        gitCommit: "DEV",
        info: {
          gameID,
          winner: ["team", "Humans", "AAAA1111", "BBBB2222"],
          duration: 420,
          start: Date.now(),
          config: created[created.length - 1],
          players: [
            { clientID: "AAAA1111", username: "One", persistentID: "secret" },
            { clientID: "BBBB2222", username: "Two", persistentID: "secret" },
          ],
        },
        turns: [],
      }),
    });
    const game = { gameID, players: ["One", "Two"], result: "win" };
    for (const id of [PLAYER, OTHER]) {
      const d = await list(id);
      expect(d.rooms).toEqual([]);
      expect(d.games).toMatchObject([{ ...game, mine: true, replay: true }]);
      expect((await ask(id, `/api/tsp/game/${gameID}`)).status).toBe(200);
    }
    expect((await list(ADMIN)).games).toMatchObject([{ ...game, mine: false }]);
    expect((await ask(ADMIN, `/api/tsp/game/${gameID}`)).status).toBe(200);
    for (const id of [NOBODY, "guest"])
      expect((await ask(id, `/api/tsp/game/${gameID}`)).status).toBe(404);
    expect(JSON.stringify(await list(PLAYER))).not.toContain(OTHER);

    const c = { gameID, text: "they attacked together" };
    const say = "/api/tsp/trainer/comment";
    expect((await ask(ADMIN, say, c)).status).toBe(404);
    expect((await ask(OTHER, say, c)).status).toBe(200);
    expect((await list(PLAYER)).games[0].comment).toBe(c.text);

    const after = await (await asAdminPanel("/admin")).json();
    expect(after).toEqual(before);
    const now = await (await ask(PLAYER, "/api/tsp/trainer")).json();
    expect(now.games).toEqual(mine.games);
  });

  it("puts the matches into the report", async () => {
    const r = await asAdminPanel("/report?what=all");
    const zip = Buffer.from(await r.arrayBuffer()).toString("utf8");
    expect(zip).toContain("One + Two");
    expect(zip).toContain("they attacked together");
    expect(zip).toContain(`gry-2v2/TRAIN${created.length}.json.gz`);
    expect(zip).not.toContain(OTHER);
  });
});
