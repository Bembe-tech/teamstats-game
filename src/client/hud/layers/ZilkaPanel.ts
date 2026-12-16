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
import { GameView, PlayerView } from "../../view";

export interface CommanderInfo {
  icon: string;
  name: string;
  perks: string[];
  ultimate: string;
  unlock: string;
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
    name: "Pirate",
    perks: [
      `Warships and submarines cost ${k(COMMANDERS.pirate.shipCost)}`,
      "Ports cost 50% less",
      "+50% gold from captured trade ships",
    ],
    ultimate:
      "Passive, no cooldown: your warships get a built-in SAM and shoot down enemy nukes",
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
      `Hold its tile for ${site.need} s to capture it. Gone in ${secs(site.expireTick - now)}.`,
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
  private target: string | null = null;

  createRenderRoot() {
    this.style.position = "fixed";
    this.style.right = "8px";
    this.style.top = "48px";
    this.style.zIndex = "900";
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
    return html`<div
      class="fixed left-1/2 bottom-24 -translate-x-1/2 z-[950] w-[min(980px,96vw)] rounded-xl border border-amber-400/60 bg-slate-900/90 p-3 text-white shadow-2xl backdrop-blur"
    >
      <div class="mb-2 flex items-baseline justify-between gap-2">
        <div class="text-lg font-bold text-amber-300">
          🎖️ Pick your commander
        </div>
        <div class="text-xs text-slate-300">
          Commanders &amp; Buffs · created by <b>Zilka</b> · you can change it
          until the spawn phase ends
        </div>
      </div>
      <div class="mb-2 text-xs text-slate-300">
        🛢️🏕️ The gray icons on the map are the first buff sites (hover them).
        They turn active ${ZILKA.firstSiteSec / 60} min after the spawn phase.
        You can't spawn within
        ${zilkaSpawnBanRadius(this.game.width(), this.game.height())} tiles of
        them.
      </div>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        ${COMMANDER_IDS.map((c) => {
          const info = COMMANDER_INFO[c];
          const on = current === c;
          return html`<button
            type="button"
            class="rounded-lg border p-2 text-left text-xs transition ${on
              ? "border-amber-300 bg-amber-500/25 ring-2 ring-amber-300"
              : "border-slate-600 bg-slate-800/80 hover:border-amber-400"}"
            @click=${() => this.pick(c)}
          >
            <div class="mb-1 text-base font-bold">
              ${info.icon} ${info.name} ${on ? "✓" : ""}
            </div>
            <ul class="mb-1 list-disc pl-4 text-slate-200">
              ${info.perks.map((p) => html`<li>${p}</li>`)}
            </ul>
            <div class="text-amber-200"><b>Ultimate:</b> ${info.ultimate}</div>
            <div class="mt-0.5 text-slate-400">Unlock: ${info.unlock}</div>
          </button>`;
        })}
      </div>
    </div>`;
  }

  private renderSites(sites: ZilkaSite[], me: PlayerView | null) {
    const now = this.game.ticks();
    if (sites.length === 0) return nothing;
    return html`<div class="mt-1 border-t border-slate-600 pt-1">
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
            ? `gone in ${secs(s.expireTick - now)}`
            : !s.active
              ? s.activeTick > 0
                ? `active in ${secs(s.activeTick - now)}`
                : "soon"
              : `ends in ${secs(s.expireTick - now)}`;
        return html`<div
          class="flex cursor-pointer items-center gap-1 text-xs hover:text-amber-200 ${mine
            ? "text-green-300"
            : !s.active && s.kind !== "state"
              ? "text-slate-400"
              : ""}"
          title="${siteHelp(s, now)}
(click to look)"
          @click=${() => this.goTo(s)}
        >
          <span>${info.icon}</span>
          <span class="truncate">
            ${info.name}:
            ${!s.active && s.kind !== "state"
              ? "waiting"
              : s.contested
                ? html`<b class="text-red-300">⚔️ contested</b>`
                : holderName !== null
                  ? html`<b>${mine ? "yours" : holderName}</b>`
                  : capturing
                    ? html`capturing ${s.progress}/${s.need}s`
                    : "free"}
          </span>
          <span class="ml-auto whitespace-nowrap text-slate-400">${timer}</span>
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
        class="rounded-lg bg-slate-900/85 px-2 py-1 text-sm text-white shadow"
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
      class="w-64 rounded-lg border border-amber-400/50 bg-slate-900/85 p-2 text-sm text-white shadow-lg backdrop-blur"
    >
      <div class="flex items-center gap-1">
        <span class="text-base font-bold text-amber-300"
          >${info?.icon ?? "🎖️"} ${info?.name ?? "Commanders"}</span
        >
        <span class="ml-auto text-[10px] text-slate-400">by Zilka</span>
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
        ? html`<div
              class="mt-1 text-xs text-slate-300"
              title=${info.perks.join("\n")}
            >
              ${info.perks.join(" · ")}
            </div>
            <div class="mt-1 text-xs text-amber-200">
              <b>Ultimate:</b> ${info.ultimate}
            </div>
            ${passive
              ? html`<div
                  class="mt-1 rounded px-2 py-1 text-center text-xs ${z?.ultUnlocked
                    ? "bg-green-700/70"
                    : "bg-slate-700/70"}"
                >
                  ${!z?.ultUnlocked
                    ? `🔒 Needs ${info.unlock}`
                    : c === Commander.Tank
                      ? "✅ Attacks on you are 2x slower"
                      : "✅ Warship SAMs active"}
                </div>`
              : html`${needsTarget && z?.ultUnlocked
                    ? html`<select
                        class="mt-1 w-full rounded bg-slate-800 px-1 py-0.5 text-xs"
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
                    class="mt-1 w-full rounded px-2 py-1 text-sm font-bold ${canFire
                      ? "bg-amber-500 text-black hover:bg-amber-400"
                      : "cursor-not-allowed bg-slate-700 text-slate-300"}"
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
