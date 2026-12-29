// A match against our bot as the server records it, with a simple scripted player: it spawns, takes free land, then
// tribes one after another, builds a city and in the end attacks the bot. For the tests of teamstats/trainer-analysis.cjs
// and to look at them by hand: node --import tsx tests/util/TrainerMatch.ts <out.json.gz> [map] [compact 0|1] [ticks]
import { PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { GameUpdateType } from "@openfront/engine-api/game/GameUpdates";
import { GameStartInfo } from "@openfront/engine-api/Schemas";
import { createGameRunner } from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { gzipSync } from "zlib";
import { NodeGameMapLoader } from "../perf/fullgame/NodeGameMapLoader";

const MAPS_DIR = path.join(import.meta.dirname, "../../resources/maps");
const CLIENT = "PLAYER01";

export function trainerConfig(map: string, compact: boolean) {
  return {
    gameMap: map,
    gameMapSize: compact ? "Compact" : "Normal",
    gameType: "Private",
    gameMode: "Free For All",
    difficulty: "Impossible",
    maxPlayers: 1,
    nations: 1,
    bots: compact ? 100 : 400,
    maxTimerValue: compact ? 10 : 15,
    spawnImmunityDuration: 300,
    infiniteGold: false,
    infiniteTroops: false,
    donateGold: false,
    donateTroops: false,
    instantBuild: false,
    randomSpawn: false,
    disabledUnits: [],
    trainerBotName: "Teamstats.PRO",
  };
}

export async function playTrainerMatch(o: {
  gameID: string;
  map: string;
  compact: boolean;
  ticks: number;
}) {
  const config = trainerConfig(o.map, o.compact);
  const info = {
    gameID: o.gameID,
    lobbyCreatedAt: 0,
    config,
    players: [{ clientID: CLIENT, username: "Tester", clanTag: null }],
  } as unknown as GameStartInfo;
  const files = await loadMapFiles(
    new NodeGameMapLoader(MAPS_DIR),
    info.config.gameMap,
    info.config.gameMapSize,
  );
  const hashes = new Map<number, number>();
  let error = "";
  let winner: unknown = undefined;
  const runner = await createGameRunner(info, undefined, files, (u) => {
    if ("errMsg" in u) error = u.errMsg;
    else {
      for (const h of u.updates[GameUpdateType.Hash])
        hashes.set(h.tick, h.hash);
      winner ??= u.updates[GameUpdateType.Win][0]?.winner;
    }
  });
  const game = runner.game;
  const turns: {
    turnNumber: number;
    intents: unknown[];
    hash?: number;
  }[] = [];
  let spawned = false;
  let cities = 0;
  const orders = (n: number): object[] => {
    if (game.inSpawnPhase()) {
      if (spawned || n < 5) return [];
      spawned = true;
      let tile = game.ref(
        Math.floor(game.width() * 0.45),
        Math.floor(game.height() * 0.5),
      );
      while (!game.isLand(tile)) tile++;
      return [{ type: "spawn", tile }];
    }
    const me = game.players().find((p) => p.type() === PlayerType.Human);
    if (me === undefined || n % 10 !== 0) return [];
    if (n >= 500 && me.troops() < game.config().maxTroops(me) * 0.38) return [];
    if (n % 200 === 0 && cities < 3 && me.gold() > 1_000_000n) {
      cities++;
      const tile = [...me.tiles()][Math.floor(me.numTilesOwned() / 2)];
      return [{ type: "build_unit", unit: UnitType.City, tile }];
    }
    if (n < 500)
      return [{ type: "attack", targetID: null, troops: me.troops() / 5 }];
    const near = me
      .nearby()
      .filter((p) => p.isPlayer())
      .sort((a, b) => a.troops() - b.troops());
    const tribe = near.find((p) => p.type() === PlayerType.Bot);
    const target = tribe ?? near[0];
    if (target === undefined)
      return [{ type: "attack", targetID: null, troops: me.troops() / 5 }];
    return [
      {
        type: "attack",
        targetID: target.id(),
        troops: Math.min(target.troops() * 2, me.troops() * 0.2),
      },
    ];
  };
  for (let n = 0; n < o.ticks && winner === undefined; n++) {
    const intents = orders(n).map((i) => ({ ...i, clientID: CLIENT }));
    turns.push({ turnNumber: n, intents });
    runner.addTurn({ turnNumber: n, intents } as never);
    runner.executeNextTick();
    if (error) throw new Error(error);
  }
  for (const t of turns) t.hash = hashes.get(t.turnNumber);
  return {
    version: "v0.0.2",
    gitCommit: "DEV",
    info: {
      ...info,
      start: Date.now(),
      end: Date.now(),
      duration: Math.round(turns.length / 10),
      num_turns: turns.length,
      winner,
    },
    // as the server keeps them: only the turns that say something
    turns: turns.filter((t) => t.intents.length > 0 || t.hash !== undefined),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.debug = () => {};
  const [out, map = "Australia", compact = "0", ticks = "9000"] =
    process.argv.slice(2);
  const gameID = path.basename(out).split(".")[0];
  const rec = await playTrainerMatch({
    gameID,
    map,
    compact: compact === "1",
    ticks: Number(ticks),
  });
  fs.writeFileSync(out, gzipSync(JSON.stringify(rec)));
  console.log(gameID, rec.info.num_turns, "turns, winner", rec.info.winner);
}
