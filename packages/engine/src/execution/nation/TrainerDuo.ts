// TeamStats.Pro 2v2 against the bot (Bembe, 2027-01-01): two players against two of our bots. Each bot plays its 1v1
// game; what is here makes a team of them: whom to fight, going in together, sending troops to the one under attack.
// Nothing of it runs in a 1v1, so those matches and their replays stay as they are.
import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  GameMode,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { Game, Player } from "../../game/Game";

/** Two of our bots on one team against two others. */
export function isTrainerDuo(game: Game): boolean {
  const config = game.config().gameConfig();
  return (
    config.trainerBotName !== undefined && config.gameMode === GameMode.Team
  );
}

/** The other side of a 2v2, those still alive; tribes are nobody's side. */
export function duoEnemies(game: Game, player: Player): Player[] {
  return game
    .players()
    .filter(
      (p) =>
        p.isAlive() &&
        p !== player &&
        p.type() !== PlayerType.Bot &&
        !player.isOnSameTeam(p),
    );
}

// Self-play (scripts/trainer/duo.ts): bots that play as if alone, to measure what playing together is worth
const alone = new Set<string>();
export function setDuoAlone(name: string, on: boolean) {
  if (on) alone.add(name);
  else alone.delete(name);
}

/** The other bot of our side while it lives; null in a 1v1. */
export function duoPartner(game: Game, player: Player): Player | null {
  if (!isTrainerDuo(game) || alone.has(player.name())) return null;
  return (
    game
      .players()
      .find(
        (p) =>
          p !== player &&
          p.isAlive() &&
          p.type() === PlayerType.Nation &&
          player.isOnSameTeam(p),
      ) ?? null
  );
}

const sentAt = (from: Player, target: Player): number =>
  from
    .outgoingAttacks()
    .filter((a) => a.target() === target && !a.retreating())
    .reduce((sum, a) => sum + a.troops(), 0);

const spawnDistance = (game: Game, a: Player, b: Player): number => {
  const from = a.spawnTile();
  const to = b.spawnTile();
  return from === undefined || to === undefined
    ? Infinity
    : game.euclideanDistSquared(from, to);
};

// Who each bot fights, looked at once a second. Kept per player, not snapshotted, like all of the trainer bot's state.
const targets = new WeakMap<Player, { tick: number; target: Player }>();
// An opponent the partner already attacks counts as this much weaker, the one we are at already as this much
const JOIN = 0.6;
const STAY = 0.75;

/**
 * The one of the two this bot plays against now: a neighbour before somebody far away, of two neighbours the one
 * with the smaller army, so that both bots end up at the same one.
 */
export function duoTarget(game: Game, player: Player): Player | null {
  const now = game.ticks();
  const last = targets.get(player);
  if (last !== undefined && now - last.tick < 10 && last.target.isAlive()) {
    return last.target;
  }
  const enemies = duoEnemies(game, player);
  if (enemies.length === 0) return null;
  let target = enemies[0];
  if (enemies.length > 1) {
    const near = enemies.filter((e) => player.sharesBorderWith(e));
    if (near.length > 0) {
      const partner = duoPartner(game, player);
      const weight = (e: Player) =>
        e.troops() *
        (partner !== null && sentAt(partner, e) > 0 ? JOIN : 1) *
        (e === last?.target ? STAY : 1);
      target = near.reduce((a, b) => (weight(b) < weight(a) ? b : a));
    } else {
      target = enemies.reduce((a, b) =>
        spawnDistance(game, player, b) < spawnDistance(game, player, a) ? b : a,
      );
    }
  }
  targets.set(player, { tick: now, target });
  return target;
}

/** Whom the bombs are for: whoever can bomb us first, else whoever has the most cities. */
export function duoBombTarget(game: Game, player: Player): Player | null {
  const worth = (p: Player) => {
    const silos = p.units(UnitType.MissileSilo);
    return (
      (silos.some((s) => !s.isUnderConstruction()) ? 1000 : 0) +
      (silos.length > 0 ? 500 : 0) +
      p.units(UnitType.City).reduce((sum, c) => sum + c.level(), 0)
    );
  };
  const enemies = duoEnemies(game, player);
  return enemies.length === 0
    ? null
    : enemies.reduce((a, b) => (worth(b) > worth(a) ? b : a));
}

// Troops the partner has in their land take about this share of themselves from the army there
const PARTNER_KILLS = 0.7;

/**
 * Their army as one of our attacks would find it: less what the partner's attack takes from it, and with the partner
 * next to them and free to go in too, only our part of it. Each bot decides alone, a few seconds apart; the first one
 * in makes the attack cheaper for the other, so they go in together.
 */
export function duoArmy(game: Game, player: Player, enemy: Player): number {
  const troops = enemy.troops();
  const partner = duoPartner(game, player);
  if (partner === null) return troops;
  const sent = sentAt(partner, enemy);
  if (sent > 0) return Math.max(troops * 0.3, troops - sent * PARTNER_KILLS);
  const busy = partner
    .incomingAttacks()
    .some((a) => a.attacker().type() !== PlayerType.Bot);
  if (busy || !partner.sharesBorderWith(enemy)) return troops;
  if (duoTarget(game, partner) !== enemy) return troops;
  const ours = player.troops();
  return (troops * ours) / Math.max(1, ours + partner.troops());
}

/** Troops that stay home in a big attack on one of them because of the other one next to us; 0 in a 1v1. */
export function duoKeep(game: Game, player: Player, enemy: Player): number {
  if (!isTrainerDuo(game)) return 0;
  return duoEnemies(game, player)
    .filter((e) => e !== enemy && player.sharesBorderWith(e))
    .reduce((sum, e) => sum + e.troops() * 0.5, 0);
}

/** The bigger army next to us: what stays home while taking tribes is measured by it. */
export function duoThreat(game: Game, player: Player): number {
  return duoEnemies(game, player)
    .filter((e) => player.sharesBorderWith(e))
    .reduce((most, e) => Math.max(most, e.troops()), 0);
}

// Under this share of the cap nothing is sent to the partner
const HELP_KEEP = 0.25;

/** Troops to send to the partner now: it is being overrun and nobody attacks us. 0 = none. */
export function duoHelp(game: Game, player: Player): number {
  const partner = duoPartner(game, player);
  if (partner === null || !player.canDonateTroops(partner)) return 0;
  const incoming = (p: Player) =>
    p
      .incomingAttacks()
      .filter((a) => a.attacker().type() !== PlayerType.Bot)
      .reduce((sum, a) => sum + a.troops(), 0);
  const home = player.troops();
  if (incoming(player) > home * 0.1) return 0;
  const need = incoming(partner) - partner.troops() * 0.6;
  if (need <= 0) return 0;
  // What one of them could do to us meanwhile stays here
  const keep = Math.max(
    game.config().maxTroops(player) * HELP_KEEP,
    duoThreat(game, player) * 0.5,
  );
  const spare = Math.floor(Math.min(home - keep, need * 1.2));
  return spare > game.config().maxTroops(player) * 0.02 ? spare : 0;
}

/** Which of our two bots this is, 0 or 1. */
export function duoSeat(game: Game, id: string): number {
  return Math.max(
    0,
    game.nations().findIndex((n) => n.playerInfo.id === id),
  );
}

/** Tiles a new spawn keeps away from: the other opponent's and, for the second bot, the partner's. */
export function duoSpawns(
  game: Game,
  id: string,
  rival: Player | undefined,
): { enemies: TileRef[]; partner: TileRef | undefined } {
  const all = game.allPlayers();
  const me = all.find((p) => p.id() === id);
  const spawned = (p: Player) =>
    p.type() !== PlayerType.Bot && p.spawnTile() !== undefined && p !== me;
  const same = (p: Player) => me !== undefined && me.isOnSameTeam(p);
  return {
    enemies: all
      .filter((p) => spawned(p) && !same(p) && p !== rival)
      .map((p) => p.spawnTile()!),
    partner: all.find((p) => spawned(p) && same(p))?.spawnTile(),
  };
}
