// Scenarios of the teamstats.pro Scenario Gallery through the public front (teamstats/front.cjs).
import { ChildProcess, spawn } from "child_process";
import fs from "fs";
import http from "http";
import { AddressInfo } from "net";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const root = path.join(__dirname, "../..");
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(20),
]);
const DOC = JSON.stringify({ format: 2, meta: { name: "Islands" } });
const item = { id: "Ab-_1234", v: 2, name: "Islands", nations: 6, playable: 4 };

let front: ChildProcess;
let gallery: http.Server;
let dir = "";
let base = "";
let up = true;
let asked: string[] = [];

const listen = (s: http.Server) =>
  new Promise<number>((resolve) =>
    s.listen(0, "127.0.0.1", () => resolve((s.address() as AddressInfo).port)),
  );
const get = (url: string) =>
  fetch(base + url, { redirect: "manual", headers: { cookie: "tsp_in=1" } });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "front-scenarios-"));
  gallery = http.createServer((req, res) => {
    const url = req.url!;
    if (!url.startsWith("/api/play/scenarios")) return void res.end("{}");
    asked.push(url);
    const file = /^\/api\/play\/scenarios\/Ab-_1234\/(\d+)\/(.+)$/.exec(url);
    if (!up) res.writeHead(500).end();
    else if (url === "/api/play/scenarios") {
      res.end(JSON.stringify({ items: [item, { id: "../x", v: 1 }] }));
    } else if (file?.[1] !== "2") res.writeHead(410).end('{"v":2}');
    else res.end(file[2] === "thumb" ? PNG : DOC);
  });
  const site = await listen(gallery);
  const probe = http.createServer();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));
  front = spawn(process.execPath, [path.join(root, "teamstats/front.cjs")], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      TSP_TEST_MASTER_PORT: "9",
      TSP_TEST_WORKER_PORT: "9",
      PLAY_SITE: "off",
      SKIN_GALLERY_SITE: `http://127.0.0.1:${site}`,
      GAME_RECORDS_DIR: path.join(dir, "records"),
      TSP_MAPS_DIR: path.join(dir, "maps"),
      TSP_SCENARIOS_DIR: path.join(dir, "scenarios"),
    },
    stdio: "ignore",
  });
  base = `http://127.0.0.1:${port}`;
  await vi.waitFor(
    async () => expect((await get("/tsp-move")).status).toBe(200),
    { timeout: 10_000 },
  );
}, 20_000);
afterAll(() => {
  front?.kill();
  gallery?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("the front's scenarios", () => {
  it("lists the gallery's, with the way to it and to the editor", async () => {
    const list = await (await get("/api/tsp/scenarios")).json();
    expect(list.failed).toBe(false);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ ...item, teams: 0, rating: 0 });
    expect(list.gallery).toMatch(/\/scenario-gallery\.html$/);
    expect(list.editor).toMatch(/\/scenario-editor\.html$/);
  });

  it("asks the gallery only for scenarios it lists, and known files", async () => {
    asked = [];
    for (const path of ["Nope1234/1/scenario.json", "Ab-_1234/2/secret.txt"]) {
      expect((await get(`/api/tsp/scenarios/${path}`)).status).toBe(404);
    }
    expect(asked.filter((u) => u !== "/api/play/scenarios")).toEqual([]);
  });

  it("answers 404 for a version the author replaced", async () => {
    const r = await get("/api/tsp/scenarios/Ab-_1234/1/scenario.json");
    expect(r.status).toBe(404);
  });

  it("keeps a version's files, for replays when the site is down", async () => {
    const doc = "/api/tsp/scenarios/Ab-_1234/2/scenario.json";
    const thumb = "/api/tsp/scenarios/Ab-_1234/2/thumb";
    expect(await (await get(doc)).text()).toBe(DOC);
    expect((await get(thumb)).headers.get("content-type")).toBe("image/png");
    up = false;
    asked = [];
    const again = await get(doc);
    expect(again.headers.get("content-encoding")).toBe("gzip");
    expect(await again.text()).toBe(DOC);
    expect(Buffer.from(await (await get(thumb)).arrayBuffer())).toEqual(PNG);
    expect(asked).toEqual([]);
  });
});
