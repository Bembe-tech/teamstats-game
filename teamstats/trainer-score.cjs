// How well a player played one match against our bot (Bembe 2026-12-30): 0 to 100 points and advice, from the numbers of
// the match (scripts/trainer/analyse.ts). A strong bot beats everybody, so the result alone says little.
//   land 40    the player's part of the land both sides had, over the whole match
//   pace 25    own land after 1, 2, 3 and 4 minutes against what our bot reaches there on that map
//   fight 20   troops the bot lost to the player against troops the player lost
//   result 15  a win gives all; without a win up to 12, more the longer the player held out
// The limits below come from 28 matches of 12-29 and 12-30, bots 2.01 to 2.13, all on Australia Normal.
const VERSION = 1; // a changed formula scores every match again (trainer.cjs lookAgain)
const MAX = { land: 40, pace: 25, fight: 20, result: 15 };
const HELD = 12;
const SHORTEST = 120; // seconds; a shorter match that nobody won says nothing

// Percent of the land after 1, 2, 3 and 4 minutes: the middle of 8 sides of bot 2.13 against itself.
const PACE = {
  Australia: [0.9, 3.9, 12.8, 26.7],
  Iceland: [1.1, 4.4, 13.5, 27.1],
  Asia: [1.2, 5.1, 15.1, 29.2],
  "Europe Classic": [1.1, 3.6, 9.0, 18.4],
};
const PACE_COMPACT = {
  Australia: [2.4, 14.0, 38.1, 49.5],
  Iceland: [2.8, 15.0, 41.3, 50.0],
  Asia: [4.3, 18.4, 44.3, 48.8],
  "Europe Classic": [4.4, 13.3, 34.2, 47.4],
};

const timeLimit = (g) => (g.compact ? 600 : 900);
/** 0 at `from`, 1 at `to`, straight between them. */
const between = (v, from, to) =>
  Math.min(1, Math.max(0, (v - from) / (to - from)));
/** Where the last row of the line at or before this second starts; -1 before the first one. */
function rowAt(s, second) {
  let at = -1;
  for (let i = 0; i < s.line.length && s.line[i] <= second; i += 5) at = i;
  return at;
}
/** The seconds the player was there (a match runs on for a while without its player). */
const played = (g, s) => Math.min(s.length, g.leftAt ?? s.length);

/** The points { land, pace, fight, result }, or null when the match is too short to say anything. */
function score(g, s) {
  const seconds = played(g, s);
  const won = g.result === "win";
  if (g.result === "left" && seconds < SHORTEST) return null;

  let share = 0;
  let rows = 0;
  for (let i = 0; i < s.line.length && s.line[i] <= seconds; i += 5) {
    const both = s.line[i + 1] + s.line[i + 3];
    if (both === 0) continue;
    share += s.line[i + 1] / both;
    rows++;
  }
  if (rows === 0) return null;

  const paces = (g.compact ? PACE_COMPACT : PACE)[g.map] ?? PACE.Australia;
  let pace = 0;
  let minutes = 0;
  paces.forEach((usual, i) => {
    const second = 60 * (i + 1);
    if (second > seconds) {
      // not reached: the winner needed no more, the loser had nothing left
      if (g.result === "left") return;
      minutes++;
      if (won) pace++;
      return;
    }
    minutes++;
    const land = (100 * s.line[Math.max(0, rowAt(s, second)) + 1]) / s.land;
    pace += between(land / usual, 0.35, 1.05);
  });

  const { killed, lost } = s.sides[0];
  // hardly any fighting: the middle
  const fight =
    killed + lost < 5000 ? 0.5 : between(killed / (killed + lost), 0.35, 0.6);
  const round = (v) => Math.round(v * 10) / 10;
  return {
    land: round(MAX.land * between(share / rows, 0.25, 0.7)),
    pace: round((MAX.pace * pace) / Math.max(1, minutes)),
    fight: round(MAX.fight * fight),
    result: round(
      won ? MAX.result : HELD * Math.min(1, seconds / timeLimit(g)),
    ),
  };
}

const total = (p) => p.land + p.pace + p.fight + p.result;

const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const WINDOW = 45; // seconds
const LOSE = 0.35; // of the player's land

/** The worst fall of the player's land within WINDOW: { from, to, part, hydro, army }, or null. */
function collapse(s, seconds) {
  let worst = null;
  const { line } = s;
  for (let i = 0; i < line.length && line[i] <= seconds; i += 5) {
    if (line[i + 1] < 0.05 * s.land) continue;
    const j = rowAt(s, Math.min(seconds, line[i] + WINDOW));
    const tiles = line[i + 1] - line[j + 1];
    const part = tiles / line[i + 1];
    if (part >= LOSE && tiles > (worst?.tiles ?? 0))
      worst = { i, from: line[i], to: line[j], part, tiles };
  }
  if (!worst) return null;
  const { i, from, to, part } = worst;
  return {
    from,
    to,
    part,
    hydro: s.bombs.some(
      ([at, side, kind]) =>
        side === 1 && kind === "H" && at >= from - 15 && at <= to,
    ),
    // how many times bigger the bot's army was when it started
    army: line[i + 4] / Math.max(1, line[i + 2]),
  };
}

/**
 * What to do better in one match, the most important first: [{ k, w, ...numbers }], the texts are tsp_bot.tip_<k>.
 * Every limit separates the matches of the players who beat the bot often from the ones that went badly; numbers
 * known only from Normal maps give no advice on Compact ones.
 */
function tips(g, s) {
  const seconds = played(g, s);
  const me = s.sides[0];
  const out = [];
  const tip = (k, w, numbers) => out.push({ k, w, ...numbers });

  const times = []; // troops sent, in the tribe's troops
  let early = 0;
  for (let i = 0; i < me.attacks.length; i += 3) {
    const [need, sent, at] = me.attacks.slice(i, i + 3);
    if (need > 0) times.push((2 * sent) / (10 * need));
    if (at <= 120) early++;
  }
  const usual = times.length >= 15 ? middle(times) : 0;
  if (usual > 3.6)
    tip("tribe_much", usual - 2, { x: Math.round(usual * 10) / 10 });
  if (!g.compact && seconds >= 120 && early < 15)
    tip("tribe_few", (17 - early) / 3, { n: early });
  if (seconds >= 180 && me.curve >= 0.39)
    tip("full", (me.curve - 0.33) * 20, { p: Math.round(me.curve * 100) });
  if (me.city === null ? seconds >= 120 : me.city > 95)
    tip("city", 1.5, { t: me.city });
  if (
    !g.compact &&
    (me.silo === null ? seconds >= 240 && g.result !== "win" : me.silo > 210)
  )
    tip("silo", 1.8, { t: me.silo });
  if (g.result !== "win") {
    const c = collapse(s, seconds);
    if (c)
      tip(c.hydro ? "hydro" : c.army >= 1.8 ? "army" : "lost_land", 5, {
        t: c.from,
        p: Math.round(c.part * 100),
        x: Math.round(c.army * 10) / 10,
      });
  }
  if (me.lost >= 20000 && me.killed / (me.killed + me.lost) < 0.43)
    tip("trades", 2.2, { a: me.lost, b: me.killed });
  return out.sort((a, b) => b.w - a.w);
}

/** What keeps coming back in the player's last matches: [{ k, n, of }]. */
function habits(lists) {
  const count = new Map();
  for (const list of lists)
    for (const { k } of list) count.set(k, (count.get(k) ?? 0) + 1);
  const least = lists.length < 4 ? 1 : Math.ceil(lists.length * 0.3);
  return [...count]
    .filter(([, n]) => n >= least)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => ({ k, n, of: lists.length }));
}

module.exports = { score, total, rowAt, tips, habits, MAX, VERSION };
