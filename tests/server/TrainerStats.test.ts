// The player's panel against our bot: skill rating, statistics and ranking (teamstats/trainer-stats.cjs).
import { createRequire } from "module";
import { describe, expect, it } from "vitest";

const need = createRequire(import.meta.url);
const { chart } = need("../../teamstats/trainer-analysis.cjs");
const { profile, ranking, rate } = need("../../teamstats/trainer-stats.cjs");

const SINCE = 1000;
let made = 0;
const match = (user: string, result: string, more: object = {}) => {
  const n = ++made;
  return {
    gameID: `G${n}`,
    user,
    player: `Nick ${user}`,
    map: "Australia",
    compact: false,
    bot: "2.12",
    start: SINCE + n * 10,
    end: SINCE + n * 10 + 5,
    duration: 450,
    result,
    stats: 1,
    ...more,
  };
};
const matches = (user: string, results: string) =>
  [...results].map((r) => match(user, r === "w" ? "win" : "loss"));
const side = (peak: number) => ({
  peak,
  curve: 0.4,
  killed: 1000,
  lost: 500,
  gold: 2_000_000,
  tribes: 10,
  city: 60,
  silo: null,
  atoms: 1,
  hydros: 0,
  attacks: [100, 1000, 5],
});
const numbers = async () => ({
  land: 2000,
  length: 30,
  line: [0, 10, 100, 10, 100, 15, 500, 200, 400, 300, 30, 1000, 300, 200, 100],
  bombs: [],
  sides: [side(1000), side(400)],
});
const see = (user: string, games: object[]) =>
  profile(user, games, SINCE, numbers, chart);

describe("the skill rating", () => {
  it("rises with a win, more with a quick one, and falls less after a long defence", () => {
    const change = (result: string, duration: number) =>
      rate([match("a", result, { duration })])[0].change;
    expect(change("win", 200)).toBeGreaterThan(change("win", 800));
    expect(change("win", 800)).toBeGreaterThan(0);
    expect(change("loss", 200)).toBeLessThan(change("loss", 800));
    expect(change("loss", 800)).toBeLessThan(0);
  });

  it("settles above the bot for a player who beats it three times out of four", () => {
    const ratings = rate(matches("a", "wwwl".repeat(40))).map(
      (x: { rating: number }) => x.rating,
    );
    const last = ratings.slice(-40);
    const mean = last.reduce((a: number, b: number) => a + b, 0) / last.length;
    expect(mean).toBeGreaterThan(1600);
    expect(mean).toBeLessThan(1800);
  });
});

describe("the ranking", () => {
  it("has only players with five matches, the best first, and no account ids", async () => {
    const games = [
      ...matches("a", "wllll"),
      ...matches("b", "wwwww"),
      ...matches("c", "wwww"),
    ];
    const me = await see("a", games);
    expect(me.ranking.map((p: { player: string }) => p.player)).toEqual([
      "Nick b",
      "Nick a",
    ]);
    expect(me.ranking.map((p: { me: boolean }) => p.me)).toEqual([false, true]);
    expect(me.ranking[0]).not.toHaveProperty("user");
    expect(me.rating).toMatchObject({ place: 2, placement: 0 });
    expect((await see("c", games)).rating).toMatchObject({
      place: null,
      placement: 1,
    });
    // the admin panel sees who has started too
    expect(ranking(games, SINCE)).toHaveLength(3);
  });
});

describe("a player's statistics", () => {
  it("count matches from now on, and leaving only after the first minute", async () => {
    const me = await see("a", [
      match("a", "win", { start: SINCE - 1 }),
      match("a", "left", { duration: 30 }),
      match("a", "left", { duration: 200 }),
      match("a", "win", { duration: 300 }),
      match("a", "win", { duration: 280 }),
      match("b", "win", { duration: 100 }),
    ]);
    expect(me).toMatchObject({
      games: 3,
      wins: 2,
      left: 1,
      streak: 2,
      bestStreak: 2,
      time: 780,
      records: { win: { value: 280 }, land: { value: 50 } },
      maps: [{ map: "Australia", games: 3, wins: 2 }],
    });
  });

  it("make one average match of all of them", async () => {
    const me = await see("a", matches("a", "wl"));
    expect(me.average).toMatchObject({
      land: 10000,
      length: 30,
      line: [
        0, 50, 100, 50, 100, 15, 2500, 200, 2000, 300, 30, 5000, 300, 1000, 100,
      ],
      sides: [
        { peak: 5000, silo: null, chart: { n: 2, k: 2 } },
        { peak: 2000 },
      ],
    });
  });

  it("work for somebody who has not played", async () => {
    expect(await see("nobody", matches("a", "wwwww"))).toMatchObject({
      games: 0,
      average: null,
      rating: { now: 1200, history: [], place: null, placement: 5 },
      ranking: [{ player: "Nick a" }],
    });
  });
});

describe("matches that do not count", () => {
  it("leave the rating as if they had never been played", () => {
    const games = matches("a", "wlwwl");
    const bad = [
      match("a", "loss", { out: true }),
      match("a", "left", { noSpawn: true, duration: 75 }),
    ];
    const without = ranking(games, SINCE)[0];
    expect(ranking([...games, ...bad], SINCE)[0]).toEqual(without);
    expect(ranking(bad, SINCE)).toEqual([]);
  });
});
