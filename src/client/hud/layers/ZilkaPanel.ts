// TeamStats.Pro "Commanders & Buffs" (created by Zilka): in-game panel.
// Spawn phase: pick a commander (big cards). Afterwards: a small folded list of
// the buff sites on the map with their timers (your buffs and the ultimate are
// in ZilkaBar.ts). Rules: engine-lib game/ZilkaMode.ts.
import {
  COMMANDER_IDS,
  Commander,
  ZILKA,
  ZilkaSite,
  zilkaSpawnBanRadius,
} from "@openfront/engine-lib/game/ZilkaMode";
import { EventBus } from "@openfront/shared/EventBus";
import { LitElement, html, nothing } from "lit";
import { customElement } from "lit/decorators.js";
import { Controller } from "../../Controller";
import { GoToPositionEvent } from "../../TransformHandler";
import { SendZilkaCommanderEvent } from "../../Transport";
import { translateText } from "../../Utils";
import { GameView, PlayerView } from "../../view";
import {
  SITE_INFO,
  commanderBanner,
  commanderInfo,
  secs,
  siteHelp,
} from "../../ZilkaInfo";

@customElement("zilka-panel")
export class ZilkaPanel extends LitElement implements Controller {
  public game: GameView;
  public eventBus: EventBus;

  /** The list of buff sites is unfolded. */
  private open = false;
  private pickerHidden = false;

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
  }

  private renderPicker(me: PlayerView | null) {
    const current = me?.zilka()?.commander ?? Commander.None;
    const info = commanderInfo(current);
    // Zilka 12-16: the window can be folded away to see the map
    if (this.pickerHidden) {
      return html`<button
        type="button"
        class="fixed left-1/2 bottom-24 -translate-x-1/2 z-[950] rounded-lg border border-amber-400/60 bg-slate-900/90 px-4 py-2 text-sm font-bold text-amber-300 shadow-2xl backdrop-blur hover:bg-slate-800"
        @click=${() => {
          this.pickerHidden = false;
          this.requestUpdate();
        }}
      >
        ${info ? html`${info.icon} ${info.name}` : html`🎖️ Pick your commander`}
        <span class="ml-1 text-white/60">▴ show</span>
      </button>`;
    }
    return html`<div
      class="fixed left-1/2 bottom-24 -translate-x-1/2 z-[950] w-[min(1160px,96vw)] rounded-xl border border-amber-400/60 max-h-[80vh] overflow-y-auto bg-slate-900/90 p-3 text-white shadow-2xl backdrop-blur"
    >
      <div class="mb-2 flex items-baseline justify-between gap-2">
        <div class="text-lg font-bold text-amber-300">
          🎖️ Pick your commander
        </div>
        <div class="flex items-center gap-3">
          <div class="text-xs text-slate-300">
            Created by <b>Zilka</b> · you can change it until the spawn phase
            ends
          </div>
          <button
            type="button"
            title="Hide this window to see the map"
            class="shrink-0 rounded-md border border-white/20 bg-white/10 px-2 py-1 text-xs font-bold text-white hover:bg-white/20"
            @click=${() => {
              this.pickerHidden = true;
              this.requestUpdate();
            }}
          >
            ▾ Hide
          </button>
        </div>
      </div>
      ${
        this.game.config().buffsMode?.()
          ? html`<div class="mb-2 text-xs text-slate-300">
              🛢️🏕️ The gray icons on the map are the first buff sites (hover
              them). They turn active ${ZILKA.firstSiteSec / 60} min after the
              spawn phase. You can't spawn within
              ${zilkaSpawnBanRadius(this.game.width(), this.game.height())}
              tiles of them.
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
      class="group relative flex flex-col items-center text-left transition duration-200 ${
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
        class="mt-1 w-full rounded-md border bg-slate-900/90 p-1.5 text-[11px] leading-snug text-slate-200"
        style="border-color: ${on ? glow : "rgba(100,116,139,0.6)"}"
      >
        <div class="mb-1 text-slate-300">${info.about}</div>
        <ul class="list-disc pl-3.5">
          ${info.perks.map((p) => html`<li><b>${p.title}:</b> ${p.text}</li>`)}
        </ul>
        <div class="mt-1" style="color: ${glow}">
          <b>Ultimate, ${info.ultimateTitle}:</b>
          <span class="text-amber-100">${info.ultimate}</span>
        </div>
        <div class="mt-0.5 text-slate-400">Unlock: ${info.unlock}</div>
      </div>
    </button>`;
  }

  private renderSites(sites: ZilkaSite[], me: PlayerView | null) {
    const now = this.game.ticks();
    if (sites.length === 0) return nothing;
    return html`<div class="mt-1.5 space-y-0.5 border-t border-white/15 pt-1">
      ${sites.map((s) => {
        const info = SITE_INFO[s.kind];
        const holder =
          s.holder !== 0 ? this.game.playerBySmallID(s.holder) : null;
        const holderName =
          holder !== null && holder.isPlayer()
            ? (holder as PlayerView).displayName()
            : null;
        const mine = me !== null && s.holder === me.smallID();
        const capturing = s.capturer !== 0 && s.progress > 0;
        const timer =
          s.kind === "state"
            ? s.active
              ? `gone in ${secs(s.expireTick - now)}`
              : `appears in ${secs(s.activeTick - now)}`
            : !s.active
              ? s.activeTick > 0
                ? `active in ${secs(s.activeTick - now)}`
                : "soon"
              : `ends in ${secs(s.expireTick - now)}`;
        const status = !s.active
          ? html`<span class="text-white/50">waiting</span>`
          : s.contested
            ? html`<b class="text-red-300">⚔️ contested</b>`
            : holderName !== null
              ? html`<b class=${mine ? "text-green-300" : ""}
                  >${mine ? "yours" : holderName}</b
                >`
              : capturing
                ? html`<span class="text-amber-200"
                    >capturing ${s.progress}/${s.need}s</span
                  >`
                : html`<span class="text-white/70">free</span>`;
        return html`<div
          class="flex cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-xs hover:bg-white/10 ${
            !s.active ? "opacity-70" : ""
          }"
          title="${siteHelp(s, now)}
(click to look)"
          @click=${() => this.goTo(s)}
        >
          <span class="text-base leading-none">${info.icon}</span>
          <div class="min-w-0 flex-1">
            <div class="font-semibold">${info.name}</div>
            <div class="truncate">${status}</div>
          </div>
          <span class="whitespace-nowrap tabular-nums text-white/60"
            >${timer}</span
          >
        </div>`;
      })}
    </div>`;
  }

  private goTo(s: ZilkaSite) {
    this.eventBus.emit(new GoToPositionEvent(s.x, s.y));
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
    const now = this.game.ticks();
    const sites =
      me?.zilkaSites() ??
      this.game
        .playerViews()
        .find((p) => p.zilkaSites() !== null)
        ?.zilkaSites() ??
      [];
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
    // The commander, buffs and ultimate are in the bar over the control panel
    // (ZilkaBar, Zilka 12-21). Only the list of buff sites stays here, folded.
    if (this.game.config().buffsMode?.() !== true) return nothing;
    const next = sites.find((s) => s.active) ?? sites[0];
    return html`<div
      class="hud-panel w-fit max-w-72 rounded-lg p-1.5 text-sm text-white"
    >
      <button
        type="button"
        class="flex w-full items-center gap-2 px-1 text-left text-xs font-bold hover:text-amber-200"
        aria-expanded=${this.open}
        @click=${() => {
          this.open = !this.open;
          this.requestUpdate();
        }}
      >
        🛢️ ${translateText("zilka.buff_sites")}
        ${
          !this.open && next !== undefined
            ? html`<span class="font-normal tabular-nums text-white/60"
                >${secs((next.active ? next.expireTick : next.activeTick) - now)}</span
              >`
            : nothing
        }
        <span class="ml-auto text-white/60">${this.open ? "▴" : "▾"}</span>
      </button>
      ${
        this.open
          ? html`<div class="w-64">
              ${this.renderSites(sites, me)}
              ${
                sites.length === 0
                  ? html`<div class="mt-1 text-[11px] text-slate-400">
                      THE STATE appears from minute ${ZILKA.stateFirstSec / 60}.
                    </div>`
                  : nothing
              }
            </div>`
          : nothing
      }
    </div>`;
  }
}
