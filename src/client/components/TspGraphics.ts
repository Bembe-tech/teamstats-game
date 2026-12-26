// TeamStats.Pro "Graphics" on the home page (Bembe 2026-12-20): pick a template and the map looks
// that way in the next game. The templates are the game's own graphics presets
// (render/gl/graphics-presets.json plus the player's saved ones); picking one writes the same
// setting as the in-game graphics menu, so both always agree.
import { assetUrl } from "@openfront/shared/AssetUrls";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  BUILTIN_PRESETS,
  migrateLegacyGraphicsSettings,
  stableStringify,
} from "../GraphicsPresets";
import { showInGameConfirm } from "../InGameModal";
import { whenModalLoaded } from "../LazyModals";
import type { GraphicsOverrides } from "../render/gl/GraphicsOverrides";
import defaults from "../render/gl/render-settings.json";
import {
  GRAPHICS_KEY,
  GRAPHICS_PRESETS_KEY,
  USER_SETTINGS_CHANGED_EVENT,
  UserSettings,
} from "../UserSettings";
import { translateText } from "../Utils";

interface Template {
  /** "builtin:<name key>" or "user:<name>". */
  id: string;
  name: string;
  desc: string;
  overrides: GraphicsOverrides;
}

export type Rgb = [number, number, number];
export const hexToRgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

// A small made-up coast, the same one for every template.
const height = (x: number, y: number) =>
  0.5 +
  0.28 * Math.sin(x * 5.1 + 1.2 * Math.sin(y * 4)) +
  0.2 * Math.cos(y * 6.3 + x * 2.4) +
  0.05 * Math.sin(x * 23 + y * 17);
const CITIES: [number, number][] = [
  [0.27, 0.3],
  [0.38, 0.72],
  [0.2, 0.62],
];

const STYLE = `
.tsm-templates{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;margin:16px 0}
.tsm-templates button{display:flex;width:100%;flex-direction:column;gap:3px;padding:0 0 4px;border:0;background:none;color:#edf2f7;text-align:left;cursor:pointer;font:400 13px/1.35 "Inter",sans-serif}
.tsm-templates :is(canvas,img){display:block;width:100%;height:auto;aspect-ratio:256/120;object-fit:cover;margin-bottom:5px;border-radius:6px;outline:2px solid transparent;outline-offset:-2px}
.tsm-templates button:hover :is(canvas,img){outline-color:#4a5b78}
.tsm-templates button[aria-pressed="true"] :is(canvas,img){outline-color:#57e6ff}
.tsm-templates button[aria-pressed="true"] b{color:#57e6ff}
.tsm-templates b{font-size:15px}.tsm-templates span{color:#a3afc2}
.tsm-templates button.tsm-del{padding:8px 0;color:#57e6ff;font-weight:700}
.tsm-more{padding:8px 0;border:0;background:none;color:#57e6ff;font:700 14px/1 "Inter",sans-serif;cursor:pointer}
`;

/** The real-game screenshot of a built-in template, null for a look of the player's own. */
export function templateShot(
  o: GraphicsOverrides,
  size: "" | "-small" = "",
): string | null {
  const key = stableStringify(o);
  const preset = BUILTIN_PRESETS.find(
    (p) => stableStringify(p.overrides) === key,
  );
  if (!preset) return null;
  const name = preset.nameKey.replace("graphics_setting.preset_", "");
  return `images/tsp-home/${name}${size}.webp`;
}

/** Draws a map sample in the template's colours: terrain, two territories and city lights. */
function drawSample(c: HTMLCanvasElement, o: GraphicsOverrides): void {
  const ctx = c.getContext("2d");
  if (!ctx) return;
  const { width: w, height: h } = c;
  const t = { ...defaults.terrain, ...o.terrain };
  const ocean = hexToRgb(t.oceanColor);
  const bands: [number, Rgb][] = [
    [0.56, hexToRgb(t.sandColor)],
    [0.74, hexToRgb(t.plainsColor)],
    [0.88, hexToRgb(t.highlandColor)],
    [9, hexToRgb(t.mountainColor)],
  ];
  const players: Rgb[] =
    o.palette === "teamstats"
      ? [
          [87, 230, 255],
          [255, 61, 219],
        ]
      : o.palette === "colorblind"
        ? [
            [0, 114, 178],
            [213, 94, 0],
          ]
        : [
            [61, 125, 255],
            [235, 70, 150],
          ];
  const alpha =
    o.mapOverlay?.territoryAlpha ?? defaults.mapOverlay.territoryAlpha;
  const sat =
    o.mapOverlay?.territorySaturation ??
    defaults.mapOverlay.territorySaturation;
  const ambient = o.lighting?.ambient ?? 1;
  const owner = (x: number, y: number) =>
    height(x, y) < 0.5
      ? -1
      : x > 0.62
        ? -2
        : y + 0.06 * Math.sin(x * 20) < 0.5
          ? 0
          : 1;
  const img = ctx.createImageData(w, h);
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const x = px / w;
      const y = py / h;
      const z = height(x, y);
      const who = owner(x, y);
      let col = z < 0.5 ? ocean : bands.find(([top]) => z < top)![1];
      if (who >= 0) {
        const p = players[who];
        const grey = (p[0] + p[1] + p[2]) / 3;
        const tint = mixRgb([grey, grey, grey], p, sat);
        const border =
          owner(x + 1.5 / w, y) !== who ||
          owner(x - 1.5 / w, y) !== who ||
          owner(x, y + 1.5 / h) !== who ||
          owner(x, y - 1.5 / h) !== who;
        col = mixRgb(col, tint, border ? 1 : alpha);
      }
      let light = ambient;
      if (ambient < 1) {
        for (const [cx, cy] of CITIES) {
          const d = Math.hypot((x - cx) * (w / h), y - cy);
          light += 0.8 * Math.exp(-d * 11);
        }
      }
      light = Math.min(light, 1.2);
      img.data.set(
        [col[0] * light, col[1] * light, col[2] * light, 255],
        (py * w + px) * 4,
      );
    }
  }
  ctx.putImageData(img, 0, 0);
  for (const [cx, cy] of CITIES) {
    ctx.beginPath();
    ctx.arc(cx * w, cy * h, h * 0.055, 0, 7);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.lineWidth = h * 0.025;
    ctx.strokeStyle = "rgba(8,12,26,.85)";
    ctx.stroke();
  }
}

@customElement("tsp-graphics")
export class TspGraphics extends LitElement {
  /** "bar": one button with the current template. "list": every template.
   *  "settings": the same inside the settings window. */
  @property({ type: String }) view: "bar" | "list" | "settings" = "list";
  @state() private picked: string | null = null;
  private readonly settings = new UserSettings();

  createRenderRoot() {
    return this;
  }

  private onChange = () => this.requestUpdate();

  connectedCallback() {
    super.connectedCallback();
    for (const key of [GRAPHICS_KEY, GRAPHICS_PRESETS_KEY])
      globalThis.addEventListener(
        `${USER_SETTINGS_CHANGED_EVENT}:${key}`,
        this.onChange,
      );
  }

  disconnectedCallback() {
    for (const key of [GRAPHICS_KEY, GRAPHICS_PRESETS_KEY])
      globalThis.removeEventListener(
        `${USER_SETTINGS_CHANGED_EVENT}:${key}`,
        this.onChange,
      );
    super.disconnectedCallback();
  }

  private templates(): Template[] {
    return [
      ...BUILTIN_PRESETS.map((p) => ({
        id: `builtin:${p.nameKey}`,
        name: translateText(p.nameKey),
        desc: translateText(p.descKey),
        overrides: p.overrides,
      })),
      ...Object.entries(this.settings.graphicsPresets()).map(
        ([name, overrides]) => ({
          id: `user:${name}`,
          name,
          desc: translateText("tsp_look.saved_by_you"),
          overrides,
        }),
      ),
    ];
  }

  private current(list: Template[]): Template {
    const now = this.settings.graphicsOverrides();
    const key = stableStringify(now);
    const same = list.filter((t) => stableStringify(t.overrides) === key);
    return (
      same.find((t) => t.id === this.picked) ??
      same[0] ?? {
        id: "custom",
        name: translateText("graphics_setting.preset_custom"),
        desc: "",
        overrides: now,
      }
    );
  }

  private pick(t: Template) {
    // Keeps hand-made settings as a saved template before the first overwrite.
    migrateLegacyGraphicsSettings(this.settings);
    this.picked = t.id;
    this.settings.setGraphicsOverrides(t.overrides);
  }

  private async removeSaved(t: Template) {
    const ok = await showInGameConfirm(
      translateText("graphics_setting.preset_delete_confirm", { name: t.name }),
    );
    if (!ok) return;
    const saved = { ...this.settings.graphicsPresets() };
    delete saved[t.name];
    this.settings.setGraphicsPresets(saved);
  }

  protected updated() {
    const list = this.templates();
    const now = this.current(list);
    // Only the player's own looks are drawn; "custom" has no card in the list.
    const own = list.filter((t) => templateShot(t.overrides) === null);
    this.querySelectorAll("canvas").forEach((c, i) => {
      const o = this.view === "bar" ? now.overrides : own[i].overrides;
      const key = stableStringify(o);
      if (c.dataset.drawn === key) return;
      c.dataset.drawn = key;
      drawSample(c, o);
    });
  }

  /** A crop of the real game, or the drawn sample for the player's own look. */
  private sample(o: GraphicsOverrides, width: number, height: number) {
    const shot = templateShot(o, "-small");
    return shot === null
      ? html`<canvas width=${width} height=${height}></canvas>`
      : html`<img
          src=${assetUrl(shot)}
          alt=""
          width=${width}
          height=${height}
        />`;
  }

  render() {
    const list = this.templates();
    const now = this.current(list);
    if (this.view === "bar")
      return html`${this.sample(now.overrides, 128, 80)}
        <span><b>${translateText("tsp_home.graphics")}</b>${now.name}</span>`;
    const inSettings = this.view === "settings";
    return html`<style>
        ${STYLE}
      </style>
      ${
        inSettings
          ? html`<div class="text-white text-base">
                ${translateText("user_setting.graphics_preset_label")}
              </div>
              <div class="text-white/50 text-sm leading-snug">
                ${translateText("user_setting.graphics_preset_desc")}
              </div>`
          : html`<h2>${translateText("tsp_home.graphics")}</h2>
              <p>${translateText("tsp_look.graphics_intro")}</p>`
      }
      <div class="tsm-templates">
        ${list.map(
          (t) =>
            html`<div>
              <button
                type="button"
                data-template=${t.id}
                aria-pressed=${t.id === now.id ? "true" : "false"}
                @click=${() => this.pick(t)}
              >
                ${this.sample(t.overrides, 256, 120)}
                <b>${t.name}</b>
                <span>${t.desc}</span>
              </button>
              ${t.id.startsWith("user:") ? html`<button type="button" class="tsm-del" @click=${() => this.removeSaved(t)}>${translateText("tsp_common.delete")}</button>` : nothing}
            </div>`,
        )}
      </div>
      ${
        inSettings
          ? nothing
          : html`<button
              type="button"
              class="tsm-more"
              @click=${() =>
                whenModalLoaded("user-setting", () =>
                  (
                    document.querySelector("user-setting") as HTMLElement & {
                      open(args: Record<string, unknown>): void;
                    }
                  ).open({ tab: "graphics" }),
                )}
            >
              ${translateText("tsp_look.all_graphics")}
            </button>`
      }`;
  }
}
