// The player's panel against our bot: skill rating, statistics and ranking (teamstats/trainer-stats.cjs).
import { createRequire } from "module";
import { describe, expect, it } from "vitest";

const need = createRequire(import.meta.url);
const { chart, judge } = need("../../teamstats/trainer-analysis.cjs");
const { profile, ranking, rate, groupEffects } = need(
  "../../teamstats/trainer-stats.cjs",
);
const { score, total, tips, habits } = need(
  "../../teamstats/trainer-score.cjs",
);

const SINCE = 1000;
let made = 0;
const points = (n: number) => ({
  land: n - 30,
  pace: 10,
  fight: 10,
  result: 10,
});
const match = (user: string, result: string, more: object = {}) => {
  const n = ++made;
  return {
    gameID: `G${n}`,
    user,
    player: `Nick ${user}`,
    map: "Australia",
    compact: false,
    bot: "2.13",
    start: SINCE + n * 10,
    end: SINCE + n * 10 + 5,
    duration: 450,
    result,
    stats: 1,
    score: points(result === "win" ? 80 : 40),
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

describe("the points for a match", () => {
  const g = (result: string, more: object = {}) => ({
    map: "Australia",
    compact: false,
    result,
    ...more,
  });
  // land in percent of both sides at the same second, 300 s of play
  const s = (mine: number[], bots: number[], me: object = {}) => ({
    land: 1000,
    length: 300,
    line: mine.flatMap((m, i) => [
      30 * (i + 1),
      m * 10,
      500,
      bots[i] * 10,
      500,
    ]),
    bombs: [],
    sides: [{ ...side(400), killed: 50000, lost: 50000, ...me }, side(400)],
  });
  const good = [0.5, 1.2, 2, 4.5, 8, 14, 20, 28, 35, 45];
  const bad = [0.5, 0.9, 1.5, 2, 3, 5, 6, 8, 5, 1];

  it("tell a good player from a weak one also when both lose", () => {
    const strong = score(g("loss"), s(good, good));
    const weak = score(g("loss"), s(bad, good));
    expect(strong.pace).toBe(25);
    expect(total(strong)).toBeGreaterThan(total(weak) + 25);
    expect(score(g("win"), s(good, good)).result).toBe(15);
    // held out for 300 of 900 seconds
    expect(strong.result).toBe(4);
  });

  it("stop where the player left, and need two minutes when nobody won", () => {
    const later = [...good.slice(0, 5), 0, 0, 0, 0, 0];
    expect(score(g("left", { leftAt: 150 }), s(later, good))).toEqual({
      ...score(g("left", { leftAt: 150 }), s(good, good)),
    });
    expect(score(g("left", { leftAt: 100 }), s(good, good))).toBeNull();
    expect(score(g("loss", { leftAt: 100 }), s(good, good))).not.toBeNull();
  });

  it("come with advice only for what went wrong", () => {
    const attacks = (n: number, sent: number) =>
      Array.from({ length: n }, (_, i) => [100, sent, 30 + i * 4]).flat();
    const fine = { attacks: attacks(40, 1200), silo: 160, curve: 0.3 };
    expect(tips(g("win"), s(good, bad, fine))).toEqual([]);
    const poor = { attacks: attacks(16, 3000), silo: null, curve: 0.45 };
    const lost = s([...good.slice(0, 8), 10, 1], good, poor);
    lost.bombs.push([245, 1, "H"] as never);
    const keys = (list: { k: string }[]) => list.map((x) => x.k);
    expect(keys(tips(g("loss"), lost))).toEqual([
      "hydro",
      "tribe_much",
      "full",
      "silo",
    ]);
    // silos and the pace of attacks are known from Normal maps only
    expect(keys(tips(g("loss", { compact: true }), lost))).not.toContain(
      "silo",
    );
    expect(habits([[{ k: "a" }], [{ k: "a" }], [{ k: "b" }], [], []])).toEqual([
      { k: "a", n: 2, of: 5 },
    ]);
  });
});

describe("the skill rating", () => {
  const scored = (user: string, n: number, more: object = {}) =>
    match(user, "loss", { score: points(n), ...more });

  it("is the average of the last 20 matches, the newer ones weighing more", () => {
    const last = (list: number[]) =>
      rate(list.map((n) => scored("a", n))).at(-1).rating;
    expect(last([60])).toBe(60);
    expect(last([40, 60])).toBeGreaterThan(50);
    expect(last([60, 40])).toBeLessThan(50);
    expect(last([30, ...Array(20).fill(70)])).toBe(70);
  });

  it("does not fall for everybody when a stronger bot comes", () => {
    const users = ["a", "b", "c", "d"];
    const games = [
      ...Array.from({ length: 40 }, (_, i) =>
        scored(users[i % 4], 60 + 5 * (i % 4)),
      ),
      ...Array.from({ length: 40 }, (_, i) =>
        scored(users[i % 4], 40 + 5 * (i % 4), { bot: "3.00" }),
      ),
    ];
    const effects = groupEffects(games);
    const gap =
      effects.get("2.13|Australia|false") - effects.get("3.00|Australia|false");
    expect(gap).toBeGreaterThan(13);
    expect(gap).toBeLessThanOrEqual(20);
    // one player's bad day against a new version changes little
    const few = [...games.slice(0, 40), scored("a", 20, { bot: "4.00" })];
    expect(
      Math.abs(groupEffects(few).get("4.00|Australia|false")),
    ).toBeLessThan(6);
  });
});

describe("the ranking", () => {
  it("has everybody with a counted match, the best first, and no account ids", async () => {
    const games = [
      ...matches("a", "wllll"),
      ...matches("b", "wwwww"),
      ...matches("c", "w"),
      match("d", "left", { leftEarly: true, score: null }),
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
  it("count matches from now on, an undecided one neither as won nor as lost", async () => {
    const me = await see("a", [
      match("a", "win", { start: SINCE - 1 }),
      match("a", "win", { bot: "2.12" }),
      match("a", "win", { bot: "2.9" }),
      match("a", "left", { duration: 100, leftEarly: true, score: null }),
      match("a", "left", { duration: 200, leftEarly: true }), // nobody far ahead
      match("a", "loss", { duration: 200, leftEarly: true }),
      match("a", "win", { duration: 300 }),
      match("a", "win", { duration: 280, bot: "2.14" }),
      match("b", "win", { duration: 100 }),
    ]);
    expect(me).toMatchObject({
      games: 4,
      wins: 2,
      losses: 1,
      left: 2,
      streak: 2,
      bestStreak: 2,
      time: 980,
      records: { win: { value: 280 }, land: { value: 50 } },
      maps: [{ map: "Australia", games: 4, wins: 2, losses: 1 }],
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
      rating: { now: 0, parts: null, history: [], place: null, placement: 5 },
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

  it("is not one of the fastest wins", () => {
    const left = match("a", "win", { duration: 200, leftEarly: true });
    expect(ranking([left], SINCE)[0].fastest).toBeNull();
  });
});
