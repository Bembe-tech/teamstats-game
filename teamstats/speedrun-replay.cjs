// The best speedrun of the bot for the Replay Player of teamstats.pro (Bembe 2026-12-30), used by trainer.cjs. The run
// is played again once by scripts/trainer/speedrun-replay.ts (about 20 s) and the file is kept next to the matches:
//   speedrun-<id>-<hash>.bin.gz
// The hash is of the run and the rules it was played by, so new runs in bot-speedruns.json get a new file by
// themselves after the next start, and the old one is deleted. A file whose length is not the recorded time is not kept.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { replay } = require("./trainer-analysis.cjs");

const FORMAT = 1; // bump when scripts/trainer/speedrun-replay.ts writes something else

/** The length of a replay file in seconds. */
function lengthOf(data) {
  const raw = zlib.gunzipSync(data);
  const header = JSON.parse(raw.subarray(4, 4 + raw.readUInt32LE(0)));
  return header.ticks / 10;
}

module.exports = function speedrunReplay({ dir, run, record, analysis }) {
  if (!dir || !run)
    return {
      prepare() {},
      send: (res, sendJson) => sendJson(res, 404, { error: "not found" }),
    };
  const { config } = JSON.parse(zlib.gunzipSync(record)).info;
  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify([FORMAT, run, config]))
    .digest("hex")
    .slice(0, 12);
  const name = `speedrun-${run.id}-${hash}.bin.gz`;
  const file = path.join(dir, name);
  let failed = false;

  async function make() {
    const input = path.join(dir, `speedrun-${run.id}.tmp.json.gz`);
    const tmp = file + ".tmp";
    try {
      await fs.promises.writeFile(input, record);
      if ((await replay("speedrun-replay.ts", input, tmp)) !== 1)
        throw new Error("the engine stopped");
      const time = lengthOf(await fs.promises.readFile(tmp));
      if (time !== run.time)
        throw new Error(`it took ${time} s now, recorded ${run.time} s`);
      await fs.promises.rename(tmp, file);
      for (const f of await fs.promises.readdir(dir))
        if (/^speedrun-.*\.bin\.gz$/.test(f) && f !== name)
          await fs.promises.unlink(path.join(dir, f));
    } catch (e) {
      failed = true;
      console.error(`Speedrun replay ${run.id}:`, e.message);
    } finally {
      for (const f of [input, tmp]) await fs.promises.unlink(f).catch(() => {});
    }
  }

  return {
    prepare() {
      if (!fs.existsSync(file)) analysis.first(make);
    },
    /** The file; 202 while it is being made. */
    async send(res, sendJson) {
      const body = await fs.promises.readFile(file).catch(() => null);
      if (!body)
        return failed
          ? sendJson(res, 500, { error: "This run could not be played again." })
          : sendJson(res, 202, { state: "running" });
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "private, no-store",
        "Content-Length": body.length,
      });
      res.end(body);
    },
  };
};
