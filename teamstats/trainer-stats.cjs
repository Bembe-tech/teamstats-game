// The player's panel "player against the bot" (Bembe 2026-12-30), used by trainer.cjs: skill rating, statistics and the
// ranking of everybody who has a rating. It counts only matches started since this panel exists (index.json "since").
// Nothing is stored but the matches themselves, so a changed formula counts everything again.
//
// Skill rating = Elo against one opponent, our bot, which always stands at BOT_RATING:
//   chance = 1 / (1 + 10 ^ ((1500 - rating) / 400))
//   win  + K * (1 - chance) * pace      loss  - K * chance * pace
// K is 64 in the first PLACEMENT matches and 32 later. pace is 1.5 for a match that ends at once and 0.75 for one that
// takes all its time: a quick win gives more, a long defence loses less. A match that the player left goes to the side that
// was far ahead then (trainer-analysis.cjs judge), a win of that kind at the lowest pace; with nobody far ahead it stays
// "left" and does not count. Neither does a match in which the player never spawned.
const START = 1200;
const BOT_RATING = 1500;
const PLACEMENT = 5;
const TIERS = [
  ["iron", 0],
  ["bronze", 1100],
  ["silver", 1250],
  ["gold", 1400],
  ["platinum", 1550],
  ["diamond", 1700],
  ["master", 1850],
  ["grandmaster", 2000],
];
const STEP = 15; // seconds between the points of the average match
const LAND = 10000; // its land is in 0.01%

const timeLimit = (g) => (g.compact ? 600 : 900);
const chance = (rating) => 1 / (1 + 10 ** ((BOT_RATING - rating) / 400));
const average = (list) =>
  list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;

/** The matches that count, oldest first. */
const counted = (games, since) =>
  games
    .filter(
      (g) =>
        g.end &&
        g.start >= since &&
        !g.out && // excluded by an admin
        !g.noSpawn &&
        g.result !== "left",
    )
    .sort((a, b) => a.end - b.end);

/** The rating after every match: [{ g, rating, change }] */
function rate(games) {
  let rating = START;
  return games.map((g, i) => {
    const used = Math.min(1, Math.max(0, g.duration / timeLimit(g)));
    const pace =
      g.leftEarly && g.result === "win" ? 0.75 : 0.75 + 0.75 * (1 - used);
    const k = (i < PLACEMENT ? 64 : 32) * pace;
    const p = chance(rating);
    const next = rating + (g.result === "win" ? k * (1 - p) : -k * p);
    const change = Math.round(next) - Math.round(rating);
    rating = next;
    return { g, rating: Math.round(next), change };
  });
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

const wins = (games) => games.filter((g) => g.result === "win").length;
const fastest = (games) =>
  games
    .filter((g) => g.result === "win" && !g.leftEarly)
    .reduce((a, b) => (a && a.duration <= b.duration ? a : b), null);

/** Everybody with a counted match, the best first. `rated` = the first PLACEMENT matches are over, before that the
 *  rating still moves a lot and the panels mark the player as new. `user` is for the server only. */
function ranking(games, since) {
  const players = new Map();
  for (const g of counted(games, since)) {
    const list = players.get(g.user);
    if (list) list.push(g);
    else players.set(g.user, [g]);
  }
  return [...players]
    .map(([user, list]) => {
      const rated = rate(list);
      const rating = rated.at(-1).rating;
      return {
        user,
        player: list.at(-1).player,
        rated: list.length >= PLACEMENT,
        rating,
        tier: tier(rating).tier,
        games: list.length,
        wins: wins(list),
        fastest: fastest(list)?.duration ?? null,
        form: list.slice(-5).map((g) => (g.result === "win" ? 1 : 0)),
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
  const history = rate(mine);
  const now = history.at(-1)?.rating ?? START;

  let streak = 0;
  let bestStreak = 0;
  for (const g of mine) {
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
      fastest: fastest(list)?.duration ?? null,
    }));
  };

  const numbers = [];
  for (const g of mine)
    if (g.stats === 1) {
      const s = await read(g.gameID);
      if (s) numbers.push({ g, s });
    }
  const only = (won) =>
    numbers.filter((x) => (x.g.result === "win") === won).map((x) => x.s);
  const best = (value) =>
    numbers.reduce((a, x) => {
      const v = value(x.s);
      return v > (a?.value ?? 0) ? { gameID: x.g.gameID, value: v } : a;
    }, null);
  const quick = fastest(mine);

  return {
    since,
    rating: {
      now,
      best: Math.max(START, ...history.map((h) => h.rating)),
      bot: BOT_RATING,
      placement: Math.max(0, PLACEMENT - mine.length),
      of: PLACEMENT,
      chance: Math.round(100 * chance(now)),
      ...tier(now),
      place: place < 0 ? null : place + 1,
      history: history.map(({ g, rating, change }) => ({
        gameID: g.gameID,
        end: g.end,
        result: g.result,
        leftEarly: g.leftEarly === true,
        map: g.map,
        compact: g.compact,
        rating,
        change,
      })),
    },
    games: mine.length,
    wins: wins(mine),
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
    measured: numbers.length,
    average: averageMatch(
      numbers.map((x) => x.s),
      chart,
    ),
    // the player's own side only
    won: averageMatch(only(true), chart)?.sides[0] ?? null,
    lost: averageMatch(only(false), chart)?.sides[0] ?? null,
    ranking: table.map(({ user: who, rated: _, ...p }) => ({
      ...p,
      me: who === user,
    })),
  };
}

module.exports = { profile, ranking, rate, counted, tier, START, PLACEMENT };
