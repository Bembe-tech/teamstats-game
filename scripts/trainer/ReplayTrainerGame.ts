// 1v1 Trainer analysis: replays a recorded game vs our bot (a file of the trainer report)
// headless and returns a timeline of both sides, so we can see how the bot lost. On the commit
// the game was played on (gitCommit in the record), or it goes another way.
//   node --import tsx scripts/trainer/ReplayTrainerGame.ts gry/<id>.json.gz [every N ticks, default 300]
import { PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { GameStartInfo } from "@openfront/engine-api/Schemas";
import { createGameRunner } from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { gunzipSync } from "zlib";
import { NodeGameMapLoader } from "../../tests/perf/fullgame/NodeGameMapLoader";

const MAPS_DIR = path.join(import.meta.dirname, "../../resources/maps");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function replayTrainerGame(rec: any) {
  const start = {
    gameID: rec.info.gameID,
    lobbyCreatedAt: rec.info.lobbyCreatedAt,
    config: rec.info.config,
    players: rec.info.players,
  } as GameStartInfo;
  const files = await loadMapFiles(
    new NodeGameMapLoader(MAPS_DIR),
    start.config.gameMap,
    start.config.gameMapSize,
  );
  let err = "";
  const runner = await createGameRunner(start, undefined, files, (u) => {
    if ("errMsg" in u) err = u.errMsg;
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const game = (runner as any).game;
  const byTurn = new Map<number, unknown[]>();
  for (const t of rec.turns) byTurn.set(t.turnNumber, t.intents ?? []);
  const last = Math.max(
    rec.info.num_turns ?? 0,
    ...rec.turns.map((t: { turnNumber: number }) => t.turnNumber),
  );
  const timeline: unknown[] = [];
  const side = (p: any) =>
    p === undefined
      ? null
      : {
          tiles: p.numTilesOwned(),
          troops: Math.round(p.troops()),
          max: Math.round(game.config().maxTroops(p)),
          gold: Number(p.gold()),
          alive: p.isAlive(),
          city: p.unitsOwned(UnitType.City),
          port: p.unitsOwned(UnitType.Port),
          post: p.unitsOwned(UnitType.DefensePost),
          silo: p.unitsOwned(UnitType.MissileSilo),
          sam: p.unitsOwned(UnitType.SAMLauncher),
          warship: p.unitsOwned(UnitType.Warship),
          // attacks between the two sides, troops in them
          out: p.outgoingAttacks().map((a: any) => ({
            to: a.target().isPlayer?.() ? a.target().type() : "free",
            troops: Math.round(a.troops()),
          })),
        };
  for (let turn = 0; turn <= last; turn++) {
    runner.addTurn({
      turnNumber: turn,
      intents: byTurn.get(turn) ?? [],
    } as never);
    runner.executeNextTick();
    if (err) throw new Error(err);
    if (game.ticks() % 50 === 0 || turn === last) {
      const players = game.players();
      const human = players.find((p: any) => p.type() === PlayerType.Human);
      const bot = players.find((p: any) => p.type() === PlayerType.Nation);
      timeline.push({
        tick: game.ticks(),
        spawn: game.inSpawnPhase(),
        human: side(human),
        bot: side(bot),
      });
    }
  }
  return timeline;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, every] = process.argv.slice(2);
  console.debug = () => {};
  const rec = JSON.parse(gunzipSync(fs.readFileSync(file)).toString());
  const timeline = await replayTrainerGame(rec);
  const step = Number(every) || 300;
  for (const [i, t] of timeline.entries())
    if (t.tick % step === 0 || i === timeline.length - 1)
      console.log(JSON.stringify(t));
}
