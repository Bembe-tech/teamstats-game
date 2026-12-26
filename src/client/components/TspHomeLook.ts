// TeamStats.Pro "Your look" panel on the home page (Bembe 2026-12-17): the skin (territory pattern
// from the teamstats.pro Skin Gallery) and the cosmetic effects, in plain sight instead of only in
// the "Your Profile" window. Skin: big preview + "Choose skin" (the gallery window of TspProfile.ts,
// event "tsp-open-skins"). Effects: a live preview, every colour set as a one-click swatch (equips
// the whole set) and "All effects" for the per-slot window (TspEffectsPicker). Nothing new is
// stored: the same keys as the profile window, so both stay in step (events "tsp-pattern-change"
// and "tsp-effects-change").
import { findEffectForSlot } from "@openfront/shared/CosmeticSchemas";
import {
  TSP_COSMETICS,
  TSP_EFFECT_LABELS,
  TSP_EFFECT_SLOTS,
  TSP_THEMES,
  TspTheme,
} from "@openfront/shared/TspEffects";
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import {
  drawPattern,
  setTspPatternChoice,
  TSP_PATTERN_EVENT,
  TspGallerySkin,
  tspGallerySkins,
  tspPatternChoice,
} from "../TspPattern";
import { UserSettings } from "../UserSettings";
import { effectSetText } from "../utilities/EffectText";
import { translateText } from "../Utils";
import { animateTspEffect } from "./TspEffectCanvas";
import { tspSelectedEffects, type TspEffectsPicker } from "./TspEffectsPicker";

const STYLE = `
.tsl{position:relative;padding:18px 18px 16px;background:linear-gradient(180deg,rgba(18,26,38,.92),rgba(9,12,18,.95));
  box-shadow:inset 0 0 0 1px rgba(110,168,255,.22),0 16px 44px rgba(0,0,0,.45);
  clip-path:polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px);border-radius:4px}
.tsl::before{content:"";position:absolute;inset:0 0 auto 0;height:2px;background:var(--ts-grad,linear-gradient(90deg,#57e6ff,#b06cff,#ff3ddb))}
.tsl-head{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap}
.tsl-head>div{flex:1;min-width:240px}
.tsl-kicker{font:700 12px/1 "Rajdhani","Inter",sans-serif;letter-spacing:.2em;text-transform:uppercase;color:#57e6ff}
.tsl-title{margin:6px 0 0;font:800 22px/1.1 "Rajdhani","Inter",sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#edf2f7}
.tsl-sub{margin:4px 0 0;color:#8f9bab;font-size:13px}
.tsl-link{padding:8px 12px;border-radius:8px;border:1px solid rgba(110,168,255,.3);background:rgba(110,168,255,.08);color:#cfe6ff;
  font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;cursor:pointer}
.tsl-link:hover{background:rgba(110,168,255,.18)}
.tsl-grid{display:grid;grid-template-columns:1fr;gap:12px}
@media (min-width:760px){.tsl-grid{grid-template-columns:1fr 1.25fr}}
.tsl-card.tsl-skin .tsl-prev{flex:1;min-height:150px}
.tsl-card{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:10px;border:1px solid #232c3c;background:#0b1018;min-width:0}
.tsl-label{display:flex;align-items:center;gap:8px;font:700 11px/1 "Inter",sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#8f9bab}
.tsl-label b{color:#edf2f7;letter-spacing:.04em;text-transform:none;font-size:14px}
.tsl-prev{position:relative;height:112px;flex:none;border-radius:8px;overflow:hidden;background:#111827}
.tsl-prev canvas{display:block;width:100%;height:100%;image-rendering:pixelated}
.tsl-plain{height:100%;display:grid;place-items:center;text-align:center;color:#8f9bab;font-size:12px;
  background:repeating-linear-gradient(45deg,#151d2a 0 10px,#121925 10px 20px)}
.tsl-plain b{display:block;color:#cfd8e3;font-size:13px;margin-bottom:2px}
.tsl-tag{position:absolute;left:8px;bottom:8px;padding:3px 8px;border-radius:6px;background:rgba(5,8,14,.78);color:#edf2f7;font-size:12px;font-weight:700;max-width:calc(100% - 16px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tsl-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.tsl-btn{padding:9px 14px;border-radius:9px;border:0;background:linear-gradient(90deg,#3d7dff,#6a5cff);color:#fff;font-weight:800;font-size:13px;cursor:pointer}
.tsl-btn:hover{filter:brightness(1.12)}
.tsl-ghost{padding:9px 12px;border-radius:9px;border:1px solid #2b3648;background:transparent;color:#cfd8e3;font-weight:700;font-size:13px;cursor:pointer}
.tsl-ghost:hover{background:rgba(255,255,255,.06)}
.tsl-muted{color:#8f9bab;font-size:12px}
.tsl-sets{display:grid;grid-template-columns:repeat(auto-fill,minmax(74px,1fr));gap:6px}
.tsl-set{display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:8px;border:1px solid #232c3c;background:#0f1520;cursor:pointer;color:#cfd8e3;font-size:11px;font-weight:700;text-align:left;min-width:0}
.tsl-set:hover{border-color:#3d4d66;background:#141c2a}
.tsl-set.on{border-color:#f5c542;box-shadow:0 0 0 1px #f5c542 inset;color:#fff}
.tsl-set span.n{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tsl-sw{display:flex;height:8px;border-radius:8px;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
.tsl-sw i{flex:1}
`;

function themeOf(name: string | undefined): TspTheme | undefined {
  const id = name ? TSP_EFFECT_LABELS[name]?.theme : undefined;
  return TSP_THEMES.find((t) => t.id === id);
}

@customElement("tsp-home-look")
export class TspHomeLook extends LitElement {
  @state() private pattern: string | null = tspPatternChoice();
  @state() private skins: TspGallerySkin[] | null = null;
  @state() private effects: Record<string, string> = {};

  createRenderRoot() {
    return this;
  }

  private onPattern = () => (this.pattern = tspPatternChoice());
  private onEffects = () => (this.effects = tspSelectedEffects());

  connectedCallback() {
    super.connectedCallback();
    this.effects = tspSelectedEffects();
    window.addEventListener(TSP_PATTERN_EVENT, this.onPattern);
    window.addEventListener("tsp-effects-change", this.onEffects);
    // The profile window may also change these keys (settings sync, import).
    window.addEventListener("storage", this.onPattern);
    void tspGallerySkins().then((s) => (this.skins = s));
  }

  disconnectedCallback() {
    window.removeEventListener(TSP_PATTERN_EVENT, this.onPattern);
    window.removeEventListener("tsp-effects-change", this.onEffects);
    window.removeEventListener("storage", this.onPattern);
    super.disconnectedCallback();
  }

  protected updated() {
    const pc = this.querySelector<HTMLCanvasElement>("canvas[data-tsl-skin]");
    const skin = this.currentSkin();
    const key =
      skin && pc ? `${skin.pattern}|${pc.clientWidth}x${pc.clientHeight}` : "";
    if (pc && skin && pc.dataset.drawn !== key) {
      pc.dataset.drawn = key;
      // canvas pixels = its size on screen, so the pattern is not stretched
      pc.width = Math.max(1, pc.clientWidth);
      pc.height = Math.max(1, pc.clientHeight);
      drawPattern(pc, skin.code, skin.primary, skin.secondary);
    }
    const fc = this.querySelector<HTMLCanvasElement>("canvas[data-tsl-fx]");
    if (fc) {
      const name = this.effects.atom ?? "";
      if (fc.dataset.bound !== name) {
        fc.dataset.bound = name;
        animateTspEffect(
          fc,
          "atom",
          name
            ? (findEffectForSlot(TSP_COSMETICS, "atom", name) ?? null)
            : null,
        );
      }
    }
  }

  private currentSkin(): TspGallerySkin | null {
    return this.skins?.find((s) => s.pattern === this.pattern) ?? null;
  }

  private equipSet(t: TspTheme) {
    new UserSettings().setSelectedEffects({ ...t.effects });
    this.effects = tspSelectedEffects();
    window.dispatchEvent(
      new CustomEvent("tsp-effects-change", {
        detail: { effects: { ...this.effects } },
      }),
    );
  }

  private clearEffects() {
    new UserSettings().setSelectedEffects({});
    this.effects = {};
    window.dispatchEvent(
      new CustomEvent("tsp-effects-change", { detail: { effects: {} } }),
    );
  }

  private wearsSet(t: TspTheme): boolean {
    return TSP_EFFECT_SLOTS.every(
      ({ slot }) => this.effects[slot] === t.effects[slot],
    );
  }

  private skinCard() {
    const skin = this.currentSkin();
    const name = skin
      ? skin.name
      : this.pattern
        ? this.skins === null
          ? translateText("tsp_common.loading")
          : translateText("tsp_look.your_skin")
        : null;
    return html`<div class="tsl-card tsl-skin">
      <div class="tsl-label">
        ${translateText("tsp_look.skin")}
        <b>${name ?? translateText("tsp_look.plain")}</b>
      </div>
      <div class="tsl-prev">
        ${
          skin
            ? html`<canvas data-tsl-skin width="440" height="224"></canvas> ${
                  skin.owner
                    ? html`<span class="tsl-tag"
                        >${translateText("tsp_look.by", { name: skin.owner })}${
                          skin.rating
                            ? html` · ★ ${skin.rating.toFixed(1)}`
                            : nothing
                        }</span
                      >`
                    : nothing
                }`
            : html`<div class="tsl-plain">
                <div>
                  <b
                    >${this.pattern ? translateText("tsp_look.skin_chosen") : translateText("tsp_look.no_skin_yet")}</b
                  >
                  ${
                    this.pattern
                      ? translateText("tsp_look.preview_needs")
                      : translateText("tsp_look.one_colour")
                  }
                </div>
              </div>`
        }
      </div>
      <div class="tsl-row">
        <button
          type="button"
          class="tsl-btn"
          @click=${() =>
            window.dispatchEvent(
              new CustomEvent("tsp-open-skins", { detail: { reload: false } }),
            )}
        >
          ${translateText("tsp_look.choose_skin")}
        </button>
        ${
          this.pattern
            ? html`<button
                type="button"
                class="tsl-ghost"
                @click=${() => setTspPatternChoice(null)}
              >
                ${translateText("tsp_common.remove")}
              </button>`
            : nothing
        }
        <span class="tsl-muted">${translateText("tsp_look.free_gallery")}</span>
      </div>
    </div>`;
  }

  private effectsCard() {
    const n = Object.keys(this.effects).length;
    const whole = TSP_THEMES.find((t) => this.wearsSet(t));
    const atomTheme = themeOf(this.effects.atom);
    return html`<div class="tsl-card">
      <div class="tsl-label">
        ${translateText("tsp_look.effects_sets")}
        <b
          >${
            whole
              ? translateText("tsp_look.set_name", { name: whole.name })
              : n === 0
                ? translateText("tsp_look.default")
                : translateText("tsp_look.mixed", {
                    n,
                    all: TSP_EFFECT_SLOTS.length,
                  })
          }</b
        >
      </div>
      <div class="tsl-prev" style="height:112px">
        <canvas data-tsl-fx></canvas>
        <span class="tsl-tag"
          >${translateText("tsp_look.atom_bomb")} ·
          ${atomTheme ? atomTheme.name : translateText("tsp_look.default")}</span
        >
      </div>
      <div class="tsl-sets">
        ${TSP_THEMES.map(
          (t) =>
            html`<button
              type="button"
              class="tsl-set ${this.wearsSet(t) ? "on" : ""}"
              title=${translateText("tsp_look.wear_whole", { name: t.name, desc: effectSetText(t.id) ?? t.desc })}
              @click=${() => this.equipSet(t)}
            >
              <span class="tsl-sw"
                >${t.colors.map((c) => html`<i style="background:${c}"></i>`)}</span
              >
              <span class="n">${t.name}</span>
            </button>`,
        )}
      </div>
      <div class="tsl-row">
        <button
          type="button"
          class="tsl-btn"
          @click=${() =>
            this.querySelector<TspEffectsPicker>(
              "tsp-effects-picker",
            )?.openWindow()}
        >
          ${translateText("tsp_look.all_effects")}
        </button>
        ${
          n > 0
            ? html`<button
                type="button"
                class="tsl-ghost"
                @click=${() => this.clearEffects()}
              >
                ${translateText("tsp_look.reset")}
              </button>`
            : nothing
        }
        <span class="tsl-muted">${translateText("tsp_look.click_set")}</span>
      </div>
      <tsp-effects-picker bare></tsp-effects-picker>
    </div>`;
  }

  render() {
    return html`<style>
        ${STYLE}
      </style>
      <section class="tsl">
        <div class="tsl-head">
          <div>
            <div class="tsl-kicker">${translateText("tsp_look.your_look")}</div>
            <h3 class="tsl-title">${translateText("tsp_look.skin_effects")}</h3>
            <p class="tsl-sub">${translateText("tsp_look.home_intro")}</p>
          </div>
          <button
            type="button"
            class="tsl-link"
            @click=${() => window.dispatchEvent(new CustomEvent("tsp-open-profile"))}
          >
            ${translateText("tsp_look.profile_settings")}
          </button>
        </div>
        <div class="tsl-grid">${this.skinCard()} ${this.effectsCard()}</div>
      </section>`;
  }
}
