import { html, LitElement, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  loadTspScenarios,
  type TspScenarioInfo,
  type TspScenarioList,
} from "../TspScenariosClient";
import { translateText } from "../Utils";
import type { BrowserPickEntry } from "./BrowserPick";
import { scenarioThumbnailUrl, showThumbnail } from "./ScenarioName";

type Sort = "top" | "new" | "name" | "small";
const SORTS: Sort[] = ["top", "new", "name", "small"];
const PAGE = 24;

/**
 * TeamStats.Pro: the scenarios players shared in the teamstats.pro Scenario
 * Gallery, as cards. A click fires `scenario-pick` with a BrowserPickEntry.
 */
@customElement("tsp-scenario-gallery")
export class ScenarioGallery extends LitElement {
  @property({ type: Boolean }) busy = false;
  /** Seats taken: a scenario with fewer nations to play can't be picked. */
  @property({ type: Number }) players = 1;

  @state() private list: TspScenarioList | null = null;
  @state() private search = "";
  @state() private sort: Sort = "top";
  @state() private shown = PAGE;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    void this.load();
  }

  private async load(fresh = false) {
    if (fresh) this.list = null;
    this.list = await loadTspScenarios(fresh);
  }

  private items(): TspScenarioInfo[] {
    const words = this.search.trim().toLowerCase().split(/\s+/);
    const found = (this.list?.items ?? []).filter((s) => {
      const text = `${s.name} ${s.owner} ${s.description}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    const by: Record<Sort, (a: TspScenarioInfo, b: TspScenarioInfo) => number> =
      {
        top: (a, b) =>
          b.rating - a.rating ||
          b.ratings - a.ratings ||
          b.updatedAt - a.updatedAt,
        new: (a, b) => b.updatedAt - a.updatedAt,
        name: (a, b) => a.name.localeCompare(b.name),
        small: (a, b) => a.w * a.h - b.w * b.h,
      };
    return found.sort(by[this.sort]);
  }

  private pick(s: TspScenarioInfo) {
    const detail: BrowserPickEntry = {
      id: s.id,
      name: s.name,
      description: s.description,
      version: s.v,
    };
    this.dispatchEvent(
      new CustomEvent<BrowserPickEntry>("scenario-pick", {
        detail,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private renderCard(s: TspScenarioInfo): TemplateResult {
    const problem =
      s.playable < 1
        ? translateText("scenario_picker.error.no_playable")
        : s.playable < this.players
          ? translateText("scenario_picker.lobby_too_many_players", {
              nations: s.playable,
              players: this.players,
            })
          : "";
    return html`<button
      type="button"
      class="ts-scn-card"
      data-scenario-id=${s.id}
      title=${problem || s.description}
      ?disabled=${this.busy || problem !== ""}
      @click=${() => this.pick(s)}
    >
      <span class="ts-scn-thumb">
        <img
          src=${scenarioThumbnailUrl(s.id, s.v)}
          alt=""
          loading="lazy"
          @load=${showThumbnail}
          @error=${showThumbnail}
        />
        ${
          s.ratings > 0
            ? html`<span class="ts-scn-stars"
                >★ ${s.rating.toFixed(1)} <small>(${s.ratings})</small></span
              >`
            : nothing
        }
      </span>
      <span class="ts-scn-name">${s.name}</span>
      ${
        s.owner === ""
          ? nothing
          : html`<span class="ts-scn-by"
              >${translateText("scenario_picker.by", { name: s.owner })}</span
            >`
      }
      <span class="ts-scn-facts">
        <span
          >${translateText("scenario_picker.nations_playable", {
            playable: s.playable,
            nations: s.nations,
          })}</span
        >
        <span
          >${
            s.teams > 0
              ? translateText("public_lobby.teams", { num: s.teams })
              : translateText("game_mode.ffa")
          }</span
        >
        <span>${s.w}×${s.h}</span>
      </span>
    </button>`;
  }

  private renderLinks(): TemplateResult {
    const link = (href: string | null | undefined, key: string) =>
      href
        ? html`<a
            href=${href}
            target="_blank"
            rel="noopener"
            class="ts-scn-link"
            >${translateText(key)} ↗</a
          >`
        : nothing;
    return html`<span class="ts-scn-links"
      >${link(this.list?.editor, "scenario_picker.create")}
      ${link(this.list?.gallery, "scenario_picker.open_gallery")}</span
    >`;
  }

  render() {
    const list = this.list;
    if (list === null) {
      return html`<p class="ts-scn-note">
        ${translateText("scenario_picker.loading")}
      </p>`;
    }
    if (list.failed && list.items.length === 0) {
      return html`<div class="ts-scn-empty" role="alert">
        <p>${translateText("scenario_picker.gallery_failed")}</p>
        <button
          type="button"
          class="ts-scn-link"
          @click=${() => void this.load(true)}
        >
          ${translateText("scenario_picker.retry")}
        </button>
      </div>`;
    }
    if (list.items.length === 0) {
      return html`<div class="ts-scn-empty" data-scenarios-empty>
        <b>${translateText("scenario_picker.gallery_empty")}</b>
        <p>${translateText("scenario_picker.gallery_empty_hint")}</p>
        ${this.renderLinks()}
      </div>`;
    }
    const items = this.items();
    return html`<div class="ts-scn-bar">
        <input
          type="search"
          .value=${this.search}
          placeholder=${translateText("scenario_picker.search")}
          aria-label=${translateText("scenario_picker.search")}
          @input=${(e: Event) => {
            this.search = (e.target as HTMLInputElement).value;
            this.shown = PAGE;
          }}
        />
        <select
          aria-label=${translateText("scenario_picker.sort")}
          @change=${(e: Event) =>
            (this.sort = (e.target as HTMLSelectElement).value as Sort)}
        >
          ${SORTS.map(
            (s) =>
              html`<option value=${s} ?selected=${this.sort === s}>
                ${translateText(`scenario_picker.sort_${s}`)}
              </option>`,
          )}
        </select>
        ${this.renderLinks()}
      </div>
      ${
        items.length === 0
          ? html`<p class="ts-scn-note">
              ${translateText("scenario_picker.no_match")}
            </p>`
          : html`<div class="ts-scn-grid">
              ${items.slice(0, this.shown).map((s) => this.renderCard(s))}
            </div>`
      }
      ${
        items.length > this.shown
          ? html`<button
              type="button"
              class="ts-scn-link ts-scn-more"
              @click=${() => (this.shown += PAGE)}
            >
              ${translateText("scenario_picker.load_more")}
            </button>`
          : nothing
      }`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "tsp-scenario-gallery": ScenarioGallery;
  }
}
