// TeamStats.Pro "Commanders" and "Buffs" (Zilka 12-21): the player's own buff
// bar over the control panel, like in WoW and LoL. Every passive, captured buff
// and debuff is its own small window (green border = buff, red = debuff; hover
// or tap for name and description), and the ultimate is a big round button left
// of the control panel: gray with a lock until unlocked, a clock while it cools
// down, clickable when it is an active one. The Saboteur picks the target from a
// list that opens over the button.
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  Commander,
  ultimateNeedsTarget,
} from "@openfront/engine-lib/game/ZilkaMode";
import { EventBus } from "@openfront/shared/EventBus";
import { html, LitElement, nothing } from "lit";
import { customElement } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { Controller } from "../../Controller";
import { SendZilkaUltimateEvent } from "../../Transport";
import { translateText } from "../../Utils";
import { GameView, PlayerView } from "../../view";
import {
  Aura,
  clockShade,
  renderAura,
  ultimateLine,
  UltimateState,
  zilkaAuras,
  zilkaIconImg,
  zilkaUltimate,
} from "../../ZilkaAuras";
import { secs } from "../../ZilkaInfo";

const ULTIMATE = "ultimate";

@customElement("zilka-bar")
export class ZilkaBar extends LitElement implements Controller {
  public game: GameView;
  public eventBus: EventBus;

  /** The window whose description is open: an aura's id or ULTIMATE. */
  private shown: string | null = null;
  private targetsOpen = false;

  createRenderRoot() {
    return this;
  }

  getTickIntervalMs(): number {
    return 200;
  }

  tick() {
    this.requestUpdate();
  }

  private show(id: string | null) {
    this.shown = id;
    this.requestUpdate();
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
        // you aim
        (a, b) =>
          Number(b.type() === PlayerType.Human) -
            Number(a.type() === PlayerType.Human) ||
          a.displayName().localeCompare(b.displayName()) ||
          a.smallID() - b.smallID(),
      );
  }

  private clickUltimate(u: UltimateState, c: Commander) {
    if (u.status !== "ready") {
      // Touch has no hover: a tap opens the description
      this.show(this.shown === ULTIMATE ? null : ULTIMATE);
      return;
    }
    if (ultimateNeedsTarget(c)) {
      this.targetsOpen = !this.targetsOpen;
      this.show(null);
      return;
    }
    this.eventBus.emit(new SendZilkaUltimateEvent(null));
  }

  private fireAt(p: PlayerView) {
    this.targetsOpen = false;
    this.eventBus.emit(new SendZilkaUltimateEvent(p.id()));
    this.requestUpdate();
  }

  render() {
    const me = this.game?.myPlayer() ?? null;
    if (me === null || !me.isAlive() || this.game.inSpawnPhase()) {
      this.targetsOpen = false;
      return nothing;
    }
    const z = me.zilka();
    const now = this.game.ticks();
    const auras = zilkaAuras(z, now);
    const ult = zilkaUltimate(z, now);
    if (ult?.status !== "ready") this.targetsOpen = false;
    if (auras.length === 0 && ult === null) return nothing;
    return html`<div
      class="relative flex items-end gap-1 px-1 pb-1"
      @contextmenu=${(e: Event) => e.preventDefault()}
    >
      ${ult === null ? nothing : this.renderUltimate(ult, z!.commander, me)}
      <div
        class="pointer-events-auto flex flex-wrap-reverse gap-1"
        data-zilka-auras
      >
        ${repeat(
          auras,
          (a) => a.id,
          (a) =>
            html`<div
              @pointerenter=${() => this.show(a.id)}
              @pointerleave=${() => this.show(null)}
              @click=${() => this.show(a.id)}
            >
              ${renderAura(a, "size-8 lg:size-10")}
            </div>`,
        )}
      </div>
      ${this.renderTooltip(auras, ult)}
    </div>`;
  }

  private renderUltimate(u: UltimateState, c: Commander, me: PlayerView) {
    const gray = u.status === "locked" || u.status === "cooldown";
    const ring = {
      locked: "border-slate-500",
      cooldown: "border-slate-400",
      ready:
        "border-amber-300 shadow-[0_0_14px_rgba(252,211,77,0.85)] animate-pulse hover:animate-none hover:brightness-110",
      passive: "border-green-400 shadow-[0_0_10px_rgba(74,222,128,0.6)]",
    }[u.status];
    return html`<div
      class="pointer-events-auto relative shrink-0 lg:absolute lg:right-[calc(100%+0.5rem)] lg:top-[calc(100%+0.25rem)]"
    >
      ${this.targetsOpen ? this.renderTargets(me) : nothing}
      <button
        type="button"
        data-ultimate=${u.status}
        aria-label=${u.title}
        class="relative block size-11 overflow-hidden rounded-full border-[3px] bg-slate-900 lg:size-24 ${ring} ${
          u.status === "ready" ? "cursor-pointer" : "cursor-help"
        }"
        @click=${() => this.clickUltimate(u, c)}
        @pointerenter=${() => this.show(ULTIMATE)}
        @pointerleave=${() => this.show(null)}
      >
        ${zilkaIconImg(u.id, gray)}
        ${
          u.time === null
            ? nothing
            : html`<div
                  class="absolute inset-0"
                  style="background:${clockShade(u.time)}"
                ></div>
                <span
                  class="absolute inset-0 grid place-items-center text-xs font-extrabold tabular-nums text-white [text-shadow:0_1px_3px_#000] lg:text-2xl"
                  translate="no"
                  >${secs(u.time.left)}</span
                >`
        }
        ${
          u.status === "locked"
            ? html`<span
                class="absolute inset-0 grid place-items-center bg-black/45 text-base lg:text-3xl"
                >🔒</span
              >`
            : nothing
        }
      </button>
    </div>`;
  }

  private renderTargets(me: PlayerView) {
    return html`<div
      class="absolute bottom-full left-0 z-30 mb-2 w-56 rounded-lg border border-amber-300/60 bg-slate-900/95 p-1.5 text-white shadow-2xl"
    >
      <div class="mb-1 flex items-center text-xs font-bold text-amber-200">
        ${translateText("zilka.pick_target")}
        <button
          type="button"
          class="ml-auto px-1 text-white/70 hover:text-white"
          @click=${() => {
            this.targetsOpen = false;
            this.requestUpdate();
          }}
        >
          ✕
        </button>
      </div>
      <div
        class="max-h-56 overflow-y-auto"
        @wheel=${(e: Event) => e.stopPropagation()}
      >
        ${repeat(
          this.enemies(me),
          (p) => p.id(),
          (p) =>
            html`<button
              type="button"
              data-target=${p.id()}
              class="block w-full truncate rounded px-1.5 py-1 text-left text-xs hover:bg-purple-600"
              @click=${() => this.fireAt(p)}
            >
              ${p.type() === PlayerType.Human ? "👤 " : ""}${p.displayName()}
            </button>`,
        )}
      </div>
    </div>`;
  }

  private renderTooltip(auras: Aura[], ult: UltimateState | null) {
    if (this.shown === null || this.targetsOpen) return nothing;
    const box = (title: string, text: string, label: string, color: string) =>
      html`<div
        role="tooltip"
        class="pointer-events-none absolute bottom-full left-1 z-30 mb-1 w-72 max-w-[90vw] rounded-lg border-2 bg-slate-900/95 p-2 text-white shadow-2xl"
        style="border-color:${color}"
      >
        <div class="flex items-baseline justify-between gap-2">
          <b class="text-sm">${title}</b>
          <span class="text-[10px] font-bold uppercase" style="color:${color}"
            >${label}</span
          >
        </div>
        <div class="mt-0.5 text-xs leading-snug text-white/85">${text}</div>
      </div>`;
    if (this.shown === ULTIMATE) {
      return ult === null
        ? nothing
        : box(
            ult.title,
            ultimateLine(ult),
            translateText("zilka.ultimate"),
            "#fcd34d",
          );
    }
    const a = auras.find((x) => x.id === this.shown);
    if (a === undefined) return nothing;
    return a.kind === "buff"
      ? box(a.title, a.text, translateText("zilka.buff"), "#4ade80")
      : box(a.title, a.text, translateText("zilka.debuff"), "#ef4444");
  }
}
