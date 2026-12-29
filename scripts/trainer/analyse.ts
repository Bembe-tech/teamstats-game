// Statistics of one finished match against our bot (Bembe 2026-12-29), run by teamstats/trainer-analysis.cjs in a
// child process right after the match, while the server still runs the build it was played on:
//   node --import tsx scripts/trainer/analyse.ts <record.json.gz> <full.json.gz> <short.json>
// full:  the file of soothxng tool on teamstats.pro (v 3 there: tools/replay-engine/sooth-template.ts of the site, which
//        this recorder follows; when that file changes its format, change this one too)
// short: what the window of the game shows, land and troops every 5 s, a few numbers and every attack on a tribe
// Exit codes: 3 = this build plays the match differently (the recorded hashes do not match), 4 = nothing was played.
// Troops are written as the game shows them (engine value / 10).
/* eslint-disable @typescript-eslint/no-explicit-any */
import { GameMapType, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { GameUpdateType } from "@openfront/engine-api/game/GameUpdates";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NukeExecution } from "@openfront/engine/execution/NukeExecution";
import { PlayerExecution } from "@openfront/engine/execution/PlayerExecution";
import { TransportShipExecution } from "@openfront/engine/execution/TransportShipExecution";
import { createGameRunner } from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import { decompressGameRecord } from "@openfront/shared/SharedUtil";
import * as fs from "fs";
import * as zlib from "zlib";
import { readMapFile } from "../../src/server/MapFiles";

const [recordFile, fullFile, shortFile] = process.argv.slice(2);
const STEP = 50,
  GRID = 100,
  GAP = 100; // ticks: samples, map pictures, pause that ends a push
const MIN_PLAYED = 100; // ticks after the spawn phase; less is not a match

// what the engine logs while it plays is not for the server's log
console.log = console.info = console.debug = () => {};
// first in line when memory runs out, before the running games (as src/server/WinnerReplayChild.ts)
try {
  fs.writeFileSync("/proc/self/oom_score_adj", "1000");
} catch {
  /* not Linux */
}

// the map files from where this server keeps them (hashed in static/ on Railway)
const loader = {
  getMapData(map: GameMapType) {
    const bin = (name: string) => async () =>
      new Uint8Array(await readMapFile(map, name));
    return {
      mapBin: bin("map.bin"),
      map4xBin: bin("map4x.bin"),
      map16xBin: bin("map16x.bin"),
      manifest: async () =>
        JSON.parse((await readMapFile(map, "manifest.json")).toString("utf8")),
      webpPath: "",
      layerImage: async () => {
        throw new Error("no layers here");
      },
    } as any;
  },
};
const T = (v: any) => Math.round(Number(v) / 10);
const isP = (x: any) =>
  !!x &&
  typeof x === "object" &&
  typeof x.smallID === "function" &&
  x.isPlayer?.() !== false;
// gold sources, in the order of the income rows
const SRC = [
  "work",
  "trade",
  "pirate",
  "train",
  "bots",
  "nations",
  "players",
  "gift",
  "other",
];
const BT: Record<string, number> = {
  City: 0,
  Port: 1,
  Factory: 2,
  "SAM Launcher": 3,
  "Missile Silo": 4,
  "Defense Post": 5,
  Warship: 6,
};

async function main() {
  const record = JSON.parse(
    zlib.gunzipSync(fs.readFileSync(recordFile)).toString(),
  );
  decompressGameRecord(record);
  const kills: any[] = [],
    gifts: any[] = [];
  let winner: any = null,
    error = "",
    game: any = null,
    spawnEnd = 0;
  const G: any = GameUpdateType;
  const sidOf = (pid: any) => {
    try {
      return game.player(pid)?.smallID() ?? 0;
    } catch {
      return 0;
    }
  };
  const files = await loadMapFiles(
    loader,
    record.info.config.gameMap,
    record.info.config.gameMapSize,
  );
  const runner = await createGameRunner(
    record.info,
    undefined,
    files,
    (gu: any) => {
      if (gu?.errMsg) error = gu.errMsg;
      if (!gu || gu.errMsg || !game) return;
      const u = gu.updates ?? {};
      // the player's own game told the server its hashes: another one here = the engine has changed since
      for (const h of u[G.Hash] ?? []) {
        const was = record.turns[h.tick]?.hash;
        if (typeof was === "number" && was !== h.hash) process.exit(3);
      }
      for (const e of u[G.ConquestEvent] ?? [])
        kills.push([gu.tick, sidOf(e.conquerorId), sidOf(e.conqueredId)]);
      for (const e of u[G.DonateEvent] ?? [])
        gifts.push([
          gu.tick,
          sidOf(e.senderId),
          sidOf(e.recipientId),
          e.donationType === "gold" ? 1 : 0,
          e.donationType === "gold" ? Number(e.amount) : T(e.amount),
        ]);
      for (const e of u[G.WinUpdate ?? G.Win] ?? []) winner ??= e.winner;
    },
  );
  game = runner.game;
  const isBot = (p: any) => p.type() === PlayerType.Bot; // a tribe
  // every attack on a tribe: [tick, attacker, troops sent, attacker's and tribe's troops the tick before]
  const tribes: number[][] = [],
    before = new Map<any, number>();

  // ---- gold: every source through the engine's own Stats calls; "other" = what addGold saw beyond them ----
  let inc = new Map<number, number[]>();
  const income: any[] = [];
  const gold = (p: any, src: number, v: any) => {
    if (!isP(p) || isBot(p)) return;
    const s = p.smallID();
    let r = inc.get(s);
    if (!r) inc.set(s, (r = new Array(SRC.length).fill(0)));
    r[src] += Number(v);
  };
  const st: any = game.stats(),
    sp = Object.getPrototypeOf(st);
  const on = (m: string, f: (...a: any[]) => void) => {
    const o = sp[m];
    if (typeof o !== "function") return;
    st[m] = function (...a: any[]) {
      try {
        f(...a);
      } catch {}
      return o.apply(this, a);
    };
  };
  on("goldWork", (p, g) => gold(p, 0, g));
  on("boatArriveTrade", (p, t, g) => {
    gold(p, 1, g);
    gold(t, 1, g);
  });
  on("boatCapturedTrade", (p, _t, g) => gold(p, 2, g));
  on("trainSelfTrade", (p, g) => gold(p, 3, g));
  on("trainExternalTrade", (p, g) => gold(p, 3, g));
  on("goldWar", (p, c, g) =>
    gold(p, isBot(c) ? 4 : c.type() === PlayerType.Nation ? 5 : 6, g),
  );
  on("goldDonationReceived", (p, g) => gold(p, 7, g));
  const builds: any[] = []; // [tick, sid, building, 1 = upgrade]
  on("unitBuild", (p, t) => {
    if (!isBot(p) && BT[name(t)] !== undefined)
      builds.push([game.ticks(), p.smallID(), BT[name(t)], 0]);
  });
  on("unitUpgrade", (p, t) => {
    if (!isBot(p) && BT[name(t)] !== undefined)
      builds.push([game.ticks(), p.smallID(), BT[name(t)], 1]);
  });
  const OT: Record<string, string> = {
    city: "City",
    port: "Port",
    fact: "Factory",
    saml: "SAM Launcher",
    silo: "Missile Silo",
    defp: "Defense Post",
    wshp: "Warship",
  };
  function name(t: any) {
    return OT[t] || String(t);
  }
  const shot: any[] = [];
  on("bombIntercept", (p, t) =>
    shot.push([game.ticks(), p.smallID(), String(t)]),
  );
  const launched: any[] = [];
  on("bombLaunch", (p, _t, type) =>
    launched.push([game.ticks(), p.smallID(), String(type)]),
  );

  // ---- tiles taken: by a push, by a landing, or by annexation (a surrounded part handed over whole) ----
  const W = game.width(),
    H = game.height();
  // the coarse map (also used for the heat of land lost in pushes): cells of cell x cell tiles
  const cols = Math.min(W, W >= H ? 260 : Math.round((260 * W) / H)),
    cell = W / cols,
    rows = Math.max(1, Math.round(H / cell));
  const cellOf = (t: number) =>
    Math.min(rows - 1, Math.floor(Math.floor(t / W) / cell)) * cols +
    Math.min(cols - 1, Math.floor((t % W) / cell));
  // where each player lost land to pushes of other players: sid -> cell -> tiles (for the defense post advice)
  const lost = new Map<number, Map<number, number>>();
  let curAtk: any = null,
    annex: any = null,
    seenGold = new Map<number, number>();
  const annexed: any[] = []; // [tick, victim, taker, tiles, 1 = the victim's last land, tile]
  const PP = { done: false };
  const hookPlayer = () => {
    const p = game.allPlayers()[0];
    if (PP.done || !p) return;
    PP.done = true;
    const proto = Object.getPrototypeOf(p),
      oc = proto.conquer,
      og = proto.addGold;
    proto.conquer = function (this: any, tile: number) {
      if (annex) {
        const k = this.smallID();
        const a = annex.by.get(k);
        if (a) a[0]++;
        else annex.by.set(k, [1, tile]);
      } else if (curAtk) {
        curAtk.tiles++;
        curAtk.x += tile % W;
        curAtk.y += Math.floor(tile / W);
        if (curAtk.d) {
          let m = lost.get(curAtk.d);
          if (!m) lost.set(curAtk.d, (m = new Map()));
          const c = cellOf(tile);
          m.set(c, (m.get(c) ?? 0) + 1);
        }
      }
      return oc.apply(this, arguments as any);
    };
    // gold paid for each building or upgrade goes on its builds row ([tick, sid, building, upgrade, paid])
    for (const m of ["buildUnit", "upgradeUnit"]) {
      const o = proto[m];
      if (typeof o !== "function") continue;
      proto[m] = function (this: any) {
        const g0 = Number(this.gold()),
          n = builds.length;
        const r = o.apply(this, arguments as any);
        try {
          const paid = g0 - Number(this.gold());
          if (builds.length > n && paid > 0)
            builds[builds.length - 1][4] = Math.round(paid);
        } catch {}
        return r;
      };
    }
    proto.addGold = function (this: any, v: any) {
      if (!isBot(this)) {
        const s = this.smallID();
        seenGold.set(s, (seenGold.get(s) ?? 0) + Number(v));
      }
      return og.apply(this, arguments as any);
    };
  };
  hookPlayer();
  const PE: any = (PlayerExecution as any).prototype;
  if (typeof PE.removeClusters === "function") {
    const o = PE.removeClusters;
    PE.removeClusters = function (this: any) {
      const prev = annex,
        me = this.player;
      annex = { by: new Map() };
      try {
        return o.apply(this, arguments as any);
      } finally {
        const a = annex;
        annex = prev;
        if (a.by.size) {
          const dead = me.numTilesOwned() === 0 ? 1 : 0;
          for (const [s, [n, tile]] of a.by)
            annexed.push([game.ticks(), me.smallID(), s, n, dead, tile]);
        }
      }
    };
  }

  // ---- pushes: all attacks of one player on one target without a pause longer than GAP ticks are one push ----
  // Only humans and nations attack here; bots as targets are summed (grow), not listed.
  const open = new Map<string, any>(),
    pushes: any[] = [],
    grow = new Map<string, number[]>();
  const AP: any = (AttackExecution as any).prototype;
  const pushOf = (a: any, d: any) => {
    const k = a.smallID() + ">" + d.smallID();
    let p = open.get(k);
    const t = game.ticks();
    if (p && t - p.last > GAP) {
      close(k, p);
      p = null;
    }
    if (!p)
      open.set(
        k,
        (p = {
          t0: t,
          last: t,
          a: a.smallID(),
          d: d.smallID(),
          P: [a, d],
          sent: 0,
          n: 0,
          boats: 0,
          tiles: 0,
          x: 0,
          y: 0,
          la: 0,
          ld: 0,
          ta: T(a.troops()),
          td: T(d.troops()),
          la0: a.numTilesOwned(),
          ld0: d.numTilesOwned(),
          hit: 0,
        }),
      );
    return p;
  };
  const close = (k: string, p: any) => {
    open.delete(k);
    if (!p.n) return;
    pushes.push([
      p.t0,
      p.last,
      p.a,
      p.d,
      p.n,
      p.boats,
      T(p.sent),
      p.ta,
      p.td,
      p.tiles,
      Math.round(p.la / 10),
      Math.round(p.ld / 10),
      p.la0,
      p.ld0,
      p.tiles ? Math.round(p.x / p.tiles) : -1,
      p.tiles ? Math.round(p.y / p.tiles) : -1,
      p.P[1].numTilesOwned() ? 0 : 1,
    ]);
  };
  const oInit = AP.init,
    oTick = AP.tick;
  AP.init = function (this: any) {
    const me = this._owner,
      homeBefore = me ? Number(me.troops()) : 0;
    let foe: any = null,
      met = 0;
    const against = () => {
      let n = 0;
      for (const x of me.incomingAttacks())
        if (x.attacker() === foe) n += Number(x.troops());
      return n;
    };
    try {
      if (
        !isBot(me) &&
        this._targetID !== null &&
        game.hasPlayer(this._targetID)
      ) {
        foe = game.player(this._targetID);
        if (isBot(foe)) foe = null;
        else met = against();
      }
    } catch {
      foe = null;
    }
    const r = oInit.apply(this, arguments as any);
    // two attacks that meet wipe each other out one for one: both sides lost those troops
    let wiped = 0;
    try {
      if (foe && met && this.attack) wiped = Math.max(0, met - against());
    } catch {}
    try {
      if (
        this.attack &&
        this.target?.isPlayer?.() &&
        !isBot(me) &&
        !isBot(this.target)
      ) {
        const p = pushOf(me, this.target);
        if (!p.n) p.ta = T(homeBefore); // troops at home before this click
        p.n++;
        p.sent += Number(this.startTroops) || 0;
        p.last = game.ticks();
        if (this.sourceTile !== null) p.boats++;
        if (wiped) {
          p.la += wiped;
          p.ld += wiped;
          const q = open.get(this.target.smallID() + ">" + me.smallID());
          if (q) {
            q.la += wiped;
            q.ld += wiped;
          }
        }
      }
    } catch {}
    try {
      if (
        this.attack &&
        this.active &&
        this.target?.isPlayer?.() &&
        !isBot(me) &&
        isBot(this.target)
      )
        tribes.push([
          game.ticks(),
          me.smallID(),
          Number(this.startTroops),
          before.get(me) ?? 0,
          before.get(this.target) ?? 0,
        ]);
    } catch {}
    return r;
  };
  // a called-off attack on a player loses part of its troops on the way back
  const oRet = AP.retreat;
  if (typeof oRet === "function")
    AP.retreat = function (this: any, malus = 0) {
      try {
        const d = this.target;
        if (
          malus &&
          this.attack &&
          d?.isPlayer?.() &&
          !isBot(d) &&
          !isBot(this._owner)
        )
          pushOf(this._owner, d).la +=
            (Number(this.attack.troops()) * malus) / 100;
      } catch {}
      return oRet.apply(this, arguments as any);
    };
  AP.tick = function (this: any) {
    const prev = curAtk;
    let p: any = null;
    const me = this._owner,
      d = this.target;
    try {
      if (!isBot(me) && this.attack?.isActive?.()) {
        if (d?.isPlayer?.() && !isBot(d)) {
          p = pushOf(me, d);
          p.last = game.ticks();
        } else {
          const k = me.smallID() + "|" + (d?.isPlayer?.() ? 1 : 0);
          p = { tiles: 0, x: 0, y: 0, la: 0, ld: 0, k };
        }
      }
    } catch {}
    curAtk = p;
    try {
      return oTick.apply(this, arguments as any);
    } finally {
      curAtk = prev;
      if (p?.k) {
        let g = grow.get(p.k);
        if (!g) grow.set(p.k, (g = [0, 0]));
        g[0] += p.tiles;
        g[1] += p.la;
      }
    }
  };
  const cfg: any = game.config(),
    ol = cfg.attackLogic;
  if (typeof ol === "function")
    cfg.attackLogic = function () {
      const r = ol.apply(this, arguments as any);
      if (curAtk) {
        curAtk.la += Number(r.attackerTroopLoss) || 0;
        curAtk.ld += Number(r.defenderTroopLoss) || 0;
      }
      return r;
    };

  // ---- boats with troops: [start, end, owner, target (0 = empty land), troops, from, to, l landed | r turned back | s sunk | o open] ----
  const boats: any[] = [],
    TP: any = (TransportShipExecution as any).prototype,
    bi = TP.init,
    bt = TP.tick;
  TP.init = function (this: any) {
    const r = bi.apply(this, arguments as any);
    try {
      if (this.boat && !isBot(this.attacker)) {
        this._row = [
          game.ticks(),
          -1,
          this.attacker.smallID(),
          this.target?.isPlayer?.() ? this.target.smallID() : 0,
          T(this.boat.troops?.() ?? this.troops),
          this.boat.tile(),
          this.dst,
          "o",
        ];
        boats.push(this._row);
      }
    } catch {}
    return r;
  };
  TP.tick = function (this: any) {
    const row = this._row,
      was = !!this.boat?.isActive?.();
    let back = false;
    try {
      back = !!(
        this.boat?.transportShipState?.().isRetreating ??
        this.boat?.retreating?.()
      );
    } catch {}
    const r = bt.apply(this, arguments as any);
    try {
      if (row && row[1] < 0 && !this.boat.isActive()) {
        row[1] = game.ticks();
        row[7] = !was ? "s" : back ? "r" : "l";
      }
    } catch {}
    return r;
  };

  // ---- nukes that went off: [tick, owner, A | H | M | W, tile, [[victim, land lost, troops lost]], [[building, owner, levels]]] ----
  const nukes: any[] = [],
    NP: any = (NukeExecution as any).prototype,
    od = NP.detonate;
  const KIND: Record<string, string> = {
    "Atom Bomb": "A",
    "Hydrogen Bomb": "H",
    MIRV: "M",
    "MIRV Warhead": "W",
  };
  if (typeof od === "function")
    NP.detonate = function (this: any) {
      let pre: any = null;
      try {
        const type = this.nuke.type(),
          outer = game.config().nukeMagnitudes(type).outer;
        pre = {
          k: KIND[type] || "?",
          me: this.player.smallID(),
          dst: this.dst,
          ps: game.players().map((p: any) => [p, p.numTilesOwned(), army(p)]),
          us: game
            .units()
            .filter(
              (u: any) =>
                BT[u.type()] !== undefined &&
                game.euclideanDistSquared(this.dst, u.tile()) < outer * outer,
            )
            .map((u: any) => [
              u,
              BT[u.type()],
              u.owner().smallID(),
              u.level?.() ?? 1,
            ]),
        };
      } catch {}
      const r = od.apply(this, arguments as any);
      try {
        if (pre) {
          const vic = pre.ps
            .map(([p, n, a]: any) => [
              p.smallID(),
              n - p.numTilesOwned(),
              T(a - army(p)),
            ])
            .filter((v: any) => v[1] > 0 || v[2] > 0);
          const lost = pre.us
            .map(([u, b, o, l]: any) => [
              b,
              o,
              l - (u.isActive() ? (u.level?.() ?? 1) : 0),
            ])
            .filter((x: any) => x[2] > 0);
          nukes.push([game.ticks(), pre.me, pre.k, pre.dst, vic, lost]);
        }
      } catch {}
      return r;
    };
  function army(p: any) {
    let n = Number(p.troops());
    try {
      for (const a of p.outgoingAttacks()) n += Number(a.troops());
    } catch {}
    return n;
  }

  // ---- the coarse map: owner of the middle tile of each cell, only what changed since the last picture ----
  const at = new Int32Array(cols * rows);
  let land = "";
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const t =
        Math.min(H - 1, Math.floor((y + 0.5) * cell)) * W +
        Math.min(W - 1, Math.floor((x + 0.5) * cell));
      at[y * cols + x] = t;
      land += game.isLand(t) ? "1" : "0";
    }
  const shown = new Uint16Array(cols * rows),
    grid: any[] = [];
  const picture = () => {
    const runs: number[] = [];
    let pos = 0;
    for (let i = 0; i < at.length;) {
      const v = game.ownerID(at[i]);
      if (v === shown[i]) {
        i++;
        continue;
      }
      let n = 1;
      shown[i] = v;
      while (i + n < at.length) {
        const w = game.ownerID(at[i + n]);
        if (w !== v || shown[i + n] === v) break;
        shown[i + n] = v;
        n++;
      }
      runs.push(i - pos, n, v);
      pos = i + n;
      i += n;
    }
    grid.push([game.ticks(), runs]);
  };
  // buildings on the map: [building, tile, owner, level, from, to (-1 = still there)]
  const units: any[] = [],
    live = new Map<number, any>();
  const unitScan = () => {
    const seen = new Set<number>(),
      t = game.ticks();
    for (const u of game.units()) {
      const b = BT[u.type()];
      if (b === undefined || b === 6 || !u.isActive()) continue;
      const id = u.id(),
        o = u.owner().smallID(),
        l = u.level?.() ?? 1;
      seen.add(id);
      const r = live.get(id);
      if (r && r[2] === o && r[3] === l) continue;
      if (r) r[5] = t;
      const n = [b, u.tile(), o, l, t, -1];
      live.set(id, n);
      units.push(n);
    }
    for (const [id, r] of live)
      if (!seen.has(id)) {
        r[5] = t;
        live.delete(id);
      }
  };

  // ---- samples every STEP ticks: [tick, [sid, land, troops, max troops, gold, troops out, ...]] ----
  const stats: any[] = [],
    count: any[] = [];
  const sample = (t: number) => {
    const row: number[] = [],
      cr: any[] = [];
    for (const p of game.players()) {
      if (isBot(p) || !p.isAlive()) continue;
      let mx = 0,
        out = 0;
      try {
        mx = T(game.config().maxTroops(p));
      } catch {}
      try {
        for (const a of p.outgoingAttacks()) out += Number(a.troops());
      } catch {}
      row.push(
        p.smallID(),
        p.numTilesOwned(),
        T(p.troops()),
        mx,
        Math.round(Number(p.gold())),
        T(out),
      );
      if (t % (STEP * 2) === 0) {
        const b = [0, 0, 0, 0, 0, 0, 0];
        for (const u of p.units()) {
          const i = BT[u.type()];
          if (i !== undefined) b[i] += i === 6 ? 1 : (u.level?.() ?? 1);
        }
        cr.push(p.smallID(), b);
      }
    }
    stats.push([t, row]);
    if (t % (STEP * 2) === 0) count.push([t, cr]);
    const ir: any[] = [];
    for (const [s, g] of seenGold) {
      const r = inc.get(s) ?? new Array(SRC.length).fill(0);
      const known = r.reduce((a, b) => a + b, 0);
      r[8] = Math.max(0, g - known);
      ir.push(s, r.map(Math.round));
    }
    income.push([t, ir]);
    inc = new Map();
    seenGold = new Map();
  };

  for (const turn of record.turns) runner.addTurn(turn);
  let guard = 0;
  while (runner.executeNextTick() !== false && guard++ < 200000) {
    const t = game.ticks();
    hookPlayer();
    for (const p of game.players()) before.set(p, Number(p.troops()));
    if (!spawnEnd && !game.inSpawnPhase()) {
      spawnEnd = t;
      picture();
    }
    if (t % STEP === 0) {
      sample(t);
      unitScan();
      for (const [k, p] of open) if (t - p.last > GAP) close(k, p);
    }
    if (t % GRID === 0) picture();
  }
  if (error) throw new Error(error);
  if (!spawnEnd || game.ticks() - spawnEnd < MIN_PLAYED) process.exit(4);
  sample(game.ticks());
  unitScan();
  picture();
  for (const [k, p] of open) close(k, p);
  pushes.sort((a, b) => a[0] - b[0]);

  const rec = new Map<string, any>(
    (record.info.players ?? []).map((p: any) => [p.clientID, p]),
  );
  const teamMode = game
    .allPlayers()
    .some((p: any) => (p.team?.() ?? null) !== null && !isBot(p));
  const players = game.allPlayers().map((p: any) => {
    const team = p.team?.() ?? null,
      cid = p.clientID?.() ?? null;
    const fill = isBot(p)
      ? "#6d7889"
      : p.type() === PlayerType.Human
        ? "#3987e5"
        : "#d95926";
    return isBot(p)
      ? { s: p.smallID(), b: 1, n: p.name(), c: fill }
      : {
          s: p.smallID(),
          n: p.displayName?.() ?? p.name(),
          cid,
          clan: rec.get(cid)?.clanTag ?? null,
          h: 1,
          t: team,
          c: fill,
          sp: p.spawnTile?.() ?? null,
        };
  });
  const cfgOf = (f: () => any) => {
      try {
        return f();
      } catch {
        return null;
      }
    },
    C: any = game.config();
  const out = {
    v: 3,
    id: record.info.gameID,
    start: record.info.start ?? null,
    commit: record.gitCommit,
    map: record.info.config?.gameMap,
    mode: record.info.config?.gameMode,
    w: W,
    h: H,
    land: game.numLandTiles(),
    ticks: game.ticks(),
    spawnEnd,
    step: STEP,
    teamMode,
    teamColors: {},
    winner,
    src: SRC,
    players,
    stats,
    count,
    income,
    builds,
    pushes,
    boats,
    nukes,
    launched,
    shot,
    annexed,
    kills,
    gifts,
    cfg: {
      nuke: Object.fromEntries(
        [
          ["A", "Atom Bomb"],
          ["H", "Hydrogen Bomb"],
          ["W", "MIRV Warhead"],
        ].map(([k, u]) => [k, cfgOf(() => C.nukeMagnitudes(u))]),
      ),
      dp: cfgOf(() => C.defensePostRange()),
      sam: [1, 2, 3, 4, 5].map((l) => cfgOf(() => C.samRange(l))),
      cell,
    },
    // 2x2 cells per entry and only spots with a few tiles: the file stays small on big free-for-all maps
    lost: [...lost].map(([s, m]) => {
      const b = new Map<number, number>();
      for (const [c, n] of m) {
        const k =
          Math.floor(c / cols / 2) * 2 * cols + Math.floor((c % cols) / 2) * 2;
        b.set(k, (b.get(k) ?? 0) + n);
      }
      return [s, [...b].filter((x) => x[1] >= 4).flat()];
    }),
    grow: [...grow].map(([k, v]) => [
      ...k.split("|").map(Number),
      v[0],
      T(v[1]),
    ]),
    grid: {
      cols,
      rows,
      land: land.replace(
        /(.)\1*/g,
        (m) => m.length + (m[0] === "1" ? "L" : "w"),
      ),
      frames: grid,
    },
    units,
  };
  fs.writeFileSync(fullFile, zlib.gzipSync(JSON.stringify(out), { level: 9 }));

  // ---- what the window in the game shows ----
  const all: any[] = game.allPlayers(),
    human = all.find((p) => p.type() === PlayerType.Human),
    ours = all.find((p) => p.type() === PlayerType.Nation);
  const sec = (t: number) => Math.max(0, Math.round((t - spawnEnd) / 10));
  const side = (p: any) => {
    const s = p?.smallID();
    let peak = 0,
      curve = 0,
      n = 0,
      killed = 0,
      lost = 0,
      gold = 0;
    for (const [t, row] of stats)
      for (let i = 0; i < row.length; i += 6)
        if (row[i] === s) {
          peak = Math.max(peak, row[i + 1]);
          if (t > spawnEnd && row[i + 3]) {
            curve += row[i + 2] / row[i + 3];
            n++;
          }
        }
    for (const x of pushes) {
      if (x[2] === s) {
        lost += x[10];
        killed += x[11];
      }
      if (x[3] === s) {
        killed += x[10];
        lost += x[11];
      }
    }
    for (const x of nukes)
      for (const [v, , troops] of x[4])
        if (v === s) lost += troops;
        else if (
          x[1] === s &&
          (v === human?.smallID() || v === ours?.smallID())
        )
          killed += troops;
    for (const [, r] of income)
      for (let i = 0; i < r.length; i += 2)
        if (r[i] === s)
          gold += r[i + 1].reduce((a: number, b: number) => a + b, 0);
    const first = (b: number) => {
      const x = builds.find((x) => x[1] === s && x[2] === b);
      return x ? sec(x[0]) : null;
    };
    const attacks: number[] = []; // [needed for twice the tribe's troops in 0.1%, sent in 0.01%, second, ...]
    for (const [t, who, sent, mine, tribe] of tribes)
      if (who === s && mine > 0)
        attacks.push(
          Math.min(9999, Math.ceil((2000 * tribe) / mine)),
          Math.min(10000, Math.round((10000 * sent) / mine)),
          sec(t),
        );
    return {
      peak,
      curve: n ? Math.round((curve / n) * 1000) / 1000 : 0,
      killed,
      lost,
      gold: Math.round(gold),
      tribes: kills.filter(
        (k) => k[1] === s && isBot(all.find((p) => p.smallID() === k[2])),
      ).length,
      city: first(0),
      silo: first(4),
      atoms: launched.filter((x) => x[1] === s && x[2] === "Atom Bomb").length,
      hydros: launched.filter((x) => x[1] === s && x[2] === "Hydrogen Bomb")
        .length,
      attacks,
    };
  };
  const line: number[] = []; // [second, player's land, troops, the bot's land, troops, ...]
  for (const [t, row] of stats) {
    if (t < spawnEnd) continue;
    const v = [sec(t), 0, 0, 0, 0];
    for (let i = 0; i < row.length; i += 6) {
      const k =
        row[i] === human?.smallID() ? 1 : row[i] === ours?.smallID() ? 3 : 0;
      if (k) {
        v[k] = row[i + 1];
        v[k + 1] = row[i + 2];
      }
    }
    line.push(...v);
  }
  const bombs = nukes
    .filter((x) => x[2] === "A" || x[2] === "H")
    .map((x) => [sec(x[0]), x[1] === human?.smallID() ? 0 : 1, x[2]]);
  fs.writeFileSync(
    shortFile,
    JSON.stringify({
      v: 1,
      land: game.numLandTiles(),
      length: sec(game.ticks()),
      line,
      bombs,
      sides: [side(human), side(ours)],
    }),
  );
  process.exit(0);
}
main().catch((e) => {
  console.error(e?.stack ?? String(e));
  process.exit(1);
});
