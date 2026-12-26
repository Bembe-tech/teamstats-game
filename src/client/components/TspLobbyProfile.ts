// TeamStats.Pro "Your Profile and settings" tab of the create-lobby window (HostLobbyModal):
// the host changes their nickname, clan tag and in-game skin (teamstats.pro Skin Gallery)
// while staying in the lobby. Saved like on the home page (username-input + TspPattern), then
// sent to the game server as a "tsp_identity" intent through Main (event "tsp-lobby-identity"),
// so the socket stays open: a re-join would close it, and the host leaving closes the lobby.
import { ClientInfo } from "@openfront/shared/WireSchemas";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  drawPattern,
  setTspPatternChoice,
  TspGallerySkin,
  tspGallerySkins,
  tspPatternChoice,
} from "../TspPattern";
import { translateText } from "../Utils";
import {
  MAX_CLAN_TAG_LENGTH,
  MAX_USERNAME_LENGTH,
} from "../validations/username";
import { tspSelectedEffects } from "./TspEffectsPicker";

interface UsernameInputLike extends HTMLElement {
  getUsername(): string;
  setUsername(name: string): boolean;
  getClanTag(): string | null;
  setClanTag(tag: string): boolean;
  validationError?: string;
}

const SHOWN_SKINS = 60;

@customElement("tsp-lobby-profile")
export class TspLobbyProfile extends LitElement {
  // The lobby as the server sees it, to show the name the others see now.
  @property({ attribute: false }) clients: ClientInfo[] = [];
  @property({ attribute: false }) myClientID = "";

  @state() private name = "";
  @state() private tag = "";
  @state() private pattern: string | null = null;
  @state() private skins: TspGallerySkin[] | null = null;
  @state() private query = "";
  @state() private note: { text: string; ok: boolean } | null = null;
  @state() private saving = false;
  private loaded = false;

  createRenderRoot() {
    return this;
  }

  private usernameInput(): UsernameInputLike | null {
    return document.querySelector("username-input") as UsernameInputLike | null;
  }

  // Filled from the saved settings each time the tab is opened (connected).
  connectedCallback() {
    super.connectedCallback();
    this.load();
  }

  public load() {
    const input = this.usernameInput();
    this.name = input?.getUsername() ?? "";
    this.tag = input?.getClanTag() ?? "";
    this.pattern = tspPatternChoice();
    this.note = null;
    if (!this.loaded) {
      this.loaded = true;
      void tspGallerySkins().then((s) => {
        this.skins = [...s].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
      });
    }
  }

  protected updated() {
    // Pattern previews are canvases: draw the ones that were (re)rendered.
    this.querySelectorAll<HTMLCanvasElement>("canvas[data-code]").forEach(
      (c) => {
        const key = `${c.dataset.code}|${c.dataset.p}|${c.dataset.s}`;
        if (c.dataset.drawn === key) return;
        c.dataset.drawn = key;
        drawPattern(c, c.dataset.code!, c.dataset.p!, c.dataset.s!);
      },
    );
  }

  private me(): ClientInfo | undefined {
    return this.clients.find((c) => c.clientID === this.myClientID);
  }

  private save(e: Event) {
    e.preventDefault();
    const input = this.usernameInput();
    if (input === null) {
      this.note = { text: translateText("tsp_look.no_profile"), ok: false };
      return;
    }
    const name = this.name.replace(/[[\]]/g, "").trim();
    const tag = this.tag.toUpperCase().replace(/[^A-Z0-9]/g, "");
    // The input's own message when it has one ("" = none).
    const refused = (fallback: string) => {
      const why = input.validationError;
      this.note = {
        text: why !== undefined && why !== "" ? why : fallback,
        ok: false,
      };
    };
    if (!input.setUsername(name)) {
      refused(translateText("tsp_look.nick_refused"));
      return;
    }
    if (!input.setClanTag(tag)) {
      refused(translateText("tsp_look.tag_refused"));
      return;
    }
    setTspPatternChoice(this.pattern);
    const detail = {
      username: input.getUsername(),
      clanTag: input.getClanTag(),
      patternName: this.pattern,
      // own effects picked below (saved in this browser by the picker itself)
      effects: tspSelectedEffects(),
      // set by Main: true = sent to the lobby, false = refused, unset = not in a lobby
      ok: undefined as boolean | undefined,
    };
    document.dispatchEvent(new CustomEvent("tsp-lobby-identity", { detail }));
    this.name = detail.username;
    this.tag = detail.clanTag ?? "";
    if (detail.ok === false) {
      this.note = {
        text: translateText("tsp_look.nick_unusable"),
        ok: false,
      };
      return;
    }
    this.note = {
      text:
        detail.ok === true
          ? translateText("tsp_look.saved_lobby")
          : translateText("tsp_look.saved_next"),
      ok: true,
    };
    this.saving = true;
    setTimeout(() => (this.saving = false), 1500);
  }

  private skinTile(s: TspGallerySkin | null) {
    const on = (s?.pattern ?? null) === this.pattern;
    return html`<button
      type="button"
      class="flex flex-col gap-1 p-1.5 rounded-lg border text-left transition-colors ${
        on
          ? "border-sky-400 bg-sky-400/15"
          : "border-white/10 bg-black/30 hover:border-white/30"
      }"
      title=${s ? `${s.name} by ${s.owner}` : translateText("tsp_look.no_skin")}
      @click=${() => {
        this.pattern = s?.pattern ?? null;
        this.note = null;
      }}
    >
      ${
        s
          ? html`<canvas
              width="96"
              height="60"
              class="block w-full h-auto rounded-md bg-[#0b1018]"
              style="image-rendering:pixelated"
              data-code=${s.code}
              data-p=${s.primary}
              data-s=${s.secondary}
            ></canvas>`
          : html`<div
              class="w-full aspect-[8/5] rounded-md bg-[#0b1018] flex items-center justify-center text-white/40 text-xs"
            >
              ${translateText("tsp_look.none")}
            </div>`
      }
      <span class="text-[11px] text-white/80 truncate"
        >${s ? s.name : translateText("tsp_look.no_skin")}</span
      >
    </button>`;
  }

  render() {
    const me = this.me();
    const q = this.query.trim().toLowerCase();
    const all = this.skins ?? [];
    const found = q
      ? all.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.owner.toLowerCase().includes(q),
        )
      : all;
    const picked = all.find((s) => s.pattern === this.pattern) ?? null;
    // The picked skin always stays in view, even when it is not in the first results.
    const shown = found.slice(0, SHOWN_SKINS);
    if (picked && !shown.includes(picked)) shown.unshift(picked);
    const field =
      "px-3 py-2 rounded-lg bg-black/40 border border-white/15 text-white text-sm focus:outline-none focus:border-sky-400";
    const label =
      "text-[10px] font-bold uppercase tracking-widest text-white/50";
    return html`<section class="ts-modes-tab">
      <div class="ts-modes-intro">
        <h3 class="ts-h">${translateText("tsp_lobby.profile_tab")}</h3>
        <p>${translateText("tsp_look.lobby_intro")}</p>
      </div>
      ${
        me
          ? html`<div class="mb-4 text-sm text-white/60">
              ${translateText("tsp_look.now_as")}
              <b class="text-white"
                >${me.clanTag ? `[${me.clanTag}] ` : ""}${me.username}</b
              >
            </div>`
          : nothing
      }
      <form
        class="flex flex-col gap-4 p-4 rounded-xl border border-white/10 bg-white/5"
        @submit=${this.save}
      >
        <div class="flex flex-wrap gap-4">
          <label class="flex flex-col gap-1 flex-1 min-w-[200px]">
            <span class=${label}>${translateText("tsp_lobby.nickname")}</span>
            <input
              class=${field}
              maxlength=${MAX_USERNAME_LENGTH}
              .value=${this.name}
              @input=${(e: Event) => {
                this.name = (e.target as HTMLInputElement).value;
                this.note = null;
              }}
            />
          </label>
          <label class="flex flex-col gap-1 w-[120px]">
            <span class=${label}>${translateText("tsp_look.clan_tag")}</span>
            <input
              class="${field} uppercase"
              maxlength=${MAX_CLAN_TAG_LENGTH}
              placeholder=${translateText("tsp_look.none")}
              .value=${this.tag}
              @input=${(e: Event) => {
                this.tag = (e.target as HTMLInputElement).value.toUpperCase();
                this.note = null;
              }}
            />
          </label>
        </div>
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-3">
            <span class=${label}>${translateText("tsp_look.game_skin")}</span>
            <span class="text-xs text-white/70"
              >${picked ? picked.name : translateText("tsp_look.no_skin")}</span
            >
            <input
              class="${field} ml-auto w-[220px] py-1.5"
              placeholder=${translateText("tsp_look.search_authors")}
              .value=${this.query}
              @input=${(e: Event) =>
                (this.query = (e.target as HTMLInputElement).value)}
            />
          </div>
          <div
            class="grid gap-2 max-h-[320px] overflow-y-auto custom-scrollbar pr-1"
            style="grid-template-columns:repeat(auto-fill,minmax(104px,1fr))"
          >
            ${q ? nothing : this.skinTile(null)}
            ${shown.map((s) => this.skinTile(s))}
          </div>
          ${
            this.skins === null
              ? html`<div class="text-xs text-white/50">
                  ${translateText("tsp_look.loading_skins")}
                </div>`
              : found.length > shown.length
                ? html`<div class="text-xs text-white/40">
                    ${translateText("tsp_look.showing", { shown: shown.length, all: found.length })}
                  </div>`
                : nothing
          }
        </div>
        <div class="flex flex-col gap-2">
          <span class=${label}>${translateText("tsp_look.effects")}</span>
          <tsp-effects-picker
            @tsp-effects-change=${() => (this.note = null)}
          ></tsp-effects-picker>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            class="px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold uppercase tracking-wider disabled:opacity-60"
            ?disabled=${this.saving}
          >
            ${this.saving ? translateText("tsp_common.saved") : translateText("tsp_common.save")}
          </button>
          ${
            this.note
              ? html`<span
                  class="text-xs ${
                    this.note.ok ? "text-emerald-300" : "text-red-300"
                  }"
                  >${this.note.text}</span
                >`
              : nothing
          }
        </div>
      </form>
    </section>`;
  }
}
