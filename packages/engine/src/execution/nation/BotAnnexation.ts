import { TileRef } from "@openfront/engine-api/game/GameMap";
import { PlayerType, Structures } from "@openfront/engine-api/game/GameTypes";
import { pow } from "@openfront/engine-lib/DetMath";
import { Game, Player } from "../../game/Game";

// What a bot's territory touches, seen from the player planning to take it
interface BotSurroundings {
  bot: Player;
  bordersUs: boolean;
  // Touches water, the map edge, free land or anyone but us and bots we may attack
  open: boolean;
  // The other bots it borders
  bots: Set<Player>;
}

// Bots that border only us and aren't under our attack yet: any attack makes the engine annex them
export function walledInBots(
  game: Game,
  player: Player,
  bots: Player[],
): Player[] {
  const scanner = new BotScanner(game, player);
  const attacking = attackedBy(player);
  return bots.filter(
    (bot) =>
      !attacking.has(bot) &&
      scanner.scan(bot, true, NO_BOTS)?.bordersUs === true,
  );
}

const NO_KEEP = { keepPower: 0, keepCost: 0, keepSwap: false };

// Bots to leave standing, no two next to each other; `candidates` come best first. With `swap`
// one of them makes room for its neighbors where those are worth more together.
function chooseKept(
  candidates: BotSurroundings[],
  swap: boolean,
  worth: (s: BotSurroundings) => number,
): Set<Player> {
  const kept = new Set<Player>();
  const nextTo = new Set<Player>();
  for (const s of candidates) {
    if (nextTo.has(s.bot)) continue;
    kept.add(s.bot);
    for (const other of s.bots) nextTo.add(other);
  }
  if (!swap) return kept;
  const value = new Map(candidates.map((s) => [s.bot, worth(s)]));
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (const s of candidates) {
      if (!kept.has(s.bot)) continue;
      const others: Player[] = [];
      let gain = 0;
      for (const o of candidates) {
        if (!s.bots.has(o.bot)) continue;
        if ([...o.bots].some((b) => b !== s.bot && kept.has(b))) continue;
        if (others.some((b) => o.bots.has(b))) continue;
        others.push(o.bot);
        gain += value.get(o.bot)!;
      }
      if (gain <= value.get(s.bot)!) continue;
      kept.delete(s.bot);
      for (const other of others) kept.add(other);
      changed = true;
    }
    if (!changed) break;
  }
  return kept;
}

// Bots to attack, best first: a checkerboard of bots across our front and the row behind it is
// left to be annexed for free, and the bots walling them in go first. `lookahead` (TRAINER.PRO,
// Kris/Bembe 2026-10-13: bot choice decides how fast you grow) also counts the land of the bots
// behind a front bot that only taking it opens up, shared between the front bots touching them.
// `landCost` is what a bot's land costs us besides its army, `wallWeight` how much the land it
// helps to wall in counts. `bonusLand` is land it is worth on top of its own.
export function planBotAttacks(
  game: Game,
  player: Player,
  bots: Player[],
  lookahead = 0,
  landCost: (bot: Player) => number = () => 0,
  wallWeight = 1,
  keep: { keepPower: number; keepCost: number; keepSwap: boolean } = NO_KEEP,
  bonusLand: (bot: Player) => number = () => 0,
): Player[] {
  const scanner = new BotScanner(game, player);
  const region = new Map<Player, BotSurroundings>();
  for (const bot of bots) region.set(bot, scanner.scan(bot, false)!);
  const front = bots.filter((bot) => region.get(bot)!.bordersUs);
  // Open bots behind the front are never kept, so only the closed ones are needed
  const behind = new Set<Player>();
  for (const bot of front) {
    for (const other of region.get(bot)!.bots) {
      if (region.has(other) || behind.has(other)) continue;
      behind.add(other);
      const s = scanner.scan(other, true);
      if (s !== null) region.set(other, s);
    }
  }
  const attacking = attackedBy(player);

  // Most land first, divided by the number of bots around to the power keepPower: many of them
  // take long to clear away. Bots that don't border each other; each neighbor earns a share of the land it walls in
  const worth = (s: BotSurroundings) => {
    const land = s.bot.numTilesOwned();
    const cost = keep.keepCost;
    const value =
      cost > 0
        ? pow(land, 1 - cost) *
          pow(Math.max(1, s.bot.troops()) + landCost(s.bot), cost)
        : land;
    return value / pow(s.bots.size, keep.keepPower);
  };
  const candidates = [...region.values()]
    .filter(
      (s) =>
        !s.open &&
        s.bots.size > 0 &&
        !attacking.has(s.bot) &&
        !ownsStructures(s.bot),
    )
    .sort((a, b) => worth(b) - worth(a));
  const kept = new Set<Player>();
  const chosen = chooseKept(candidates, keep.keepSwap, worth);
  const walledIn = new Map<Player, number>();
  for (const s of candidates) {
    if (!chosen.has(s.bot)) continue;
    kept.add(s.bot);
    const share = s.bot.numTilesOwned() / s.bots.size;
    for (const other of s.bots) {
      walledIn.set(other, (walledIn.get(other) ?? 0) + share);
    }
  }

  // The land behind each front bot that taking it opens up
  const opensUp = new Map<Player, number>();
  if (lookahead > 0) {
    const frontSet = new Set(front);
    const touchedBy = new Map<Player, number>();
    for (const bot of front) {
      for (const other of region.get(bot)!.bots) {
        if (!frontSet.has(other))
          touchedBy.set(other, (touchedBy.get(other) ?? 0) + 1);
      }
    }
    for (const bot of front) {
      let land = 0;
      for (const other of region.get(bot)!.bots) {
        const n = touchedBy.get(other);
        if (n !== undefined) land += other.numTilesOwned() / n;
      }
      opensUp.set(bot, land * lookahead);
    }
  }

  const bonus = new Map(bots.map((bot) => [bot, bonusLand(bot)]));
  // Most land per bot troop, counting the land it walls in (and opens up)
  const value = (bot: Player) =>
    (bot.numTilesOwned() +
      bonus.get(bot)! +
      (walledIn.get(bot) ?? 0) * wallWeight +
      (opensUp.get(bot) ?? 0)) /
    (Math.max(1, bot.troops()) + landCost(bot));
  const byValue = (a: Player, b: Player) => value(b) - value(a);
  const targets = bots
    .filter((bot) => {
      const s = region.get(bot)!;
      const walled = s.bordersUs && !s.open && s.bots.size === 0;
      return !kept.has(bot) && !walled;
    })
    .sort(byValue);
  // Behind water or the map edge, kept bots can be all we border: then they're the way on
  if (!targets.some((bot) => region.get(bot)!.bordersUs)) {
    targets.push(...front.filter((bot) => kept.has(bot)).sort(byValue));
  }
  return targets;
}

const NO_BOTS = new Set<Player>();

function attackedBy(player: Player): Set<Player> {
  const targets = new Set<Player>();
  for (const attack of player.outgoingAttacks()) {
    const target = attack.target();
    if (target.isPlayer()) targets.add(target);
  }
  return targets;
}

function ownsStructures(player: Player): boolean {
  return player.units().some((u) => Structures.has(u.type()));
}

// Mirrors PlayerExecution's surrounded check: every land tile next to the bot's border counts
class BotScanner {
  private readonly nbuf: TileRef[] = [0, 0, 0, 0];
  // smallID -> a bot we may attack, or null for anyone else
  private readonly attackableBots = new Map<number, Player | null>();

  constructor(
    private readonly game: Game,
    private readonly player: Player,
  ) {}

  // Gives up (null) once the bot turns out open if `closedOnly`, or borders a bot outside `within`
  scan(
    bot: Player,
    closedOnly: boolean,
    within: Set<Player> | null = null,
  ): BotSurroundings | null {
    const map = this.game.map();
    const us = this.player.smallID();
    const self = bot.smallID();
    const s: BotSurroundings = {
      bot,
      bordersUs: false,
      open: false,
      bots: new Set(),
    };
    let gaveUp = false;
    // forEach, not for..of: TileSet.values() is a generator.
    bot.borderTiles().forEach((tile) => {
      if (gaveUp) return;
      if (map.isOceanShore(tile) || map.isOnEdgeOfMap(tile)) {
        s.open = true;
        gaveUp = closedOnly;
        return;
      }
      const n = map.neighbors4(tile, this.nbuf);
      for (let i = 0; i < n; i++) {
        const id = map.ownerID(this.nbuf[i]);
        if (id === self) continue;
        if (id === us) {
          s.bordersUs = true;
          continue;
        }
        const other = id === 0 ? null : this.attackableBot(id);
        if (other === null) {
          s.open = true;
          gaveUp = closedOnly;
        } else if (within !== null && !within.has(other)) {
          gaveUp = true;
        } else {
          s.bots.add(other);
        }
        if (gaveUp) return;
      }
    });
    return gaveUp ? null : s;
  }

  private attackableBot(smallID: number): Player | null {
    let bot = this.attackableBots.get(smallID);
    if (bot === undefined) {
      const owner = this.game.playerBySmallID(smallID);
      bot =
        owner.isPlayer() &&
        owner.type() === PlayerType.Bot &&
        !this.player.isFriendly(owner)
          ? owner
          : null;
      this.attackableBots.set(smallID, bot);
    }
    return bot;
  }
}
