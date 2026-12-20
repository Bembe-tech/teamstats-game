// TeamStats.Pro: animated canvas previews for our cosmetic effects (src/core/TspEffects.ts),
// used by the effects window (TspEffectsPicker.ts). Each preview is a small dark map scene with
// the thing the effect recolours (a blast, a flying bomb, a boat, a warship, buildings, a train,
// rails), animated with the effect's own colours and timing knobs. One shared
// requestAnimationFrame loop draws every registered canvas that is on screen.
import { assetUrl } from "@openfront/shared/AssetUrls";
import {
  Effect,
  NukeExplosionAttributes,
  TrailEffectAttributes,
} from "@openfront/shared/CosmeticSchemas";
import { SUBMARINE_SPRITE } from "../SubmarineSprite";

type Rgb = [number, number, number];

// "You" in the previews: the default human green, like OpenFront's preview.
const PLAYER: Rgb = [74, 222, 128];
const WATER = "#14304d";
const WATER_LIGHT = "#1b3d60";
const LAND = "#1a2117";
const LAND_LIGHT = "#212a1d";

function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3)
    h = h
      .split("")
      .map((c) => c + c)
      .join("");
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function palette(colors: string[] | undefined): Rgb[] {
  const out = (colors ?? []).map(hexToRgb).filter((c): c is Rgb => c !== null);
  return out.length > 0 ? out : [PLAYER];
}

function css(c: Rgb, a = 1): string {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function darken(c: Rgb, k: number): Rgb {
  return [c[0] * k, c[1] * k, c[2] * k];
}

/** Colour at a position along a cyclic palette (1 = one colour step), blended. */
function cyc(p: Rgb[], x: number): Rgb {
  const n = p.length;
  if (n === 1) return p[0];
  const f = ((x % n) + n) % n;
  const i = Math.floor(f);
  return mix(p[i], p[(i + 1) % n], f - i);
}

/** Colour of a gradient/transition effect at world position s (in tiles) and time t. */
function bandColor(
  attrs: {
    type: string;
    colorSize?: number;
    movementSpeed?: number;
    frequency?: number;
  },
  p: Rgb[],
  s: number,
  t: number,
): Rgb {
  if (attrs.type === "transition") return cyc(p, t * (attrs.frequency ?? 1));
  const size = Math.max(0.5, attrs.colorSize ?? 3);
  return cyc(p, (s - t * (attrs.movementSpeed ?? 0)) / size);
}

// Deterministic pseudo random, so a burst looks the same every loop.
function rnd(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// ---------------------------------------------------------------------------
// Backgrounds
// ---------------------------------------------------------------------------

function landBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  tile: number,
) {
  ctx.fillStyle = LAND;
  ctx.fillRect(0, 0, w, h);
  // A territory with a soft border, and a faint tile texture like the game map.
  for (let y = 0; y < h; y += tile)
    for (let x = 0; x < w; x += tile) {
      const r = rnd(x * 0.13 + y * 7.7);
      if (r > 0.82) {
        ctx.fillStyle = LAND_LIGHT;
        ctx.fillRect(x, y, tile, tile);
      }
    }
  ctx.fillStyle = css(PLAYER, 0.06);
  ctx.fillRect(0, 0, w, h);
}

function waterBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  tile: number,
  t: number,
) {
  ctx.fillStyle = WATER;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = WATER_LIGHT;
  for (let y = 0; y < h; y += tile * 3)
    for (let x = 0; x < w; x += tile * 4) {
      const r = rnd(x * 0.31 + y * 1.7);
      const dx = ((t * 4 + r * 40) % 40) - 20;
      if (r > 0.6) ctx.fillRect(x + dx, y, tile * 2, Math.max(1, tile / 2));
    }
}

function coastBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  tile: number,
  t: number,
) {
  waterBackground(ctx, w, h, tile, t);
  ctx.fillStyle = LAND;
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let x = 0; x <= w; x += tile) {
    const y = h * 0.78 - Math.sin((x / w) * Math.PI * 1.6) * h * 0.08;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
}

// ---------------------------------------------------------------------------
// Pixel sprites (bands like the game: L light, D dark)
// ---------------------------------------------------------------------------

const WARSHIP = [
  ".....L.....",
  "..LLLDLLL..",
  ".LLLDDDLLL.",
  ".LLDDDDDLL.",
  ".LDDDLDDDL.",
  "LDDDLLLDDDL",
  ".LDDDLDDDL.",
  ".LLDDDDDLL.",
  ".LLLDDDLLL.",
  "..LLLDLLL..",
  ".....L.....",
];
const BOAT = ["..D..", ".DLD.", "DLLLD", ".DLD.", "..D.."];

function sprite(
  ctx: CanvasRenderingContext2D,
  rows: readonly string[],
  cx: number,
  cy: number,
  px: number,
  color: (band: string, x: number, y: number) => Rgb,
) {
  const h = rows.length;
  const w = rows[0].length;
  const ox = cx - (w * px) / 2;
  const oy = cy - (h * px) / 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const b = rows[y][x];
      if (b === ".") continue;
      ctx.fillStyle = css(color(b, x / (w - 1), y / (h - 1)));
      ctx.fillRect(
        Math.round(ox + x * px),
        Math.round(oy + y * px),
        Math.ceil(px),
        Math.ceil(px),
      );
    }
}

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------

const DEFAULT_BLAST: NukeExplosionAttributes = {
  type: "shockwave",
  nukeType: "atom",
  colors: ["#ffffff", "#ffb000", "#ff4d00"],
  size: 200,
  speed: 140,
  thickness: 4,
  transitionSpeed: 2,
};

function blastAt(
  ctx: CanvasRenderingContext2D,
  a: NukeExplosionAttributes,
  cx: number,
  cy: number,
  R: number,
  p: number, // 0..1 through the blast
  t: number,
  seed: number,
) {
  const pal = palette(a.colors);
  const ease = 1 - Math.pow(1 - p, 3);
  const fade = p < 0.55 ? 1 : Math.max(0, 1 - (p - 0.55) / 0.45);
  const shift = t * (a.transitionSpeed ?? 0);
  ctx.save();
  // Flash at the start.
  if (p < 0.25) {
    ctx.globalCompositeOperation = "lighter";
    const fl = 1 - p / 0.25;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.45);
    g.addColorStop(0, css([255, 255, 255], 0.9 * fl));
    g.addColorStop(0.4, css(cyc(pal, shift), 0.6 * fl));
    g.addColorStop(1, css(cyc(pal, shift), 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  }
  if (a.type === "shockwave") {
    const r = Math.max(1, ease * R);
    const th = Math.max(2, (a.thickness / Math.max(1, a.size)) * R * 2.2);
    for (let k = 0; k < 3; k++) {
      const rr = r * (1 - k * 0.16);
      if (rr <= 1) continue;
      const c = cyc(pal, shift + k * 0.7);
      ctx.strokeStyle = css(c, fade * (1 - k * 0.3));
      ctx.lineWidth = th * (1 - k * 0.25);
      ctx.shadowColor = css(c, 0.9);
      ctx.shadowBlur = th * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Soft fill inside the ring.
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, css(cyc(pal, shift), 0));
    g.addColorStop(1, css(cyc(pal, shift), 0.22 * fade));
    ctx.shadowBlur = 0;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const embers = a.type === "embers";
    const density = "density" in a ? a.density : 100;
    const n = Math.round(Math.min(110, Math.max(22, density / 4)));
    const dot = Math.max(1.5, (a.thickness / Math.max(1, a.size)) * R * 1.6);
    for (let i = 0; i < n; i++) {
      const ang = rnd(seed + i) * Math.PI * 2;
      const dist = (0.25 + 0.75 * Math.sqrt(rnd(seed + i + 500))) * R;
      const life = 0.6 + 0.4 * rnd(seed + i + 900);
      const q = Math.min(1, ease / life);
      let x = cx + Math.cos(ang) * dist * q;
      let y = cy + Math.sin(ang) * dist * q;
      const pf = fade * (p > life ? Math.max(0, 1 - (p - life) * 4) : 1);
      if (pf <= 0) continue;
      if (embers) {
        y -= p * p * R * 0.25; // embers drift up
        const c = cyc(
          pal,
          (i % pal.length) + p * (pal.length - 1) * 0.6 + shift * 0.2,
        );
        const s = Math.max(2, Math.round(dot * (1.2 - p * 0.6)));
        ctx.fillStyle = css(c, pf);
        ctx.fillRect(Math.round(x - s / 2), Math.round(y - s / 2), s, s);
        // a short streak behind
        ctx.fillStyle = css(c, pf * 0.35);
        x -= Math.cos(ang) * s * 1.5;
        y -= Math.sin(ang) * s * 1.5;
        ctx.fillRect(Math.round(x - s / 2), Math.round(y - s / 2), s, s);
      } else {
        const tw = 0.55 + 0.45 * Math.sin(t * 9 + i * 1.7);
        const c = cyc(pal, i + shift);
        const s = dot * (0.5 + rnd(seed + i + 77)) * tw;
        ctx.fillStyle = css(c, pf * tw);
        ctx.shadowColor = css(c, 0.9);
        ctx.shadowBlur = s * 3;
        ctx.beginPath();
        // a 4-point twinkle
        ctx.moveTo(x, y - s * 2);
        ctx.lineTo(x + s * 0.5, y - s * 0.5);
        ctx.lineTo(x + s * 2, y);
        ctx.lineTo(x + s * 0.5, y + s * 0.5);
        ctx.lineTo(x, y + s * 2);
        ctx.lineTo(x - s * 0.5, y + s * 0.5);
        ctx.lineTo(x - s * 2, y);
        ctx.lineTo(x - s * 0.5, y - s * 0.5);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function explosionScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  e: Effect | null,
  slot: string,
  t: number,
) {
  const tile = Math.max(3, Math.round(Math.min(w, h) / 40));
  landBackground(ctx, w, h, tile);
  const a =
    e && e.effectType === "nukeExplosion"
      ? e.attributes
      : {
          ...DEFAULT_BLAST,
          nukeType: slot as NukeExplosionAttributes["nukeType"],
        };
  const loop = 2.6;
  if (slot === "mirvWarhead") {
    const spots = [
      [0.25, 0.35],
      [0.55, 0.28],
      [0.78, 0.55],
      [0.4, 0.68],
      [0.66, 0.78],
    ];
    spots.forEach(([sx, sy], i) => {
      const p = ((((t + i * 0.22) / loop) % 1) + 1) % 1;
      blastAt(ctx, a, sx * w, sy * h, Math.min(w, h) * 0.2, p, t, i * 31);
    });
  } else {
    const p = (t / loop) % 1;
    const R = Math.min(w * 0.48, h * 0.62) * (slot === "hydro" ? 1 : 0.8);
    blastAt(ctx, a, w / 2, h / 2, R, p, t, 7);
  }
}

/** Points of a path, with their distance from the start in tiles. */
function pathPoints(
  f: (u: number) => [number, number],
  steps: number,
  tile: number,
) {
  const pts: { x: number; y: number; s: number }[] = [];
  let s = 0;
  let prev = f(0);
  for (let i = 0; i <= steps; i++) {
    const [x, y] = f(i / steps);
    s += Math.hypot(x - prev[0], y - prev[1]) / tile;
    pts.push({ x, y, s });
    prev = [x, y];
  }
  return pts;
}

function trailLine(
  ctx: CanvasRenderingContext2D,
  pts: { x: number; y: number; s: number }[],
  upTo: number,
  attrs: TrailEffectAttributes | null,
  t: number,
  width: number,
  tile: number,
) {
  const pal = palette(attrs?.colors);
  const head = pts[upTo]?.s ?? 0;
  ctx.save();
  ctx.lineCap = "round";
  for (let i = 1; i <= upTo; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const age = head - b.s; // tiles behind the head
    const alpha = Math.max(0, 1 - age / 60);
    if (alpha <= 0) continue;
    let c: Rgb;
    if (!attrs) c = PLAYER;
    else if (attrs.type === "spiral") c = pal[0];
    else c = bandColor(attrs, pal, b.s, t);
    ctx.strokeStyle = css(c, attrs?.type === "spiral" ? alpha * 0.5 : alpha);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  if (attrs && attrs.type === "spiral") {
    const strands = Math.max(1, Math.min(8, Math.round(attrs.strands)));
    const rad = attrs.radius * tile * 0.9;
    for (let k = 0; k < strands; k++) {
      for (let i = 1; i <= upTo; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const age = head - b.s;
        const env = Math.min(1, age / 4) * Math.max(0, 1 - age / 60);
        if (env <= 0) continue;
        const nx = -(b.y - a.y);
        const ny = b.x - a.x;
        const nl = Math.hypot(nx, ny) || 1;
        const ph0 =
          a.s * 0.35 - t * attrs.rotationSpeed + (k * Math.PI * 2) / strands;
        const ph1 =
          b.s * 0.35 - t * attrs.rotationSpeed + (k * Math.PI * 2) / strands;
        const o0 = Math.sin(ph0) * rad * env;
        const o1 = Math.sin(ph1) * rad * env;
        const depth = 0.35 + 0.65 * (0.5 + 0.5 * Math.cos(ph1));
        const c = cyc(pal, (k / strands) * pal.length + ph1 / (Math.PI * 2));
        ctx.strokeStyle = css(mix([0, 0, 0], c, depth), env);
        ctx.lineWidth = Math.max(1.5, width * 0.6);
        ctx.beginPath();
        ctx.moveTo(a.x + (nx / nl) * o0, a.y + (ny / nl) * o0);
        ctx.lineTo(b.x + (nx / nl) * o1, b.y + (ny / nl) * o1);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function bombTrailScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  e: Effect | null,
  t: number,
) {
  const tile = Math.max(2.5, Math.min(w, h) / 45);
  landBackground(ctx, w, h, Math.round(tile));
  const attrs =
    e && e.effectType === "nukeTrail"
      ? (e.attributes as TrailEffectAttributes)
      : null;
  const pts = pathPoints(
    (u) => [
      w * (0.06 + 0.88 * u),
      h * (0.85 - Math.sin(u * Math.PI) * 0.62 - u * 0.05),
    ],
    140,
    tile,
  );
  const loop = 2.8;
  const p = (t % loop) / loop;
  const upTo = Math.min(
    pts.length - 1,
    Math.floor(p * 1.15 * (pts.length - 1)),
  );
  trailLine(ctx, pts, upTo, attrs, t, Math.max(2, tile * 0.9), tile);
  const hd = pts[upTo];
  const fl = [
    [255, 255, 255],
    [255, 210, 80],
    [255, 120, 0],
  ][Math.floor(t * 12) % 3] as Rgb;
  ctx.fillStyle = css(fl);
  ctx.shadowColor = css(fl, 0.9);
  ctx.shadowBlur = tile * 3;
  const s = Math.max(4, tile * 2);
  ctx.fillRect(hd.x - s / 2, hd.y - s / 2, s, s);
  ctx.shadowBlur = 0;
}

function shipTrailScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  e: Effect | null,
  t: number,
) {
  const tile = Math.max(2.5, Math.min(w, h) / 45);
  waterBackground(ctx, w, h, Math.round(tile), t);
  const attrs =
    e && e.effectType === "transportShipTrail"
      ? (e.attributes as TrailEffectAttributes)
      : null;
  const pts = pathPoints(
    (u) => [
      w * (0.04 + 0.9 * u),
      h * (0.62 + Math.sin(u * Math.PI * 2) * 0.16 - u * 0.2),
    ],
    140,
    tile,
  );
  const loop = 3.4;
  const p = (t % loop) / loop;
  const upTo = Math.min(pts.length - 1, Math.floor(p * 1.1 * (pts.length - 1)));
  trailLine(ctx, pts, upTo, attrs, t, Math.max(2, tile * 1.1), tile);
  const hd = pts[upTo];
  sprite(ctx, BOAT, hd.x, hd.y, Math.max(2, tile * 1.1), (b) =>
    b === "L" ? PLAYER : darken(PLAYER, 0.55),
  );
}

/**
 * The light-band colour of a unit sprite with effect `e` at sprite diagonal
 * `xy` (0..1) and time `t` (s); null effect = the preview's player green.
 * Also used in game for the submarine skin (SubmarineOverlay.ts).
 */
export function iconColor(e: Effect | null, xy: number, t: number): Rgb {
  if (!e || e.effectType === "nukeExplosion") return PLAYER;
  const a = e.attributes as {
    type: string;
    colors: string[];
    colorSize?: number;
    movementSpeed?: number;
    frequency?: number;
  };
  const pal = palette(a.colors);
  if (a.type === "transition") return cyc(pal, t * (a.frequency ?? 1));
  // The palette spans the icon diagonal once and slides.
  const speed =
    (a.movementSpeed ?? 0) / Math.max(0.5, (a.colorSize ?? 3) * pal.length);
  return cyc(pal, (xy - t * speed) * pal.length);
}

function warshipScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  e: Effect | null,
  t: number,
) {
  const tile = Math.max(3, Math.min(w, h) / 30);
  waterBackground(ctx, w, h, Math.round(tile), t);
  const px = Math.max(3, Math.min(w, h) / 16);
  const cx = w / 2 + Math.sin(t * 0.8) * w * 0.05;
  const cy = h / 2 + Math.sin(t * 1.3) * h * 0.03;
  sprite(ctx, WARSHIP, cx, cy, px, (b, x, y) => {
    const c = iconColor(e, (x + y) / 2, t);
    return b === "L" ? c : darken(c, 0.55);
  });
}

function submarineScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  e: Effect | null,
  t: number,
) {
  const tile = Math.max(3, Math.min(w, h) / 30);
  waterBackground(ctx, w, h, Math.round(tile), t);
  const px = Math.max(3, Math.min(w, h) / 20);
  const cx = w / 2 + Math.sin(t * 0.6) * w * 0.08;
  const cy = h / 2 + Math.sin(t * 1.1) * h * 0.03;
  sprite(ctx, SUBMARINE_SPRITE, cx, cy, px, (b, x, y) => {
    const c = iconColor(e, (x + y) / 2, t);
    return b === "L" ? c : darken(c, 0.55);
  });
}

// The game's own building icons (the atlas StructurePass.ts draws from; art by OpenFront and
// contributors, CC BY-SA 4.0), here as dark glyphs. Null until the image has loaded.
const ICON_PX = 64;
let buildingIcons: HTMLCanvasElement | null = null;
let buildingIconsAsked = false;
function loadBuildingIcons(): void {
  if (buildingIconsAsked) return;
  buildingIconsAsked = true;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = "#0a0e14";
    ctx.fillRect(0, 0, c.width, c.height);
    buildingIcons = c;
  };
  img.onerror = () => (buildingIconsAsked = false);
  img.src = assetUrl("atlases/icon-atlas.png");
}

// In atlas order, with the shapes of structure.frag.glsl: corners (0 = circle), the angle of the
// first corner, and the size of the shape.
const BUILDINGS: readonly { sides: number; rot: number; scale: number }[] = [
  { sides: 0, rot: 0, scale: 1 }, // City
  { sides: 5, rot: -Math.PI / 2, scale: 1.08 }, // Port
  { sides: 6, rot: 0, scale: 1.08 }, // Factory
  { sides: 8, rot: Math.PI / 8, scale: 1 }, // Defense Post
  { sides: 4, rot: Math.PI / 4, scale: 1.25 }, // SAM Launcher
  { sides: 3, rot: -Math.PI / 2, scale: 1.4 }, // Missile Silo
];

function buildingsScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  e: Effect | null,
  t: number,
) {
  loadBuildingIcons();
  const tile = Math.max(3, Math.round(Math.min(w, h) / 40));
  landBackground(ctx, w, h, tile);
  const base = Math.min(w / 9, h / 6.2);
  BUILDINGS.forEach(({ sides, rot, scale }, i) => {
    const cx = w * (0.22 + 0.28 * (i % 3));
    const cy = h * (i < 3 ? 0.27 : 0.73);
    const r = base * scale;
    // gradient fill across the icon diagonal
    const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    for (let k = 0; k <= 4; k++)
      g.addColorStop(k / 4, css(iconColor(e, k / 4, t)));
    ctx.fillStyle = g;
    ctx.strokeStyle = "rgba(10,14,20,.9)";
    ctx.lineWidth = Math.max(1.5, base * 0.12);
    ctx.beginPath();
    if (sides === 0) ctx.arc(cx, cy, r, 0, Math.PI * 2);
    else {
      for (let k = 0; k < sides; k++) {
        const a = rot + (k * 2 * Math.PI) / sides;
        ctx.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
      }
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
    if (buildingIcons) {
      const size = base * 1.45;
      ctx.globalAlpha = 0.9;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(
        buildingIcons,
        i * ICON_PX,
        0,
        ICON_PX,
        ICON_PX,
        cx - size / 2,
        cy - size / 2,
        size,
        size,
      );
      ctx.globalAlpha = 1;
    }
  });
}

function railPath(w: number, h: number) {
  return (u: number): [number, number] => [
    w * (-0.05 + 1.1 * u),
    h * (0.6 - Math.sin(u * Math.PI * 1.2) * 0.22),
  ];
}

function drawRails(
  ctx: CanvasRenderingContext2D,
  pts: { x: number; y: number; s: number }[],
  tile: number,
  color: (s: number) => Rgb,
) {
  ctx.save();
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const nx = -(b.y - a.y);
    const ny = b.x - a.x;
    const nl = Math.hypot(nx, ny) || 1;
    const ox = (nx / nl) * tile * 0.9;
    const oy = (ny / nl) * tile * 0.9;
    const c = color(b.s);
    // ties
    if (i % 3 === 0) {
      ctx.strokeStyle = css(darken(c, 0.45));
      ctx.lineWidth = Math.max(1.5, tile * 0.5);
      ctx.beginPath();
      ctx.moveTo(b.x - ox * 1.5, b.y - oy * 1.5);
      ctx.lineTo(b.x + ox * 1.5, b.y + oy * 1.5);
      ctx.stroke();
    }
    ctx.strokeStyle = css(c);
    ctx.lineWidth = Math.max(1.2, tile * 0.42);
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(a.x + ox * sgn, a.y + oy * sgn);
      ctx.lineTo(b.x + ox * sgn, b.y + oy * sgn);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function trainScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  e: Effect | null,
  t: number,
) {
  const tile = Math.max(3, Math.min(w, h) / 26);
  landBackground(ctx, w, h, Math.round(tile));
  const pts = pathPoints(railPath(w, h), 160, tile);
  drawRails(ctx, pts, tile, () => [150, 156, 166]);
  const total = pts[pts.length - 1].s;
  const attrs = e && e.effectType === "train" ? e.attributes : null;
  const pal = palette(attrs?.colors);
  const loop = 4;
  const headS = ((t % loop) / loop) * (total + 30) - 10;
  const car = tile * 3.2;
  for (let k = 0; k < 5; k++) {
    const s = headS - k * 3.6;
    if (s < 0 || s > total) continue;
    const i = pts.findIndex((p) => p.s >= s);
    const p = pts[Math.max(1, i)];
    const q = pts[Math.max(0, i - 1)];
    const ang = Math.atan2(p.y - q.y, p.x - q.x);
    const c = attrs ? bandColor(attrs, pal, s, t) : PLAYER;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(ang);
    ctx.fillStyle = css(darken(c, 0.5));
    ctx.fillRect(-car / 2 - 1, -tile * 1.15 - 1, car + 2, tile * 2.3 + 2);
    ctx.fillStyle = css(k === 0 ? darken(c, 0.8) : c);
    ctx.fillRect(-car / 2, -tile * 1.15, car, tile * 2.3);
    if (k === 0) {
      ctx.fillStyle = "rgba(255,255,230,.9)";
      ctx.fillRect(car / 2 - tile * 0.6, -tile * 0.35, tile * 0.6, tile * 0.7);
    }
    ctx.restore();
  }
}

function railroadScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  e: Effect | null,
  t: number,
) {
  const tile = Math.max(2.5, Math.min(w, h) / 40);
  landBackground(ctx, w, h, Math.round(tile));
  const attrs = e && e.effectType === "railroad" ? e.attributes : null;
  const pal = palette(attrs?.colors);
  const pts = pathPoints(railPath(w, h), 160, tile);
  drawRails(ctx, pts, tile, (s) =>
    attrs ? bandColor(attrs, pal, s, t) : [235, 240, 245],
  );
  const pts2 = pathPoints(
    (u) => [w * (0.2 + 0.1 * u), h * (1.05 - 1.1 * u)],
    60,
    tile,
  );
  drawRails(ctx, pts2, tile, (s) =>
    attrs ? bandColor(attrs, pal, s + 40, t) : [235, 240, 245],
  );
}

/** Draw one frame of a slot's preview (e = null: the default look). */
export function drawTspEffect(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  slot: string,
  e: Effect | null,
  t: number,
): void {
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  switch (slot) {
    case "atom":
    case "hydro":
    case "mirvWarhead":
      explosionScene(ctx, w, h, e, slot, t);
      break;
    case "nukeTrail":
      bombTrailScene(ctx, w, h, e, t);
      break;
    case "transportShipTrail":
      shipTrailScene(ctx, w, h, e, t);
      break;
    case "warship":
      warshipScene(ctx, w, h, e, t);
      break;
    case "submarine":
      submarineScene(ctx, w, h, e, t);
      break;
    case "structures":
      buildingsScene(ctx, w, h, e, t);
      break;
    case "train":
      trainScene(ctx, w, h, e, t);
      break;
    case "railroad":
      railroadScene(ctx, w, h, e, t);
      break;
    default:
      coastBackground(ctx, w, h, 4, t);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Shared animation loop
// ---------------------------------------------------------------------------

interface Entry {
  slot: string;
  effect: Effect | null;
}
const entries = new Map<HTMLCanvasElement, Entry>();
let raf = 0;
const start = performance.now();

function frame(now: number) {
  raf = 0;
  const t = (now - start) / 1000;
  const vh = window.innerHeight;
  for (const [c, en] of entries) {
    if (!c.isConnected) {
      entries.delete(c);
      continue;
    }
    const r = c.getBoundingClientRect();
    if (r.width === 0 || r.bottom < 0 || r.top > vh) continue;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(r.width * dpr);
    const H = Math.round(r.height * dpr);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const ctx = c.getContext("2d");
    if (!ctx) continue;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTspEffect(ctx, r.width, r.height, en.slot, en.effect, t);
  }
  if (entries.size > 0) raf = requestAnimationFrame(frame);
}

/** Animate a canvas as a preview of `effect` in `slot` until it leaves the page. */
export function animateTspEffect(
  c: HTMLCanvasElement,
  slot: string,
  effect: Effect | null,
): void {
  entries.set(c, { slot, effect });
  if (raf === 0) raf = requestAnimationFrame(frame);
}
