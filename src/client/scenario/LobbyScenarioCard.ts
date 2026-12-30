import { html, LitElement, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { tspScenarioInfo } from "../TspScenariosClient";
import { translateText } from "../Utils";
import {
  loadLobbyMap,
  loadLobbyScenario,
  lobbyScenarioErrorKey,
  type LobbyScenarioRef,
} from "./LobbyScenario";
import { renderNationGrid } from "./NationGrid";
import { publishedScenarioName, scenarioThumbnailUrl } from "./ScenarioName";
import { type PlayableNation, playableNations } from "./ScenarioPicker";

type Status =
  | "loading"
  | "ready"
  | { nations: PlayableNation[]; size: string }
  | { errorKey: string };

/** Someone in the lobby, as far as the card needs them. */
interface LobbyPlayer {
  clientID: string;
  username: string;
}

/**
 * The scenario a lobby starts from, or the custom map it plays on, for
 * everyone in it: its name and thumbnail, and a scenario's nations to pick
 * from (TeamStats.Pro, pick_scenario_nation) once this client has downloaded and checked the bundle (loadLobbyScenario,
 * loadLobbyMap), or why it couldn't.
 */
@customElement("lobby-scenario-card")
export class LobbyScenarioCard extends LitElement {
  @property({ attribute: false }) scenario: LobbyScenarioRef | null = null;
  /** `scenario` names a custom map (gameConfig.customMap), not a scenario. */
  @property({ type: Boolean }) map = false;
  /** The host's: shows a button that takes the scenario off the lobby, to pick another. */
  @property({ attribute: false }) onClear?: () => void;

  /** The nations picked so far (GameInfo.scenario), and by whom. */
  @property({ attribute: false }) picks: readonly {
    clientID: string;
    nationID: string;
  }[] = [];
  @property({ attribute: false }) clients: readonly LobbyPlayer[] = [];
  @property({ attribute: false }) myClientID: string | null = null;
  /** A spectator gets no nation. */
  @property({ type: Boolean }) spectating = false;

  @state() private status: Status = "loading";
  @state() private brokenThumb = false;
  // The scenario shown, as id:version:hash, so a name for one replaced
  // since is dropped.
  private shown: string | null = null;
  // Counts loads, so a slower earlier load of the same scenario (picked,
  // replaced, picked again) can't overwrite a later one's result.
  private loads = 0;

  createRenderRoot() {
    return this;
  }

  willUpdate(changed: PropertyValues<this>) {
    if (!changed.has("scenario") && !changed.has("map")) return;
    const scenario = this.scenario;
    const key =
      scenario === null
        ? null
        : `${this.map}:${scenario.id}:${scenario.version}:${scenario.hash}`;
    if (key === this.shown) return;
    this.shown = key;
    this.brokenThumb = false;
    if (scenario === null) return;
    void this.load(scenario, false);
  }

  private async load(scenario: LobbyScenarioRef, retry: boolean) {
    const load = ++this.loads;
    this.status = "loading";
    try {
      if (this.map) {
        await loadLobbyMap(scenario, retry);
        if (load !== this.loads) return;
        this.status = "ready";
        return;
      }
      const { bundle } = await loadLobbyScenario(scenario, retry);
      if (load !== this.loads) return;
      const { width, height } = bundle.files.manifest.map;
      this.status = {
        nations: playableNations(bundle.header),
        size: `${width}×${height}`,
      };
    } catch (e) {
      if (load !== this.loads) return;
      console.warn("lobby scenario failed to load", e);
      this.status = { errorKey: lobbyScenarioErrorKey(e) };
    }
  }

  private renderStatus() {
    const status = this.status;
    if (status === "loading") {
      return html`<div
        class="flex items-center gap-2 text-sm text-white/50"
        data-scenario-loading
      >
        <div
          class="size-4 shrink-0 rounded-full border-2 border-white/20 border-t-white animate-spin"
        ></div>
        ${translateText(
          this.map ? "custom_maps.downloading" : "scenario_picker.downloading",
        )}
      </div>`;
    }
    if (status === "ready") return nothing;
    if ("nations" in status) {
      return html`<div class="text-sm text-white/70" data-scenario-nations>
        ${translateText("scenario_picker.playable_nations", {
          count: status.nations.length,
        })}
        · ${status.size}
      </div>`;
    }
    const scenario = this.scenario;
    return html`<div class="flex items-center gap-3">
      <div class="text-sm text-red-400" data-scenario-error>
        ${translateText(status.errorKey)}
      </div>
      ${
        scenario === null
          ? nothing
          : html`<button
              type="button"
              class="px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors bg-white/5 hover:bg-white/10 text-white/80 border border-white/10"
              data-scenario-retry
              @click=${() => void this.load(scenario, true)}
            >
              ${translateText("scenario_picker.retry")}
            </button>`
      }
    </div>`;
  }

  private pick(nationID: string | null) {
    document.dispatchEvent(
      new CustomEvent("tsp-scenario-nation", { detail: { nationID } }),
    );
  }

  /** Who plays what: picked here, shown to everyone, dealt by the server. */
  private renderNations(nations: PlayableNation[]) {
    const mine =
      this.picks.find((p) => p.clientID === this.myClientID)?.nationID ?? null;
    const names = new Map(this.clients.map((c) => [c.clientID, c.username]));
    const takenBy = new Map(
      this.picks.map((p) => [p.nationID, names.get(p.clientID) ?? "?"]),
    );
    return html`<div class="mt-4 flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs text-white/70"
          >${translateText("scenario_picker.nation_note")}</span
        >
        ${
          this.spectating
            ? nothing
            : html`<button
                type="button"
                class="px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors border text-white ${
                  mine === null
                    ? "bg-blue-600/40 border-blue-400"
                    : "bg-white/5 hover:bg-white/10 border-white/10"
                }"
                aria-pressed=${mine === null}
                data-random-nation
                @click=${() => this.pick(null)}
              >
                🎲 ${translateText("scenario_picker.random_nation")}
              </button>`
        }
      </div>
      ${renderNationGrid(nations, {
        selected: mine,
        takenBy,
        onPick: this.spectating
          ? undefined
          : (id) => this.pick(id === mine ? null : id),
      })}
    </div>`;
  }

  render() {
    const scenario = this.scenario;
    if (scenario === null) return nothing;
    const status = this.status;
    const name = publishedScenarioName(scenario.id, () => this.requestUpdate());
    const owner = tspScenarioInfo(scenario.id)?.owner;
    return html`<div
      class="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4"
      data-lobby-scenario
    >
      <div class="flex flex-wrap items-start gap-4">
        ${
          this.brokenThumb
            ? nothing
            : html`<img
                class="w-32 h-24 shrink-0 rounded-md object-cover bg-black/30 border border-white/10"
                src=${scenarioThumbnailUrl(scenario.id, scenario.version)}
                alt=""
                @error=${() => (this.brokenThumb = true)}
              />`
        }
        <div class="flex-1 min-w-0 flex flex-col gap-1">
          <div
            class="text-[11px] font-bold uppercase tracking-wider text-blue-300/80"
          >
            ${translateText(
              this.map
                ? "custom_maps.lobby_label"
                : "scenario_picker.lobby_label",
            )}
          </div>
          ${
            name === undefined
              ? nothing
              : html`<div
                  class="text-lg font-bold text-white truncate"
                  data-scenario-name
                >
                  ${name}
                </div>`
          }
          ${
            owner
              ? html`<div class="text-xs text-white/50 truncate">
                  ${translateText("scenario_picker.by", { name: owner })}
                </div>`
              : nothing
          }
          ${this.renderStatus()}
        </div>
        ${
          this.onClear === undefined
            ? nothing
            : html`<button
                type="button"
                class="px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors bg-white/5 hover:bg-white/10 text-white/80 border border-white/10"
                data-scenario-clear
                @click=${() => this.onClear?.()}
              >
                ${translateText("scenario_picker.change")}
              </button>`
        }
      </div>
      ${
        typeof status === "object" && "nations" in status
          ? this.renderNations(status.nations)
          : nothing
      }
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lobby-scenario-card": LobbyScenarioCard;
  }
}
