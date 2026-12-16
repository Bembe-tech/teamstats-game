// TeamStats.Pro: team spawn areas during the spawn phase (maps with
// teamGameSpawnAreas for the game's team count, e.g. Pirate Seas in Improved
// Teams). Your team's area: the land in it glows in the team colour, with a
// dashed frame and "YOUR SPAWN AREA". The other teams' areas: darker, hatched,
// "BLUE TEAM - you can't spawn here". Spectators see every area with its team
// name. Hovering land outside your area shows a red ring and a hint (clicking
// there is refused by SpawnExecution). Fades out when the spawn phase ends.
// Cost: the land masks are drawn once into small offscreen canvases (a pixel
// per few tiles) and only scaled onto the screen each frame.
import { ColoredTeams, GameMode, PlayerType, SpawnArea, Team, TeamGameSpawnAreas } from "@openfront/engine-api/game/GameTypes";
import type { GameMap } from "@openfront/engine-api/game/GameMap";
import { improvedTeamsSwapSides } from "@openfront/engine-lib/game/ImprovedTeamsRules";
import { resolveTeamsList } from "@openfront/engine-lib/game/TeamAssignment";
import { themeProvider } from "./theme/ThemeProvider";
import { getTranslatedPlayerTeamLabel, translateText } from "./Utils";
import type { GameView } from "./view";

/** Largest side of a mask canvas, in pixels. */
const MASK_MAX = 1024;
const FADE_MS = 900;

interface AreaInfo {
  team: Team;
  area: SpawnArea;
  /** Tight box around the land in the area, in tiles. */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** 1 where land is inside the area (mask resolution). */
  mask: Uint8Array;
  canvas: HTMLCanvasElement | null;
  canvasFor: "mine" | "other" | "spectator" | null;
}

export class SpawnAreaOverlay {
  static current: SpawnAreaOverlay | null = null;

  private overlay: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private areas: AreaInfo[] | null = null;
  private readonly k: number;
  private readonly mw: number;
  private readonly mh: number;
  private mouseX = -1;
  private mouseY = -1;
  private endedAt: number | null = null;
  private done = false;
  private readonly onMove = (e: MouseEvent): void => {
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
  };

  constructor(
    private readonly game: GameView,
    private readonly map: GameMap,
    private readonly spawnAreas: TeamGameSpawnAreas | undefined,
  ) {
    this.k = Math.max(
      1,
      Math.ceil(Math.max(map.width(), map.height()) / MASK_MAX),
    );
    this.mw = Math.ceil(map.width() / this.k);
    this.mh = Math.ceil(map.height() / this.k);
    window.addEventListener("mousemove", this.onMove, { passive: true });
  }

  /** Does this game have team spawn areas to show? */
  static wanted(game: GameView, areas: TeamGameSpawnAreas | undefined) {
    const g = game.config().gameConfig();
    const n = g.playerTeams;
    return (
      areas !== undefined &&
      g.gameMode === GameMode.Team &&
      typeof n === "number" &&
      (areas[String(n)]?.length ?? 0) >= n
    );
  }

  /** Team areas in the same order as the engine (GameImpl.teamSpawnArea). */
  private resolveAreas(): AreaInfo[] {
    const n = this.game.config().gameConfig().playerTeams as number;
    const list = this.spawnAreas?.[String(n)] ?? [];
    const teams = resolveTeamsList(n, 0);
    const humans = this.game
      .playerViews()
      .filter((p) => p.type() === PlayerType.Human)
      .map((p) => p.id());
    const swap =
      n === 2 &&
      list.length === 2 &&
      this.game.config().improvedTeams?.() &&
      improvedTeamsSwapSides(
        this.game.config().gameConfig().improvedTeamsSides,
        humans,
      );
    return teams.map((team, i) => {
      const area = list[swap ? 1 - i : i];
      return this.buildArea(team, area);
    });
  }

  private buildArea(team: Team, area: SpawnArea): AreaInfo {
    const map = this.map;
    const k = this.k;
    const mask = new Uint8Array(this.mw * this.mh);
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const mx0 = Math.floor(area.x / k);
    const my0 = Math.floor(area.y / k);
    const mx1 = Math.min(this.mw, Math.ceil((area.x + area.width) / k));
    const my1 = Math.min(this.mh, Math.ceil((area.y + area.height) / k));
    for (let my = my0; my < my1; my++) {
      for (let mx = mx0; mx < mx1; mx++) {
        const x = Math.min(map.width() - 1, mx * k + (k >> 1));
        const y = Math.min(map.height() - 1, my * k + (k >> 1));
        if (
          x < area.x ||
          y < area.y ||
          x >= area.x + area.width ||
          y >= area.y + area.height
        ) {
          continue;
        }
        const t = map.ref(x, y);
        if (!map.isLand(t) || map.isImpassable(t)) continue;
        mask[my * this.mw + mx] = 1;
        if (x < box.x0) box.x0 = x;
        if (y < box.y0) box.y0 = y;
        if (x > box.x1) box.x1 = x;
        if (y > box.y1) box.y1 = y;
      }
    }
    if (box.x0 === Infinity) {
      box.x0 = area.x;
      box.y0 = area.y;
      box.x1 = area.x + area.width;
      box.y1 = area.y + area.height;
    }
    return { team, area, box, mask, canvas: null, canvasFor: null };
  }

  /** The tinted land of one area, drawn once per look. */
  private areaCanvas(
    a: AreaInfo,
    look: "mine" | "other" | "spectator",
  ): HTMLCanvasElement {
    if (a.canvas !== null && a.canvasFor === look) return a.canvas;
    const c = document.createElement("canvas");
    c.width = this.mw;
    c.height = this.mh;
    const cx = c.getContext("2d")!;
    const img = cx.createImageData(this.mw, this.mh);
    const col = this.teamRgb(a.team);
    for (let i = 0; i < a.mask.length; i++) {
      if (a.mask[i] === 0) continue;
      const o = i * 4;
      if (look === "other") {
        // dark, with diagonal hatching in the team colour
        const x = i % this.mw;
        const y = (i / this.mw) | 0;
        const stripe = (x + y) % 6 < 2;
        img.data[o] = stripe ? col[0] : 10;
        img.data[o + 1] = stripe ? col[1] : 12;
        img.data[o + 2] = stripe ? col[2] : 20;
        img.data[o + 3] = stripe ? 120 : 110;
      } else {
        img.data[o] = col[0];
        img.data[o + 1] = col[1];
        img.data[o + 2] = col[2];
        img.data[o + 3] = look === "mine" ? 95 : 70;
      }
    }
    cx.putImageData(img, 0, 0);
    a.canvas = c;
    a.canvasFor = look;
    return c;
  }

  private teamRgb(team: Team): [number, number, number] {
    const rgb = themeProvider.current().teamColor(team).toRgb();
    return [rgb.r, rgb.g, rgb.b];
  }

  private teamHex(team: Team): string {
    return themeProvider.current().teamColor(team).toHex();
  }

  /** The player's own team area, if any (for the sidebar text). */
  mySide(): "left" | "right" | null {
    const me = this.game.myPlayer();
    const team = me?.team();
    if (!team || this.areas === null) return null;
    const a = this.areas.find((x) => x.team === team);
    if (a === undefined) return null;
    const mid = (a.box.x0 + a.box.x1) / 2;
    return mid < this.map.width() / 2 ? "left" : "right";
  }

  drawOverlay(
    glCanvas: HTMLCanvasElement,
    centerX: number,
    centerY: number,
    scale: number,
  ): void {
    if (this.done) return;
    const now = performance.now();
    let fade = 1;
    if (!this.game.inSpawnPhase()) {
      this.endedAt ??= now;
      fade = 1 - (now - this.endedAt) / FADE_MS;
      if (fade <= 0) {
        this.done = true;
        this.dispose();
        return;
      }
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
    // players arrive with the first updates
    if (this.areas === null) {
      if (this.game.playerViews().length === 0) return;
      this.areas = this.resolveAreas();
    }

    const s = scale * dpr;
    const ox = (cssW / 2) * dpr - centerX * s;
    const oy = (cssH / 2) * dpr - centerY * s;
    const sx = (x: number) => x * s + ox;
    const sy = (y: number) => y * s + oy;
    const me = this.game.myPlayer();
    const myTeam = me?.team() ?? null;
    const spectator = myTeam === null || myTeam === ColoredTeams.Pirates;
    const pulse = 0.75 + 0.25 * Math.sin(now / 400);

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.imageSmoothingEnabled = false;
    for (const a of this.areas) {
      const mine = !spectator && a.team === myTeam;
      const look = spectator ? "spectator" : mine ? "mine" : "other";
      ctx.globalAlpha = fade * (mine ? pulse : 1);
      ctx.drawImage(
        this.areaCanvas(a, look),
        ox,
        oy,
        this.mw * this.k * s,
        this.mh * this.k * s,
      );
      ctx.globalAlpha = fade;
      const color = this.teamHex(a.team);
      const bx = sx(a.box.x0);
      const by = sy(a.box.y0);
      const bw = (a.box.x1 - a.box.x0 + 1) * s;
      const bh = (a.box.y1 - a.box.y0 + 1) * s;
      if (look !== "other") {
        ctx.setLineDash([10 * dpr, 7 * dpr]);
        ctx.lineDashOffset = -now / 40;
        ctx.lineWidth = 2.5 * dpr;
        ctx.strokeStyle = color;
        ctx.strokeRect(bx, by, bw, bh);
        ctx.setLineDash([]);
      }
      const name = getTranslatedPlayerTeamLabel(a.team).toUpperCase();
      const label = mine
        ? translateText("help_modal.ui_spawn_area_mine")
        : spectator
          ? translateText("help_modal.ui_spawn_area_team", { team: name })
          : translateText("help_modal.ui_spawn_area_other", { team: name });
      const size = Math.round(
        Math.max(14, Math.min(34, (bw / dpr) * 0.06)) * dpr,
      );
      this.text(ctx, label, bx + bw / 2, by + bh / 2, size, color);
    }
    if (!spectator)
      this.drawHover(ctx, myTeam, centerX, centerY, s, cssW, cssH, dpr);
    ctx.restore();
  }

  /** Red ring and a hint while the mouse is on land outside your area. */
  private drawHover(
    ctx: CanvasRenderingContext2D,
    myTeam: Team | null,
    centerX: number,
    centerY: number,
    s: number,
    cssW: number,
    cssH: number,
    dpr: number,
  ): void {
    if (this.mouseX < 0 || this.areas === null) return;
    const px = this.mouseX * dpr;
    const py = this.mouseY * dpr;
    const tx = Math.floor((px - (cssW / 2) * dpr) / s + centerX);
    const ty = Math.floor((py - (cssH / 2) * dpr) / s + centerY);
    if (!this.map.isValidCoord(tx, ty)) return;
    const t = this.map.ref(tx, ty);
    if (!this.map.isLand(t)) return;
    const own = this.areas.find((a) => a.team === myTeam)?.area;
    if (own === undefined) return;
    const inside =
      tx >= own.x &&
      ty >= own.y &&
      tx < own.x + own.width &&
      ty < own.y + own.height;
    if (inside) return;
    const r = 14 * dpr;
    ctx.lineWidth = 3 * dpr;
    ctx.strokeStyle = "rgba(255,60,60,0.95)";
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.moveTo(px - r * 0.7, py + r * 0.7);
    ctx.lineTo(px + r * 0.7, py - r * 0.7);
    ctx.stroke();
    this.text(
      ctx,
      translateText("events_display.improved_teams_wrong_side"),
      px,
      py + r + 14 * dpr,
      Math.round(13 * dpr),
      "#ff6b6b",
    );
  }

  private text(
    ctx: CanvasRenderingContext2D,
    label: string,
    x: number,
    y: number,
    size: number,
    color: string,
  ): void {
    ctx.font = `900 ${size}px Inter,system-ui,sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, size * 0.22);
    ctx.strokeStyle = "rgba(0,0,0,.9)";
    ctx.strokeText(label, x, y);
    ctx.fillStyle = color;
    ctx.fillText(label, x, y);
  }

  dispose(): void {
    window.removeEventListener("mousemove", this.onMove);
    this.overlay?.remove();
    this.overlay = null;
    this.ctx = null;
  }
}
