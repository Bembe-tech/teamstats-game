// TeamStats.Pro "Commanders & Buffs" (created by Zilka): in-game panel.
// Pick a commander (big cards). Your buffs and the ultimate are in ZilkaBar.ts,
// the buff sites with their timers on the map (ZilkaOverlay.ts). Rules:
// engine-lib game/ZilkaMode.ts.
import {
  COMMANDER_IDS,
  Commander,
  ZILKA,
  zilkaSpawnBanRadius,
} from "@openfront/engine-lib/game/ZilkaMode";
import { EventBus } from "@openfront/shared/EventBus";
import { LitElement, html, nothing } from "lit";
import { customElement } from "lit/decorators.js";
import { Controller } from "../../Controller";
import { SendZilkaCommanderEvent } from "../../Transport";
import { prefersReducedMotion } from "../../utilities/ReducedMotion";
import { translateText } from "../../Utils";
import { GameView, PlayerView } from "../../view";
import { commanderBanner, commanderInfo } from "../../ZilkaInfo";

@customElement("zilka-panel")
export class ZilkaPanel extends LitElement implements Controller {
  public game: GameView;
  public eventBus: EventBus;

  /** null: not decided yet, see renderPicker. */
  private pickerHidden: boolean | null = null;
  /** The "show" button glows for a moment after the window closed into it. */
  private flashShow = false;

  createRenderRoot() {
    // Inside OpenFront's right HUD column (under the timer bar) when there
    // is one, else fixed at the top right
    if (this.parentElement?.id !== "game-right-hud") {
      this.style.position = "fixed";
      this.style.right = "8px";
      this.style.top = "96px";
      this.style.zIndex = "900";
    }
    this.style.pointerEvents = "auto";
    return this;
  }

  getTickIntervalMs(): number {
    return 250;
  }

  tick() {
    this.requestUpdate();
  }

  private pick(c: Commander) {
    this.eventBus.emit(new SendZilkaCommanderEvent(c));
    // Zilka 12-22: picking closes the window, smoothly, into the button that
    // opens it again, so a misclick is easy to fix
    this.hidePicker();
  }

  /** Shrinks the window into the "show" button below it, then hides it. */
  private hidePicker() {
    const panel = this.querySelector<HTMLElement>("[data-picker]");
    const done = () => {
      this.pickerHidden = true;
      this.flashShow = true;
      this.requestUpdate();
    };
    const reduce = prefersReducedMotion();
    if (panel === null || reduce || typeof panel.animate !== "function") {
      return done();
    }
    const anim = panel.animate(
      [
        { transform: "translateX(-50%) scale(1)", opacity: 1 },
        {
          transform: "translateX(-50%) translateY(35%) scale(0.12)",
          opacity: 0,
        },
      ],
      {
        duration: 380,
        easing: "cubic-bezier(0.4, 0, 0.2, 1)",
        fill: "forwards",
      },
    );
    anim.onfinish = done;
  }

  private renderPicker(me: PlayerView | null) {
    const current = me?.zilka()?.commander ?? Commander.None;
    const info = commanderInfo(current);
    // It starts folded when there is nothing left to pick (chosen in the
    // lobby) and on small screens, where it would cover the whole map
    if (this.pickerHidden === null && me?.zilka()) {
      this.pickerHidden =
        current !== Commander.None ||
        window.innerWidth < 1024 ||
        window.innerHeight < 700;
      this.flashShow = this.pickerHidden;
    }
    // Zilka 12-16: the window can be folded away to see the map
    if (this.pickerHidden) {
      return html`<button
        type="button"
        data-show-picker
        class="fixed left-1/2 bottom-24 -translate-x-1/2 z-[950] rounded-lg border border-amber-400/60 bg-slate-900/90 px-4 py-2 text-sm font-bold text-amber-300 shadow-2xl backdrop-blur hover:bg-slate-800 ${
          this.flashShow ? "zilka-show-flash" : ""
        }"
        @animationend=${() => {
          this.flashShow = false;
          this.requestUpdate();
        }}
        @click=${() => {
          this.pickerHidden = false;
          this.flashShow = false;
          this.requestUpdate();
        }}
      >
        ${info ? info.name : translateText("tsp_zilka.pick")}
        <span class="ml-1 text-white/60"
          >${translateText("tsp_zilka.show")}</span
        >
      </button>`;
    }
    return html`<div
      data-picker
      class="zilka-picker-in fixed left-1/2 bottom-24 -translate-x-1/2 z-[950] w-[min(1160px,96vw)] rounded-xl border border-amber-400/60 max-h-[60vh] overflow-y-auto bg-slate-900/90 p-3 text-white shadow-2xl backdrop-blur"
    >
      <div class="mb-2 flex items-baseline justify-between gap-2">
        <div class="text-lg font-bold text-amber-300">
          ${translateText("tsp_zilka.pick")}
        </div>
        <div class="flex items-center gap-3">
          <div class="text-xs text-slate-300">
            ${translateText("tsp_zilka.pick_hint")}
          </div>
          <button
            type="button"
            title=${translateText("tsp_zilka.hide_title")}
            class="shrink-0 rounded-md border border-white/20 bg-white/10 px-2 py-1 text-xs font-bold text-white hover:bg-white/20"
            @click=${() => this.hidePicker()}
          >
            ${translateText("tsp_zilka.hide")}
          </button>
        </div>
      </div>
      ${
        this.game.config().buffsMode?.()
          ? html`<div class="mb-2 text-xs text-slate-300">
              ${translateText("tsp_zilka.sites_hint", { min: ZILKA.firstSiteSec / 60, tiles: zilkaSpawnBanRadius(this.game.width(), this.game.height()) })}
            </div>`
          : nothing
      }
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        ${COMMANDER_IDS.map((c) => this.renderBanner(c, current === c))}
      </div>
    </div>`;
  }

  /** One commander as a hanging war banner in its colour (art: ChatGPT,
   *  idea: Zilka 12-16). A CSS banner stands in if the picture is missing. */
  private renderBanner(c: Commander, on: boolean) {
    const info = commanderInfo(c);
    if (info === null) return nothing;
    const glow = c === Commander.Pirate ? "#e5e7eb" : info.color;
    return html`<button
      type="button"
      class="group relative flex h-full flex-col items-center text-left transition duration-200 ${
        on
          ? "-translate-y-1.5"
          : "opacity-85 hover:-translate-y-1 hover:opacity-100"
      }"
      style="filter: ${
        on
          ? `drop-shadow(0 0 10px ${glow}) drop-shadow(0 0 3px ${glow})`
          : "drop-shadow(0 4px 6px rgba(0,0,0,0.6))"
      }"
      @click=${() => this.pick(c)}
    >
      <div class="relative h-32 w-full">
        <div
          class="zilka-banner-fallback absolute inset-x-[12%] inset-y-0 hidden items-center justify-center text-4xl"
          style="clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 86%, 0 100%); background: linear-gradient(180deg, ${info.color} 0%, ${info.dark} 100%)"
        >
          ${info.icon}
        </div>
        <img
          src=${commanderBanner(c)}
          alt=${info.name}
          class="absolute inset-0 h-full w-full object-contain"
          @error=${(e: Event) => {
            const img = e.target as HTMLImageElement;
            img.style.display = "none";
            const fb = img.previousElementSibling as HTMLElement | null;
            if (fb) fb.style.display = "flex";
          }}
        />
      </div>
      <div
        class="-mt-1 rounded px-2 py-0.5 text-sm font-extrabold uppercase tracking-wider"
        style="color: ${info.text}; background: ${info.dark}; border: 1px solid ${glow}"
      >
        ${info.name}${on ? " ✓" : ""}
      </div>
      <div
        class="mt-1 flex w-full flex-1 flex-col gap-1 rounded-md border bg-slate-900/90 p-1.5 text-[11px] leading-snug text-slate-200"
        style="border-color: ${on ? glow : "rgba(100,116,139,0.6)"}"
        title=${info.about}
        data-commander-card
      >
        <div class="font-semibold" style="color: ${info.text}">
          ${info.tagline}
        </div>
        <ul class="flex-1 list-disc space-y-0.5 pl-3.5">
          ${info.perks.map(
            (p) => html`<li title="${p.title}: ${p.text}">${p.short}</li>`,
          )}
        </ul>
        <div
          style="color: ${glow}"
          title="${info.ultimateTitle}: ${info.ultimate}"
        >
          <b>${info.ultimateTitle}:</b>
          <span class="text-amber-100">${info.ultimateShort}</span>
        </div>
        <div class="text-slate-400">
          ${translateText("tsp_zilka.unlock", { how: info.unlock })}
        </div>
      </div>
    </button>`;
  }

  render() {
    if (!this.game) return nothing;
    const me = this.game.myPlayer();
    if (this.game.inSpawnPhase()) {
      return me === null || !this.game.config().commandersMode?.()
        ? nothing
        : this.renderPicker(me);
    }
    const z = me?.zilka() ?? null;
    // No commander yet: pick one now (once)
    if (
      this.game.config().commandersMode?.() === true &&
      me !== null &&
      me.isAlive() &&
      z !== null &&
      z.commander === Commander.None
    ) {
      return html`${this.renderPicker(me)}`;
    }
    // Everything else is in the buff bar over the control panel (ZilkaBar) and
    // on the map (ZilkaOverlay): no window at the top right (Zilka 12-21).
    return nothing;
  }
}
