// Which builds of the game can play each other's replays (Bembe 2027-01-01). A replay is the players' orders, played
// again by the engine, so it needs the engine it was recorded with; the rest of the game may have changed since. Until
// now every update of the game made all older replays "old version".
//   engineOf()        the hash of the engine in this checkout
//   sameEngine(...)   may this build play a record of that commit? `dir` keeps which engine every build had
// Most records have no checksums of the match, so a wrong yes here would show another match without a word: when in
// doubt the answer is no. Changed terrain of a map that we already had is not seen here; new maps change Maps.gen.ts.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
// the same packages as core-version.txt (scripts/buildAssetHashes.ts), and the files they import from outside
const SOURCES = [
  "packages/engine/src",
  "packages/engine-api/src",
  "packages/engine-lib/src",
  "packages/zbin/src",
  "resources/QuickChat.json",
  "resources/tribeNameThemes.json",
];
// Engines whose matches another engine plays step for step the same. A new rule of our bot is a number in the
// trainerPolicy that every record carries, and without it the bot plays as before, so this usually holds for a new bot.
// Add a pair only after scripts/trainer/sameReplays.ts gave the same lines for real matches on both engines.
const BOT_2_13 = "a5966e69c537641407d3cf8b79aeea4a7508deef";
const BOT_2_14 = "0dd9392eb057cf85590816daba62079143ee5759";
const BOT_2_15 = "3f8738904dad6f06f48855bd2f4bab7cbf964d51";
const BOT_2_15_DUO = "a701024d541a75f1a63abb1186ef62de6b9a1d76"; // 2.15 with the 2v2 against two bots
const BOT_2_16 = "40151036c22671deb8e74fa521a2e5eaccf4b1de";
const BOT_2_17 = "902af06e5b95f1c6efd9cc2ddae384d6db5a31d5";
const ALSO_PLAYS = {
  // the same 32 and the 4 against 2.16 in the report of 2027-01-02
  [BOT_2_17]: [BOT_2_16, BOT_2_15_DUO, BOT_2_15, BOT_2_14, BOT_2_13],
  [BOT_2_16]: [BOT_2_15_DUO, BOT_2_15, BOT_2_14, BOT_2_13], // the same 28 and the 4 in the report of 2027-01-01
  // the 28 matches of both reports below: all the same
  [BOT_2_15_DUO]: [BOT_2_15, BOT_2_14, BOT_2_13],
  [BOT_2_15]: [BOT_2_14, BOT_2_13], // the same matches and the 10 against 2.14 in the report of 2026-12-31 20:27
  [BOT_2_14]: [BOT_2_13], // the 16 matches against 2.13 in the report of 2026-12-31 01:15
};
// the engines of the builds from before engines.json existed
const BEFORE = {
  "6e24cf6139b1650501b869c0316a8a41028a8bad": BOT_2_13,
  "9137b5bba75877a5d923238b6399ba619b8add08": BOT_2_13,
  "4c836d053ce4cd7fb7524d9ad13e75b31a8116c3": BOT_2_13,
  "7efb6683e1f1c3eda8cd2142f12da586fe84bd0f": BOT_2_13,
  "468f42a6574161f33c59a2b0123fd28c498c492c": BOT_2_14,
  d253893151589b03c227286a3247ce61cadb52d8: BOT_2_14,
  c436285ce94c4f85800e289f370e7e120a15229b: BOT_2_14,
};

function engineOf(root = ROOT) {
  const files = [];
  const walk = (rel) => {
    const full = path.join(root, rel);
    if (!fs.statSync(full).isDirectory()) files.push(rel);
    else for (const name of fs.readdirSync(full)) walk(`${rel}/${name}`);
  };
  SOURCES.forEach(walk);
  const hash = crypto.createHash("sha256");
  for (const rel of files.sort()) {
    const content = fs.readFileSync(path.join(root, rel));
    hash.update(`${rel}\n${content.length}\n`).update(content);
  }
  return hash.digest("hex").slice(0, 40);
}

function sameEngine({ dir, build, engine }) {
  try {
    engine ??= engineOf();
  } catch (e) {
    // without it only the replays of this very build play, as before
    console.error("Cannot read the engine's files:", e.message);
    return (commit) => build === "DEV" || commit === "DEV" || commit === build;
  }
  const file = dir && path.join(dir, "engines.json");
  let known = {};
  try {
    known = JSON.parse(fs.readFileSync(file, "utf8")) ?? {};
  } catch {
    // the first start with it
  }
  const engines = { ...BEFORE, ...known };
  if (file && build && build !== "DEV" && known[build] !== engine) {
    engines[build] = engine;
    try {
      fs.writeFileSync(file + ".tmp", JSON.stringify(engines));
      fs.renameSync(file + ".tmp", file);
    } catch (e) {
      console.error("Cannot save the engines of the builds:", e.message);
    }
  }
  const plays = new Set([engine, ...(ALSO_PLAYS[engine] ?? [])]);
  return (commit) =>
    build === "DEV" ||
    commit === "DEV" ||
    commit === build ||
    (typeof commit === "string" &&
      Object.hasOwn(engines, commit) &&
      plays.has(engines[commit]));
}

module.exports = { engineOf, sameEngine };
