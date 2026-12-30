// The public front (teamstats/front.cjs) next to teamstats.pro: up, or not answering.
import { ChildProcess, spawn } from "child_process";
import fs from "fs";
import http from "http";
import { AddressInfo } from "net";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const root = path.join(__dirname, "../..");
const fronts: ChildProcess[] = [];
let site: http.Server;
let dir = "";

const listen = (s: http.Server) =>
  new Promise<number>((resolve) =>
    s.listen(0, "127.0.0.1", () => resolve((s.address() as AddressInfo).port)),
  );

/** A front in front of nothing but the site at `sitePort`. */
async function startFront(sitePort: number): Promise<string> {
  const probe = http.createServer();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));
  fronts.push(
    spawn(process.execPath, [path.join(root, "teamstats/front.cjs")], {
      env: {
        PATH: process.env.PATH,
        PORT: String(port),
        TSP_TEST_MASTER_PORT: "9",
        TSP_TEST_WORKER_PORT: "9",
        PLAY_GATE: "off", // who may play: FrontGate.test.ts
        PLAY_SITE: `http://127.0.0.1:${sitePort}`,
        SKIN_GALLERY_SITE: "off",
        API_KEY: "inner",
        GAME_RECORDS_DIR: path.join(dir, "records"),
        TSP_MAPS_DIR: dir,
      },
      stdio: "ignore",
    }),
  );
  const base = `http://127.0.0.1:${port}`;
  await vi.waitFor(
    async () => expect((await fetch(base + "/tsp-move")).status).toBe(200),
    { timeout: 10_000 },
  );
  return base;
}

const open = (url: string) =>
  fetch(url, { redirect: "manual", headers: { cookie: "tsp_in=1" } });

let up = "";
let down = "";
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "front-site-"));
  site = http.createServer((_req, res) => res.end("key"));
  const sitePort = await listen(site);
  const gone = http.createServer();
  const gonePort = await listen(gone);
  await new Promise((r) => gone.close(r));
  [up, down] = await Promise.all([startFront(sitePort), startFront(gonePort)]);
}, 20_000);
afterAll(() => {
  for (const f of fronts) f.kill();
  site?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("logging in through teamstats.pro", () => {
  it("fetches the login by itself while the site is up", async () => {
    const r = await open(up + "/game/AbCd1234");
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toContain(
      "/play?login=1&auto=1&next=%2Fgame%2FAbCd1234",
    );
  });

  it("lets the player in as a guest while the site is down", async () => {
    const r = await open(down + "/game/AbCd1234");
    expect(r.headers.get("location")).toBeNull();
    expect(r.headers.get("set-cookie") ?? "").not.toContain("tsp_auto");
  });

  it("says so instead of sending anyone to a dead login", async () => {
    const r = await open(down + "/login?next=/game/AbCd1234");
    expect(r.status).toBe(503);
    expect(await r.text()).toContain('href="/game/AbCd1234"');
  });
});

describe("the record of a finished game", () => {
  it("does not tell who reported whom", async () => {
    const report = {
      reportedBy: "AAAA1111",
      reported: "BBBB2222",
      reason: "x",
    };
    const kept = await fetch(up + "/internal/game-record", {
      method: "POST",
      headers: { "x-tsp-internal": "inner" },
      body: JSON.stringify({
        info: { gameID: "GAME1234", players: [], reports: [report] },
      }),
    });
    expect(kept.status).toBe(200);
    const text = await (await fetch(up + "/api/tsp/game/GAME1234")).text();
    expect(text).toContain("GAME1234");
    expect(text).not.toContain("reportedBy");
    const own = fs.readFileSync(
      path.join(dir, "records/reports.jsonl"),
      "utf8",
    );
    expect(JSON.parse(own)).toMatchObject({ gameID: "GAME1234", ...report });
  });
});
