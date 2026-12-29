// Statistics of a match against our bot: the replay that counts them (scripts/trainer/analyse.ts) and the
// numbers the front makes of it (teamstats/trainer-analysis.cjs).
import { execFile } from "child_process";
import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { gunzipSync, gzipSync } from "zlib";
import { playTrainerMatch } from "../util/TrainerMatch";

const ROOT = path.join(__dirname, "../..");
const require = createRequire(import.meta.url);
const analysis = require("../../teamstats/trainer-analysis.cjs");
let dir = "";
let record: Awaited<ReturnType<typeof playTrainerMatch>>;
const file = (name: string) => path.join(dir, name);

/** Runs the counting as the server does; resolves with its exit code. */
const count = (id: string, rec: unknown) => {
  fs.writeFileSync(file(`${id}.json.gz`), gzipSync(JSON.stringify(rec)));
  return new Promise<number>((resolve) =>
    execFile(
      process.execPath,
      [
        "--import",
        "tsx",
        "scripts/trainer/analyse.ts",
        file(`${id}.json.gz`),
        file(`${id}.full.json.gz`),
        file(`${id}.stats.json`),
      ],
      { cwd: ROOT },
      (e) => resolve(e === null ? 0 : Number(e.code)),
    ),
  );
};

beforeAll(async () => {
  vi.spyOn(console, "debug").mockImplementation(() => {});
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "trainer-stats-"));
  record = await playTrainerMatch({
    gameID: "STATS001",
    map: "Iceland",
    compact: true,
    ticks: 1500,
  });
}, 120_000);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("statistics of a match against the bot", () => {
  it("counts both sides from the replay", async () => {
    expect(await count("STATS001", record)).toBe(0);
    const s = JSON.parse(fs.readFileSync(file("STATS001.stats.json"), "utf8"));
    const [me, bot] = s.sides;
    expect(s.line.length % 5).toBe(0);
    expect(s.line.length).toBeGreaterThan(20);
    for (const side of [me, bot]) {
      expect(side.peak).toBeGreaterThan(0);
      expect(side.attacks.length % 3).toBe(0);
    }
    // every attack of the scripted player on a tribe sent at most a fifth of its troops
    expect(me.attacks.length).toBeGreaterThan(0);
    for (let i = 1; i < me.attacks.length; i += 3) {
      expect(me.attacks[i]).toBeGreaterThan(0);
      expect(me.attacks[i]).toBeLessThanOrEqual(2100);
    }
    // the file for soothxng tool: the player and our bot are its two players
    const full = JSON.parse(
      gunzipSync(fs.readFileSync(file("STATS001.full.json.gz"))).toString(),
    );
    expect(full.v).toBe(3);
    expect(
      full.players
        .filter((p: { b?: number }) => !p.b)
        .map((p: { n: string }) => p.n),
    ).toEqual(expect.arrayContaining(["Tester", "Teamstats.PRO"]));
  }, 120_000);

  it("refuses a match that this build plays differently, and one that never began", async () => {
    const turns = record.turns.map((t) =>
      t.hash === undefined ? t : { ...t, hash: t.hash + 1 },
    );
    const [old, short] = await Promise.all([
      count("OLD00001", { ...record, turns }),
      count("SHORT001", {
        ...record,
        turns: [],
        info: { ...record.info, num_turns: 20 },
      }),
    ]);
    expect(old).toBe(3);
    expect(short).toBe(4);
    expect(fs.existsSync(file("OLD00001.stats.json"))).toBe(false);
  }, 120_000);
});

it("adds up the attacks on tribes", () => {
  // needed 10% and sent 10%, needed 10% (9.1 rounded up) and sent 20%, needed 20% and sent 5%
  const c = analysis.chart([
    [100, 1000, 5, 91, 2000, 9],
    [200, 500, 20],
  ]);
  expect(c).toMatchObject({ n: 2, k: 3, x: 1, m: 1, l: 1, mul: 2 });
  expect(c.c).toEqual([10, 10, 1, 10, 20, 1, 20, 5, 1]);
  expect(analysis.chart([[]])).toMatchObject({ n: 1, k: 0, use: null });
});
