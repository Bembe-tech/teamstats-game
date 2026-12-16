// TeamStats.Pro "Commanders & Buffs" (created by Zilka): buff sites on the
// map. Each site is a round badge (oil refinery / barracks / THE STATE) with
// a ring in the holder's colour, a capture arc while someone is taking it and
// a pulsing halo while it is free. Also tells the fog how far the player sees
// (THE STATE doubles the vision). Purely visual.
import { ZilkaSite } from "@openfront/engine-lib/game/ZilkaMode";
import { FogOfWar } from "./FogOfWar";
import { SITE_INFO } from "./hud/layers/ZilkaPanel";
import type { GameView, PlayerView } from "./view";

export class ZilkaOverlay {
  static current: ZilkaOverlay | null = null;

  private overlay: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;

  constructor(private readonly game: GameView) {}

  private sites(): ZilkaSite[] {
    const me = this.game.myPlayer();
    const own = me?.zilkaSites();
    if (own) return own;
    for (const p of this.game.playerViews()) {
      const s = p.zilkaSites();
      if (s) return s;
    }
    return [];
  }

  drawOverlay(
    glCanvas: HTMLCanvasElement,
    centerX: number,
    centerY: number,
    scale: number,
  ): void {
    const me = this.game.myPlayer();
    if (FogOfWar.current !== null) {
      FogOfWar.current.visionMult = me?.zilka()?.stateOn ? 2 : 1;
    }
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
    if (this.game.inSpawnPhase()) return;
    const sites = this.sites();
    if (sites.length === 0) return;

    const s = scale * dpr;
    const now = performance.now();
    for (const site of sites) {
      const x = (site.x + 0.5 - centerX) * s + (cssW / 2) * dpr;
      const y = (site.y + 0.5 - centerY) * s + (cssH / 2) * dpr;
      const big = site.kind === "state";
      const r = Math.max(
        (big ? 16 : 11) * dpr,
        Math.min((big ? 48 : 32) * dpr, (big ? 6 : 4) * s),
      );
      if (
        x < -r * 3 ||
        y < -r * 3 ||
        x > c.width + r * 3 ||
        y > c.height + r * 3
      )
        continue;
      const holder = this.player(site.holder);
      const capturer = this.player(site.capturer);
      const ring = holder?.territoryColor().toHex() ?? "#e5e7eb";

      ctx.save();
      // Free site: pulsing halo
      if (site.holder === 0) {
        const p = 0.5 + 0.5 * Math.sin(now / 250);
        ctx.beginPath();
        ctx.arc(x, y, r * (1.35 + 0.25 * p), 0, Math.PI * 2);
        ctx.fillStyle = big
          ? `rgba(255,215,0,${0.15 + 0.15 * p})`
          : `rgba(255,255,255,${0.1 + 0.12 * p})`;
        ctx.fill();
      }
      // Badge
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = big ? "rgba(60,40,0,0.9)" : "rgba(15,23,42,0.88)";
      ctx.fill();
      ctx.lineWidth = Math.max(2 * dpr, r * 0.16);
      ctx.strokeStyle = big && site.holder === 0 ? "#ffd700" : ring;
      ctx.stroke();
      // Capture arc
      if (capturer !== null && site.progress > 0) {
        ctx.beginPath();
        ctx.lineWidth = Math.max(3 * dpr, r * 0.22);
        ctx.strokeStyle = capturer.territoryColor().toHex();
        ctx.arc(
          x,
          y,
          r + ctx.lineWidth,
          -Math.PI / 2,
          -Math.PI / 2 + (site.progress / site.need) * Math.PI * 2,
        );
        ctx.stroke();
      }
      // Icon
      ctx.font = `${Math.round(r * 1.15)}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(SITE_INFO[site.kind].icon, x, y + r * 0.05);
      // Label when zoomed in enough
      if (r >= 14 * dpr) {
        ctx.font = `bold ${Math.round(Math.max(10 * dpr, r * 0.45))}px sans-serif`;
        ctx.lineWidth = 3 * dpr;
        ctx.strokeStyle = "rgba(0,0,0,0.8)";
        const label = SITE_INFO[site.kind].name;
        ctx.strokeText(label, x, y + r * 1.75);
        ctx.fillStyle = big ? "#ffd700" : "#ffffff";
        ctx.fillText(label, x, y + r * 1.75);
      }
      ctx.restore();
    }
  }

  private player(smallID: number): PlayerView | null {
    if (smallID === 0) return null;
    const p = this.game.playerBySmallID(smallID);
    return p.isPlayer() ? (p as PlayerView) : null;
  }

  dispose(): void {
    this.overlay?.remove();
    this.overlay = null;
    this.ctx = null;
  }
}
