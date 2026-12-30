// The public front (teamstats/front.cjs) in its own process, in front of a stand-in game server.
import { ChildProcess, spawn } from "child_process";
import fs from "fs";
import http from "http";
import net, { AddressInfo } from "net";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import zlib from "zlib";

const root = path.join(__dirname, "../..");
let front: ChildProcess;
let base = "";
let dir = "";

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

// fetch hides the headers and paths under test
function ask(
  url: string,
  opts: http.RequestOptions = {},
): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const r = http.request(base + url, opts, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (c) => parts.push(c));
      res.on("end", () =>
        resolve({
          status: res.statusCode!,
          headers: res.headers,
          body: Buffer.concat(parts),
        }),
      );
    });
    r.on("error", reject);
    r.end();
  });
}

let echo: http.Server;
let gameServer: "up" | "busy" | "gone" = "up";
let endless: http.ServerResponse | undefined;
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "front-"));
  // the front finds static/ next to its own folder
  fs.mkdirSync(path.join(dir, "teamstats"));
  for (const file of fs
    .readdirSync(path.join(root, "teamstats"))
    .filter((f) => f.endsWith(".cjs")))
    fs.copyFileSync(
      path.join(root, "teamstats", file),
      path.join(dir, "teamstats", file),
    );
  fs.mkdirSync(path.join(dir, "static/_assets/maps"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "static/_assets/maps/map.abc.bin.br"),
    zlib.brotliCompressSync("land"),
  );
  echo = http.createServer((req, res) => {
    if (req.url === "/api/endless") {
      endless = res;
      return void res.write("start");
    }
    const lobby = /^\/api\/game\/(\w+)(\/exists)?$/.exec(req.url ?? "");
    if (lobby !== null) {
      if (gameServer === "busy") return void res.writeHead(429).end();
      const exists = gameServer === "up";
      return void res.end(JSON.stringify({ exists, open: exists }));
    }
    res.end(JSON.stringify({ url: req.url, headers: req.headers }));
  });
  const echoPort = await freePort();
  await new Promise<void>((r) => echo.listen(echoPort, "127.0.0.1", r));
  const port = await freePort();
  front = spawn(process.execPath, [path.join(dir, "teamstats/front.cjs")], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      TSP_TEST_MASTER_PORT: String(echoPort),
      TSP_TEST_WORKER_PORT: String(echoPort),
      PLAY_SITE: "off",
      GALLERY_SITE: "off",
      GUEST_HOSTS: "off",
      ACCESS_KEY: "secret",
      GAME_RECORDS_DIR: "off",
      TSP_MAPS_DIR: dir,
      TRUST_X_REAL_IP: "1",
    },
    stdio: "ignore",
  });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      await ask("/tsp-move");
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  throw new Error("the front did not start");
}, 20_000);
afterAll(() => {
  front?.kill();
  echo?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("front.cjs", () => {
  it("never prints the address of /tsp-move as code", async () => {
    const evil = "/?</script><script>alert(1)</script>";
    const { body } = await ask("/tsp-move?to=" + encodeURIComponent(evil));
    expect(body.toString()).not.toContain("alert(1)");
    expect(body.toString()).toContain('location.replace("/")');
    const ok = await ask(
      "/tsp-move?to=" + encodeURIComponent("/game/AbCd1234?lobby&s=x%20y"),
    );
    expect(ok.body.toString()).toContain(
      'location.replace("/game/AbCd1234?lobby&s=x%20y")',
    );
  });

  it("takes over looks and the name only, not the player's identity", async () => {
    const page = (await ask("/tsp-move")).body.toString();
    const re = new RegExp(/if\(\/(.*?)\/\.test\(k\)/.exec(page)![1]);
    for (const k of ["settings.tspPattern", "username", "clanTag", "lang"])
      expect(re.test(k), k).toBe(true);
    for (const k of ["player_persistent_id", "tsp.sync.user", "xsettings.a"])
      expect(re.test(k), k).toBe(false);
  });

  it.each([
    "/api/create_game",
    "/api/create_game/",
    "/w0/api/create_game",
    "/w0/API/Create_Game/",
    "/w0/api/create%5fgame",
  ])("refuses a lobby to a stranger at %s", async (url) => {
    expect((await ask(url, { method: "POST" })).status).toBe(403);
  });

  it("tells the game the edge's address, whatever the visitor sends", async () => {
    const { body } = await ask("/w0/api/x", {
      headers: {
        "x-real-ip": "203.0.113.7",
        "cf-connecting-ip": "6.6.6.6",
        "x-forwarded-for": "6.6.6.6, 203.0.113.7",
        "x-tsp-user": "123456",
      },
    });
    const { headers } = JSON.parse(body.toString());
    expect(headers["cf-connecting-ip"]).toBe("203.0.113.7");
    expect(headers["x-forwarded-for"]).toBe("203.0.113.7");
    expect(headers["x-tsp-user"]).toBeUndefined();
  });

  it("sends a map file packed to browsers that take it", async () => {
    const url = "/_assets/maps/map.abc.bin";
    const r = await ask(url, { headers: { "accept-encoding": "gzip, br" } });
    expect(r.headers["content-encoding"]).toBe("br");
    expect(zlib.brotliDecompressSync(r.body).toString()).toBe("land");
    const plain = await ask(url);
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(JSON.parse(plain.body.toString()).url).toBe(url);
  });

  it("keeps a public lobby while the game server is too busy to answer", async () => {
    const cookie = String((await ask("/?key=secret")).headers["set-cookie"]);
    const made = await fetch(base + "/api/tsp/public", {
      method: "POST",
      headers: { cookie: cookie.split(";")[0] },
      body: JSON.stringify({ gameID: "LOBBY123", public: true }),
    });
    expect(made.status).toBe(200);
    const listed = async () => {
      await new Promise((r) => setTimeout(r, 4100)); // the front's own cache
      const { body } = await ask("/api/tsp/public-lobbies");
      return JSON.parse(body.toString()).lobbies.length;
    };
    expect(await listed()).toBe(1);
    gameServer = "busy";
    expect(await listed()).toBe(1);
    gameServer = "gone";
    expect(await listed()).toBe(0);
  }, 20_000);

  it("ends a broken off download on the game's side too", async () => {
    const r = http.get(base + "/w0/api/endless", (res) =>
      res.once("data", () => r.destroy()),
    );
    r.on("error", () => {});
    await expect.poll(() => endless?.destroyed, { timeout: 3000 }).toBe(true);
  });
});
