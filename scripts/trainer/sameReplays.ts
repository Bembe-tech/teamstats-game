// Does another engine play recorded matches the same? One line per match: the checksums of the whole game, every 10th
// step, as one number. Run it on both commits with the same files; equal lines mean equal matches, and the older engine
// may go into ALSO_PLAYS in teamstats/engine.cjs, so that its replays stay after an update.
//   node --import tsx scripts/trainer/sameReplays.ts gry/*.json.gz
import type { GameStartInfo } from "@openfront/engine-api/Schemas";
import { createGameRunner } from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import fs from "fs";
import path from "path";
import { gunzipSync } from "zlib";
import { NodeGameMapLoader } from "../../tests/perf/fullgame/NodeGameMapLoader";

const maps = new NodeGameMapLoader(
  path.join(import.meta.dirname, "../../resources/maps"),
);
console.warn = console.log = () => {};

for (const file of process.argv.slice(2)) {
  const { info, turns } = JSON.parse(
    gunzipSync(fs.readFileSync(file)).toString(),
  );
  let steps = 0;
  let sum = 7;
  let error = "";
  const runner = await createGameRunner(
    info as GameStartInfo,
    undefined,
    await loadMapFiles(maps, info.config.gameMap, info.config.gameMapSize),
    (u) => {
      if ("errMsg" in u) error = u.errMsg;
      else
        for (const h of Object.values(u.updates).flat())
          if (h !== undefined && "hash" in h && "tick" in h) {
            steps++;
            sum = (sum * 31 + Math.round(h.hash) + h.tick) % 9007199254;
          }
    },
  );
  const intents = new Map<number, never[]>();
  for (const t of turns) intents.set(t.turnNumber, t.intents ?? []);
  const last = Math.max(...intents.keys());
  for (let turnNumber = 0; turnNumber <= last && !error; turnNumber++) {
    runner.addTurn({ turnNumber, intents: intents.get(turnNumber) ?? [] });
    runner.executeNextTick();
  }
  process.stdout.write(
    `${path.basename(file)} ${steps} steps ${sum}${error && ` ${error}`}\n`,
  );
}
