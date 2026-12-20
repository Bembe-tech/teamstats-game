// TeamStats.Pro home page background (Bembe 2026-12-20): a made-up map with cities, rails, trains
// and ships, coloured like the chosen graphics template (TspGraphics.ts), so a pick shows at once.
// Every built-in template has a screenshot of a real game in that look (images/tsp-home/, all of the
// same moment; retake them when a template changes). Before anything is picked the drawn neon
// picture shows. A look the player tuned by hand has no screenshot, so it is painted here from TspHomeMapData.png, one pixel per tile: red = who owns it (0 = sea),
// green = height, blue = distance from the shore (tens: a territory border).
import { assetUrl } from "@openfront/shared/AssetUrls";
import { html, LitElement } from "lit";
import { customElement, state } from "lit/decorators.js";
import { stableStringify } from "../GraphicsPresets";
import type { GraphicsOverrides } from "../render/gl/GraphicsOverrides";
import defaults from "../render/gl/render-settings.json";
import {
  GRAPHICS_KEY,
  USER_SETTINGS_CHANGED_EVENT,
  UserSettings,
} from "../UserSettings";
import { hexToRgb, mixRgb, type Rgb, templateShot } from "./TspGraphics";

const PLAYERS: Rgb[] = [
  [40, 190, 215],
  [47, 99, 240],
  [150, 90, 235],
  [235, 60, 170],
  [80, 140, 255],
];
const PLAYERS_COLORBLIND: Rgb[] = [
  [86, 180, 233],
  [0, 114, 178],
  [204, 121, 167],
  [213, 94, 0],
  [0, 158, 115],
];

const STYLE = `
tsp-home-background{display:contents}
.tsm-bg{position:fixed;inset:0;z-index:-1;pointer-events:none;background:#070a14 center/cover no-repeat}
.tsm-bg canvas{display:none;width:100%;height:100%;object-fit:cover}
.tsm-bg.painted canvas{display:block}
.tsm-bg::after{content:"";position:absolute;inset:0;
  background:linear-gradient(90deg,#070a14 0 24%,rgba(7,10,20,.8) 35%,rgba(7,10,20,0) 56%),linear-gradient(0deg,#070a14 0 8%,transparent 20%)}
.tsm-bg:is(.painted,.shot)::after{background:linear-gradient(90deg,#070a14 0 30%,rgba(7,10,20,.86) 42%,rgba(7,10,20,0) 64%),linear-gradient(0deg,#070a14 0 8%,transparent 20%)}
body.page-open .tsm-bg::after{background:rgba(7,10,20,.25)}
@media (max-width:1023px){
  .tsm-bg::after{background:linear-gradient(90deg,rgba(7,10,20,.88) 40%,rgba(7,10,20,.5))}
  .tsm-bg:is(.painted,.shot)::after{background:linear-gradient(90deg,rgba(7,10,20,.86) 50%,rgba(7,10,20,.68))}
}
`;

function loadImage(path: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`${path} did not load`));
    img.src = assetUrl(path);
  });
}

interface MapArt {
  tiles: ImageData;
  units: HTMLImageElement;
}
let art: Promise<MapArt> | null = null;
function loadArt(): Promise<MapArt> {
  art ??= Promise.all([
    loadImage("images/TspHomeMapData.png"),
    loadImage("images/TspHomeMapUnits.webp"),
  ]).then(
    ([data, units]) => {
      const c = document.createElement("canvas");
      c.width = data.naturalWidth;
      c.height = data.naturalHeight;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(data, 0, 0);
      return { tiles: ctx.getImageData(0, 0, c.width, c.height), units };
    },
    (err) => {
      art = null; // try again at the next pick
      throw err;
    },
  );
  return art;
}

function paint(
  canvas: HTMLCanvasElement,
  { tiles, units }: MapArt,
  o: GraphicsOverrides,
): void {
  const { width: w, height: h, data } = tiles;
  const terrain = { ...defaults.terrain, ...o.terrain };
  const overlay = { ...defaults.mapOverlay, ...o.mapOverlay };
  const ocean = hexToRgb(terrain.oceanColor);
  const sand = hexToRgb(terrain.sandColor);
  const plains = hexToRgb(terrain.plainsColor);
  const highland = hexToRgb(terrain.highlandColor);
  const mountain = hexToRgb(terrain.mountainColor);
  const players = (
    o.palette === "colorblind" ? PLAYERS_COLORBLIND : PLAYERS
  ).map((p) => {
    const grey = (p[0] + p[1] + p[2]) / 3;
    return mixRgb([grey, grey, grey], p, overlay.territorySaturation);
  });

  const small = document.createElement("canvas");
  small.width = w;
  small.height = h;
  const sctx = small.getContext("2d")!;
  const out = sctx.createImageData(w, h);
  for (let i = 0; i < data.length; i += 4) {
    const owner = Math.round(data[i] / 40) - 1;
    const z = data[i + 1] / 255;
    const shore = Math.floor(data[i + 2] / 80);
    const border = data[i + 2] % 80 >= 5;
    let col: Rgb;
    if (owner < 0) {
      col = mixRgb(ocean, [255, 255, 255], [0.14, 0.08, 0.04, 0][shore] ?? 0);
    } else {
      const land =
        z < 0.36 ? sand : z < 0.56 ? plains : z < 0.68 ? highland : mountain;
      const player = players[owner % players.length];
      col = border
        ? mixRgb(player, [0, 0, 0], 0.2)
        : // A bit thinner than in a game, where most land is still unclaimed:
          // the template's terrain has to show through.
          mixRgb(land, player, overlay.territoryAlpha * 0.7);
    }
    out.data[i] = col[0];
    out.data[i + 1] = col[1];
    out.data[i + 2] = col[2];
    out.data[i + 3] = 255;
  }
  sctx.putImageData(out, 0, 0);

  canvas.width = units.naturalWidth;
  canvas.height = units.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
  const ambient = o.lighting?.ambient ?? 1;
  if (ambient < 1) {
    ctx.fillStyle = `rgba(0,0,0,${1 - ambient})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // City and train lights. (Safari has no canvas filter: no halo there.)
    if ("filter" in ctx) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = Math.min(1, 1.3 - ambient);
      ctx.filter = "blur(36px)";
      ctx.drawImage(units, 0, 0);
      ctx.drawImage(units, 0, 0);
      ctx.restore();
    }
  }
  ctx.drawImage(units, 0, 0);
}

@customElement("tsp-home-background")
export class TspHomeBackground extends LitElement {
  private readonly settings = new UserSettings();
  private drawn = "";
  @state() private show: "neon" | "shot" | "painted" = "neon";
  @state() private shot = "images/TspHomeBackground.webp";

  createRenderRoot() {
    return this;
  }

  private readonly refresh = () => void this.repaint();

  connectedCallback() {
    super.connectedCallback();
    globalThis.addEventListener(
      `${USER_SETTINGS_CHANGED_EVENT}:${GRAPHICS_KEY}`,
      this.refresh,
    );
    void this.updateComplete.then(this.refresh);
  }

  disconnectedCallback() {
    globalThis.removeEventListener(
      `${USER_SETTINGS_CHANGED_EVENT}:${GRAPHICS_KEY}`,
      this.refresh,
    );
    super.disconnectedCallback();
  }

  private async repaint() {
    // The in-game graphics sliders change the same setting many times a
    // second; nothing to paint while the home page is not on screen.
    if (document.body.classList.contains("in-game")) return;
    const overrides = this.settings.graphicsOverrides();
    const look = stableStringify(overrides);
    if (look === this.drawn) return;
    this.drawn = look;
    const untouched = localStorage.getItem(GRAPHICS_KEY) === null;
    if (untouched) {
      this.show = "neon";
      return;
    }
    try {
      const shot = templateShot(overrides);
      if (shot !== null) {
        await loadImage(shot); // swap only once it is here, without a flash
        if (this.drawn !== look) return;
        this.shot = shot;
        this.show = "shot";
        return;
      }
      const loaded = await loadArt();
      if (this.drawn !== look) return; // a newer pick is on its way
      const canvas = this.querySelector("canvas");
      if (!canvas) return;
      paint(canvas, loaded, overrides);
      this.show = "painted";
    } catch (err) {
      console.warn("home background:", err);
      this.drawn = "";
      this.show = "neon";
    }
  }

  render() {
    return html`<style>
        ${STYLE}
      </style>
      <div
        class="tsm-bg ${this.show}"
        style="background-image:url('${assetUrl(this.show === "shot" ? this.shot : "images/TspHomeBackground.webp")}')"
      >
        <canvas></canvas>
      </div>`;
  }
}
