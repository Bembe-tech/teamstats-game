// TeamStats.Pro: picker for our own cosmetic effects (src/core/TspEffects.ts).
// In the page it is a compact summary (what you wear + "Choose effects"); the button opens a
// big window: colour sets on top ("Equip set" puts one set on every slot), then a slot list on
// the left and, on the right, a large live preview plus a card for every set in that slot.
// Previews are animated canvases (TspEffectCanvas.ts). The choice is saved in this browser
// (UserSettings, like the rest of the look) and sent with the next join; in the lobby's
// "Your Profile and settings" tab it goes with Save. Fires "tsp-effects-change" on each pick.
// Inline styles: it sits both in the home profile window (inline-styled) and in the lobby tab.
import { Effect, findEffectForSlot } from "@openfront/shared/CosmeticSchemas";
import {
  TSP_COSMETICS,
  TSP_EFFECT_LABELS,
  TSP_EFFECT_SLOTS,
  TSP_THEMES,
  TspTheme,
} from "@openfront/shared/TspEffects";
import { html, LitElement, nothing, TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { UserSettings } from "../UserSettings";
import { effectSetText, effectSlotText } from "../utilities/EffectText";
import { translateText } from "../Utils";
import { animateTspEffect } from "./TspEffectCanvas";

/** The saved selection, keeping only slots/names our catalog still has. */
export function tspSelectedEffects(): Record<string, string> {
  const saved = new UserSettings().getSelectedEffects();
  const out: Record<string, string> = {};
  for (const { slot } of TSP_EFFECT_SLOTS) {
    const name = saved[slot];
    if (name && findEffectForSlot(TSP_COSMETICS, slot, name)) out[slot] = name;
  }
  return out;
}

function effectFor(slot: string, name: string | undefined): Effect | null {
  return name ? (findEffectForSlot(TSP_COSMETICS, slot, name) ?? null) : null;
}

function themeOf(name: string | undefined): TspTheme | undefined {
  const id = name ? TSP_EFFECT_LABELS[name]?.theme : undefined;
  return TSP_THEMES.find((t) => t.id === id);
}

function swatch(colors: string[], h = 8): TemplateResult {
  return html`<div
    style="display:flex;height:${h}px;border-radius:${h}px;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)"
  >
    ${colors.map((c) => html`<span style="flex:1;background:${c}"></span>`)}
  </div>`;
}

const GOLD = "#f5c542";
const ACCENT = "#38bdf8";

@customElement("tsp-effects-picker")
export class TspEffectsPicker extends LitElement {
  // Only the window, no summary in the page (the home "Your look" panel has its own).
  @property({ type: Boolean }) bare = false;
  @state() private picked: Record<string, string> = {};
  @state() private open = false;
  @state() private tab = TSP_EFFECT_SLOTS[0].slot;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.picked = tspSelectedEffects();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener("keydown", this.onKey, true);
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && this.open) {
      e.stopPropagation();
      this.close();
    }
  };

  /** Opens the big effects window (from the home "Your look" panel). */
  public openWindow() {
    this.show();
  }

  private show() {
    this.picked = tspSelectedEffects();
    this.open = true;
    document.addEventListener("keydown", this.onKey, true);
  }

  private close() {
    this.open = false;
    document.removeEventListener("keydown", this.onKey, true);
  }

  private save(next: Record<string, string>) {
    new UserSettings().setSelectedEffects(next);
    this.picked = tspSelectedEffects();
    this.dispatchEvent(
      new CustomEvent("tsp-effects-change", {
        detail: { effects: { ...this.picked } },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private pick(slot: string, name: string | undefined) {
    const next = { ...this.picked };
    if (name === undefined) delete next[slot];
    else next[slot] = name;
    this.save(next);
  }

  private equipSet(t: TspTheme) {
    this.save({ ...t.effects });
  }

  private wearsSet(t: TspTheme): boolean {
    return TSP_EFFECT_SLOTS.every(
      ({ slot }) => this.picked[slot] === t.effects[slot],
    );
  }

  protected updated() {
    // (Re)attach every preview canvas to the shared animation loop.
    this.querySelectorAll<HTMLCanvasElement>("canvas[data-fx-slot]").forEach(
      (c) => {
        const slot = c.dataset.fxSlot!;
        const raw = c.dataset.fxName ?? "";
        const name = raw === "" ? undefined : raw;
        const key = `${slot}|${name ?? ""}`;
        if (c.dataset.fxBound === key) return;
        c.dataset.fxBound = key;
        animateTspEffect(c, slot, effectFor(slot, name));
      },
    );
  }

  private canvas(slot: string, name: string | undefined, h: number) {
    return html`<canvas
      data-fx-slot=${slot}
      data-fx-name=${name ?? ""}
      style="display:block;width:100%;height:${h}px"
    ></canvas>`;
  }

  // ---- in the page -------------------------------------------------------

  private summary() {
    const n = Object.keys(this.picked).length;
    const sets = [
      ...new Set(
        Object.values(this.picked)
          .map((nm) => themeOf(nm))
          .filter((t): t is TspTheme => t !== undefined),
      ),
    ];
    const whole = TSP_THEMES.find((t) => this.wearsSet(t));
    return html`<div
      style="display:flex;align-items:center;gap:12px;padding:10px;border-radius:12px;border:1px solid #232c3c;background:#0b1018"
    >
      <div
        style="width:96px;height:60px;flex:none;border-radius:8px;overflow:hidden;background:#111827"
      >
        ${this.canvas("atom", this.picked.atom, 60)}
      </div>
      <div style="flex:1;min-width:0">
        <b style="color:#edf2f7"
          >${
            whole
              ? translateText("tsp_look.set_name", { name: whole.name })
              : n === 0
                ? translateText("tsp_look.effects_default")
                : translateText("tsp_look.effects_on", {
                    n,
                    all: TSP_EFFECT_SLOTS.length,
                  })
          }</b
        >
        <div style="color:#8f9bab;font-size:12.5px;line-height:1.5">
          ${
            sets.length > 0
              ? html`<div
                  style="display:flex;gap:6px;margin:4px 0;flex-wrap:wrap"
                >
                  ${sets
                    .slice(0, 4)
                    .map(
                      (t) =>
                        html`<div style="width:44px" title=${t.name}>
                          ${swatch(t.colors, 6)}
                        </div>`,
                    )}
                </div>`
              : nothing
          }
          ${translateText("tsp_look.sets_free", { n: TSP_THEMES.length })}
        </div>
      </div>
      <button
        type="button"
        style="padding:10px 14px;border-radius:10px;border:0;background:#3d7dff;color:#fff;font-weight:800;cursor:pointer"
        @click=${() => this.show()}
      >
        ${translateText("tsp_look.choose_effects")}
      </button>
    </div>`;
  }

  // ---- the window --------------------------------------------------------

  private setCard(t: TspTheme) {
    const on = this.wearsSet(t);
    return html`<div
      style="flex:none;width:168px;padding:10px;border-radius:14px;background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.02));border:2px solid ${
        on ? GOLD : "rgba(255,255,255,.08)"
      };display:flex;flex-direction:column;gap:8px"
    >
      ${swatch(t.colors, 12)}
      <div>
        <div style="font-weight:800;font-size:13.5px;color:#f1f5f9">
          ${t.name}
        </div>
        <div
          style="font-size:11.5px;color:#8f9bab;line-height:1.35;min-height:31px"
        >
          ${effectSetText(t.id) ?? t.desc}
        </div>
      </div>
      <button
        type="button"
        @click=${() => this.equipSet(t)}
        style="padding:7px 10px;border-radius:9px;cursor:pointer;font-weight:800;font-size:12px;border:0;background:${
          on ? GOLD : "#1f2a3c"
        };color:${on ? "#1a1300" : "#e2e8f0"}"
      >
        ${on ? translateText("tsp_look.equipped") : translateText("tsp_look.equip_set")}
      </button>
    </div>`;
  }

  private slotTab(s: (typeof TSP_EFFECT_SLOTS)[number]) {
    const on = s.slot === this.tab;
    const cur = this.picked[s.slot];
    const t = themeOf(cur);
    return html`<button
      type="button"
      @click=${() => (this.tab = s.slot)}
      style="display:flex;flex-direction:column;gap:5px;text-align:left;padding:9px 11px;border-radius:11px;cursor:pointer;color:#e2e8f0;border:1px solid ${
        on ? ACCENT : "transparent"
      };background:${on ? "rgba(56,189,248,.12)" : "rgba(255,255,255,.03)"}"
    >
      <span style="font-weight:800;font-size:12.5px"
        >${effectSlotText(s.slot)?.short ?? s.short}</span
      >
      <span style="font-size:11px;color:#8f9bab"
        >${t ? t.name : translateText("tsp_look.default")}</span
      >
      ${t ? swatch(t.colors, 4) : nothing}
    </button>`;
  }

  private optionCard(slot: string, t: TspTheme | null) {
    const name = t ? t.effects[slot] : undefined;
    const on = (this.picked[slot] ?? undefined) === name;
    return html`<button
      type="button"
      @click=${() => this.pick(slot, name)}
      style="position:relative;padding:0;border-radius:13px;overflow:hidden;cursor:pointer;text-align:left;background:#0b1018;border:2px solid ${
        on ? ACCENT : "rgba(255,255,255,.08)"
      };box-shadow:${on ? "0 0 0 3px rgba(56,189,248,.18)" : "none"}"
    >
      ${this.canvas(slot, name, 104)}
      <div style="padding:8px 10px 10px">
        <div
          style="display:flex;align-items:center;justify-content:space-between;gap:6px"
        >
          <span style="font-weight:800;font-size:12.5px;color:#f1f5f9"
            >${t ? t.name : translateText("tsp_look.default")}</span
          >
          ${
            on
              ? html`<span
                  style="font-size:10px;font-weight:800;color:#0b1018;background:${ACCENT};border-radius:99px;padding:2px 7px"
                  >${translateText("tsp_look.on")}</span
                >`
              : nothing
          }
        </div>
        <div style="margin-top:6px">
          ${
            t
              ? swatch(t.colors, 5)
              : html`<div style="font-size:11px;color:#8f9bab">
                  ${translateText("tsp_look.standard_look")}
                </div>`
          }
        </div>
      </div>
    </button>`;
  }

  private window() {
    const s =
      TSP_EFFECT_SLOTS.find((x) => x.slot === this.tab) ?? TSP_EFFECT_SLOTS[0];
    const cur = this.picked[s.slot];
    const curTheme = themeOf(cur);
    return html`<div
      style="position:fixed;inset:0;z-index:10050;background:rgba(3,5,10,.78);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:14px"
      @click=${(e: Event) => {
        if (e.target === e.currentTarget) this.close();
      }}
    >
      <div
        style="width:min(1120px,100%);max-height:94vh;display:flex;flex-direction:column;border-radius:20px;overflow:hidden;background:radial-gradient(1200px 400px at 20% -10%,rgba(61,125,255,.18),transparent),linear-gradient(180deg,#121a26,#080b11);border:1px solid rgba(110,168,255,.25);box-shadow:0 30px 90px rgba(0,0,0,.6);color:#edf2f7;font:14px Inter,system-ui,sans-serif"
      >
        <div
          style="display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid rgba(255,255,255,.07)"
        >
          <div style="flex:1">
            <div style="font-size:20px;font-weight:900;letter-spacing:.01em">
              ${translateText("tsp_look.effects")}
            </div>
            <div style="font-size:12.5px;color:#8f9bab">
              ${translateText("tsp_look.effects_intro")}
            </div>
          </div>
          <button
            type="button"
            @click=${() => this.save({})}
            style="padding:8px 12px;border-radius:10px;border:1px solid #2c3949;background:#101721;color:#cbd5e1;font-weight:700;cursor:pointer;font-size:12px"
          >
            ${translateText("tsp_look.reset_all")}
          </button>
          <button
            type="button"
            @click=${() => this.close()}
            style="padding:8px 16px;border-radius:10px;border:0;background:#3d7dff;color:#fff;font-weight:800;cursor:pointer"
          >
            ${translateText("tsp_common.done")}
          </button>
        </div>
        <div style="overflow:auto;padding:16px 20px 20px">
          <div
            style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#8f9bab;margin-bottom:8px"
          >
            ${translateText("tsp_look.colour_sets")}
          </div>
          <div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:8px">
            ${TSP_THEMES.map((t) => this.setCard(t))}
          </div>

          <div style="display:flex;gap:16px;margin-top:14px;flex-wrap:wrap">
            <div
              style="flex:0 0 170px;display:flex;flex-direction:column;gap:6px;min-width:150px"
            >
              <div
                style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#8f9bab"
              >
                ${translateText("tsp_look.effect")}
              </div>
              ${TSP_EFFECT_SLOTS.map((x) => this.slotTab(x))}
            </div>
            <div style="flex:1;min-width:280px">
              <div
                style="border-radius:16px;overflow:hidden;border:1px solid rgba(255,255,255,.1);background:#0b1018"
              >
                ${this.canvas(s.slot, cur, 230)}
                <div
                  style="display:flex;align-items:center;gap:10px;padding:10px 14px"
                >
                  <div style="flex:1">
                    <div style="font-weight:900;font-size:15px">
                      ${effectSlotText(s.slot)?.label ?? s.label}
                    </div>
                    <div style="font-size:12px;color:#8f9bab">
                      ${curTheme ? curTheme.name : translateText("tsp_look.default_look")}
                    </div>
                  </div>
                  <div style="width:120px">
                    ${curTheme ? swatch(curTheme.colors, 8) : nothing}
                  </div>
                </div>
              </div>
              <div
                style="display:grid;gap:10px;margin-top:12px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr))"
              >
                ${this.optionCard(s.slot, null)}
                ${TSP_THEMES.map((t) => this.optionCard(s.slot, t))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }

  render() {
    return html`${this.bare ? nothing : this.summary()}${this.open ? this.window() : nothing}`;
  }
}
