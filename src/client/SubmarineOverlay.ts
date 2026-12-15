// TeamStats.Pro "Improved Teams": drawing the submarines (core/game/ImprovedTeams.ts
// SUBMARINE). The WebGL unit pass has no submarine sprite, so it never shows
// them; this canvas overlay draws them only for those who may see them:
// - your own team's and allies' submarines (dimmed, "under water"),
// - enemy submarines within sonar range of one of your team's submarines, or
//   for 10 s after they launched an atom bomb (red ping ring); everyone
//   else's stay invisible.
// Your own submarines show a faint sonar ring, selected ones a white ring.
// A small button (bottom left, only while you have a submarine) turns
// "sink trade" on and off for all your submarines. Purely visual apart from
// that button's intent.
import { EventBus } from "../core/EventBus";
import { UnitType } from "../core/game/Game";
import { SUBMARINE, submarineRevealed } from "../core/game/ImprovedTeams";
import { UnitSelectionEvent } from "./InputHandler";
import { SendSubmarineModeIntentEvent } from "./Transport";
import type { GameView, PlayerView, UnitView } from "./view";

interface Track {
  x: number;
  y: number;
  heading: number;
}

export class SubmarineOverlay {
  static current: SubmarineOverlay | null = null;

  private overlay: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private button: HTMLButtonElement | null = null;
  private sinkTrade = false;
  private tracks = new Map<number, Track>();
  private selected = new Set<number>();
  private readonly onSelect = (e: UnitSelectionEvent): void => {
    if (e.units.length > 0) {
      this.selected = new Set(e.units.map((u) => u.id()));
    } else if (e.unit !== null) {
      if (e.isSelected) this.selected = new Set([e.unit.id()]);
      else this.selected.delete(e.unit.id());
    } else {
      this.selected.clear();
    }
  };

  constructor(
    private readonly game: GameView,
    private readonly eventBus: EventBus,
  ) {
    eventBus.on(UnitSelectionEvent, this.onSelect);
  }

  /** Who may see this submarine: own team/allies, or detected by our sonar. */
  private visibleSubs(me: PlayerView | null): {
    unit: UnitView;
    friendly: boolean;
  }[] {
    const subs = this.game.units(UnitType.Submarine);
    if (me === null) return subs.map((unit) => ({ unit, friendly: true }));
    const friendly = (p: PlayerView): boolean => p === me || me.isFriendly(p);
    const ours = subs.filter((u) => friendly(u.owner()));
    const r2 = SUBMARINE.sonarRange * SUBMARINE.sonarRange;
    const out = ours.map((unit) => ({ unit, friendly: true }));
    const now = this.game.ticks();
    for (const u of subs) {
      if (friendly(u.owner())) continue;
      // seen by our sonar, or surfaced after launching an atom bomb
      const seen =
        submarineRevealed(u.missileTimerQueue(), now) ||
        ours.some(
          (o) => this.game.euclideanDistSquared(o.tile(), u.tile()) <= r2,
        );
      if (seen) out.push({ unit: u, friendly: false });
    }
    return out;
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

    const me = this.game.myPlayer();
    this.syncButton(me);
    const s = scale * dpr;
    const now = performance.now();
    const alive = new Set<number>();

    for (const { unit, friendly } of this.visibleSubs(me)) {
      const tx = this.game.x(unit.tile());
      const ty = this.game.y(unit.tile());
      alive.add(unit.id());
      const t = this.track(unit.id(), tx, ty);
      const sx = (t.x + 0.5 - centerX) * s + (cssW / 2) * dpr;
      const sy = (t.y + 0.5 - centerY) * s + (cssH / 2) * dpr;
      if (sx < -200 || sy < -200 || sx > c.width + 200 || sy > c.height + 200) {
        continue;
      }
      const color = unit.owner().territoryColor().toHex();
      const mine = me !== null && unit.owner() === me;
      ctx.save();
      // sonar ring of my own submarines
      if (mine) {
        ctx.globalAlpha = 0.18;
        ctx.setLineDash([4 * dpr, 6 * dpr]);
        ctx.lineWidth = 1 * dpr;
        ctx.strokeStyle = "#7fd3ff";
        ctx.beginPath();
        ctx.arc(sx, sy, SUBMARINE.sonarRange * s, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // detected enemy: red sonar ping
      if (!friendly) {
        const k = (now % 1400) / 1400;
        ctx.globalAlpha = 0.8 * (1 - k);
        ctx.lineWidth = 2 * dpr;
        ctx.strokeStyle = "#ff4d4d";
        ctx.beginPath();
        ctx.arc(sx, sy, (8 + 22 * k) * dpr, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (this.selected.has(unit.id())) {
        ctx.globalAlpha = 0.9;
        ctx.lineWidth = 1.5 * dpr;
        ctx.strokeStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(12 * dpr, 6 * s), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = friendly ? 0.78 : 0.95;
      this.drawHull(ctx, sx, sy, t.heading, Math.max(14 * dpr, 7 * s), color);
      // health bar when hurt (only for those who can see it)
      const hp = unit.health();
      if (hp > 0 && hp < SUBMARINE.maxHealth) {
        const w = 18 * dpr;
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = "rgba(0,0,0,.7)";
        ctx.fillRect(sx - w / 2, sy - 12 * dpr, w, 3 * dpr);
        ctx.fillStyle = hp / SUBMARINE.maxHealth > 0.4 ? "#51cf66" : "#ff6b6b";
        ctx.fillRect(
          sx - w / 2,
          sy - 12 * dpr,
          (w * hp) / SUBMARINE.maxHealth,
          3 * dpr,
        );
      }
      ctx.restore();
    }
    for (const id of this.tracks.keys()) {
      if (!alive.has(id)) this.tracks.delete(id);
    }
  }

  /** Smooth position + heading between ticks. */
  private track(id: number, x: number, y: number): Track {
    const t = this.tracks.get(id);
    if (t === undefined) {
      const n = { x, y, heading: 0 };
      this.tracks.set(id, n);
      return n;
    }
    const dx = x - t.x;
    const dy = y - t.y;
    if (Math.abs(dx) + Math.abs(dy) > 0.05) {
      const want = Math.atan2(dy, dx);
      let d = want - t.heading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      t.heading += d * 0.15;
    }
    if (Math.abs(dx) + Math.abs(dy) > 8) {
      t.x = x;
      t.y = y;
    } else {
      t.x += dx * 0.2;
      t.y += dy * 0.2;
    }
    return t;
  }

  /** A submarine seen from above: long rounded hull, conning tower, a bit of wake. */
  private drawHull(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    heading: number,
    len: number,
    color: string,
  ): void {
    const w = len * 0.28;
    ctx.translate(x, y);
    ctx.rotate(heading);
    // wake behind
    ctx.fillStyle = "rgba(200,235,255,.35)";
    ctx.beginPath();
    ctx.moveTo(-len * 0.5, 0);
    ctx.lineTo(-len * 0.95, -w * 0.7);
    ctx.lineTo(-len * 0.95, w * 0.7);
    ctx.closePath();
    ctx.fill();
    // hull
    ctx.beginPath();
    ctx.moveTo(len * 0.5, 0);
    ctx.quadraticCurveTo(len * 0.45, -w / 2, len * 0.2, -w / 2);
    ctx.lineTo(-len * 0.35, -w / 2);
    ctx.quadraticCurveTo(-len * 0.5, -w / 2, -len * 0.5, 0);
    ctx.quadraticCurveTo(-len * 0.5, w / 2, -len * 0.35, w / 2);
    ctx.lineTo(len * 0.2, w / 2);
    ctx.quadraticCurveTo(len * 0.45, w / 2, len * 0.5, 0);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = Math.max(1, len / 14);
    ctx.strokeStyle = "rgba(0,0,0,.85)";
    ctx.stroke();
    // conning tower
    ctx.beginPath();
    ctx.ellipse(len * 0.05, 0, len * 0.12, w * 0.32, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,.55)";
    ctx.fill();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  private syncButton(me: PlayerView | null): void {
    const hasSub =
      me !== null &&
      this.game.units(UnitType.Submarine).some((u) => u.owner() === me);
    if (!hasSub) {
      if (this.button) this.button.style.display = "none";
      return;
    }
    if (this.button === null) {
      const b = document.createElement("button");
      b.style.cssText =
        "position:fixed;left:12px;bottom:200px;z-index:40;padding:6px 10px;" +
        "border-radius:8px;border:1px solid rgba(255,255,255,.25);" +
        "background:rgba(10,20,35,.85);color:#fff;font:600 13px system-ui;" +
        "cursor:pointer;pointer-events:auto";
      b.addEventListener("click", () => {
        this.sinkTrade = !this.sinkTrade;
        this.eventBus.emit(new SendSubmarineModeIntentEvent(this.sinkTrade));
        this.renderButton();
      });
      document.body.appendChild(b);
      this.button = b;
      this.renderButton();
    }
    this.button.style.display = "block";
  }

  private renderButton(): void {
    if (!this.button) return;
    this.button.textContent = this.sinkTrade
      ? "🎯 Submarines: sink trade ON"
      : "🌊 Submarines: sink trade OFF";
    this.button.title =
      "ON: your submarines also torpedo enemy trade ships (they sink, nobody gets them). " +
      "Troop boats and detected enemy submarines are always attacked.";
    this.button.style.borderColor = this.sinkTrade
      ? "#ffd23f"
      : "rgba(255,255,255,.25)";
  }

  dispose(): void {
    this.eventBus.off(UnitSelectionEvent, this.onSelect);
    this.overlay?.remove();
    this.overlay = null;
    this.ctx = null;
    this.button?.remove();
    this.button = null;
  }
}
