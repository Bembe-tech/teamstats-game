// TeamStats.Pro "Commanders & Buffs" (created by Zilka): buff sites on the
// map. A site that is not active yet is a small gray icon with a countdown
// (the first wave is shown from the spawn phase, with the no-spawn ring
// around it). An active site is a round badge (oil refinery / barracks /
// THE STATE) with its zone, a ring in the holder's colour, a capture arc
// while someone is taking it, a red ring while contested and a countdown.
// Hovering an icon explains the buff. Also tells the fog how far the player
// sees (vision x2 in this mode, THE STATE doubles it again). Purely visual.
import {
  ZilkaSite,
  zilkaSpawnBanRadius,
} from "@openfront/engine-lib/game/ZilkaMode";
import { FogOfWar } from "./FogOfWar";
import { SITE_INFO, siteHelp } from "./hud/layers/ZilkaPanel";
import type { GameView, PlayerView } from "./view";

interface Hit {
  site: ZilkaSite;
  /** CSS pixels */
  x: number;
  y: number;
  r: number;
}

function clock(ticks: number): string {
  const s = Math.max(0, Math.ceil(ticks / 10));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? "0" : ""}${r}`;
}

export class ZilkaOverlay {
  static current: ZilkaOverlay | null = null;

  private overlay: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private tip: HTMLDivElement | null = null;
  private hits: Hit[] = [];
  private mouseX = -1;
  private mouseY = -1;
  private readonly onMove = (e: MouseEvent) => {
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
    this.updateTip();
  };

  constructor(private readonly game: GameView) {
    window.addEventListener("mousemove", this.onMove, { passive: true });
  }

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
      // Zilka 12-16: vision x2 in this mode (better encirclements), and
      // THE STATE doubles it again
      FogOfWar.current.visionMult = me?.zilka()?.stateOn ? 4 : 2;
      FogOfWar.current.revealEnemySilos = true;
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
    this.hits = [];
    const sites = this.sites();
    if (sites.length === 0) {
      this.updateTip();
      return;
    }

    const spawnPhase = this.game.inSpawnPhase();
    const now = this.game.ticks();
    const s = scale * dpr;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 250);
    for (const site of sites) {
      const x = (site.x + 0.5 - centerX) * s + (cssW / 2) * dpr;
      const y = (site.y + 0.5 - centerY) * s + (cssH / 2) * dpr;
      const big = site.kind === "state";
      const waiting = !big && !site.active;
      const zoneR = site.radius * s;
      const banR =
        zilkaSpawnBanRadius(this.game.width(), this.game.height()) * s;
      // Small and gray while waiting, a badge when active
      // Zilka 12-16: bigger icons
      const r = waiting
        ? Math.max(12 * dpr, Math.min(22 * dpr, 3 * s))
        : Math.max(
            (big ? 22 : 18) * dpr,
            Math.min((big ? 60 : 44) * dpr, (big ? 8 : 6) * s),
          );
      const reach = Math.max(r * 3, spawnPhase ? banR : zoneR) + 40 * dpr;
      if (
        x < -reach ||
        y < -reach ||
        x > c.width + reach ||
        y > c.height + reach
      )
        continue;
      this.hits.push({ site, x: x / dpr, y: y / dpr, r: r / dpr + 4 });

      ctx.save();
      // Spawn phase: nobody may spawn inside this ring
      if (spawnPhase && !big) {
        ctx.beginPath();
        ctx.arc(x, y, banR, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(239,68,68,0.08)";
        ctx.fill();
        ctx.setLineDash([6 * dpr, 6 * dpr]);
        ctx.lineWidth = 1.5 * dpr;
        ctx.strokeStyle = "rgba(239,68,68,0.6)";
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // Zone of an active site (contest check)
      if (!big && site.active && zoneR > r * 1.2) {
        ctx.beginPath();
        ctx.arc(x, y, zoneR, 0, Math.PI * 2);
        ctx.lineWidth = 1.5 * dpr;
        ctx.strokeStyle = site.contested
          ? `rgba(239,68,68,${0.5 + 0.4 * pulse})`
          : "rgba(255,255,255,0.35)";
        ctx.stroke();
      }

      const holder = this.player(site.holder);
      const capturer = this.player(site.capturer);
      if (waiting) {
        // Gray, small
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(71,85,105,0.85)";
        ctx.fill();
        ctx.lineWidth = Math.max(1 * dpr, r * 0.15);
        ctx.strokeStyle = "#94a3b8";
        ctx.stroke();
        ctx.filter = "grayscale(1)";
        ctx.font = `${Math.round(r * 1.2)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(SITE_INFO[site.kind].icon, x, y + r * 0.05);
        ctx.filter = "none";
      } else {
        const ring = holder?.territoryColor().toHex() ?? "#e5e7eb";
        // Free site: pulsing halo
        if (site.holder === 0) {
          ctx.beginPath();
          ctx.arc(x, y, r * (1.35 + 0.25 * pulse), 0, Math.PI * 2);
          ctx.fillStyle = big
            ? `rgba(255,215,0,${0.15 + 0.15 * pulse})`
            : `rgba(255,255,255,${0.1 + 0.12 * pulse})`;
          ctx.fill();
        }
        // Badge
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = big ? "rgba(60,40,0,0.9)" : "rgba(15,23,42,0.88)";
        ctx.fill();
        ctx.lineWidth = Math.max(2 * dpr, r * 0.16);
        ctx.strokeStyle = site.contested
          ? "#ef4444"
          : big && site.holder === 0
            ? "#ffd700"
            : ring;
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
      }
      // Countdown (and the name when zoomed in)
      const timer = waiting
        ? site.activeTick > 0
          ? `in ${clock(site.activeTick - now)}`
          : ""
        : site.expireTick > 0
          ? clock(site.expireTick - now)
          : "";
      const label =
        (r >= 14 * dpr ? SITE_INFO[site.kind].name + " " : "") +
        (site.contested ? "⚔️ " : "") +
        timer;
      if (label.trim() !== "") {
        ctx.font = `bold ${Math.round(Math.max(10 * dpr, Math.min(r * 0.45, 16 * dpr)))}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 3 * dpr;
        ctx.strokeStyle = "rgba(0,0,0,0.8)";
        const ly = y + r + 9 * dpr;
        ctx.strokeText(label, x, ly);
        ctx.fillStyle = waiting
          ? "#cbd5e1"
          : site.contested
            ? "#fca5a5"
            : big
              ? "#ffd700"
              : "#ffffff";
        ctx.fillText(label, x, ly);
      }
      ctx.restore();
    }
    this.updateTip();
  }

  /** Tooltip for the icon under the mouse. */
  private updateTip(): void {
    let hit: Hit | null = null;
    for (const h of this.hits) {
      const dx = h.x - this.mouseX;
      const dy = h.y - this.mouseY;
      if (dx * dx + dy * dy <= h.r * h.r) {
        hit = h;
        break;
      }
    }
    if (hit === null) {
      if (this.tip !== null) this.tip.style.display = "none";
      return;
    }
    if (this.tip === null) {
      const d = document.createElement("div");
      d.style.cssText =
        "position:fixed;z-index:1000;pointer-events:none;max-width:280px;" +
        "padding:6px 8px;border-radius:6px;background:rgba(15,23,42,0.95);" +
        "border:1px solid rgba(251,191,36,0.6);color:#fff;font:12px/1.35 sans-serif;" +
        "white-space:pre-line;box-shadow:0 4px 12px rgba(0,0,0,0.4)";
      document.body.appendChild(d);
      this.tip = d;
    }
    const text = siteHelp(hit.site, this.game.ticks());
    if (this.tip.textContent !== text) this.tip.textContent = text;
    this.tip.style.display = "block";
    const left = Math.min(hit.x + hit.r + 8, window.innerWidth - 290);
    this.tip.style.left = `${Math.max(4, left)}px`;
    this.tip.style.top = `${Math.max(4, hit.y - 20)}px`;
  }

  private player(smallID: number): PlayerView | null {
    if (smallID === 0) return null;
    const p = this.game.playerBySmallID(smallID);
    return p.isPlayer() ? (p as PlayerView) : null;
  }

  dispose(): void {
    window.removeEventListener("mousemove", this.onMove);
    this.overlay?.remove();
    this.overlay = null;
    this.ctx = null;
    this.tip?.remove();
    this.tip = null;
  }
}
