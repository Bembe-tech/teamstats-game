// TeamStats.Pro "Commanders & Buffs" (created by Zilka): in-game panel.
// Spawn phase: pick a commander (big cards). Afterwards: your commander, the
// ultimate button (Scientist: pick a target), your active buffs and the buff
// sites on the map with their timers. Rules: core/game/ZilkaMode.ts.
import { LitElement, html, nothing } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { customElement } from "lit/decorators.js";
import { EventBus } from "@openfront/shared/EventBus";
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  COMMANDER_IDS,
  Commander,
  ZILKA,
  ZilkaSite,
  ultimateCooldownLeft,
  ultimateIsPassive,
  ultimateNeedsTarget,
  zilkaSpawnBanRadius,
} from "@openfront/engine-lib/game/ZilkaMode";
import { Controller } from "../../Controller";
import { GoToPositionEvent } from "../../TransformHandler";
import {
  SendZilkaCommanderEvent,
  SendZilkaUltimateEvent,
} from "../../Transport";
import { renderNumber } from "@openfront/engine-lib/Format";
import { translateText } from "../../Utils";
import {
  SITE_INFO,
  commanderBanner,
  commanderInfo,
  secs,
  siteHelp,
} from "../../ZilkaInfo";
import { GameView, PlayerView } from "../../view";

@customElement("zilka-panel")
export class ZilkaPanel extends LitElement implements Controller {
  public game: GameView;
  public eventBus: EventBus;

  private open = true;
  private pickerHidden = false;
  private target: string | null = null;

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

  private fire() {
    this.eventBus.emit(new SendZilkaUltimateEvent(this.target));
  }

  private enemies(me: PlayerView): PlayerView[] {
    return this.game
      .playerViews()
      .filter(
        (p) =>
          p !== me &&
          p.isAlive() &&
          p.type() !== PlayerType.Bot &&
          !me.isFriendly(p),
      )
      .sort(
        // People first, then by name: the list must not jump around while
        // you aim (it was the 30 biggest, resorted 4 times a second, so small
        // players were missing and the pick changed under the mouse)
        (a, b) =>
          Number(b.type() === PlayerType.Human) -
            Number(a.type() === PlayerType.Human) ||
          a.displayName().localeCompare(b.displayName()) ||
          a.smallID() - b.smallID(),
      );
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
      class="fixed left-1/2 bottom-24 -translate-x-1/2 z-[950] w-[min(980px,96vw)] rounded-xl border border-amber-400/60 max-h-[80vh] overflow-y-auto bg-slate-900/90 p-3 text-white shadow-2xl backdrop-blur"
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
      ${this.game.config().buffsMode?.()
        ? html`<div class="mb-2 text-xs text-slate-300">
        🛢️🏕️ The gray icons on the map are the first buff sites (hover them).
        They turn active ${ZILKA.firstSiteSec / 60} min after the spawn phase.
        You can't spawn within
        ${zilkaSpawnBanRadius(this.game.width(), this.game.height())} tiles of
        them.
      </div>`
        : nothing}
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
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
      class="group relative flex flex-col items-center text-left transition duration-200 ${on
        ? "-translate-y-1.5"
        : "opacity-85 hover:-translate-y-1 hover:opacity-100"}"
      style="filter: ${on
        ? `drop-shadow(0 0 10px ${glow}) drop-shadow(0 0 3px ${glow})`
        : "drop-shadow(0 4px 6px rgba(0,0,0,0.6))"}"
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
          ${info.perks.map((p) => html`<li>${p}</li>`)}
        </ul>
        <div class="mt-1" style="color: ${glow}">
          <b>Ultimate:</b>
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
        const status =
          !s.active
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
          class="flex cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-xs hover:bg-white/10 ${!s.active
            ? "opacity-70"
            : ""}"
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
    const c = z?.commander ?? Commander.None;
    const info = commanderInfo(c);
    const withCommanders = this.game.config().commandersMode?.() === true;

    if (!this.open) {
      return html`<button
        type="button"
        class="hud-panel rounded-lg px-2 py-1 text-sm text-white"
        @click=${() => {
          this.open = true;
        }}
      >
        ${info?.icon ?? "🎖️"} ${withCommanders ? "Commander" : "Buffs"}
      </button>`;
    }

    // No commander yet: pick one now (once)
    if (
      withCommanders &&
      me !== null &&
      me.isAlive() &&
      z !== null &&
      c === Commander.None
    ) {
      return html`${this.renderPicker(me)}`;
    }

    const cd = ultimateCooldownLeft(z, now);
    const passive = ultimateIsPassive(c);
    const needsTarget = ultimateNeedsTarget(c);
    const enemies = me !== null && needsTarget ? this.enemies(me) : [];
    // Gone or a friend now: pick again (never silently someone else)
    const target = enemies.find((e) => e.id() === this.target) ?? null;
    if (target === null) this.target = null;
    const canFire =
      z !== null &&
      !passive &&
      z.ultUnlocked &&
      cd === 0 &&
      (!needsTarget || target !== null);

    const buffs: string[] = [];
    if (z?.refinery) buffs.push(`🛢️ Oil Refinery: ${SITE_INFO.refinery.buff}`);
    if (z?.barracks) buffs.push(`🏕️ Barracks: ${SITE_INFO.barracks.buff}`);
    if (z?.stateOn)
      buffs.push(
        `🏛️ THE STATE ${secs(z.stateUntil - now)}: +${Math.round((ZILKA.stateAttackSpeedMult - 1) * 100)}% attack speed, ${ZILKA.stateNukeSpeedMult}x nukes, ${ZILKA.stateVisionMult}x vision`,
      );
    if (z?.shieldOn) buffs.push(`🛡️ Shield ${secs(z.shieldUntil - now)}`);
    if (z && z.interestLeft > 0 && z.interestUntil > now)
      buffs.push(`🏦 Interest left ${renderNumber(z.interestLeft)}`);
    if (z?.frozen) buffs.push(`🥶 FROZEN ${secs(z.frozenUntil - now)}`);

    return html`<div
      class="hud-panel w-72 rounded-lg p-2 text-sm text-white"
      style="border-left: 4px solid ${info?.color ?? "#f59e0b"}"
    >
      <div class="flex items-center gap-2">
        ${c !== Commander.None
          ? html`<img
              src=${commanderBanner(c)}
              alt=""
              class="h-9 w-auto shrink-0"
              @error=${(e: Event) => {
                (e.target as HTMLImageElement).style.display = "none";
              }}
            />`
          : nothing}
        <div class="min-w-0">
          <div
            class="text-base font-bold uppercase leading-tight tracking-wide"
            style="color: ${c === Commander.Pirate
              ? "#f5f5f5"
              : (info?.color ?? "#fcd34d")}"
          >
            ${info?.name ?? (withCommanders ? "Commanders" : "Buffs")}
          </div>
          <div class="text-[10px] text-white/50">
            Created by Zilka
          </div>
        </div>
        <span class="ml-auto"></span>
        <button
          type="button"
          class="ml-1 text-slate-300 hover:text-white"
          @click=${() => {
            this.open = false;
          }}
        >
          ✕
        </button>
      </div>
      ${info !== null
        ? html`<details class="mt-1 text-xs text-white/80">
              <summary
                class="cursor-pointer select-none text-white/60 hover:text-white"
              >
                Perks &amp; ultimate
              </summary>
              <div class="mt-0.5">${info.about}</div>
              <ul class="mt-0.5 list-disc pl-4">
                ${info.perks.map((p) => html`<li>${p}</li>`)}
              </ul>
              <div class="mt-0.5 text-amber-200">
                <b>Ultimate:</b> ${info.ultimate}
              </div>
            </details>
            ${passive
              ? html`<div
                  class="mt-1.5 rounded-md px-2 py-1 text-center text-xs font-semibold ${z?.ultUnlocked
                    ? "bg-green-600/80"
                    : "bg-white/10 text-white/70"}"
                >
                  ${!z?.ultUnlocked
                    ? `🔒 Needs ${info.unlock}`
                    : c === Commander.Tank
                      ? `✅ ${info.ultimate}`
                      : "✅ Warship SAMs active"}
                </div>`
              : html`${needsTarget && z?.ultUnlocked
                    ? html`<div class="mt-1.5 text-xs text-white/70">
                          ${translateText("zilka.pick_target")}
                        </div>
                        <div
                          class="max-h-32 overflow-y-auto rounded-md bg-black/40 p-0.5"
                          @wheel=${(e: Event) => e.stopPropagation()}
                        >
                          ${repeat(
                            enemies,
                            (p) => p.id(),
                            (p) =>
                              html`<button
                                type="button"
                                data-target=${p.id()}
                                class="block w-full truncate rounded px-1.5 py-0.5 text-left text-xs ${p.id() ===
                                this.target
                                  ? "bg-blue-600 font-bold"
                                  : "hover:bg-white/15"}"
                                @click=${() => {
                                  this.target = p.id();
                                  this.requestUpdate();
                                }}
                              >
                                ${p.type() === PlayerType.Human ? "👤 " : ""}${p.displayName()}
                              </button>`,
                          )}
                        </div>`
                    : nothing}
                  <button
                    type="button"
                    class="mt-1.5 w-full rounded-md px-2 py-1 text-sm font-bold ${canFire
                      ? "bg-blue-600 text-white hover:bg-blue-500"
                      : "cursor-not-allowed bg-white/10 text-white/60"}"
                    ?disabled=${!canFire}
                    @click=${() => this.fire()}
                  >
                    ${!z?.ultUnlocked
                      ? `🔒 Needs ${info.unlock}`
                      : cd > 0
                        ? `⏳ Ultimate in ${secs(cd * 10)}`
                        : target !== null
                          ? translateText("zilka.use_on", {
                              name: target.displayName(),
                            })
                          : needsTarget
                            ? translateText("zilka.pick_target")
                            : "⚡ USE ULTIMATE"}
                  </button>`}`
        : nothing}
      ${buffs.length > 0
        ? html`<div class="mt-1 space-y-0.5 text-xs text-green-300">
            ${buffs.map((b) => html`<div>${b}</div>`)}
          </div>`
        : nothing}
      ${this.renderSites(sites, me)}
      ${sites.length === 0 && this.game.config().buffsMode?.()
        ? html`<div class="mt-1 text-[11px] text-slate-400">
            THE STATE appears from minute ${ZILKA.stateFirstSec / 60}.
          </div>`
        : nothing}
    </div>`;
  }
}
