// TeamStats.Pro "Commanders & Buffs" (created by Zilka): in-game panel.
// Spawn phase: pick a commander (big cards). Afterwards: your commander, the
// ultimate button (Scientist: pick a target), your active buffs and the buff
// sites on the map with their timers. Rules: core/game/ZilkaMode.ts.
import { LitElement, html, nothing } from "lit";
import { customElement } from "lit/decorators.js";
import { EventBus } from "@openfront/shared/EventBus";
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  COMMANDERS,
  COMMANDER_IDS,
  Commander,
  ZILKA,
  ZilkaSite,
  ultimateCooldownLeft,
  ultimateIsPassive,
  commanderKey,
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
import { assetUrl } from "@openfront/shared/AssetUrls";
import { GameView, PlayerView } from "../../view";

export interface CommanderInfo {
  icon: string;
  name: string;
  /** Banner colours (Zilka 12-16: Warlord red, Banker gold, Scientist
   *  toxic green, Tank blue, Pirate black & white). */
  color: string;
  dark: string;
  text: string;
  perks: string[];
  ultimate: string;
  unlock: string;
}

/** Banner art (ChatGPT, 12-16) per commander; CSS banner behind it if missing. */
export function commanderBanner(c: Commander): string {
  return assetUrl(`images/zilka/banner-${commanderKey(c)}.png`);
}

// Short numbers (250K, 1M) without the Utils formatter at import time
const k = (n: number): string =>
  n >= 1_000_000 && n % 1_000_000 === 0
    ? `${n / 1_000_000}M`
    : n >= 1000
      ? `${Math.round(n / 1000)}K`
      : String(n);
// Troops: the game shows internal troops / 10 (like renderTroops)
const kt = (n: number): string => k(n / 10);

export const COMMANDER_INFO: Record<number, CommanderInfo> = {
  [Commander.Warlord]: {
    icon: "⚔️",
    color: "#b91c1c",
    dark: "#450a0a",
    text: "#fee2e2",
    name: "Warlord",
    perks: [
      `Cities hold ${kt(COMMANDERS.warlord.cityTroopsMult * 250_000)} troops per level instead of ${kt(250_000)}`,
      `Troop growth +${COMMANDERS.warlord.regenBp / 100}% of your cap per second`,
      "Attacks 10% faster",
    ],
    ultimate: `Instantly get ${kt(COMMANDERS.warlord.ultTroops)} troops`,
    unlock: `a level ${COMMANDERS.warlord.ultCityLevel} city`,
  },
  [Commander.Banker]: {
    icon: "💰",
    color: "#d4a017",
    dark: "#5c4300",
    text: "#fff7d6",
    name: "Banker",
    perks: [
      "Buildings cost 50% less",
      "+50% gold from your trains and trade ships",
      "+20% gold from conquering tribes, nations and players",
    ],
    ultimate: `Instantly get ${k(COMMANDERS.banker.ultGold)} gold, then 2% interest every 10 s (up to ${k(COMMANDERS.banker.interestMax)})`,
    unlock: `a level ${COMMANDERS.banker.ultLevel} port or factory`,
  },
  [Commander.Scientist]: {
    icon: "🧪",
    color: "#39ff14",
    dark: "#0b3d02",
    text: "#eaffe0",
    name: "Scientist",
    perks: [
      "Nukes fly 2x faster",
      `Nukes cost ${100 - COMMANDERS.scientist.nukeCostPercent}% less, silos ${100 - COMMANDERS.scientist.siloCostPercent}% less`,
      `Atom bomb, hydrogen bomb and MIRV blasts ${COMMANDERS.scientist.nukeSizePercent - 100}% bigger`,
    ],
    ultimate: `Pick a player: for ${COMMANDERS.scientist.freezeSec} s they can't grow or receive troops and earn no gold`,
    unlock: `a level ${COMMANDERS.scientist.ultSiloLevel} missile silo`,
  },
  [Commander.Tank]: {
    icon: "🛡️",
    color: "#1d4ed8",
    dark: "#0b1a4a",
    text: "#dbeafe",
    name: "Tank",
    perks: [
      "Defense posts are 2x stronger",
      `Defense posts cost ${100 - COMMANDERS.tank.defensePostCostPercent}% less and cover ${COMMANDERS.tank.defensePostRangePercent / 100}x the ground`,
      `+${kt(COMMANDERS.tank.defensePostTroops)} max troops per defense post`,
      "Defense posts join the railway (a factory in range)",
    ],
    ultimate: `Passive, no cooldown: attacks against you are ${100 / COMMANDERS.tank.ultAttackSlowPercent}x slower`,
    unlock: `${COMMANDERS.tank.ultDefensePosts} defense posts`,
  },
  [Commander.Pirate]: {
    icon: "🏴‍☠️",
    color: "#f5f5f5",
    dark: "#0a0a0a",
    text: "#ffffff",
    name: "Pirate",
    perks: [
      `Warships and submarines from ${k(COMMANDERS.pirate.shipCost)}, +${k(COMMANDERS.pirate.shipCost)} for each one you own (max ${k(COMMANDERS.pirate.shipMaxCost)})`,
      "Ports cost 50% less",
      "+50% gold from captured trade ships",
      "Upgrade a warship like a city (build a warship next to it, current ship price per level)",
    ],
    ultimate: `Passive, no cooldown: your level ${COMMANDERS.pirate.samShipLevel}+ warships get a built-in SAM and shoot down enemy nukes`,
    unlock: `a level ${COMMANDERS.pirate.ultPortLevel} port`,
  },
};

export const SITE_INFO: Record<
  ZilkaSite["kind"],
  { icon: string; name: string; buff: string }
> = {
  refinery: {
    icon: "🛢️",
    name: "Oil Refinery",
    buff: `${ZILKA.refineryGoldMult}x gold income`,
  },
  barracks: {
    icon: "🏕️",
    name: "Mercenary Barracks",
    buff: `+${ZILKA.barracksRegenBp / 100}% troop growth, +${kt(ZILKA.barracksMaxTroops)} max troops`,
  },
  state: {
    icon: "🏛️",
    name: "THE STATE",
    buff: `$${k(ZILKA.stateGold)} at once, then ${ZILKA.stateDurationSec / 60} min: +${Math.round((ZILKA.stateAttackSpeedMult - 1) * 100)}% attack speed, ${ZILKA.stateNukeSpeedMult}x nuke speed, ${ZILKA.stateVisionMult}x vision, +${kt(ZILKA.stateMaxTroops)} max troops`,
  },
};

/** How a site works, for hover tooltips (map icons and the site list). */
export function siteHelp(site: ZilkaSite, now: number): string {
  const info = SITE_INFO[site.kind];
  const lines = [`${info.icon} ${info.name}: ${info.buff}`];
  if (site.kind === "state") {
    lines.push(
      site.active
        ? `Hold its tile for ${site.need} s to capture it. Gone in ${secs(site.expireTick - now)}.`
        : `Appears in ${secs(site.activeTick - now)}. Then hold its tile for ${site.need} s to capture it.`,
      `If two enemies both own land within ${site.radius} tiles, it is contested and nobody can take it.`,
    );
    return lines.join("\n");
  }
  if (!site.active) {
    lines.push(
      site.activeTick > 0
        ? `Not active yet: becomes active in ${secs(site.activeTick - now)}.`
        : `Not active yet: becomes active ${ZILKA.firstSiteSec / 60} min after the spawn phase.`,
    );
  } else {
    lines.push(`Active, moves away in ${secs(site.expireTick - now)}.`);
  }
  lines.push(
    `Hold its tile for ${site.need} s to capture it. If an enemy also owns land within ${site.radius} tiles, it is contested and nobody gets the buff.`,
  );
  return lines.join("\n");
}

function secs(ticks: number): string {
  const s = Math.max(0, Math.ceil(ticks / 10));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${r < 10 ? "0" : ""}${r}` : `${r}s`;
}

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
      .sort((a, b) => b.numTilesOwned() - a.numTilesOwned())
      .slice(0, 30);
  }

  private renderPicker(me: PlayerView | null) {
    const current = me?.zilka()?.commander ?? Commander.None;
    const info = current !== Commander.None ? COMMANDER_INFO[current] : null;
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
      class="fixed left-1/2 bottom-24 -translate-x-1/2 z-[950] w-[min(980px,96vw)] rounded-xl border border-amber-400/60 bg-slate-900/90 p-3 text-white shadow-2xl backdrop-blur"
    >
      <div class="mb-2 flex items-baseline justify-between gap-2">
        <div class="text-lg font-bold text-amber-300">
          🎖️ Pick your commander
        </div>
        <div class="flex items-center gap-3">
          <div class="text-xs text-slate-300">
            Commanders &amp; Buffs · created by <b>Zilka</b> · you can change it
            until the spawn phase ends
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
      <div class="mb-2 text-xs text-slate-300">
        🛢️🏕️ The gray icons on the map are the first buff sites (hover them).
        They turn active ${ZILKA.firstSiteSec / 60} min after the spawn phase.
        You can't spawn within
        ${zilkaSpawnBanRadius(this.game.width(), this.game.height())} tiles of
        them.
      </div>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        ${COMMANDER_IDS.map((c) => this.renderBanner(c, current === c))}
      </div>
    </div>`;
  }

  /** One commander as a hanging war banner in its colour (art: ChatGPT,
   *  idea: Zilka 12-16). A CSS banner stands in if the picture is missing. */
  private renderBanner(c: Commander, on: boolean) {
    const info = COMMANDER_INFO[c];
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
      <div class="relative h-44 w-full">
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
      return me === null ? nothing : this.renderPicker(me);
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
    const info = c !== Commander.None ? COMMANDER_INFO[c] : null;

    if (!this.open) {
      return html`<button
        type="button"
        class="hud-panel rounded-lg px-2 py-1 text-sm text-white"
        @click=${() => {
          this.open = true;
        }}
      >
        ${info?.icon ?? "🎖️"} Commander
      </button>`;
    }

    // No commander yet: pick one now (once)
    if (me !== null && me.isAlive() && z !== null && c === Commander.None) {
      return html`${this.renderPicker(me)}`;
    }

    const cd = ultimateCooldownLeft(z, now);
    const passive = ultimateIsPassive(c);
    const needsTarget = ultimateNeedsTarget(c);
    const enemies = me !== null && needsTarget ? this.enemies(me) : [];
    if (
      needsTarget &&
      (this.target === null || !enemies.some((e) => e.id() === this.target))
    ) {
      this.target = enemies[0]?.id() ?? null;
    }
    const canFire =
      z !== null &&
      !passive &&
      z.ultUnlocked &&
      cd === 0 &&
      (!needsTarget || this.target !== null);

    const buffs: string[] = [];
    if (z?.refinery) buffs.push("🛢️ Oil Refinery: 3x gold income");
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
            ${info?.name ?? "Commanders"}
          </div>
          <div class="text-[10px] text-white/50">
            Commanders &amp; Buffs · by Zilka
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
                      ? "✅ Attacks on you are 2x slower"
                      : "✅ Warship SAMs active"}
                </div>`
              : html`${needsTarget && z?.ultUnlocked
                    ? html`<select
                        class="mt-1.5 w-full rounded-md bg-black/40 px-1 py-0.5 text-xs"
                        .value=${this.target ?? ""}
                        @change=${(e: Event) => {
                          this.target =
                            (e.target as HTMLSelectElement).value || null;
                        }}
                      >
                        ${enemies.map(
                          (p) =>
                            html`<option
                              value=${p.id()}
                              ?selected=${p.id() === this.target}
                            >
                              ${p.displayName()}
                            </option>`,
                        )}
                      </select>`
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
                        : "⚡ USE ULTIMATE"}
                  </button>`}`
        : nothing}
      ${buffs.length > 0
        ? html`<div class="mt-1 space-y-0.5 text-xs text-green-300">
            ${buffs.map((b) => html`<div>${b}</div>`)}
          </div>`
        : nothing}
      ${this.renderSites(sites, me)}
      ${sites.length === 0
        ? html`<div class="mt-1 text-[11px] text-slate-400">
            THE STATE appears from minute ${ZILKA.stateFirstSec / 60}.
          </div>`
        : nothing}
    </div>`;
  }
}
