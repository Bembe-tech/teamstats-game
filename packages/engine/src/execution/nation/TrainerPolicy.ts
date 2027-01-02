// TeamStats.Pro 1v1 Trainer: the numbers the trainer bot plays with, found by bot against bot
// games on our own engine (scripts/trainer/train.ts -> teamstats/trainer-bot.json, passed in
// GameConfig.trainerPolicy as JSON). Nothing here comes from OpenFront's game data.
// The nation keeps its own AI machinery; these values replace its hand-picked numbers: how
// much army to keep when attacking, how often to act, and which structures to build per city.
import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  GameMapSize,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { Game, Player } from "../../game/Game";
import { duoBombTarget, duoTarget, isTrainerDuo } from "./TrainerDuo";

export interface TrainerPolicy {
  v: number;
  attack?: {
    triggerRatio?: number;
    reserveRatio?: number;
    expandRatio?: number;
    attackRate?: number; // ticks between decisions
    homeShare?: number; // most of its troop cap kept at home while tribes are left to take
    growthRatio?: number; // troops kept at home (share of max): fastest growth near 0.42
    punchRatio?: number; // share of troops per boat sent at the opponent
    crushRatio?: number; // our troops / theirs from which we attack with everything
    raidEvery?: number; // ticks between fast raids (90% in, then back); under 300 = off
    raidTicks?: number; // how long a raid runs before the retreat
    cutoffWeight?: number; // pull toward bots the opponent borders (-1..1); compact land wins at 0
    breakOut?: number; // share of our land border still open (bots / free land) below which we break out
    pressRatio?: number; // our troops / theirs needed for small attacks on the opponent
    stackEvery?: number; // ticks between boat stacks (boats park troops off our cap); under 300 = off
    stackRatio?: number; // share of troops per stacked boat
    snipeTiles?: number; // a bot the opponent attacks gets sniped below this many tiles; 0 = off
    botRamp?: number; // ticks of play per extra bot attacked at the same time (1 bot at first)
    lookahead?: number; // weight of the bots' land that taking a bot opens up (0..2)
    braceTicks?: number; // opponent idle this long = saving up for a strike: we keep troops home; 0 = off
    atomGold?: number; // with this much gold, an atom bomb on their cities (nuke style); 0 = off
    trickle?: number; // 1 = attacks on bots start at 95% and get topped up in small steps (troop saving, slower in tests); 0 = all at once
    tribeEvery?: number; // ticks between looks at the tribes, apart from the other decisions; under 5 = off
    contactShare?: number; // homeShare once we share a land border with the opponent; 0 = the same
    compactShare?: number; // contactShare on Compact maps, where the armies stand closer; 0 = the same
    contactRatio?: number; // next to the opponent, keep this many times their troops home, contactShare at most; 0 = off
    cutTiles?: number; // atom bomb on a narrow strip that cuts off at least this much land (TrainerCut.ts); 0 = off
    endgame?: number; // 1 = with the tribes gone, gold goes into bombs on their dear cities, else into our own (trainerTribesGone); 0 = off
    strike?: number; // 1 = with no tribes left, one big attack on a weaker opponent; 0 = small ones all the time
    holdForHydro?: number; // 1 = no new attacks on tribes while a hydrogen bomb is close (ours or theirs); 0 = off
    tribeRatio?: number; // an attack on a tribe carries this many times its troops; under 1 = worked out per tile
    landFirst?: number; // 1 = tribes only in the order of land per troop; 0 = coast, wrapped and contested ones first
    tribeTopUp?: number; // more troops into an attack on a tribe only once it is down to this many times the tribe's; 0 = always
    annexPart?: number; // one in this many of the troops at home goes at a walled-in tribe, which makes it hand itself over; 100 by default
    tribeNeed?: number; // an attack on a tribe carries at least this many times what its land costs; 0 = off
    tribeWall?: number; // weight of the land that taking a tribe helps to wall in; 1 by default
    pullOut?: number; // an attack on the opponent that loses more troops than this a tile (raw, 10 = 1 on screen) for 2 s goes home; 0 = off
    pullFast?: number; // with pullOut: a second at this many times its cost is enough, else two at pullOut's own; 0 = two bad seconds, looked at once a second
    spent?: number; // an all-in down to less than this share of the army they still have at home comes back, while ours is empty; 0 = off
    shave?: number; // 1 = small attacks along the border that cut land off, and against such ones of theirs (TrainerShave.ts); 0 = off
    failCare?: number; // every all-in called back in the last 90 s asks for this much more of an army for the next one; 0 = off
    noFallout?: number; // 1 = never into contaminated land, not even the free land next to it; 0 = off
    ownCare?: number; // 1 = no bomb on our own buildings or land, aimed where it destroys the most of theirs (TrainerAim.ts); 0 = always at one of their cities
    coast?: number; // without a coast, tribes on the shortest way to the sea count this many times their land more; 0 = off
    strikeKeep?: number; // a big attack leaves at least this many times their army at home, so their answer does not find it empty; 0 = a tenth of the cap
    fullEdge?: number; // with our army nearly at the cap the big attack goes from this many times theirs on; 1 by default
    boxed?: number; // the opponent walled us off from the tribes and still takes them: everything goes in from this many times its army on, posts or not; 0 = off
    postCare?: number; // an all-in needs this much more of an army where their whole front has defense posts or fallout; 0 = off
    bank?: number; // troops at home above this share of the cap go into a tribe attack (Bane's "bot bank"); 0 = off
    boatBank?: number; // cut off from the tribes, troops above this share of the cap go to sea against the opponent; 0 = off
    behindShare?: number; // share of the cap kept home next to an opponent with a quarter more land; 0 = off
    wide?: number; // tribes that make our narrow strips wider count this many times their land more; 0 = off
    mend?: number; // tribes next to a thin strip that at least this share of our land hangs on come first, which makes it wide (TrainerNeck.ts); 0 = off
    shaveRisk?: number; // with tribes left, shave only guards a strip of ours that at least this share of our land hangs on; 0 = every one
    oneBomb?: number; // 1 = no second bomb at a building that one in the air already hits; 0 = off
    leadCrush?: number; // crushRatio once we hold a quarter more land than the opponent; 0 = off
    siloRace?: number; // with our silo shot down, keep only this share of the cap home while taking tribes; 0 = off
    deny?: number; // weight of the land that taking a tribe wins from the opponent in the race for tribes (TrainerDeny.ts); 0 = off
    tribeLand?: number; // weight of the losses on a tribe's land when choosing one, next to its army; 0 = off
    opening?: number; // share of our troops sent into free land each second of the opening, so the army grows; 0 = off
    openingTicks?: number; // that long after the spawn phase, then openingLate
    openingTribes?: number; // tribes are attacked too from this many ticks after the spawn phase on; 600 = only once the free land is gone
    openingLate?: number; // the same share for the rest of the free land
    defend?: number; // 1 = answer attacks with the whole army, calling back attacks on bots (trainerDefend); 0 = off
    defendEdge?: number; // our answer to an attack goes on into their land only with this many times what they keep at home, else it just stops the attack; 1 by default
    defendPart?: number; // against an attack of half our army or more, only this part of our answer goes out: our troops cancel theirs one for one, at home they cost them more; 1 by default
    alarm?: number; // ticks between looks at attacks too big for our army at home (alarmAt), each answered once at that look; 0 = only with the other decisions, every attackRate
    alarmAt?: number; // with alarm: an attack this many times our army at home is too big; 1.05 by default. Smaller ones break on it by themselves
    alarmPart?: number; // with alarm: this part of our answer goes out (defendPart for the others); 0.6 by default
    hydroEdge?: number; // the same for the attack behind our own hydrogen bomb; 1 by default
  };
  boats?: {
    early?: number; // 1 = boats to the tribes behind the opponent from the first coast on, not only from the first contact
    every?: number; // ticks between boats to bots / free land
    safe?: number; // 1 = no boat past a warship or a spot where one was sunk in the last 90 s; 0 = off
    islands?: number; // seconds of play from which small boats take free islands, the nearest first (TrainerIslands.ts); 0 = never
    atOnce?: number; // 1 = the first boat the moment there is a coast, and a look that finds nothing is repeated after a second; 0 = one look per boat
    hop?: number; // 1 = the nearest tribe we can't walk to, a new coast each time; 0 = as far as possible
  };
  structures?: {
    ratioPerCity?: Partial<Record<"port" | "fac" | "sam" | "silo", number>>;
    first?: "city" | "port" | "fac";
    maxCities?: number; // cities we pay for on Normal maps before the hydrogen bomb's gold is in; 0 = no limit
    cityStack?: number; // with this many cities the next ones are levels of the first, which are there at once; 0 = always a new city where there is room
    spread?: number; // 1 = buildings out of reach of one hydrogen bomb from each other where there is room; 0 = of one atom bomb
    siloWar?: number; // 1 = the silo rules of trainerSiloAllowed: an atom bomb in reserve, no rebuilding under fire; 0 = off
    portGap?: number; // seconds before another port against a blockade; 0 = whenever there is none
    siloPair?: number; // 1 = while one silo of theirs can bomb ours, two at once, far apart, with an atom bomb paid: it reloads for 9 s, so it stops one of them only; 0 = off
    hydroGuard?: number; // once they have a silo and this much gold, we rebuild ours with only a silo and one atom bomb paid, to kill theirs before the hydrogen bomb; 0 = off
    navy?: number; // 1 = a port and more warships than theirs once they cut our boats off; 0 = off
    posts?: number; // defense posts along our border with the opponent (trainerPosts); 0 = none
    cityGap?: number; // cities at least this many tiles from the opponent's land where there is room; 0 = off
    postDepth?: number; // how far behind the border a post stands, as a share of its range: at 1 its circle just reaches the border; a third by default
    postCities?: number; // cities before the first of them; 2 by default
    postEarly?: number; // from a minute on, a post for its bare price once the opponent has this many times our army at home; 0 = off
    lateCities?: number; // 1 = with no tribe left to take, gold goes into cities whatever theirs is; 0 = only while they can't pay a bomb
    postGold?: number; // gold to have before one, times its price, so it never slows the cities down; 8 by default
    safeSilo?: number; // 1 = silos where an atom bomb on them cuts the least of our land off; 0 = off
    siloCities?: number; // our one missile silo goes up with this many cities (Normal maps)
  };
  // Solo speedruns only (SpeedrunFinish.ts): hydrogen bombs on far tribes at the end
  speedrun?: {
    stopShare?: number;
    finishShare?: number;
    finishHome?: number;
    freeShare?: number;
    silos?: number;
    bombs?: number;
    bombShare?: number;
    keepPower?: number;
    keepCost?: number; // tribes to surround by land (0) or by what taking them would cost (1)
    keepSwap?: number; // 1 = a tribe to surround makes room for others around it that are worth more together
    homeEarly?: number; // share kept at home up to 3% of the land, from 10% and from 25% on; homeShare by default
    homeMid?: number;
    homeLate?: number;
    finishFrom?: number; // the army at home shrinks evenly from this share of the land on until finishShare
  };
  spawn?: number; // 2 = most good land nearer to us than to them; 1 = the middle with plains around; 0 = the first choice
  spawnDense?: number; // around the spot to spawn at, look this many tiles for where tribes stand closest together; 0 = off
  spawnRoom?: number; // how close to the opponent spawn 2 may be: times the reach (a twelfth of the map); 2 by default
  // [their x, y, our x, y]: where to spawn when the opponent stands within a reach of their spot,
  // found by playing dozens of spots against it (scripts/trainer/spawns.ts); before spawn 2
  spawnReplies?: number[][];
  firstSpawn?: number[]; // [x, y] where to spawn when nobody has yet
  // Other numbers from some tick of play on, earliest first: only what differs from the numbers above
  // (attack without its ratios and rate, boats, structures, speedrun). Each entry replaces the one before
  later?: { at: number; policy: Partial<TrainerPolicy> }[];
  // Each map plays a bit differently (Bembe): what training found per map, over the rest
  maps?: Record<string, Pick<TrainerPolicy, "attack" | "boats" | "structures">>;
}

/** The policy with these numbers on top. */
function withNumbers(
  p: TrainerPolicy,
  m: Partial<TrainerPolicy>,
): TrainerPolicy {
  return {
    ...p,
    attack: { ...p.attack, ...m.attack },
    boats: { ...p.boats, ...m.boats },
    structures: {
      ...p.structures,
      ...m.structures,
      ratioPerCity: {
        ...p.structures?.ratioPerCity,
        ...m.structures?.ratioPerCity,
      },
    },
  };
}

// The policy with its own map's numbers on top (one copy per policy and map)
const perMap = new WeakMap<TrainerPolicy, Map<string, TrainerPolicy>>();
function forMap(p: TrainerPolicy, map: string): TrainerPolicy {
  const m = p.maps?.[map];
  if (m === undefined) return p;
  let byMap = perMap.get(p);
  if (byMap === undefined) perMap.set(p, (byMap = new Map()));
  let merged = byMap.get(map);
  if (merged === undefined) {
    merged = withNumbers(p, m);
    byMap.set(map, merged);
  }
  return merged;
}

let cachedSource: string | undefined;
let cached: TrainerPolicy | null = null;

// Self-play training (tools/trainer-selfplay): each bot of a game gets its own policy,
// by player name. Empty in the browser game.
const overrides = new Map<string, TrainerPolicy>();
export function setTrainerPolicyFor(
  name: string,
  policy: TrainerPolicy | null,
) {
  if (policy === null) overrides.delete(name);
  else overrides.set(name, policy);
}

export function trainerPolicy(
  game: Game,
  playerName?: string,
): TrainerPolicy | null {
  const map = game.config().gameConfig().gameMap;
  if (playerName !== undefined && overrides.has(playerName)) {
    return forMap(atThisTick(game, overrides.get(playerName)!), map);
  }
  const src = game.config().gameConfig().trainerPolicy;
  if (src === undefined || src === null || src === "") return null;
  if (src !== cachedSource) {
    cachedSource = src;
    try {
      cached = JSON.parse(src) as TrainerPolicy;
    } catch {
      cached = null;
    }
  }
  return cached === null ? null : forMap(atThisTick(game, cached), map);
}

// Each policy's numbers from `later`, merged once
const laterNumbers = new WeakMap<
  TrainerPolicy,
  { at: number; policy: TrainerPolicy }[]
>();

// The numbers in use at this tick: the last of `later` that has begun
function atThisTick(game: Game, first: TrainerPolicy): TrainerPolicy {
  if (!Array.isArray(first.later) || first.later.length === 0) return first;
  let later = laterNumbers.get(first);
  if (later === undefined) {
    later = first.later.map(({ at, policy }) => ({
      at,
      policy: {
        ...withNumbers(first, policy),
        speedrun: first.speedrun && { ...first.speedrun, ...policy.speedrun },
      },
    }));
    laterNumbers.set(first, later);
  }
  const played = game.ticks() - game.config().numSpawnPhaseTurns();
  let now = first;
  for (const { at, policy } of later) {
    if (played < at) break;
    now = policy;
  }
  return now;
}

const clamp = (x: number | undefined, lo: number, hi: number) =>
  typeof x === "number" && Number.isFinite(x)
    ? Math.min(hi, Math.max(lo, x))
    : undefined;

export function learnedRatio(value: number | undefined): number | undefined {
  return clamp(value, 0.02, 0.95);
}

export function learnedAttackRate(
  value: number | undefined,
): number | undefined {
  const v = clamp(value, 15, 150);
  return v === undefined ? undefined : Math.round(v);
}

export const POLICY_UNIT: Record<string, UnitType> = {
  port: UnitType.Port,
  fac: UnitType.Factory,
  sam: UnitType.SAMLauncher,
  silo: UnitType.MissileSilo,
  city: UnitType.City,
};

/** True in a TRAINER.PRO game (the opponent is our bot, not a plain nation). */
export function isTrainerGame(game: Game): boolean {
  return game.config().gameConfig().trainerBotName !== undefined;
}

// Without learned values: a far boat every 30 s. Far boats carry 1% of the troops
// (Bembe): they only open a beachhead, the land attack from it follows.
const DEFAULT_BOAT_EVERY = 300;
const FAR_BOAT_RATIO = 0.01;

/** How often and how big the trainer bot's far boats are, or null outside TRAINER.PRO. */
export function trainerBoatPlan(
  game: Game,
  playerName?: string,
): {
  every: number;
  ratio: number;
  early: boolean;
  hop: boolean;
  safe: boolean;
  atOnce: boolean;
  islands: number; // ticks of play; 0 = never
} | null {
  if (!isTrainerGame(game)) return null;
  const learned = trainerPolicy(game, playerName)?.boats;
  const every = clamp(learned?.every, 100, 1800);
  return {
    every: every === undefined ? DEFAULT_BOAT_EVERY : Math.round(every),
    ratio: FAR_BOAT_RATIO,
    early: (learned?.early ?? 0) >= 0.5,
    hop: (learned?.hop ?? 0) >= 0.5,
    safe: (learned?.safe ?? 0) >= 0.5,
    atOnce: (learned?.atOnce ?? 0) >= 0.5,
    islands: Math.round(clamp(learned?.islands, 0, 3600) ?? 0) * 10,
  };
}

/** Troops vs the opponent's from which the trainer bot, walled in with no coast, breaks through it. */
export const TRAINER_RING_BREAK = 1.1;

/** Troops vs the opponent's whole army from which the trainer bot raids; a raid also keeps half their army home. */
export const TRAINER_RAID_EDGE = 1.6;

/** Gold the trainer bot needs before it fires a hydrogen bomb at an opponent without a silo. */
export const TRAINER_HYDRO_GOLD = 5_000_000n;

/** Cities the trainer bot pays for before it saves for the hydrogen bomb, or null without a limit. */
export function trainerMaxCities(
  game: Game,
  playerName?: string,
): number | null {
  if (!isTrainerGame(game) || isCompactMap(game)) return null;
  const max = trainerPolicy(game, playerName)?.structures?.maxCities ?? 0;
  return max >= 1 ? Math.round(max) : null;
}

/** Cities the trainer bot builds before it only upgrades the first one, or null without a limit. */
export function trainerCityStack(
  game: Game,
  playerName?: string,
): number | null {
  if (!isTrainerGame(game)) return null;
  const stack = trainerPolicy(game, playerName)?.structures?.cityStack ?? 0;
  return stack >= 1 ? Math.round(stack) : null;
}

/** Defense posts the trainer bot keeps at its border with the opponent, and from how many cities on. */
export function trainerPostPlan(
  game: Game,
  playerName?: string,
): {
  posts: number;
  depth: number;
  cities: number;
  gold: number;
  early: number;
} | null {
  if (!isTrainerGame(game)) return null;
  const learned = trainerPolicy(game, playerName)?.structures;
  const posts = Math.round(clamp(learned?.posts, 0, 6) ?? 0);
  if (posts === 0) return null;
  return {
    posts,
    depth: clamp(learned?.postDepth, 0.2, 1) ?? 1 / 3,
    cities: Math.round(clamp(learned?.postCities, 0, 5) ?? 2),
    gold: Math.round(clamp(learned?.postGold, 1, 100) ?? 8),
    early: clamp(learned?.postEarly, 0, 5) ?? 0,
  };
}

/** The trainer bot sends warships at a blockade (structures.navy); never on compact maps. */
export function trainerNavy(game: Game, playerName?: string): boolean {
  return (
    isTrainerGame(game) &&
    !isCompactMap(game) &&
    (trainerPolicy(game, playerName)?.structures?.navy ?? 0) >= 0.5
  );
}

/** Tiles between the trainer bot's cities and the opponent's land, 0 = no rule. */
export function trainerCityGap(game: Game, playerName?: string): number {
  if (!isTrainerGame(game)) return 0;
  const gap = trainerPolicy(game, playerName)?.structures?.cityGap;
  return Math.round(clamp(gap, 0, 300) ?? 0);
}

/** The policy's spawnDense. */
export function trainerSpawnDense(game: Game, playerName?: string): number {
  return clamp(trainerPolicy(game, playerName)?.spawnDense, 0, 200) ?? 0;
}

/** The policy's spawnRoom. */
export function trainerSpawnRoom(game: Game, playerName?: string): number {
  return clamp(trainerPolicy(game, playerName)?.spawnRoom, 0.5, 4) ?? 2;
}

/** The policy's answer to where the opponent spawned (spawnReplies), null without one. */
export function trainerSpawnReply(
  game: Game,
  theirs: TileRef | undefined,
  playerName?: string,
): { x: number; y: number } | null {
  const policy = trainerPolicy(game, playerName);
  // The spots are of the normal size map; half of it on a compact one
  const size = isCompactMap(game) ? 2 : 1;
  if (theirs === undefined) {
    const [x, y] = Array.isArray(policy?.firstSpawn) ? policy.firstSpawn : [];
    return Number.isInteger(x) && Number.isInteger(y)
      ? { x: Math.floor(x / size), y: Math.floor(y / size) }
      : null;
  }
  const replies = policy?.spawnReplies;
  if (!Array.isArray(replies)) return null;
  const tx = game.x(theirs) * size;
  const ty = game.y(theirs) * size;
  const reach = (Math.min(game.width(), game.height()) * size) / 12;
  let best: { x: number; y: number } | null = null;
  let near = reach * reach;
  for (const reply of replies) {
    if (!Array.isArray(reply) || !reply.every(Number.isInteger)) continue;
    const [rx, ry, x, y] = reply;
    if (y === undefined) continue;
    const d = (rx - tx) * (rx - tx) + (ry - ty) * (ry - ty);
    if (d > near) continue;
    near = d;
    best = { x: Math.floor(x / size), y: Math.floor(y / size) };
  }
  return best;
}

/** The free land nearest to a spot, null without any within 40 tiles. */
export function nearestFreeLand(
  game: Game,
  { x, y }: { x: number; y: number },
): TileRef | null {
  let best: TileRef | null = null;
  let near = Infinity;
  for (let dy = -40; dy <= 40; dy++) {
    for (let dx = -40; dx <= 40; dx++) {
      const d = dx * dx + dy * dy;
      if (d >= near || !game.isValidCoord(x + dx, y + dy)) continue;
      const tile = game.ref(x + dx, y + dy);
      if (!game.isLand(tile) || game.isImpassable(tile) || game.hasOwner(tile))
        continue;
      near = d;
      best = tile;
    }
  }
  return best;
}

/** Cities a player keeps cheap: 125k, 250k and 500k; from the fourth on each costs 1M (Bembe). */
export const TRAINER_CHEAP_CITIES = 3;

/**
 * Hardly any tribe land left (under 5% of the map's land): the big gold income is over, saving
 * for a hydrogen bomb takes ten minutes. False unless the numbers' endgame is on.
 */
export function trainerTribesGone(game: Game, playerName?: string): boolean {
  if (trainerAttackPlan(game, playerName)?.endgame !== true) return false;
  let land = 0;
  for (const p of game.players()) {
    if (p.type() === PlayerType.Bot) land += p.numTilesOwned();
  }
  return land < game.map().numLandTiles() * 0.05;
}

/** The trainer bot plays by the silo rules (structures.siloWar). */
export function trainerSiloWar(game: Game, playerName?: string): boolean {
  return (
    isTrainerGame(game) &&
    (trainerPolicy(game, playerName)?.structures?.siloWar ?? 0) >= 0.5
  );
}

/** The trainer bot builds cities once it has no tribe left to take (structures.lateCities). */
export function trainerLateCities(game: Game, playerName?: string): boolean {
  return (
    isTrainerGame(game) &&
    (trainerPolicy(game, playerName)?.structures?.lateCities ?? 0) >= 0.5
  );
}

/** Tribes next to this player's land hold more than a scrap (2% of what the player has). */
export function trainerReachesTribes(game: Game, player: Player): boolean {
  const seen = new Set<Player>();
  player.borderTiles().forEach((t) => {
    for (const n of game.neighbors(t)) {
      const owner = game.owner(n);
      if (owner.isPlayer() && owner.type() === PlayerType.Bot) seen.add(owner);
    }
  });
  let land = 0;
  for (const tribe of seen) land += tribe.numTilesOwned();
  return land > player.numTilesOwned() * 0.02;
}

/** Ticks the trainer bot waits before another port against a blockade (structures.portGap). */
export function trainerPortGap(game: Game, playerName?: string): number {
  const gap = trainerPolicy(game, playerName)?.structures?.portGap;
  return isTrainerGame(game) ? Math.round((clamp(gap, 0, 600) ?? 0) * 10) : 0;
}

/** The trainer bot builds silos in pairs under fire (structures.siloPair). */
export function trainerSiloPair(game: Game, playerName?: string): boolean {
  return (
    isTrainerGame(game) &&
    (trainerPolicy(game, playerName)?.structures?.siloPair ?? 0) >= 0.5
  );
}

/** The trainer bot's silos stand where a bomb on them can't split its land (structures.safeSilo). */
export function trainerSafeSilo(game: Game, playerName?: string): boolean {
  return (
    isTrainerGame(game) &&
    (trainerPolicy(game, playerName)?.structures?.safeSilo ?? 0) >= 0.5
  );
}

/** Their gold from which the trainer bot stops waiting for a second silo's price (hydroGuard), null = never. */
export function trainerHydroGuard(
  game: Game,
  playerName?: string,
): bigint | null {
  if (!isTrainerGame(game)) return null;
  const gold = trainerPolicy(game, playerName)?.structures?.hydroGuard;
  const from = Math.round(clamp(gold, 0, 5_000_000) ?? 0);
  return from > 0 ? BigInt(from) : null;
}

/** True on a compact map: no missile silo and no warships there (Bembe), cities instead. */
export function isCompactMap(game: Game): boolean {
  return game.config().gameConfig().gameMapSize === GameMapSize.Compact;
}

/** The trainer bot's opponent: the human, else (self-play) the other nation. */
export function trainerOpponentOf(game: Game, player: Player): Player | null {
  if (!isTrainerGame(game)) return null;
  if (isTrainerDuo(game)) return duoTarget(game, player);
  const alive = game.players().filter((p) => p.isAlive() && p !== player);
  return (
    alive.find((p) => p.type() === PlayerType.Human) ??
    alive.find((p) => p.type() === PlayerType.Nation) ??
    null
  );
}

/** Whom the trainer bot bombs and guards its silos against: its opponent, in a 2v2 the more dangerous of the two. */
export function trainerBombTarget(game: Game, player: Player): Player | null {
  return isTrainerDuo(game)
    ? duoBombTarget(game, player)
    : trainerOpponentOf(game, player);
}

// Troops grow by (10 + troops^0.73 / 4) * (1 - troops / max), fastest at
// 0.73 / 1.73 = 42% of max: pros keep their army near there and attack with the rest,
// in boats of about 7% each instead of along the whole border (Bembe).
const GROWTH_RATIO = 0.42;
const PUNCH_RATIO = 0.07;
// Half-way of the plain nation's reserve (30-40%); training moves it
const HOME_SHARE = 0.35;
// With twice the opponent's troops, a big attack pays off (Bembe). Fast raids (90% in,
// back after a few seconds: big attacks move faster) start off; training tries them.
const CRUSH_RATIO = 2;
const RAID_TICKS = 30;
// Racing the opponent to the bots it borders stretched the bot thin along its border, open
// to attacks (Kris, 2026-10-13): bots that round off our land come first now, and the
// cut-off pull is a small learned weight.
const CUTOFF_WEIGHT = 0;
// Bembe walled the bot in (2026-10-13): with under 30% of its land border still on bots
// or free land, it breaks out to those bots at once.
const BREAK_OUT = 0.3;
// Small attacks into a player who defends at once just burn troops (Bembe): only with 20%
// more troops than them. Boat stacking (3 boats of 40%, then all in) starts off; training
// tries it.
const PRESS_RATIO = 1.2;
const STACK_RATIO = 0.4;
// Only the attack that takes a bot under 100 tiles gets its gold (Bembe, 2026-10-13): a
// bot the opponent is eating gets sniped by us once it is down to 400 tiles.
const SNIPE_TILES = 400;
// One bot at a time for 3 minutes was too slow (Kris): one more bot every 90 s of play
const BOT_RAMP = 900;
// Think a step ahead when picking bots (Kris/Bembe): half the land a bot opens up counts
const LOOKAHEAD = 0.5;
// A player who stops attacking for 15 s is saving up for a big strike (Bembe)
const BRACE_TICKS = 150;

export interface TrainerAttackPlan {
  growth: number;
  homeShare: number;
  punch: number;
  crush: number;
  raidEvery: number | null;
  raidTicks: number;
  cutoff: number;
  breakOut: number;
  press: number;
  stackEvery: number | null;
  stackRatio: number;
  snipeTiles: number;
  botRamp: number;
  lookahead: number;
  braceTicks: number;
  atomGold: number;
  defend: boolean;
  defendEdge: number;
  defendPart: number;
  alarm: number | null;
  alarmAt: number;
  alarmPart: number;
  hydroEdge: number;
  trickle: boolean;
  tribeEvery: number | null;
  tribeRatio: number | null;
  landFirst: boolean;
  tribeTopUp: number;
  annexPart: number;
  tribeNeed: number;
  tribeWall: number;
  tribeLand: number;
  pullOut: number;
  pullFast: number;
  spent: number;
  shave: boolean;
  failCare: number;
  noFallout: boolean;
  ownCare: boolean;
  coast: number;
  postCare: number;
  siloRace: number;
  leadCrush: number;
  boxed: number;
  strikeKeep: number;
  fullEdge: number;
  bank: number;
  boatBank: number;
  behindShare: number;
  wide: number;
  mend: number;
  shaveRisk: number;
  oneBomb: boolean;
  deny: number;
  opening: {
    share: number;
    ticks: number;
    late: number;
    tribes: number;
  } | null;
  contactShare: number | null;
  holdForHydro: boolean;
  contactRatio: number | null;
  strike: boolean;
  cutTiles: number;
  endgame: boolean;
}

/** How the trainer bot fights the opponent, or null outside TRAINER.PRO. */
export function trainerAttackPlan(
  game: Game,
  playerName?: string,
): TrainerAttackPlan | null {
  if (!isTrainerGame(game)) return null;
  const learned = trainerPolicy(game, playerName)?.attack;
  const raidEvery = clamp(learned?.raidEvery, 0, 3000) ?? 0;
  const stackEvery = clamp(learned?.stackEvery, 0, 3000) ?? 0;
  const alarm = Math.round(clamp(learned?.alarm, 0, 100) ?? 0);
  const tribeEvery = Math.round(clamp(learned?.tribeEvery, 0, 100) ?? 0);
  const compactShare = clamp(learned?.compactShare, 0, 0.7) ?? 0;
  const contactShare =
    compactShare >= 0.1 && isCompactMap(game)
      ? compactShare
      : (clamp(learned?.contactShare, 0, 0.7) ?? 0);
  const contactRatio = clamp(learned?.contactRatio, 0, 2) ?? 0;
  const opening = clamp(learned?.opening, 0, 0.5) ?? 0;
  const tribeRatio = clamp(learned?.tribeRatio, 0, 5) ?? 0;
  return {
    growth: clamp(learned?.growthRatio, 0.2, 0.7) ?? GROWTH_RATIO,
    homeShare: clamp(learned?.homeShare, 0.15, 0.6) ?? HOME_SHARE,
    punch: clamp(learned?.punchRatio, 0.02, 0.2) ?? PUNCH_RATIO,
    crush: clamp(learned?.crushRatio, 1.2, 5) ?? CRUSH_RATIO,
    raidEvery: raidEvery < 300 ? null : Math.round(raidEvery),
    raidTicks: Math.round(clamp(learned?.raidTicks, 10, 100) ?? RAID_TICKS),
    cutoff: clamp(learned?.cutoffWeight, -1, 1) ?? CUTOFF_WEIGHT,
    breakOut: clamp(learned?.breakOut, 0.05, 0.6) ?? BREAK_OUT,
    // never less than 20% more troops than them: training went to 0.5 against itself
    press: clamp(learned?.pressRatio, 1.2, 3) ?? PRESS_RATIO,
    stackEvery: stackEvery < 300 ? null : Math.round(stackEvery),
    stackRatio: clamp(learned?.stackRatio, 0.2, 0.6) ?? STACK_RATIO,
    snipeTiles: Math.round(clamp(learned?.snipeTiles, 0, 1000) ?? SNIPE_TILES),
    botRamp: Math.round(clamp(learned?.botRamp, 100, 3000) ?? BOT_RAMP),
    lookahead: clamp(learned?.lookahead, 0, 2) ?? LOOKAHEAD,
    braceTicks: Math.round(clamp(learned?.braceTicks, 0, 600) ?? BRACE_TICKS),
    atomGold: Math.round(clamp(learned?.atomGold, 0, 5_000_000) ?? 0),
    defend: (learned?.defend ?? 0) >= 0.5,
    defendEdge: clamp(learned?.defendEdge, 1, 5) ?? 1,
    defendPart: clamp(learned?.defendPart, 0, 1) ?? 1,
    alarm: alarm < 1 ? null : alarm,
    alarmAt: clamp(learned?.alarmAt, 0.1, 10) ?? 1.05,
    alarmPart: clamp(learned?.alarmPart, 0, 1) ?? 0.6,
    hydroEdge: clamp(learned?.hydroEdge, 1, 5) ?? 1,
    trickle: (learned?.trickle ?? 0) >= 0.5,
    tribeEvery: tribeEvery < 5 ? null : tribeEvery,
    tribeRatio: tribeRatio < 1 ? null : tribeRatio,
    opening:
      opening < 0.01
        ? null
        : {
            share: opening,
            ticks: Math.round(clamp(learned?.openingTicks, 0, 600) ?? 180),
            late: clamp(learned?.openingLate, 0.02, 0.8) ?? 0.25,
            tribes: clamp(learned?.openingTribes, 0, 600) ?? 600,
          },
    landFirst: (learned?.landFirst ?? 0) >= 0.5,
    tribeTopUp: clamp(learned?.tribeTopUp, 0, 5) ?? 0,
    annexPart: clamp(learned?.annexPart, 20, 10000) ?? 100,
    tribeNeed: clamp(learned?.tribeNeed, 0, 3) ?? 0,
    tribeWall: clamp(learned?.tribeWall, 0, 50) ?? 1,
    pullOut: clamp(learned?.pullOut, 0, 1000) ?? 0,
    pullFast: clamp(learned?.pullFast, 0, 20) ?? 0,
    spent: clamp(learned?.spent, 0, 1) ?? 0,
    shave: (learned?.shave ?? 0) >= 0.5,
    failCare: clamp(learned?.failCare, 0, 2) ?? 0,
    noFallout: (learned?.noFallout ?? 0) >= 0.5,
    ownCare: (learned?.ownCare ?? 0) >= 0.5,
    coast: clamp(learned?.coast, 0, 10) ?? 0,
    postCare: clamp(learned?.postCare, 0, 5) ?? 0,
    siloRace: clamp(learned?.siloRace, 0, 0.6) ?? 0,
    leadCrush: clamp(learned?.leadCrush, 0, 5) ?? 0,
    boxed: clamp(learned?.boxed, 0, 5) ?? 0,
    strikeKeep: clamp(learned?.strikeKeep, 0, 1) ?? 0,
    fullEdge: clamp(learned?.fullEdge, 1, 3) ?? 1,
    bank: clamp(learned?.bank, 0, 1) ?? 0,
    boatBank: clamp(learned?.boatBank, 0, 1) ?? 0,
    behindShare: clamp(learned?.behindShare, 0, 0.8) ?? 0,
    wide: clamp(learned?.wide, 0, 3) ?? 0,
    mend: clamp(learned?.mend, 0, 1) ?? 0,
    shaveRisk: clamp(learned?.shaveRisk, 0, 1) ?? 0,
    oneBomb: (learned?.oneBomb ?? 0) >= 0.5,
    deny: clamp(learned?.deny, 0, 10) ?? 0,
    tribeLand: clamp(learned?.tribeLand, 0, 100) ?? 0,
    contactShare: contactShare < 0.1 ? null : contactShare,
    holdForHydro: (learned?.holdForHydro ?? 0) >= 0.5,
    contactRatio: contactRatio < 0.1 ? null : contactRatio,
    strike: (learned?.strike ?? 0) >= 0.5,
    endgame: (learned?.endgame ?? 0) >= 0.5,
    cutTiles: Math.round(clamp(learned?.cutTiles, 0, 200_000) ?? 0),
  };
}
