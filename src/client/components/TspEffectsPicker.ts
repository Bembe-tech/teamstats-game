// TeamStats.Pro: picker for our own cosmetic effects (src/core/TspEffects.ts). One row per slot
// (atom explosion, hydrogen explosion, MIRV, bomb trail, ship trail, warships, buildings, trains,
// rails) with an animated preview per effect and "None". The choice is saved in this browser
// (UserSettings, like the rest of the look) and sent with the next join; in the lobby's
// "Your Profile and settings" tab it goes with Save. Fires "tsp-effects-change" on each pick.
// Inline styles: it sits both in the home profile window (inline-styled) and in the lobby tab.
import { html, LitElement, nothing, TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { Effect, isNukeExplosionEffect } from "../../core/CosmeticSchemas";
import { UserSettings } from "../../core/game/UserSettings";
import {
  TSP_EFFECT_LABELS,
  TSP_EFFECT_SLOTS,
  tspEffectsForSlot,
} from "../../core/TspEffects";
import "./EffectPreview";

/** The saved selection, keeping only slots/names our catalog still has. */
export function tspSelectedEffects(): Record<string, string> {
  const saved = new UserSettings().getSelectedEffects();
  const out: Record<string, string> = {};
  for (const { slot } of TSP_EFFECT_SLOTS) {
    const name = saved[slot];
    if (name && tspEffectsForSlot(slot).some((e) => e.name === name))
      out[slot] = name;
  }
  return out;
}

@customElement("tsp-effects-picker")
export class TspEffectsPicker extends LitElement {
  // Dark card background for the previews; the lobby tab and the profile window differ a bit.
  @property({ type: String }) tile = "#0b1018";
  @state() private picked: Record<string, string> = {};

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.picked = tspSelectedEffects();
  }

  private pick(slot: string, name: string | undefined) {
    new UserSettings().setSelectedEffectName(slot, name);
    this.picked = tspSelectedEffects();
    this.dispatchEvent(
      new CustomEvent("tsp-effects-change", {
        detail: { effects: { ...this.picked } },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private preview(e: Effect): TemplateResult {
    if (isNukeExplosionEffect(e)) {
      return e.attributes.type === "shockwave"
        ? html`<shockwave-swatch
            style="display:block;width:100%;height:100%"
            .explosion=${e.attributes}
          ></shockwave-swatch>`
        : html`<sparkles-swatch
            style="display:block;width:100%;height:100%"
            .explosion=${e.attributes}
          ></sparkles-swatch>`;
    }
    return html`<effect-scene
      style="display:block;width:100%;height:100%"
      .effect=${e}
    ></effect-scene>`;
  }

  private tileButton(slot: string, e: Effect | null): TemplateResult {
    const on = (this.picked[slot] ?? null) === (e?.name ?? null);
    const label = e ? (TSP_EFFECT_LABELS[e.name]?.name ?? e.name) : "None";
    const desc = e ? (TSP_EFFECT_LABELS[e.name]?.desc ?? "") : "";
    return html`<button
      type="button"
      title=${desc ? `${label}: ${desc}` : label}
      @click=${() => this.pick(slot, e?.name)}
      style="flex:none;width:112px;padding:6px;border-radius:10px;cursor:pointer;text-align:left;color:#edf2f7;background:${on
        ? "rgba(56,189,248,.15)"
        : "rgba(0,0,0,.3)"};border:2px solid ${on
        ? "#38bdf8"
        : "rgba(255,255,255,.1)"}"
    >
      <div
        style="width:100%;height:62px;border-radius:7px;overflow:hidden;background:${this
          .tile};display:grid;place-items:center;color:#8f9bab;font-size:11px"
      >
        ${e ? this.preview(e) : "default"}
      </div>
      <div
        style="margin-top:4px;font-size:11.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
      >
        ${label}
      </div>
    </button>`;
  }

  render() {
    return html`<div style="display:flex;flex-direction:column;gap:10px">
      ${TSP_EFFECT_SLOTS.map(({ slot, label }) => {
        const effects = tspEffectsForSlot(slot);
        if (effects.length === 0) return nothing;
        const cur = this.picked[slot];
        return html`<div>
          <div
            style="display:flex;gap:8px;align-items:baseline;font-size:12px;margin-bottom:4px"
          >
            <b style="color:#cbd5e1">${label}</b>
            <span style="color:#8f9bab"
              >${cur ? (TSP_EFFECT_LABELS[cur]?.name ?? cur) : "default"}</span
            >
          </div>
          <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:2px">
            ${this.tileButton(slot, null)}
            ${effects.map((e) => this.tileButton(slot, e))}
          </div>
        </div>`;
      })}
      <div style="color:#8f9bab;font-size:11.5px;line-height:1.5">
        TeamStats effects are free for everyone and only change the look. Others
        see your effects too. Buildings show theirs when you hover the
        territory.
      </div>
    </div>`;
  }
}
