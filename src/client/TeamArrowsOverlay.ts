// TeamStats.Pro "Improved Teams" (lobby option `improvedTeams`), the arrows.
//
// Curved arrows on the map show who is doing what to whom, in the style of
// the teamstats.pro Replay Player:
// - attacks: from the attacker to the defender, in the attacker's colour,
//   thicker for more troops, with the troops sent as a label,
// - donations of the last minute: green = troops, gold = gold, several gifts
//   between the same pair add up, fading out as they get older, with little
//   dots flowing from the giver to the receiver,
// - troop boats of your team: a dashed line from the boat to where it lands.
// Your team's (and allies') arrows are bright, the others are dimmer; attacks
// on your team get a red glow. Donations and boats are only shown for your own
// team and allies (spectators see everything). With Fog of War, arrows between
// two enemies are hidden. Purely visual: nothing here feeds the simulation.
import { PlayerType, UnitType } from "../core/game/Game";
import { DonateEventUpdate, GameUpdateType } from "../core/game/GameUpdates";
import { FogOfWar } from "./FogOfWar";
import { renderNumber, renderTroops } from "./Utils";
import type { GameView, PlayerView } from "./view";

/** How long a donation stays on the map, in game seconds. */
const DONATION_SECONDS = 60;
const TROOPS_COLOR = "#51cf66";
const GOLD_COLOR = "#ffd23f";
const INCOMING_GLOW = "rgba(255,70,70,0.55)";

interface Donation {
  from: string;
  to: string;
  gold: boolean;
  amount: number;
  tick: number;
}

interface Point {
  x: number;
  y: number;
}

export class TeamArrowsOverlay {
  static current: TeamArrowsOverlay | null = null;

  private overlay: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private donations: Donation[] = [];
  private lastTick = -1;
  /** Set to false to hide the arrows. */
  enabled = true;

  constructor(private readonly game: GameView) {}

  /** Reads this tick's donation events (once per tick). */
  private collect(): void {
    const tick = this.game.ticks();
    if (tick === this.lastTick) return;
    this.lastTick = tick;
    const updates = this.game.updatesSinceLastTick();
    const events = updates?.[GameUpdateType.DonateEvent] as
      | DonateEventUpdate[]
      | undefined;
    if (events) {
      for (const ev of events) {
        if (ev.amount <= 0n) continue;
        this.donations.push({
          from: ev.senderId,
          to: ev.recipientId,
          gold: ev.donationType === "gold",
          amount: Number(ev.amount),
          tick,
        });
      }
    }
    const keep = tick - this.windowTicks();
    if (this.donations.length > 0 && this.donations[0].tick < keep) {
      this.donations = this.donations.filter((d) => d.tick >= keep);
    }
  }

  private windowTicks(): number {
    const ms = this.game.config().msPerTick?.() ?? 100;
    return Math.round((DONATION_SECONDS * 1000) / Math.max(1, ms));
  }

  drawOverlay(
    glCanvas: HTMLCanvasElement,
    centerX: number,
    centerY: number,
    scale: number,
  ): void {
    if (this.overlay === null) {
      const c = document.createElement("canvas");
      c.style.cssText =
        "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none";
      glCanvas.insertAdjacentElement("afterend", c);
      this.overlay = c;
      this.ctx = c.getContext("2d");
    }
    const c = this.overlay;
    const ctx = this.ctx;
    if (ctx === null) return;
    const cssW = glCanvas.clientWidth;
    const cssH = glCanvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (
      c.width !== Math.round(cssW * dpr) ||
      c.height !== Math.round(cssH * dpr)
    ) {
      c.width = Math.round(cssW * dpr);
      c.height = Math.round(cssH * dpr);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    this.collect();
    if (!this.enabled || this.game.inSpawnPhase()) return;

    const s = scale * dpr;
    const toScreen = (x: number, y: number): Point => ({
      x: (x + 0.5 - centerX) * s + (cssW / 2) * dpr,
      y: (y + 0.5 - centerY) * s + (cssH / 2) * dpr,
    });
    const me = this.game.myPlayer();
    const fog = FogOfWar.current?.active() ? FogOfWar.current : null;
    const friendly = (p: PlayerView): boolean =>
      me === null || p === me || me.isFriendly(p);
    const visible = (a: PlayerView, b: PlayerView): boolean =>
      fog === null || friendly(a) || friendly(b);
    const center = (p: PlayerView): Point | null => {
      const n = p.nameLocation();
      if (!n || !p.isAlive()) return null;
      return toScreen(n.x, n.y);
    };

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    this.drawBoats(ctx, toScreen, friendly, dpr);
    this.drawAttacks(ctx, center, friendly, visible, me, dpr);
    this.drawDonations(ctx, center, friendly, dpr);
    ctx.restore();
  }

  private drawAttacks(
    ctx: CanvasRenderingContext2D,
    center: (p: PlayerView) => Point | null,
    friendly: (p: PlayerView) => boolean,
    visible: (a: PlayerView, b: PlayerView) => boolean,
    me: PlayerView | null,
    dpr: number,
  ): void {
    // Several attacks of one player on the same target add up to one arrow.
    const pairs = new Map<
      string,
      { a: PlayerView; b: PlayerView; troops: number }
    >();
    for (const a of this.game.playerViews()) {
      if (!a.isAlive() || a.type() === PlayerType.Bot) continue;
      for (const at of a.outgoingAttacks()) {
        if (!at.targetID || at.retreating) continue;
        const b = this.game.playerBySmallID(at.targetID);
        if (!b.isPlayer() || b.type() === PlayerType.Bot) continue;
        if (!visible(a, b)) continue;
        const key = a.id() + ">" + b.id();
        const q = pairs.get(key);
        if (q) q.troops += at.troops;
        else pairs.set(key, { a, b, troops: at.troops });
      }
    }
    for (const { a, b, troops } of pairs.values()) {
      const A = center(a);
      const B = center(b);
      if (A === null || B === null) continue;
      const ours = friendly(a);
      const incoming = me !== null && !ours && friendly(b);
      const color = a.territoryColor().toHex();
      // 1-4 px wide (CSS) depending on troops sent
      const width =
        (1.6 + Math.min(2.6, Math.log10(1 + troops / 10) * 0.6)) * dpr;
      this.arrow(ctx, A, B, {
        bend: 0.12,
        color,
        width,
        alpha: ours || me === null ? 0.95 : incoming ? 0.9 : 0.55,
        glow: incoming ? INCOMING_GLOW : null,
        dash: null,
        flow: false,
        label: "⚔ " + renderTroops(troops),
        dpr,
      });
    }
  }

  private drawDonations(
    ctx: CanvasRenderingContext2D,
    center: (p: PlayerView) => Point | null,
    friendly: (p: PlayerView) => boolean,
    dpr: number,
  ): void {
    if (this.donations.length === 0) return;
    const now = this.game.ticks();
    const win = this.windowTicks();
    const pairs = new Map<string, Donation>();
    for (const d of this.donations) {
      const key = d.from + ">" + d.to + (d.gold ? "g" : "t");
      const q = pairs.get(key);
      if (q) {
        q.amount += d.amount;
        q.tick = Math.max(q.tick, d.tick);
      } else pairs.set(key, { ...d });
    }
    for (const d of pairs.values()) {
      const a = this.player(d.from);
      const b = this.player(d.to);
      if (a === null || b === null) continue;
      if (!friendly(a) && !friendly(b)) continue;
      const A = center(a);
      const B = center(b);
      if (A === null || B === null) continue;
      const fade = Math.max(0.2, 1 - (now - d.tick) / win);
      this.arrow(ctx, A, B, {
        // troops and gold bend to opposite sides, attacks stay in between
        bend: d.gold ? -0.26 : 0.26,
        color: d.gold ? GOLD_COLOR : TROOPS_COLOR,
        width: 2.4 * dpr,
        alpha: fade,
        glow: null,
        dash: null,
        flow: true,
        label: d.gold
          ? "+" + renderNumber(d.amount) + " 💰"
          : "+" + renderTroops(d.amount) + " 🪖",
        dpr,
      });
    }
  }

  private drawBoats(
    ctx: CanvasRenderingContext2D,
    toScreen: (x: number, y: number) => Point,
    friendly: (p: PlayerView) => boolean,
    dpr: number,
  ): void {
    for (const u of this.game.units(UnitType.TransportShip)) {
      if (!u.isActive()) continue;
      const owner = u.owner();
      if (!friendly(owner)) continue;
      const target = u.targetTile();
      if (target === undefined) continue;
      const A = toScreen(this.game.x(u.tile()), this.game.y(u.tile()));
      const B = toScreen(this.game.x(target), this.game.y(target));
      const to = this.game.owner(target);
      this.arrow(ctx, A, B, {
        bend: 0,
        color: owner.territoryColor().toHex(),
        width: 1.6 * dpr,
        alpha: 0.85,
        glow: null,
        dash: [6 * dpr, 5 * dpr],
        flow: false,
        label:
          "⛵ " +
          renderTroops(u.troops()) +
          (to.isPlayer() && to.type() !== PlayerType.Bot
            ? " → " + to.displayName()
            : ""),
        dpr,
      });
    }
  }

  private player(id: string): PlayerView | null {
    try {
      return this.game.player(id);
    } catch {
      return null;
    }
  }

  /** A curved arrow from A to B with a dark outline, an arrow head at B and a label in the middle. */
  private arrow(
    ctx: CanvasRenderingContext2D,
    A: Point,
    B: Point,
    o: {
      bend: number;
      color: string;
      width: number;
      alpha: number;
      glow: string | null;
      dash: number[] | null;
      flow: boolean;
      label: string;
      dpr: number;
    },
  ): void {
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const L = Math.hypot(dx, dy);
    if (L < 14 * o.dpr) return;
    // leave the names readable: start and end a bit away from them
    const cut = Math.min(L * 0.12, 18 * o.dpr);
    const ax = A.x + (dx / L) * cut;
    const ay = A.y + (dy / L) * cut;
    const bx = B.x - (dx / L) * cut;
    const by = B.y - (dy / L) * cut;
    const cx = (ax + bx) / 2 - dy * o.bend;
    const cy = (ay + by) / 2 + dx * o.bend;
    const q = (u: number): Point => {
      const m = 1 - u;
      return {
        x: m * m * ax + 2 * m * u * cx + u * u * bx,
        y: m * m * ay + 2 * m * u * cy + u * u * by,
      };
    };
    const curve = (): void => {
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(cx, cy, bx, by);
    };

    ctx.globalAlpha = o.alpha;
    ctx.setLineDash(o.dash ?? []);
    if (o.glow !== null) {
      const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 220);
      curve();
      ctx.lineWidth = o.width + 8 * o.dpr * pulse;
      ctx.strokeStyle = o.glow;
      ctx.stroke();
    }
    curve();
    ctx.lineWidth = o.width + 2.6 * o.dpr;
    ctx.strokeStyle = "rgba(0,0,0,.55)";
    ctx.stroke();
    curve();
    ctx.lineWidth = o.width;
    ctx.strokeStyle = o.color;
    ctx.stroke();
    ctx.setLineDash([]);

    if (o.flow) {
      // dots flowing from the giver to the receiver
      const t = performance.now() / 1000;
      ctx.fillStyle = "#fff";
      for (let j = 0; j < 3; j++) {
        const p = q((t * 0.35 + j / 3) % 1);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2 * o.dpr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // arrow head at B
    const p1 = q(0.9);
    const ang = Math.atan2(by - p1.y, bx - p1.x);
    const H = (11 + 1.5 * (o.width / o.dpr)) * o.dpr;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx - H * Math.cos(ang - 0.45), by - H * Math.sin(ang - 0.45));
    ctx.lineTo(bx - H * Math.cos(ang + 0.45), by - H * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fillStyle = o.color;
    ctx.fill();
    ctx.lineWidth = 1.2 * o.dpr;
    ctx.strokeStyle = "rgba(0,0,0,.8)";
    ctx.stroke();

    // label in the middle
    const m = q(0.5);
    ctx.font = `800 ${Math.round(12 * o.dpr)}px Inter,system-ui,sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3 * o.dpr;
    ctx.strokeStyle = "rgba(0,0,0,.9)";
    ctx.strokeText(o.label, m.x, m.y - 9 * o.dpr);
    ctx.fillStyle = o.color;
    ctx.fillText(o.label, m.x, m.y - 9 * o.dpr);
    ctx.globalAlpha = 1;
  }

  dispose(): void {
    this.overlay?.remove();
    this.overlay = null;
    this.ctx = null;
  }
}
