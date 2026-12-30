// The player's panel against our bot: skill rating, statistics and ranking (teamstats/trainer-stats.cjs).
import { createRequire } from "module";
import { describe, expect, it } from "vitest";

const need = createRequire(import.meta.url);
const { chart, judge } = need("../../teamstats/trainer-analysis.cjs");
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
  it("has everybody with a counted match, the best first, and no account ids", async () => {
    const games = [
      ...matches("a", "wllll"),
      ...matches("b", "wwwww"),
      ...matches("c", "w"),
      match("d", "left", { leftEarly: true }),
    ];
    const me = await see("a", games);
    expect(me.ranking.map((p: { player: string }) => p.player)).toEqual([
      "Nick b",
      "Nick c",
      "Nick a",
    ]);
    expect(me.ranking.map((p: { me: boolean }) => p.me)).toEqual([
      false,
      false,
      true,
    ]);
    expect(me.ranking[0]).not.toHaveProperty("user");
    expect(me.rating).toMatchObject({ place: 3, placement: 0 });
    expect((await see("c", games)).rating).toMatchObject({
      place: 2,
      placement: 4,
    });
    expect(
      ranking(games, SINCE).map((p: { rated: boolean }) => p.rated),
    ).toEqual([true, false, true]);
  });
});

describe("a player's statistics", () => {
  it("count matches from now on, and leaving only after the first minute", async () => {
    const me = await see("a", [
      match("a", "win", { start: SINCE - 1 }),
      match("a", "left", { duration: 200, leftEarly: true }), // nobody far ahead
      match("a", "loss", { duration: 200, leftEarly: true }),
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

describe("a match that the player left", () => {
  // 70 s of play after a spawn phase of 20 s; the map has 1000 tiles
  const s = (mine: number, bots: number) => ({
    land: 1000,
    length: 70,
    line: [0, 5, 1, 5, 1, 40, mine, 1, bots, 1, 60, 0, 0, 900, 1],
  });
  const rec = (turns: object[] = [], num_turns = 900) => ({
    info: { num_turns },
    turns,
  });
  const gone = (turnNumber: number, isDisconnected = true) => ({
    turnNumber,
    intents: [{ type: "mark_disconnected", isDisconnected }],
  });

  it("goes to the side that was far ahead at that moment", () => {
    expect(judge(rec(), s(300, 100))).toBe("win");
    expect(judge(rec(), s(100, 300))).toBe("loss");
    expect(judge(rec(), s(300, 200))).toBe("left");
    expect(judge(rec(), s(30, 5))).toBe("left"); // too early to tell
  });

  it("does not look at what happened after the player was gone", () => {
    // watched for long: noted as gone at 90 s, so the player left at 60 s
    const long = { ...s(300, 100), length: 370 };
    expect(judge(rec([gone(900)], 3900), long)).toBe("win");
    // back again and there until the end
    expect(judge(rec([gone(900), gone(950, false)], 3900), long)).toBe("loss");
  });

  it("gives less for such a win and keeps it out of the fastest ones", () => {
    const quick = { duration: 200 };
    const [whole] = rate([match("a", "win", quick)]);
    const left = match("a", "win", { ...quick, leftEarly: true });
    const [early] = rate([left]);
    expect(early.change).toBeGreaterThan(0);
    expect(early.change).toBeLessThan(whole.change);
    expect(ranking([left], SINCE)[0].fastest).toBeNull();
  });
});
