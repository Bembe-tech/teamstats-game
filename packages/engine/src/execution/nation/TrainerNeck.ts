import { TileRef } from "@openfront/engine-api/game/GameMap";
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import { Game, Player } from "../../game/Game";

export interface Neck {
  /** Land of ours that hangs on it: cut there, the engine hands it to a neighbour. */
  tiles: number;
  /** Tribes that stand next to the thin part: taking one makes it wide. */
  tribes: Player[];
}

/** How far from the thin part a tribe's land still makes it wider. */
const TRIBE_REACH = 4;

// Per tile and call: > stamp = how the tile was marked in this call
let marks = new Int32Array(0);
let stamp = 0;

function startMarks(game: Game, needed: number): number {
  const size = game.width() * game.height();
  if (marks.length !== size || stamp > 2_000_000_000 - needed) {
    marks = new Int32Array(size);
    stamp = 0;
  }
  return stamp;
}

interface Piece {
  tiles: TileRef[];
  safe: boolean;
}

/** All of our unmarked land that hangs together with `start`, marked `to`. */
function flood(
  game: Game,
  player: Player,
  start: TileRef,
  to: number,
  blocked: (mark: number) => boolean,
): Piece {
  const me = player.smallID();
  const tiles = [start];
  marks[start] = to;
  // The engine leaves land with a shore, at the map's edge or next to free land alone
  let safe = false;
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (!safe && (game.isShore(t) || game.isOnEdgeOfMap(t))) safe = true;
    game.forEachNeighbor(t, (n) => {
      const owner = game.ownerID(n);
      if (owner === me) {
        if (!blocked(marks[n])) {
          marks[n] = to;
          tiles.push(n);
        }
      } else if (owner === 0 && !game.hasFallout(n)) safe = true;
    });
  }
  return { tiles, safe };
}

/** How far apart the farthest of these tiles are, along x or y. */
function span(game: Game, tiles: TileRef[]): number {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const t of tiles) {
    x0 = Math.min(x0, game.x(t));
    x1 = Math.max(x1, game.x(t));
    y0 = Math.min(y0, game.y(t));
    y1 = Math.max(y1, game.y(t));
  }
  return Math.max(x1 - x0, y1 - y0);
}

/**
 * The biggest part of our land that hangs on the rest by a strip under 2 * `depth` tiles wide.
 * On 2027-01-01 Bembe showed four games the 1v1 bot lost land that way: a tribe took 17% of it at
 * 1:34, and Franquito 54% at 1:30, each with the strip between a tribe and the border.
 */
export function trainerNeck(
  game: Game,
  player: Player,
  depth: number,
): Neck | null {
  const me = player.smallID();
  const before = startMarks(game, player.numTilesOwned() + 10);
  const thin = ++stamp;
  // The outermost `depth` tiles of our land go
  let ring: TileRef[] = [];
  const shell: TileRef[] = [];
  for (const t of player.borderTiles()) {
    marks[t] = thin;
    ring.push(t);
    shell.push(t);
  }
  for (let d = 1; d < depth; d++) {
    const next: TileRef[] = [];
    for (const t of ring) {
      game.forEachNeighbor(t, (n) => {
        if (marks[n] === thin || game.ownerID(n) !== me) return;
        marks[n] = thin;
        next.push(n);
        shell.push(n);
      });
    }
    ring = next;
  }
  const cores: Piece[] = [];
  const first = stamp + 1;
  for (const t of ring) {
    game.forEachNeighbor(t, (n) => {
      if (game.ownerID(n) !== me || marks[n] > before) return;
      cores.push(flood(game, player, n, ++stamp, (m) => m > before));
    });
  }
  if (cores.length < 2) return null;
  // What is left of the shell goes to the core it is closest to; where two meet is the thin part
  const grow: TileRef[] = [];
  for (const core of cores) for (const t of core.tiles) grow.push(t);
  const size = cores.map((c) => c.tiles.length);
  const safe = cores.map((c) => c.safe);
  const links = new Map<number, TileRef[]>();
  const count = cores.length;
  for (let i = 0; i < grow.length; i++) {
    const t = grow[i];
    const mine = marks[t] - first;
    if (game.isShore(t) || game.isOnEdgeOfMap(t)) safe[mine] = true;
    game.forEachNeighbor(t, (n) => {
      if (game.ownerID(n) !== me) {
        if (game.ownerID(n) === 0 && !game.hasFallout(n)) safe[mine] = true;
        return;
      }
      if (marks[n] === thin) {
        marks[n] = mine + first;
        size[mine]++;
        grow.push(n);
        return;
      }
      const other = marks[n] - first;
      if (other === mine || other < 0) return;
      const key = Math.min(mine, other) * count + Math.max(mine, other);
      const spots = links.get(key);
      if (spots === undefined) links.set(key, [t]);
      else spots.push(t);
    });
  }
  let main = 0;
  for (let i = 1; i < count; i++) if (size[i] > size[main]) main = i;

  // Cut one link: everything on the far side of it from the main part hangs on it
  let best: { tiles: number; spots: TileRef[] } | null = null;
  for (const [key, spots] of links) {
    // Joined in two places: one cut leaves the other
    if (span(game, spots) > depth * 3) continue;
    const reached = new Set([main]);
    const queue = [main];
    for (const at of queue) {
      for (const other of links.keys()) {
        if (other === key) continue;
        const a = Math.floor(other / count);
        const b = other % count;
        const to = a === at ? b : b === at ? a : -1;
        if (to < 0 || reached.has(to)) continue;
        reached.add(to);
        queue.push(to);
      }
    }
    const a = Math.floor(key / count);
    const b = key % count;
    if (reached.has(a) === reached.has(b)) continue;
    const far = [reached.has(a) ? b : a];
    const seen = new Set(far);
    let tiles = 0;
    let out = false;
    for (const at of far) {
      tiles += size[at];
      if (safe[at]) out = true;
      for (const other of links.keys()) {
        const c = Math.floor(other / count);
        const d = other % count;
        const to = c === at ? d : d === at ? c : -1;
        if (to < 0 || reached.has(to) || seen.has(to)) continue;
        seen.add(to);
        far.push(to);
      }
    }
    if (out) continue;
    if (best === null || tiles > best.tiles) best = { tiles, spots };
  }
  if (best === null) return null;
  const tribes = new Set<Player>();
  const reach = depth + TRIBE_REACH;
  for (const t of best.spots) {
    const x = game.x(t);
    const y = game.y(t);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        if (!game.isValidCoord(x + dx, y + dy)) continue;
        const owner = game.owner(game.ref(x + dx, y + dy));
        if (owner.isPlayer() && owner.type() === PlayerType.Bot) {
          tribes.add(owner);
        }
      }
    }
  }
  return { tiles: best.tiles, tribes: [...tribes] };
}

/**
 * Our land that a bomb on `tile` would cut off, less the crater: on 2027-01-01 (a67mxa4fXG) one
 * atom bomb at the bot's silo gave a tribe all the land around it.
 */
export function trainerBlastSplit(
  game: Game,
  player: Player,
  tile: TileRef,
  radius: number,
): number {
  const me = player.smallID();
  const before = startMarks(game, player.numTilesOwned() + 10);
  const gone = ++stamp;
  const cx = game.x(tile);
  const cy = game.y(tile);
  const edge: TileRef[] = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > radius * radius || !game.isValidCoord(cx + dx, cy + dy)) {
        continue;
      }
      const t = game.ref(cx + dx, cy + dy);
      if (game.ownerID(t) !== me) continue;
      marks[t] = gone;
      if (d2 > (radius - 2) * (radius - 2)) edge.push(t);
    }
  }
  const pieces: { size: number; safe: boolean }[] = [];
  for (const t of edge) {
    game.forEachNeighbor(t, (n) => {
      if (game.ownerID(n) !== me || marks[n] > before) return;
      const piece = flood(game, player, n, ++stamp, (m) => m > before);
      pieces.push({ size: piece.tiles.length, safe: piece.safe });
    });
  }
  let main = 0;
  for (let i = 1; i < pieces.length; i++) {
    if (pieces[i].size > pieces[main].size) main = i;
  }
  return pieces.reduce(
    (sum, p, i) => (i === main || p.safe ? sum : sum + p.size),
    0,
  );
}
