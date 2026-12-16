// TeamStats.Pro "Improved Teams": drawing the submarines (core/game/ImprovedTeams.ts
// SUBMARINE). The WebGL unit pass has no submarine sprite, so it never shows
// them; this canvas overlay draws them only for those who may see them:
// - your own team's and allies' submarines (dimmed, "under water"),
// - enemy submarines within sonar range of one of your team's submarines, or
//   for 10 s after they launched an atom bomb (red ping ring); everyone
//   else's stay invisible.
// They are pixel-art sprites in the warship family (SubmarineSprite.ts): one
// sprite pixel = one tile, light band in the owner's territory colour (or the
// owner's submarine skin, else their warship skin, like the GL warship
// effect), dark band in their border colour, drawn upright like warships.
// Under water (friendly view) they are a bit see-through. Your own submarines show a faint sonar
// ring, selected ones a white ring.
// A small button (bottom left, only while you have a submarine) turns
// "sink trade" on and off for all your submarines. Purely visual apart from
// that button's intent.
import { findEffectForSlot, type Effect } from "@openfront/shared/CosmeticSchemas";
import { EventBus } from "@openfront/shared/EventBus";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { SUBMARINE, submarineRevealed } from "@openfront/engine-lib/game/ImprovedTeamsRules";
import { iconColor } from "./components/TspEffectCanvas";
import { getCachedCosmetics } from "./Cosmetics";
import { UnitSelectionEvent } from "./InputHandler";
import { SUBMARINE_SPRITE } from "./SubmarineSprite";
import { SendSubmarineModeIntentEvent } from "./Transport";
import type { GameView, PlayerView, UnitView } from "./view";

const SUB_W = SUBMARINE_SPRITE[0].length;
const SUB_H = SUBMARINE_SPRITE.length;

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
      const owner = unit.owner();
      const color = owner.territoryColor().toHex();
      const border = owner.borderColor().toHex();
      const skin = this.skin(owner);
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
      ctx.globalAlpha = friendly ? 0.7 : 0.95;
      this.drawSprite(ctx, sx, sy, Math.max(1, s), color, border, skin, now);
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

  /** The owner's submarine skin, else their warship skin (null: none). */
  private skin(owner: PlayerView): Effect | null {
    const effects = owner.cosmetics?.effects;
    if (!effects) return null;
    const catalog = getCachedCosmetics();
    for (const slot of ["submarine", "warship"]) {
      const sel = effects[slot];
      if (!sel) continue;
      const e = findEffectForSlot(catalog, slot, sel.name);
      if (e) return e;
    }
    return null;
  }

  /** The sprite centred on (x, y), one sprite pixel per tile, upright. */
  private drawSprite(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    px: number,
    color: string,
    border: string,
    skin: Effect | null,
    nowMs: number,
  ): void {
    const ox = Math.round(x - (SUB_W * px) / 2);
    const oy = Math.round(y - (SUB_H * px) / 2);
    const t = nowMs / 1000;
    const size = Math.ceil(px);
    for (let r = 0; r < SUB_H; r++) {
      const row = SUBMARINE_SPRITE[r];
      for (let c = 0; c < SUB_W; c++) {
        const band = row[c];
        if (band === ".") continue;
        if (band === "D") {
          ctx.fillStyle = border;
        } else if (skin !== null) {
          // like the GL warship effect: the light band takes the skin
          const [cr, cg, cb] = iconColor(
            skin,
            (c / (SUB_W - 1) + r / (SUB_H - 1)) / 2,
            t,
          );
          ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
        } else {
          ctx.fillStyle = color;
        }
        ctx.fillRect(
          Math.round(ox + c * px),
          Math.round(oy + r * px),
          size,
          size,
        );
      }
    }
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
