// Only testers who signed up get into the game: the gate of the public front (teamstats/front.cjs, accessOf).
import { ChildProcess, spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import http from "http";
import net, { AddressInfo } from "net";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const root = path.join(__dirname, "../..");
const TESTER = "100000000000000001"; // signed up, may play
const OLD = "100000000000000002"; // has not signed up; gets in at once
const FRESH = "100000000000000003"; // has not signed up; has to wait
const REFUSED = "100000000000000004";

const keys = crypto.generateKeyPairSync("ed25519");
const state = new Map([
  [TESTER, "in"],
  [OLD, "new"],
  [FRESH, "new"],
  [REFUSED, "no"],
]);
let siteWorks = true;
let front: ChildProcess;
let base = "";
let port = 0;
let dir = "";
const servers: http.Server[] = [];
const cookies = new Map<string, string>();

const listen = async (on: http.RequestListener) => {
  const s = http.createServer(on);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
};
const ask = (id: string, url: string, init: RequestInit = {}) =>
  fetch(base + url, {
    redirect: "manual",
    ...init,
    headers: {
      cookie: cookies.get(id) ?? "",
      "accept-language": "pl-PL,pl;q=0.9",
    },
  });
async function logIn(id: string, next = "") {
  const b = Buffer.from(
    JSON.stringify({
      id,
      name: "<Player>",
      aud: "teamstats-game",
      exp: Date.now() + 60_000,
    }),
  ).toString("base64url");
  const sig = crypto
    .sign(null, Buffer.from(b), keys.privateKey)
    .toString("base64url");
  const r = await ask("", `/?ticket=${b}.${sig}${next}`);
  cookies.set(
    id,
    r.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  );
  return r;
}
// what the game server behind the front answers to a socket, or "" when the front closes it
const socket = (id: string) =>
  new Promise<string>((resolve) => {
    let got = "";
    const s = net.connect(port, "127.0.0.1", () =>
      s.write(
        `GET /w0/socket HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nCookie: ${cookies.get(id) ?? ""}\r\n\r\n`,
      ),
    );
    s.on("data", (d) => {
      got += d;
      s.destroy();
    });
    s.on("error", () => {});
    s.on("close", () => resolve(got));
  });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "front-gate-"));
  const site = await listen(async (req, res) => {
    if (!siteWorks) return res.writeHead(500).end();
    if (req.url === "/api/play/pubkey")
      return res.end(keys.publicKey.export({ type: "spki", format: "pem" }));
    if (req.url !== "/api/play/access") return res.end("{}");
    let s = "";
    for await (const c of req) s += c;
    const q = JSON.parse(
      Buffer.from(JSON.parse(s).body, "base64url").toString(),
    );
    if (q.op === "join" && state.get(q.user) === "new")
      state.set(q.user, q.user === OLD ? "in" : "wait");
    const st = state.get(q.user);
    res.end(JSON.stringify({ state: st, play: st === "in" }));
  });
  const game = await listen((req, res) => res.end("game " + req.url));
  servers[1].on("upgrade", (_req, s) =>
    s.end("HTTP/1.1 101 Switching Protocols\r\n\r\n"),
  );
  const probe = http.createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  port = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  front = spawn(process.execPath, [path.join(root, "teamstats/front.cjs")], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      TSP_TEST_MASTER_PORT: String(game),
      TSP_TEST_WORKER_PORT: String(game),
      PLAY_SITE: `http://127.0.0.1:${site}`,
      GAME_RECORDS_DIR: path.join(dir, "records"),
      TSP_MAPS_DIR: path.join(dir, "maps"),
      TSP_SCENARIOS_DIR: path.join(dir, "scenarios"),
    },
    stdio: "ignore",
  });
  base = `http://127.0.0.1:${port}`;
  await vi.waitFor(
    async () => expect((await ask("", "/tsp-move")).status).toBe(200),
    { timeout: 10_000 },
  );
  for (const id of [TESTER, OLD, FRESH, REFUSED]) await logIn(id);
}, 20_000);
afterAll(() => {
  front?.kill();
  for (const s of servers) s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("the gate", () => {
  it("lets a tester in", async () => {
    expect(await (await ask(TESTER, "/")).text()).toBe("game /");
    expect(await (await ask(TESTER, "/game/AbCd1234")).text()).toBe(
      "game /game/AbCd1234",
    );
    expect((await ask(TESTER, "/api/tsp/last-games")).status).toBe(200);
    expect(await socket(TESTER)).toContain("101");
  });

  it("keeps guests and people without access out of everything", async () => {
    for (const id of ["guest", FRESH, REFUSED]) {
      for (const url of [
        "/",
        "/index.html",
        "/game/AbCd1234",
        "/w0/game/AbCd1234",
        "/any/other/page",
        "/_assets/x",
        "/_assets/..%2findex.html",
        "/w0/_assets/../game/AbCd1234",
        "/streamer-mode",
      ])
        expect(await (await ask(id, url)).text(), url).toContain(
          "Dostęp tylko",
        );
      for (const url of [
        "/api/tsp/last-games",
        "/api/tsp/game/AbCd1234",
        "/api/tsp/clans",
        "/api/tsp/trainer",
        "/w0/api/game/AbCd1234",
      ])
        expect((await ask(id, url)).status, url).toBe(403);
      for (const url of ["/api/create_game", "/w0/api/create_game/x", "/"])
        expect((await ask(id, url, { method: "POST" })).status, url).toBe(403);
      expect(await socket(id)).toBe("");
    }
  });

  it("leaves the login, the legal pages and the site's own calls open", async () => {
    const login = await ask("guest", "/login?next=/game/AbCd1234");
    expect(login.headers.get("location")).toMatch(
      /\/play\?login=1&next=%2Fgame%2FAbCd1234$/,
    );
    expect((await ask("guest", "/api/tsp/me")).status).toBe(200);
    expect((await ask("guest", "/api/tsp/pubkey")).status).toBe(200);
    for (const url of ["/privacy-policy.html", "/_assets/index-1a.js"])
      expect(await (await ask("guest", url)).text()).toBe("game " + url);
    // refused by their own ticket check, not by the gate
    expect(await (await ask("guest", "/api/tsp/admin/games")).json()).toEqual({
      error: "forbidden",
    });
    const back = await logIn(TESTER, "&next=/game/AbCd1234");
    expect(back.headers.get("location")).toBe("/game/AbCd1234");
  });

  it("signs people up with the button", async () => {
    const page = await (await ask(OLD, "/game/AbCd1234")).text();
    expect(page).toContain("Chcę testować nowe tryby");
    expect(page).toContain('action="/join-test?next=%2Fgame%2FAbCd1234"');
    expect(page).not.toContain("<Player>");
    const url = "/join-test?next=/game/AbCd1234";
    // a link cannot sign anyone up
    await ask(OLD, url);
    expect(state.get(OLD)).toBe("new");
    const r = await ask(OLD, url, { method: "POST" });
    expect(r.headers.get("location")).toBe("/game/AbCd1234");
    expect(await (await ask(OLD, "/")).text()).toBe("game /");

    await ask(FRESH, url, { method: "POST" });
    expect(await (await ask(FRESH, "/")).text()).toContain(
      "Musi je zatwierdzić",
    );
    await ask(REFUSED, url, { method: "POST" });
    expect(await (await ask(REFUSED, "/")).text()).toContain("nie ma dostępu");
    await ask("guest", url, { method: "POST" });
    expect(await (await ask("guest", "/")).text()).toContain('href="/login"');
  });

  it("keeps known testers in while teamstats.pro is down, nobody else", async () => {
    siteWorks = false;
    try {
      expect(await (await ask(TESTER, "/")).text()).toBe("game /");
      await new Promise((r) => setTimeout(r, 5100));
      expect(await (await ask(FRESH, "/")).text()).toContain("nie odpowiada");
    } finally {
      siteWorks = true;
    }
  }, 15_000);
});
