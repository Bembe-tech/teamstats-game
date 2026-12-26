// TeamStats.Pro "Commanders" and "Buffs" (Zilka 12-21): the player's own buff
// bar over the control panel, like in WoW and LoL. Every passive, captured buff
// and debuff is its own small window (green border = buff, red = debuff; hover
// or tap for name and description), and the ultimate is a big round button left
// of the control panel: gray with a lock until unlocked, a clock while it cools
// down, clickable when it is an active one. The Saboteur then clicks the target's
// land on the map (Esc or right click cancels).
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
import { FogOfWar } from "../../FogOfWar";
import { CloseViewEvent, PickPlayerEvent } from "../../InputHandler";
import { TransformHandler } from "../../TransformHandler";
import { SendZilkaUltimateEvent } from "../../Transport";
import { UIState } from "../../UIState";
import { translateText } from "../../Utils";
import { GameView, PlayerView } from "../../view";
import {
  Aura,
  auraText,
  clockShade,
  renderAura,
  ultimateLine,
  UltimateState,
  zilkaAuras,
  zilkaIconImg,
  zilkaUltimate,
} from "../../ZilkaAuras";
import { playerName, secs } from "../../ZilkaInfo";

const ULTIMATE = "ultimate";

@customElement("zilka-bar")
export class ZilkaBar extends LitElement implements Controller {
  public game: GameView;
  public eventBus: EventBus;
  public uiState: UIState;
  public transformHandler: TransformHandler;

  /** The window whose description is open: an aura's id or ULTIMATE. */
  private shown: string | null = null;
  /** Waiting for a click on the target's land. */
  private aiming = false;
  /** Why the last click was no target. */
  private miss: string | null = null;

  createRenderRoot() {
    return this;
  }

  init() {
    this.eventBus.on(PickPlayerEvent, (e) => this.onPick(e));
    this.eventBus.on(CloseViewEvent, () => this.setAiming(false));
  }

  // Touch: a tap opens a description, a tap anywhere else closes it
  private readonly onTouchElsewhere = (e: PointerEvent) => {
    if (this.shown === null || e.pointerType === "mouse") return;
    if (!this.contains(e.target as Node)) this.show(null);
  };

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener("pointerdown", this.onTouchElsewhere);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("pointerdown", this.onTouchElsewhere);
    if (this.uiState) this.setAiming(false);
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

  private clickUltimate(u: UltimateState, c: Commander) {
    if (u.status !== "ready") {
      // Touch has no hover: a tap opens the description
      this.show(this.shown === ULTIMATE ? null : ULTIMATE);
      return;
    }
    if (ultimateNeedsTarget(c)) {
      this.setAiming(!this.aiming);
      this.show(null);
      return;
    }
    this.eventBus.emit(new SendZilkaUltimateEvent(null));
  }

  /** On: the next click on the map is the target (InputHandler). */
  private setAiming(on: boolean) {
    if (on === this.aiming) return;
    this.aiming = on;
    this.miss = null;
    this.uiState.pickingPlayer = on;
    document.documentElement.classList.toggle("zilka-aiming", on);
    this.requestUpdate();
  }

  private onPick(e: PickPlayerEvent) {
    if (!this.aiming) return;
    if (e.at === null) return this.setAiming(false);
    const target = this.playerAt(e.at.x, e.at.y);
    if (target === null) {
      // Keep aiming, a click next to the border must not cost the moment
      this.miss = translateText("zilka.bad_target");
      this.requestUpdate();
      return;
    }
    this.setAiming(false);
    this.eventBus.emit(new SendZilkaUltimateEvent(target.id()));
  }

  /** The enemy whose land is at this screen position, null for anything else. */
  private playerAt(x: number, y: number): PlayerView | null {
    const cell = this.transformHandler.screenToWorldCoordinates(x, y);
    if (!this.game.isValidCoord(cell.x, cell.y)) return null;
    const tile = this.game.ref(cell.x, cell.y);
    if (FogOfWar.current?.hidesTile(tile)) return null;
    const owner = this.game.owner(tile);
    const me = this.game.myPlayer();
    if (!owner.isPlayer() || me === null || owner === me) return null;
    const p = owner as PlayerView;
    if (p.type() === PlayerType.Bot || me.isFriendly(p)) return null;
    return p;
  }

  render() {
    const me = this.game?.myPlayer() ?? null;
    if (me === null || !me.isAlive() || this.game.inSpawnPhase()) {
      this.setAiming(false);
      return nothing;
    }
    const z = me.zilka();
    const now = this.game.ticks();
    const held = (me.zilkaSites() ?? []).filter(
      (s) => s.holder === me.smallID(),
    );
    const auras = zilkaAuras(z, now, held, (id) => playerName(this.game, id));
    const ult = zilkaUltimate(z, now);
    if (ult?.status !== "ready") this.setAiming(false);
    if (auras.length === 0 && ult === null) return nothing;
    return html`<div
      class="relative flex items-end gap-1 px-1 pb-1"
      @contextmenu=${(e: Event) => e.preventDefault()}
    >
      ${ult === null ? nothing : this.renderUltimate(ult, z!.commander)}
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
      ${this.aiming ? this.renderAimHint() : this.renderTooltip(auras, ult)}
    </div>`;
  }

  private renderUltimate(u: UltimateState, c: Commander) {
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
                class="absolute inset-0 grid place-items-center bg-black/45"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                  class="size-5 text-slate-200 drop-shadow-[0_1px_3px_#000] lg:size-9"
                >
                  <path
                    d="M6 10V7a6 6 0 0 1 12 0v3h1a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V11a1 1 0 0 1 1-1zm3 0h6V7a3 3 0 0 0-6 0z"
                  />
                </svg>
              </span>`
            : nothing
        }
      </button>
    </div>`;
  }

  private renderAimHint() {
    return html`<div
      role="status"
      class="pointer-events-none absolute bottom-full left-1 z-30 mb-1 w-max max-w-[90vw] rounded-lg border-2 border-amber-300 bg-slate-900/95 px-3 py-2 text-sm font-bold text-amber-100 shadow-2xl"
    >
      ${this.miss ?? translateText("zilka.click_target")}
      <span class="ml-1 text-xs font-normal text-white/60"
        >${translateText("zilka.cancel_target")}</span
      >
    </div>`;
  }

  private renderTooltip(auras: Aura[], ult: UltimateState | null) {
    if (this.shown === null || this.aiming) return nothing;
    const box = (
      title: string,
      text: string | ReturnType<typeof auraText>,
      label: string,
      color: string,
    ) =>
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
      ? box(a.title, auraText(a), translateText("zilka.buff"), "#4ade80")
      : box(a.title, auraText(a), translateText("zilka.debuff"), "#ef4444");
  }
}
