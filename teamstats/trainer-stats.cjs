// The player's panel "player against the bot" (Bembe 2026-12-30), used by trainer.cjs: skill rating, statistics and the
// ranking of everybody who has a rating. It counts only matches started since this panel exists (index.json "since")
// and against bot FIRST_BOT or newer (Bembe 2026-12-30).
//
// Skill rating = the average of the points for the last 20 matches (trainer-score.cjs, 0 to 100 each), a newer match
// weighing more. A better bot would pull everybody down, so every match is compared with what other players reach
// against the same bot version on the same map: see groupEffects.
// A match that the player left goes to the side that was far ahead then (trainer-analysis.cjs judge). With nobody far
// ahead it stays "left": neither won nor lost, but the play until then has its points. A match without a spawn, or
// left within two minutes with nobody ahead, does not count at all.
const { habits, tips, total } = require("./trainer-score.cjs");

const FIRST_BOT = "2.13";
const PLACEMENT = 5; // until then the panels mark the player as new
const LAST = 20;
const OLDER = 0.92; // the weight of a match against the one played after it
const ADVICE = 10; // matches the advice looks at
const TIERS = [
  ["iron", 0],
  ["bronze", 30],
  ["silver", 40],
  ["gold", 50],
  ["platinum", 60],
  ["diamond", 70],
  ["master", 80],
  ["grandmaster", 90],
];
const STEP = 15; // seconds between the points of the average match
const LAND = 10000; // its land is in 0.01%
const average = (list) =>
  list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;

const newEnough = (g) =>
  String(g.bot ?? "").localeCompare(FIRST_BOT, "en", { numeric: true }) >= 0;

/** The matches that count, oldest first. */
const counted = (games, since) =>
  games
    .filter(
      (g) =>
        g.end &&
        g.start >= since &&
        newEnough(g) &&
        !g.out && // excluded by an admin
        !g.noSpawn &&
        (g.result !== "left" || g.score),
    )
    .sort((a, b) => a.end - b.end);

const groupOf = (g) => `${g.bot}|${g.map}|${g.compact}`;

/**
 * How many points more or less than usual a match brings against one bot version on one map, found together with how good
 * its players are, so that a map where only strong players play does not look easy. With few matches it stays near 0: then
 * the points themselves count, whose limits come from matches against older versions.
 */
function groupEffects(games) {
  const scored = games.filter((g) => g.score);
  const effects = new Map(scored.map((g) => [groupOf(g), 0]));
  if (scored.length === 0) return effects;
  const mean = average(scored.map((g) => total(g.score)));
  // the average of `value` for every key, held at `rest` by `weight` matches that nobody played
  const averages = (key, value, rest, weight) => {
    const sums = new Map();
    for (const g of scored) {
      const x = sums.get(key(g)) ?? [rest * weight, weight];
      x[0] += value(g);
      x[1]++;
      sums.set(key(g), x);
    }
    return new Map([...sums].map(([k, [sum, n]]) => [k, sum / n]));
  };
  for (let i = 0; i < 30; i++) {
    const players = averages(
      (g) => g.user,
      (g) => total(g.score) - effects.get(groupOf(g)),
      mean,
      2,
    );
    for (const [k, v] of averages(
      groupOf,
      (g) => total(g.score) - players.get(g.user),
      0,
      8,
    ))
      effects.set(k, v);
  }
  return effects;
}

const tenth = (v) => Math.round(v * 10) / 10;

/** The rating after every match that has points: [{ g, points, shift, rating, change }] */
function rate(games, effects = groupEffects(games)) {
  const out = [];
  for (const g of games) {
    if (!g.score) continue;
    const raw = total(g.score);
    const value = Math.min(
      100,
      Math.max(0, raw - (effects.get(groupOf(g)) ?? 0)),
    );
    let sum = value;
    let weights = 1;
    for (let k = 1; k < LAST && k <= out.length; k++) {
      const w = OLDER ** k;
      sum += w * out[out.length - k].value;
      weights += w;
    }
    const rating = tenth(sum / weights);
    out.push({
      g,
      value,
      points: Math.round(raw),
      shift: Math.round(value - raw),
      rating,
      change: out.length ? tenth(rating - out.at(-1).rating) : null,
    });
  }
  return out;
}

function tier(rating) {
  let i = TIERS.length - 1;
  while (i > 0 && rating < TIERS[i][1]) i--;
  return {
    tier: TIERS[i][0],
    from: TIERS[i][1],
    next: TIERS[i + 1]?.[0] ?? null,
    to: TIERS[i + 1]?.[1] ?? null,
  };
}

const losses = (games) => games.filter((g) => g.result === "loss").length;
const wins = (games) => games.filter((g) => g.result === "win").length;
const fastest = (games) =>
  games
    .filter((g) => g.result === "win" && !g.leftEarly)
    .reduce((a, b) => (a && a.duration <= b.duration ? a : b), null);

/** Everybody with a rating, the best first. `rated` = the first PLACEMENT matches are over, before that one match still
 *  moves the rating a lot. `user` is for the server only. */
function ranking(games, since) {
  const all = counted(games, since).filter((g) => g.score);
  const effects = groupEffects(all);
  const players = new Map();
  for (const g of all) {
    const list = players.get(g.user);
    if (list) list.push(g);
    else players.set(g.user, [g]);
  }
  return [...players]
    .map(([user, list]) => {
      const { rating } = rate(list, effects).at(-1);
      return {
        user,
        player: list.at(-1).player,
        rated: list.length >= PLACEMENT,
        rating,
        tier: tier(rating).tier,
        games: list.length,
        wins: wins(list),
        losses: losses(list),
        fastest: fastest(list)?.duration ?? null,
        form: list.slice(-5).map((g) => g.result),
        last: list.at(-1).end,
      };
    })
    .sort((a, b) => b.rating - a.rating || b.games - a.games);
}

/** All counted matches as one: the same shape as the statistics of one match (trainer-analysis.cjs). */
function averageMatch(all, chart) {
  if (all.length === 0) return null;
  const line = [];
  const least = Math.max(1, Math.ceil(all.length / 4));
  for (let sec = 0; ; sec += STEP) {
    const rows = [];
    for (const s of all) {
      if (s.length < sec) continue;
      let at = -1;
      for (let i = 0; i < s.line.length && s.line[i] <= sec; i += 5) at = i;
      if (at >= 0)
        rows.push([
          (LAND * s.line[at + 1]) / s.land,
          s.line[at + 2],
          (LAND * s.line[at + 3]) / s.land,
          s.line[at + 4],
        ]);
    }
    if (rows.length < least) {
      if (sec > 0) break;
      line.push(0, 0, 0, 0, 0);
      continue;
    }
    line.push(
      sec,
      ...[0, 1, 2, 3].map((k) => Math.round(average(rows.map((r) => r[k])))),
    );
  }
  const side = (n) => {
    const of = (key, digits = 0) => {
      const v = average(
        all.map((s) => s.sides[n][key]).filter((x) => x !== null),
      );
      return v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits;
    };
    return {
      peak: Math.round(
        average(all.map((s) => (LAND * s.sides[n].peak) / s.land)),
      ),
      curve: of("curve", 3),
      killed: of("killed"),
      lost: of("lost"),
      gold: of("gold"),
      tribes: of("tribes", 1),
      city: of("city"),
      silo: of("silo"),
      atoms: of("atoms", 1),
      hydros: of("hydros", 1),
      chart: chart(all.map((s) => s.sides[n].attacks)),
    };
  };
  return {
    state: "ready",
    land: LAND,
    length: line.at(-5),
    line,
    bombs: [],
    sides: [side(0), side(1)],
  };
}

/** What one player sees; `read(gameID)` gives the numbers of a match, `chart` draws attacks on tribes together. */
async function profile(user, games, since, read, chart) {
  const mine = counted(
    games.filter((g) => g.user === user),
    since,
  );
  const table = ranking(games, since);
  const place = table.findIndex((p) => p.user === user);
  const history = rate(mine, groupEffects(counted(games, since)));
  const now = history.at(-1)?.rating ?? 0;
  const recent = history.slice(-LAST);

  let streak = 0;
  let bestStreak = 0;
  for (const g of mine) {
    if (g.result === "left") continue;
    const won = g.result === "win";
    streak = won ? Math.max(0, streak) + 1 : Math.min(0, streak) - 1;
    bestStreak = Math.max(bestStreak, streak);
  }
  const groups = (key) => {
    const m = new Map();
    for (const g of mine) {
      const k = key(g);
      m.set(k, [...(m.get(k) ?? []), g]);
    }
    return [...m.values()].map((list) => ({
      map: list[0].map,
      compact: list[0].compact,
      bot: list[0].bot,
      games: list.length,
      wins: wins(list),
      losses: losses(list),
      fastest: fastest(list)?.duration ?? null,
    }));
  };

  const numbers = [];
  for (const g of mine)
    if (g.stats === 1) {
      const s = await read(g.gameID);
      if (s) numbers.push({ g, s });
    }
  const only = (result) =>
    numbers.filter((x) => x.g.result === result).map((x) => x.s);
  const best = (value) =>
    numbers.reduce((a, x) => {
      const v = value(x.s);
      return v > (a?.value ?? 0) ? { gameID: x.g.gameID, value: v } : a;
    }, null);
  const quick = fastest(mine);

  return {
    since,
    firstBot: FIRST_BOT,
    rating: {
      now,
      best: Math.max(0, ...history.map((h) => h.rating)),
      placement: Math.max(0, PLACEMENT - history.length),
      of: PLACEMENT,
      // where the points of the last matches come from
      parts: recent.length
        ? Object.fromEntries(
            ["land", "pace", "fight", "result"].map((k) => [
              k,
              tenth(average(recent.map((h) => h.g.score[k]))),
            ]),
          )
        : null,
      ...tier(now),
      place: place < 0 ? null : place + 1,
      history: history.map(({ g, points, shift, rating, change }) => ({
        gameID: g.gameID,
        end: g.end,
        result: g.result,
        leftEarly: g.leftEarly === true,
        map: g.map,
        compact: g.compact,
        points,
        shift,
        rating,
        change,
      })),
    },
    games: mine.length,
    wins: wins(mine),
    losses: losses(mine),
    left: mine.filter((g) => g.leftEarly).length,
    streak,
    bestStreak,
    time: mine.reduce((sum, g) => sum + g.duration, 0),
    waiting: mine.filter((g) => g.stats === undefined).length,
    maps: groups((g) => g.map + g.compact).sort((a, b) => b.games - a.games),
    bots: groups((g) => g.bot).sort((a, b) =>
      b.bot.localeCompare(a.bot, "en", { numeric: true }),
    ),
    records: {
      win: quick && { gameID: quick.gameID, value: quick.duration },
      land: best((s) => Math.round((1000 * s.sides[0].peak) / s.land) / 10),
      killed: best((s) => s.sides[0].killed),
      gold: best((s) => s.sides[0].gold),
    },
    // what to do better: the mistakes that keep coming back in the last matches
    advice: {
      of: Math.min(ADVICE, numbers.length),
      tips: habits(numbers.slice(-ADVICE).map((x) => tips(x.g, x.s))),
    },
    measured: numbers.length,
    average: averageMatch(
      numbers.map((x) => x.s),
      chart,
    ),
    // the player's own side only
    won: averageMatch(only("win"), chart)?.sides[0] ?? null,
    lost: averageMatch(only("loss"), chart)?.sides[0] ?? null,
    ranking: table.map(({ user: who, rated: _, ...p }) => ({
      ...p,
      me: who === user,
    })),
  };
}

module.exports = { profile, ranking, rate, groupEffects, counted, PLACEMENT };
